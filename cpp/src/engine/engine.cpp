// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-engine: the audio engine, implementing docs/engine-protocol.md.
// webapp.py starts it and talks to it over a Unix socket (JSON lines);
// audio-rate data goes through rings in /dev/shm.
//
// Threads:
//   audio    PortAudio's callback (or the timer thread when no interface is
//            open): runs one 64-sample block. No allocation, no locks, no
//            printing. Reads the current chain / source through atomic pointers.
//   control  reads the socket, handles messages, builds chains and effects,
//            swaps them in with one atomic store, then waits two blocks before
//            freeing the old ones (the audio thread can't still be using them).
//   status   ~25 times a second: meters, load, dropouts, transport -> the socket.
//   manager  opens the chosen audio interface, watches the stream (dead, unplugged, dropout
//            storm), reopens it; runs the timer when there's no interface.
#include <fcntl.h>
#include <portaudio.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <poll.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cctype>
#include <cmath>
#include <condition_variable>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <map>
#include <set>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "../effect.hpp"
#include "../effects/ircab.hpp"
#include "../effects/nam.hpp"
#include "../tuner.hpp"
#include "../ircatalog.hpp"

using json = nlohmann::ordered_json;
using namespace xp;

namespace {

constexpr int RATE = 48000, BLOCK = 64;
constexpr int RING_N = 8192, LISTEN_N = 1 << 16, REC_MAX_S = 30, STATUS_HZ = 25;
constexpr double BUDGET = double(BLOCK) / RATE;            // 1.33 ms
constexpr double RETRY_S = 3.0, STORM_RATE = 50, STORM_S = 2.0;
constexpr uint32_t MAGIC = 0x4C445058, PROTOCOL = 1;      // "XPDL"
constexpr int HEADER = 64;
constexpr int RT_PRIO = 70;
const char* SRC_PREFIX = "xupedal-src-";

void say(const char* fmt, ...) {                          // never from the audio thread
    va_list ap;
    va_start(ap, fmt);
    std::vfprintf(stdout, fmt, ap);
    va_end(ap);
    std::fputc('\n', stdout);
    std::fflush(stdout);
}

double now_s() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
uint64_t now_ns() {
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return uint64_t(t.tv_sec) * 1000000000ull + t.tv_nsec;
}
double rnd(double x, int digits) {                         // like Python's round(x, digits)
    const double m = std::pow(10.0, digits);
    return std::nearbyint(x * m) / m;
}

// an effect without its file loaded yet (God's Cab IR, NAM capture): the
// caller loads the file it wants; other effects as usual
EffectPtr blank_effect(const std::string& type) {
    if (type == "IRCab") return make_ircab(RATE, false);
    if (is_nam(type)) return make_nam(type, RATE, false);
    return make_effect(type, RATE);
}
// the file a pedal plays ("" for effects without one)
std::string fx_file(const Effect& fx) {
    if (fx.info.type == "IRCab") return ircab_file(fx);
    if (is_nam(fx.info.type)) return nam_file(fx);
    return "";
}

// ------------------------------------------------------------- shared memory
// A ring in /dev/shm/<name>: 64-byte header (magic, version, rate, channels,
// length, write index), then `channels` blocks of `length` float32.
struct Ring {
    std::string name;
    void* base = nullptr;
    size_t size = 0;
    int channels = 0, length = 0;
    float* ch(int c) const { return reinterpret_cast<float*>(static_cast<char*>(base) + HEADER) + size_t(c) * length; }
    uint64_t* write_ptr() const { return reinterpret_cast<uint64_t*>(static_cast<char*>(base) + 24); }
    void set_write(uint64_t v) const { __atomic_store_n(write_ptr(), v, __ATOMIC_RELEASE); }

    bool create(const std::string& n, int chans, int len) {
        name = n;
        channels = chans;
        length = len;
        size = HEADER + size_t(chans) * len * sizeof(float);
        const std::string path = "/dev/shm/" + n;
        const int fd = ::open(path.c_str(), O_RDWR | O_CREAT | O_TRUNC, 0600);
        if (fd < 0) return false;
        if (ftruncate(fd, static_cast<off_t>(size)) != 0) { ::close(fd); return false; }
        base = mmap(nullptr, size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
        ::close(fd);
        if (base == MAP_FAILED) { base = nullptr; return false; }
        const uint32_t h[6] = {MAGIC, PROTOCOL, uint32_t(RATE), uint32_t(chans), uint32_t(len), 0};
        std::memcpy(base, h, sizeof h);
        return true;
    }
    void unlink() const { ::unlink(("/dev/shm/" + name).c_str()); }
};

// riff samples handed over by the web server (mapped read-only, already unlinked)
struct Mapping {
    void* p = nullptr;
    size_t len = 0;
    ~Mapping() { if (p) munmap(p, len); }
};

// what plays instead of the guitar
struct Source {
    std::string sid = "guitar";
    const float* data = nullptr;                          // null: the guitar
    size_t frames = 0;
    std::atomic<size_t> pos{0};
    std::atomic<bool> loop{true};
    std::atomic<bool> playing{true};                      // false: paused (silence, position kept)
    std::shared_ptr<Mapping> keep;                        // the riff's memory, shared by restarts
};

// what the audio thread runs: effects in signal order, complete?, tapped index
struct Chain {
    std::vector<Effect*> fx;
    bool complete = false;
    int tap = -1;
};

// ------------------------------------------------------- audio devices
// Every sound card the Pi has, read from /proc/asound (it works while a
// stream is open, unlike PortAudio's list). `id` is the card's name, the same
// after a replug ("Scarlett Solo USB"); `in` / `out`: channels at 48 kHz
// (USB: from the card's stream0; other cards: 2 if it has that direction).
struct Card {
    int index = -1;
    std::string id, name;
    int in = 0, out = 0;
    bool usable() const { return in > 0 && out > 0; }
};

// the most channels of one direction ("Playback" / "Capture") at 48 kHz
int usb_channels(const std::string& stream0, const std::string& dir) {
    size_t p = stream0.find("\n" + dir + ":");
    if (p == std::string::npos) return -1;
    const size_t end = std::min(stream0.find("\nPlayback:", p + 1), stream0.find("\nCapture:", p + 1));
    const std::string s = stream0.substr(p, end == std::string::npos ? std::string::npos : end - p);
    int best = 0, ch = 0;
    std::istringstream in(s);
    for (std::string line; std::getline(in, line);) {
        const size_t c = line.find("Channels:"), r = line.find("Rates:");
        if (c != std::string::npos) ch = std::atoi(line.c_str() + c + 9);
        else if (r != std::string::npos && line.find("48000") != std::string::npos) best = std::max(best, ch);
    }
    return best;
}

std::vector<Card> list_cards() {
    std::vector<Card> cards;
    std::ifstream f("/proc/asound/cards");
    for (std::string line; std::getline(f, line);) {
        int idx;
        char drv[64];
        if (std::sscanf(line.c_str(), " %d [%*[^]]]: %63s", &idx, drv) != 2) continue;
        const size_t dash = line.find(" - ");
        Card c;
        c.index = idx;
        c.id = dash == std::string::npos ? "card " + std::to_string(idx) : line.substr(dash + 3);
        while (!c.id.empty() && std::isspace(static_cast<unsigned char>(c.id.back()))) c.id.pop_back();
        c.name = c.id;
        if (c.id.rfind("vc4-hdmi-", 0) == 0) c.name = "Pi HDMI " + std::to_string(std::atoi(c.id.c_str() + 9) + 1);
        const std::string dir = "/proc/asound/card" + std::to_string(idx);
        std::ifstream sf(dir + "/stream0");
        if (sf) {
            const std::string s = "\n" + std::string((std::istreambuf_iterator<char>(sf)), std::istreambuf_iterator<char>());
            c.in = std::max(0, usb_channels(s, "Capture"));
            c.out = std::max(0, usb_channels(s, "Playback"));
        } else {
            std::error_code ec;
            c.in = std::filesystem::exists(dir + "/pcm0c", ec) ? 2 : 0;
            c.out = std::filesystem::exists(dir + "/pcm0p", ec) ? 2 : 0;
        }
        cards.push_back(c);
    }
    return cards;
}

// the guitar's input when nobody chose one: input 2 on a Scarlett Solo (input 1
// is its mic input), input 1 everywhere else. 0-based.
int default_input(const std::string& id) { return id.find("Scarlett Solo") != std::string::npos ? 1 : 0; }

// PortAudio prints pages of ALSA/JACK probing messages to stderr while it
// starts; hide them (as sounddevice does), our own messages go to stdout
void pa_init_quietly() {
    std::fflush(stderr);
    const int saved = dup(2), devnull = ::open("/dev/null", O_WRONLY);
    if (saved >= 0 && devnull >= 0) dup2(devnull, 2);
    Pa_Initialize();
    if (saved >= 0) { dup2(saved, 2); ::close(saved); }
    if (devnull >= 0) ::close(devnull);
}

const bool RT_OFF = [] { const char* e = std::getenv("XUPEDAL_RT"); return e && std::string(e) == "0"; }();

// real-time priority for the calling thread (the audio callback or the timer).
// Returns 0 = off (XUPEDAL_RT=0), 1 = SCHED_FIFO, else 100 + the error number
// (no strings: this runs in the audio thread)
int set_realtime() {
    if (RT_OFF) return 0;
    sched_param sp{};
    sp.sched_priority = RT_PRIO;
    const int r = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    return r == 0 ? 1 : 100 + r;
}
std::string rt_text(int code) {
    if (code < 0) return "";
    if (code == 0) return "off";
    if (code == 1) return "fifo " + std::to_string(RT_PRIO);
    return std::string("normal (") + std::strerror(code - 100) + ")";
}

// ------------------------------------------------------------------ engine
class Engine {
public:
    std::function<void(const json&)> emit;
    std::atomic<bool> quit{false};

    bool init() {
        if (!taps_.create("xupedal-taps", 4, RING_N) || !listen_.create("xupedal-listen", 1, LISTEN_N)
            || !rec_.create("xupedal-rec", 1, REC_MAX_S * RATE)) {
            say("engine: can't create the shared-memory rings in /dev/shm");
            return false;
        }
        ring_in_ = taps_.ch(0); ring_out_ = taps_.ch(1); tap_in_ = taps_.ch(2); tap_out_ = taps_.ch(3);
        listen_ring_ = listen_.ch(0);
        rec_buf_ = rec_.ch(0);
        chain_owner_ = std::make_unique<Chain>();
        chain_.store(chain_owner_.get());
        source_owner_ = std::make_unique<Source>();
        source_.store(source_owner_.get());
        tuner_ = std::make_unique<Tuner>(RATE);          // (its FFT plans are made here, once)
        tune_buf_.resize(Tuner::SPAN);
        t_start_ = now_s();
        return true;
    }

    void start() {
        if (!pick_card(list_cards()).usable())
            say("No audio interface: running without sound, looking for one every %.0f s", RETRY_S);
        manager_ = std::thread([this] { audio_manager(); });
        status_thread_ = std::thread([this] { status_loop(); });
        emit(json{{"type", "hello"}, {"protocol", PROTOCOL}, {"rate", RATE}, {"block", BLOCK}, {"pid", getpid()},
                  {"impl", "cpp"},
                  {"shm", {{"taps", "xupedal-taps"}, {"listen", "xupedal-listen"}, {"rec", "xupedal-rec"}}}});
    }

    void stop() {
        quit = true;
        wake();
        if (manager_.joinable()) manager_.join();
        if (status_thread_.joinable()) status_thread_.join();
        taps_.unlink(); listen_.unlink(); rec_.unlink();
        say("Engine session: %.0f s, %llu blocks, dropouts %llu, worst callback %.2f ms, "
            "%llu blocks over the %.2f ms budget, stream reopened %llux after dropout storms",
            now_s() - t_start_, (unsigned long long)blocks_.load(), (unsigned long long)dropouts_.load(),
            worst_ns_.load() / 1e6, (unsigned long long)over_.load(), BUDGET * 1000,
            (unsigned long long)reopens_.load());
    }

    // ------------------------------------------------------ the audio path
    static int pa_callback(const void* in, void* out, unsigned long frames, const PaStreamCallbackTimeInfo*,
                           PaStreamCallbackFlags flags, void* user) {
        auto* e = static_cast<Engine*>(user);
        if (flags & (paInputOverflow | paOutputUnderflow)) e->dropouts_.fetch_add(1, std::memory_order_relaxed);
        e->ensure_rt();
        e->run_block(static_cast<const float*>(in), static_cast<float*>(out), static_cast<int>(frames));
        return paContinue;
    }

    void run_block(const float* in, float* out, int frames) {
        const uint64_t t0 = now_ns();
        if (frames > MAX_BLOCK) frames = MAX_BLOCK;
        double xin[MAX_BLOCK], x[MAX_BLOCK];
        Source* s = source_.load(std::memory_order_acquire);
        if (s->data && frames == BLOCK) {                // a riff instead of the guitar
            size_t p = s->pos.load(std::memory_order_relaxed);
            const bool loop = s->loop.load(std::memory_order_relaxed);
            if (p >= s->frames && loop) p = 0;
            if (!s->playing.load(std::memory_order_relaxed) || p >= s->frames) {
                std::fill(xin, xin + frames, 0.0);       // paused, or played once (loop off): silence, tails ring out
                if (p >= s->frames) s->playing.store(false, std::memory_order_relaxed);
            } else {
                for (int k = 0; k < frames; ++k) xin[k] = s->data[p + k];
                p += BLOCK;
                if (p >= s->frames && loop) p = 0;
                s->pos.store(p, std::memory_order_relaxed);
            }
        } else {
            const int n_in = in_n_.load(std::memory_order_relaxed), ci = in_idx_.load(std::memory_order_relaxed);
            for (int k = 0; k < frames; ++k) xin[k] = in ? in[n_in * k + ci] : 0.0;   // the guitar's input
            if (rec_on_.load(std::memory_order_acquire)) {                        // recording the dry guitar
                const size_t r = rec_pos_.load(std::memory_order_relaxed);
                if (r + frames <= size_t(REC_MAX_S) * RATE) {
                    float pk = rec_peak_.load(std::memory_order_relaxed);
                    for (int k = 0; k < frames; ++k) {
                        rec_buf_[r + k] = static_cast<float>(xin[k]);
                        pk = std::max(pk, std::abs(static_cast<float>(xin[k])));
                    }
                    rec_pos_.store(r + frames, std::memory_order_relaxed);
                    rec_.set_write(r + frames);
                    rec_peak_.store(pk, std::memory_order_relaxed);
                } else {
                    rec_on_.store(false, std::memory_order_relaxed);             // full: the status thread finishes it
                }
            }
        }
        const Chain* c = chain_.load(std::memory_order_acquire);
        const size_t i = pos_;
        for (int k = 0; k < frames; ++k) ring_in_[i + k] = static_cast<float>(xin[k]);
        if (c->complete) {
            std::copy(xin, xin + frames, x);
            for (size_t n = 0; n < c->fx.size(); ++n) {
                Effect* fx = c->fx[n];
                if (int(n) == c->tap) for (int k = 0; k < frames; ++k) tap_in_[i + k] = static_cast<float>(x[k]);
                if (!fx->bypass.load(std::memory_order_relaxed)) fx->run(x, frames);
                if (int(n) == c->tap) for (int k = 0; k < frames; ++k) tap_out_[i + k] = static_cast<float>(x[k]);
            }
        } else {
            std::fill(x, x + frames, 0.0);                // no cable path: silence
        }
        for (int k = 0; k < frames; ++k) ring_out_[i + k] = static_cast<float>(x[k]);
        // Hear dry: crossfade to the dry input at the board's loudness
        double din = 0, dout = 0;
        for (int k = 0; k < frames; ++k) { din += xin[k] * xin[k]; dout += x[k] * x[k]; }
        constexpr double AB_K = double(BLOCK) / RATE / 3.0, AB_STEP = 1.0 / 8;
        ein_ += (din - ein_) * AB_K;
        eout_ += (dout - eout_) * AB_K;
        const double m0 = ab_mix_;
        const double m1 = ab_dry_.load(std::memory_order_relaxed) ? std::min(1.0, m0 + AB_STEP) : std::max(0.0, m0 - AB_STEP);
        ab_mix_ = m1;
        double* y = x;
        if (!(m0 == 0.0 && m1 == 0.0)) {
            const double g = ein_ > 1e-12 ? std::sqrt(eout_ / ein_) : 1.0;
            const double gd = std::min(1000.0, std::max(0.001, g));
            for (int k = 0; k < frames; ++k) {
                const double dry = xin[k] * gd;
                y[k] = (m0 == 1.0 && m1 == 1.0) ? dry : x[k] + (dry - x[k]) * (m0 + (m1 - m0) * (double(k) / BLOCK));
            }
        }
        // preset swap: fade out / in over 20 ms
        const double g0 = fade_g_.load(std::memory_order_relaxed), tg = fade_target_.load(std::memory_order_relaxed);
        if (g0 != 1.0 || tg != 1.0) {
            constexpr double FADE_STEP = BLOCK / (0.020 * RATE);
            const double g1 = tg > g0 ? std::min(tg, g0 + FADE_STEP) : std::max(tg, g0 - FADE_STEP);
            fade_g_.store(g1, std::memory_order_relaxed);
            for (int k = 0; k < frames; ++k) y[k] *= g0 + (g1 - g0) * (double(k) / BLOCK);
        }
        // tuner on: output muted, like a stage tuner (a 10 ms ramp, no click)
        const double tg0 = tune_g_, tg1 = tuner_on_.load(std::memory_order_relaxed)
            ? std::max(0.0, tg0 - BLOCK / (0.010 * RATE)) : std::min(1.0, tg0 + BLOCK / (0.010 * RATE));
        tune_g_ = tg1;
        if (tg0 != 1.0 || tg1 != 1.0)
            for (int k = 0; k < frames; ++k) y[k] *= tg0 + (tg1 - tg0) * (double(k) / BLOCK);
        if (out) {
            const int n_out = out_n_.load(std::memory_order_relaxed);
            if (dest_.load(std::memory_order_relaxed) == 1) std::fill(out, out + n_out * frames, 0.0f);   // browser only
            else for (int k = 0; k < frames; ++k)
                for (int c = 0; c < n_out; ++c) out[n_out * k + c] = static_cast<float>(y[k]);
        }
        const size_t j = lnum_ % LISTEN_N;
        for (int k = 0; k < frames; ++k) listen_ring_[j + k] = static_cast<float>(y[k]);
        lnum_ += frames;
        listen_.set_write(lnum_);
        pos_ = (i + frames) % RING_N;
        pos_pub_.store(pos_, std::memory_order_relaxed);
        total_ += frames;
        taps_.set_write(total_);
        const uint64_t dt = now_ns() - t0;
        cb_sum_ns_.fetch_add(dt, std::memory_order_relaxed);
        cb_n_.fetch_add(1, std::memory_order_relaxed);
        atomic_max(cb_max_ns_, dt);
        atomic_max(worst_ns_, dt);
        if (dt > uint64_t(BUDGET * 1e9)) over_.fetch_add(1, std::memory_order_relaxed);
        blocks_.fetch_add(1, std::memory_order_release);
    }

    // --------------------------------------------------- control messages
    void handle(const json& m) {
        const std::string t = m.value("type", "");
        if (t == "board") set_board(m);
        else if (t == "set") {
            if (Effect* fx = find_fx(m.value("id", ""))) fx->set(fx->index(m.value("key", "")), m.value("value", 0.0));
        } else if (t == "bypass") {
            if (Effect* fx = find_fx(m.value("id", ""))) fx->bypass.store(m.value("on", false));
        } else if (t == "cab") {
            if (Effect* fx = find_fx(m.value("id", ""))) {
                std::string why;
                KernelPtr old;
                if (!ircab_select(*fx, m.value("ir_file", ""), why, old)) note("IR not found: " + m.value("ir_file", ""));
                else quiesce();                           // then `old` is freed here
            }
        } else if (t == "nam") {
            if (Effect* fx = find_fx(m.value("id", ""))) {
                std::string why;                         // a crossfade when the pedal is playing
                if (!nam_select(*fx, m.value("nam_file", ""), m.value("lite", false), why, running()))
                    note("Capture not loaded: " + why);
            }
        } else if (t == "scope") {
            std::lock_guard<std::mutex> g(state_mutex_);
            scope_id_ = m.contains("id") && m["id"].is_string() ? m["id"].get<std::string>() : "";
            publish_chain();
        } else if (t == "source") set_source(m);
        else if (t == "restart") {
            std::lock_guard<std::mutex> g(state_mutex_);
            const Source* s = source_owner_.get();
            replace_source(clone_source(*s, s->loop.load()));
        } else if (t == "play") {                        // play / pause; play at the end starts again from 0
            std::lock_guard<std::mutex> g(state_mutex_);
            const Source* s = source_owner_.get();
            const bool on = m.value("on", true);
            if (on && s->data && s->pos.load() >= s->frames) replace_source(clone_source(*s, s->loop.load()));
            else source_owner_->playing.store(on);
        } else if (t == "stop") {                        // pause and back to the start
            std::lock_guard<std::mutex> g(state_mutex_);
            const Source* s = source_owner_.get();
            if (s->data) replace_source(clone_source(*s, s->loop.load(), 0, false));
        } else if (t == "seek") {                        // jump to `t` seconds, playing or paused as before
            std::lock_guard<std::mutex> g(state_mutex_);
            const Source* s = source_owner_.get();
            if (s->data && s->frames >= BLOCK) {
                const double sec = std::max(0.0, m.value("t", 0.0));
                const size_t p = std::min(static_cast<size_t>(sec * RATE) / BLOCK * BLOCK, s->frames - BLOCK);
                const bool ended = s->pos.load() >= s->frames;
                replace_source(clone_source(*s, s->loop.load(), p, s->playing.load() && !ended));
            }
        } else if (t == "loop") {
            want_loop_ = m.value("on", true);
            source_owner_->loop.store(want_loop_);
        } else if (t == "ab") ab_dry_.store(m.value("dry", false));
        else if (t == "tuner") tuner_on_.store(m.value("on", false));
        else if (t == "dest") {
            const std::string to = m.value("to", "");
            if (to == "phones") dest_ = 0; else if (to == "browser") dest_ = 1; else if (to == "both") dest_ = 2;
        } else if (t == "audio_device") set_device(m);
        else if (t == "rec_start") rec_start();
        else if (t == "rec_stop") finish_recording();
        else if (t == "take_saved") {
            std::lock_guard<std::mutex> g(state_mutex_);
            if (source_owner_->sid == "rec:take") source_owner_->sid = m.value("id", "rec:take");
            take_n_ = 0;
        } else if (t == "take_discard") {
            std::lock_guard<std::mutex> g(state_mutex_);
            take_n_ = 0;
            if (source_owner_->sid == "rec:take") replace_source(std::make_unique<Source>());
            wake();
        } else if (t == "quit") quit = true;
        else if (t == "library") reply(m, library_reply());
        else if (t == "ir_catalog") reply(m, catalog_reply());
        else if (t == "theory") reply(m, theory_reply(m));
        else if (t == "cab_view") reply(m, cab_view_reply(m));
        else if (t == "nam_catalog") reply(m, nam_catalog_reply());
        else if (t == "nam_rescan") {                    // a user pedal was added, changed or deleted
            nam_rescan();                                // (the running chain keeps its loaded captures)
            reply(m, json{{"pedals", nam_user_infos().size()}});
        }
    }

private:
    // rings and the audio thread's own state
    Ring taps_, listen_, rec_;
    float *ring_in_ = nullptr, *ring_out_ = nullptr, *tap_in_ = nullptr, *tap_out_ = nullptr;
    float *listen_ring_ = nullptr, *rec_buf_ = nullptr;
    std::atomic<Chain*> chain_{nullptr};
    std::atomic<Source*> source_{nullptr};
    size_t pos_ = 0;
    std::atomic<size_t> pos_pub_{0};
    uint64_t total_ = 0, lnum_ = 0;
    double ab_mix_ = 0, ein_ = 0, eout_ = 0;
    std::atomic<bool> ab_dry_{false};
    std::atomic<bool> tuner_on_{false};
    double tune_g_ = 1.0;                                // audio thread only: the tuner's mute ramp
    std::unique_ptr<Tuner> tuner_;                       // status thread only
    std::vector<float> tune_buf_;
    std::atomic<double> fade_g_{1.0}, fade_target_{1.0};
    std::atomic<int> dest_{0};
    std::atomic<bool> rec_on_{false};
    std::atomic<size_t> rec_pos_{0};
    std::atomic<float> rec_peak_{0};
    // stats
    std::atomic<uint64_t> dropouts_{0}, blocks_{0}, over_{0}, reopens_{0};
    std::atomic<uint64_t> cb_sum_ns_{0}, cb_n_{0}, cb_max_ns_{0}, worst_ns_{0};
    std::atomic<int> rt_code_{-1};                       // -1: not set yet (see set_realtime)
    // control-owned state (status thread reads it under state_mutex_)
    std::mutex state_mutex_;
    std::map<std::string, EffectPtr> fx_;
    std::vector<std::string> ids_;
    bool complete_ = false;
    std::string scope_id_;
    std::unique_ptr<Chain> chain_owner_;
    std::unique_ptr<Source> source_owner_;
    bool want_loop_ = true;
    std::atomic<size_t> take_n_{0};
    std::mutex rec_mutex_;
    bool rec_armed_ = false;
    // interface: the chosen device (control thread writes, manager reads, under dev_mutex_)
    std::mutex dev_mutex_;
    std::string want_dev_;                               // "" = automatic: the first usable one
    std::map<std::string, int> want_in_;                 // device id -> chosen input (0-based)
    std::string open_dev_, open_name_, audio_note_;      // the open device; why none is
    std::mutex cards_mutex_;
    std::vector<Card> cards_;                            // the last list sent (under cards_mutex_)
    bool reopen_ = false;
    std::atomic<int> in_n_{2}, in_idx_{1}, out_n_{2};    // the open stream's layout (audio thread reads)
    std::atomic<bool> live_{false};
    std::atomic<bool> timer_running_{false};
    std::atomic<double> lat_in_{0}, lat_out_{0};
    std::mutex wake_mutex_;
    std::condition_variable wake_cv_;
    bool woken_ = false;
    std::thread manager_, status_thread_, timer_;
    double t_start_ = 0;
    uint64_t last_drop_ = 0;

    static void atomic_max(std::atomic<uint64_t>& a, uint64_t v) {
        uint64_t cur = a.load(std::memory_order_relaxed);
        while (v > cur && !a.compare_exchange_weak(cur, v, std::memory_order_relaxed)) {}
    }
    void ensure_rt() {
        if (rt_code_.load(std::memory_order_relaxed) >= 0) return;
        rt_code_.store(set_realtime());                  // one syscall, once per audio thread
    }
    void wake() {
        { std::lock_guard<std::mutex> g(wake_mutex_); woken_ = true; }
        wake_cv_.notify_all();
    }
    void wait_wake(double secs) {
        std::unique_lock<std::mutex> g(wake_mutex_);
        wake_cv_.wait_for(g, std::chrono::duration<double>(secs), [this] { return woken_ || quit.load(); });
        woken_ = false;
    }
    bool running() const { return live_.load() || timer_running_.load(); }
    // after swapping a pointer: let the audio thread finish two more blocks, so it
    // can't still be using what's about to be freed (no wait if nothing runs)
    void quiesce() {
        if (!running()) return;
        const uint64_t b = blocks_.load(std::memory_order_acquire);
        const double t0 = now_s();
        while (blocks_.load(std::memory_order_acquire) < b + 2 && now_s() - t0 < 0.1)
            std::this_thread::sleep_for(std::chrono::microseconds(300));
    }
    void note(const std::string& text) { emit(json{{"type", "note"}, {"text", text}}); }
    void reply(const json& req, json r) {
        json out{{"type", "reply"}, {"req", req.value("req", 0)}};
        for (auto& [k, v] : r.items()) out[k] = v;
        emit(out);
    }
    Effect* find_fx(const std::string& id) {
        auto it = fx_.find(id);
        return it == fx_.end() ? nullptr : it->second.get();
    }

    // a new Chain from fx_/ids_/scope (caller holds state_mutex_), swapped in
    void publish_chain() {
        auto c = std::make_unique<Chain>();
        for (const auto& id : ids_) c->fx.push_back(fx_.at(id).get());
        c->complete = complete_;
        if (complete_) {
            auto it = std::find(ids_.begin(), ids_.end(), scope_id_);
            if (it != ids_.end()) c->tap = int(it - ids_.begin());
        }
        const bool untap = c->tap < 0;
        chain_.store(c.get(), std::memory_order_release);
        quiesce();
        chain_owner_ = std::move(c);                     // the old chain is freed here
        if (untap) {
            std::fill(tap_in_, tap_in_ + RING_N, 0.0f);
            std::fill(tap_out_, tap_out_ + RING_N, 0.0f);
        }
    }

    EffectPtr build(const json& p) {
        const std::string type = p.value("type", "");
        EffectPtr fx = blank_effect(type);
        if (!fx) return nullptr;
        if (p.contains("values") && p["values"].is_object())
            for (auto& [k, v] : p["values"].items())
                if (v.is_number()) fx->set(fx->index(k), v.get<double>());
        fx->bypass.store(p.value("bypass", false));
        if (type == "IRCab") {
            std::string why;
            KernelPtr old;
            if (!ircab_select(*fx, p.value("ir_file", std::string(DEFAULT_IR)), why, old))
                ircab_select(*fx, DEFAULT_IR, why, old);
        }
        if (is_nam(type)) {                              // the capture (or the pedal's default)
            std::string why;                             // not in the chain yet: at once
            const std::string want = p.value("nam_file", nam_default(type));
            const bool lite = p.value("nam_lite", false);
            if (!nam_select(*fx, want, lite, why, false)) {
                note("Capture not loaded: " + why);
                if (want != nam_default(type)) nam_select(*fx, nam_default(type), lite, why, false);
            }
        }
        return fx;
    }

    // a new chain: pedals on the cable path, in order. Same id + type (+ IR) are
    // kept with their memory; a preset load (fade) builds everything new and
    // fades out, swaps, fades in.
    void set_board(const json& m) {
        const bool fade = m.value("fade", false);
        std::map<std::string, EffectPtr> next;
        std::vector<std::string> ids;
        for (const auto& p : m.value("chain", json::array())) {
            const std::string id = p.value("id", ""), type = p.value("type", "");
            auto it = fx_.find(id);
            Effect* old = (!fade && it != fx_.end()) ? it->second.get() : nullptr;
            const char* fkey = type == "IRCab" ? "ir_file" : "nam_file";
            const bool same_lite = !is_nam(type) || !old || nam_lite(*old) == p.value("nam_lite", nam_lite(*old));
            if (old && old->info.type == type && fx_file(*old) == p.value(fkey, fx_file(*old)) && same_lite) {
                if (p.contains("values"))
                    for (auto& [k, v] : p["values"].items())
                        if (v.is_number()) old->set(old->index(k), v.get<double>());
                old->bypass.store(p.value("bypass", false));
                next[id] = std::move(it->second);
            } else {
                EffectPtr fx = build(p);
                if (!fx) { note("Engine can't build '" + type + "'"); continue; }
                next[id] = std::move(fx);
            }
            ids.push_back(id);
        }
        if (fade && running()) {
            fade_target_.store(0.0);
            const double t0 = now_s();
            while (fade_g_.load() > 0.0 && now_s() - t0 < 0.3) std::this_thread::sleep_for(std::chrono::milliseconds(3));
        }
        std::map<std::string, EffectPtr> retired;
        {
            std::lock_guard<std::mutex> g(state_mutex_);
            retired.swap(fx_);                           // what's left of the old map (not reused)
            fx_ = std::move(next);
            ids_ = std::move(ids);
            complete_ = m.value("complete", false);
            publish_chain();                             // swaps and waits two blocks
        }
        fade_target_.store(1.0);
        // `retired` (pedals no longer on the board) is freed here, after the swap
    }

    std::unique_ptr<Source> clone_source(const Source& s, bool loop, size_t pos = 0, bool playing = true) {
        auto n = std::make_unique<Source>();
        n->sid = s.sid; n->data = s.data; n->frames = s.frames; n->keep = s.keep;
        n->loop.store(loop);
        n->pos.store(pos);
        n->playing.store(playing);
        return n;
    }
    // caller holds state_mutex_
    void replace_source(std::unique_ptr<Source> s) {
        source_.store(s.get(), std::memory_order_release);
        quiesce();
        source_owner_ = std::move(s);
        wake();                                          // the manager starts/stops the timer
    }

    void set_source(const json& m) {
        finish_recording();                              // changing the source ends a recording
        const std::string sid = m.value("id", "guitar");
        const bool loop = m.value("loop", want_loop_);
        want_loop_ = loop;
        auto s = std::make_unique<Source>();
        s->sid = sid;
        s->loop.store(loop);
        if (sid == "rec:take") {
            if (!take_n_) return;
            s->data = rec_buf_;
            s->frames = take_n_;
        } else if (sid != "guitar") {
            const std::string name = m.value("shm", "");
            if (name.rfind(SRC_PREFIX, 0) != 0 || name.find('/') != std::string::npos) { note("Engine can't read the riff (" + name + ")"); return; }
            const std::string path = "/dev/shm/" + name;
            const int fd = ::open(path.c_str(), O_RDONLY);
            if (fd < 0) { note("Engine can't read the riff (" + name + ")"); return; }
            struct stat st{};
            fstat(fd, &st);
            auto mp = std::make_shared<Mapping>();
            mp->len = static_cast<size_t>(st.st_size);
            mp->p = mp->len ? mmap(nullptr, mp->len, PROT_READ, MAP_SHARED, fd, 0) : nullptr;
            ::close(fd);
            ::unlink(path.c_str());                      // the engine owns it now
            if (mp->p == MAP_FAILED || !mp->p) { mp->p = nullptr; note("Engine can't read the riff (" + name + ")"); return; }
            s->data = static_cast<const float*>(mp->p);
            s->frames = std::min<size_t>(m.value("frames", size_t(0)), mp->len / 4) / BLOCK * BLOCK;
            s->keep = mp;
        }
        std::lock_guard<std::mutex> g(state_mutex_);
        replace_source(std::move(s));
    }

    void rec_start() {
        std::lock_guard<std::mutex> r(rec_mutex_);
        bool guitar;
        { std::lock_guard<std::mutex> g(state_mutex_); guitar = source_owner_->data == nullptr; }
        if (!live_.load() || !guitar || rec_armed_) {
            note("Recording needs an audio interface and the live guitar as the source.");
            return;
        }
        take_n_ = 0;
        rec_.set_write(0);
        rec_pos_.store(0);
        rec_peak_.store(0);
        rec_armed_ = true;
        rec_on_.store(true, std::memory_order_release);  // last: the callback starts copying now
    }

    // rec_stop, a source change (control thread), 30 s full or the Scarlett gone
    // (status thread): the lock makes sure it's finished once
    void finish_recording() {
        std::lock_guard<std::mutex> r(rec_mutex_);
        if (!rec_armed_) return;
        rec_on_.store(false);
        std::this_thread::sleep_for(std::chrono::milliseconds(5));   // a block being written finishes
        const size_t n = rec_pos_.load() / BLOCK * BLOCK;
        rec_armed_ = false;
        if (n < size_t(RATE / 2)) {
            emit(json{{"type", "rec_done"}, {"frames", 0}, {"why", "too short (under 0.5 s): not kept"}});
            return;
        }
        const int nf = int(RATE * 0.003);                // 3 ms fades: no click
        for (int i = 0; i < nf; ++i) {
            const float f = float(double(i) / (nf - 1));
            rec_buf_[i] *= f;
            rec_buf_[n - 1 - i] *= f;
        }
        take_n_ = n;
        rec_.set_write(n);
        auto s = std::make_unique<Source>();
        s->sid = "rec:take"; s->data = rec_buf_; s->frames = n; s->loop.store(true);
        {
            std::lock_guard<std::mutex> g(state_mutex_);
            replace_source(std::move(s));
        }
        emit(json{{"type", "rec_done"}, {"frames", n}});
    }

    // ------------------------------------------------------------- replies
    json library_reply() {
        json effects = json::array();
        for (const EffectInfo* e : library()) {
            json params = json::object();
            for (const Param& p : e->params) {
                json d{{"default", p.def}, {"min", p.min}, {"max", p.max}, {"unit", p.unit}};
                if (!p.label.empty()) d["label"] = p.label;
                params[p.key] = d;
            }
            // which theory curves it has: ask a throw-away instance
            if (is_nam(e->type) && nam_default(e->type).empty()) continue;   // no capture files in nam/: not offered
            EffectPtr probe = blank_effect(e->type);
            std::vector<double> f{1000.0}, x{0.0}, out;
            const bool resp = probe && probe->response_db(f, out), tr = probe && probe->transfer(x, out);
            json bands = json::array();
            for (const auto& [k, hz] : e->eq_bands) bands.push_back(json::array({k, hz}));
            effects.push_back(json{{"type", e->type}, {"name", e->name}, {"kind", e->kind}, {"origin", e->origin},
                                   {"source", e->source}, {"description", e->description}, {"learn", e->learn},
                                   {"params", params}, {"transfer_in", e->transfer_in},
                                   {"transfer_label", e->transfer_label},
                                   {"eq_bands", e->eq_bands.empty() ? json(nullptr) : bands},
                                   {"curves", {{"resp", resp}, {"transfer", tr}}}});
            if (!e->short_name.empty()) effects.back()["short_name"] = e->short_name;
        }
        return json{{"effects", effects}};
    }

    json catalog_reply() {
        json entries = json::array();
        for (const IrEntry& e : ir_catalog())
            entries.push_back(json{{"mic", e.mic}, {"ts", e.ts}, {"dist", e.dist},
                                   {"pos", e.pos.empty() ? json(nullptr) : json(e.pos)}, {"pres", e.pres}, {"path", e.path}});
        return json{{"entries", entries}};
    }

    json nam_catalog_reply() {
        json entries = json::array();
        for (const NamEntry& e : nam_catalog()) {
            entries.push_back(json{{"path", e.path}, {"pedal", e.pedal}, {"name", e.name}, {"gear", e.gear},
                                   {"by", e.by}, {"gear_type", e.gear_type}, {"setting", e.setting}, {"detail", e.detail}, {"arch", e.arch}, {"lite", e.has_lite()},
                                   {"loudness", e.has_loudness ? json(rnd(e.loudness, 2)) : json(nullptr)},
                                   {"gain_db", rnd(e.gain_db, 2)}});
            if (!e.knobs.empty()) {                      // a stepped pedal (RAT): the knobs it was captured at
                json k = json::object();
                for (const auto& [key, v] : e.knobs) k[key] = v;
                entries.back()["knobs"] = k;
            }
        }
        json def = json::object();
        for (const std::string& t : nam_pedals()) def[t] = nam_default(t);
        return json{{"entries", entries}, {"default", def}};
    }

    json theory_reply(const json& m) {
        const std::string type = m.value("fx", "");
        EffectPtr fx = blank_effect(type);
        if (!fx) return json{{"error", "unknown effect " + type}};
        if (m.contains("values"))
            for (auto& [k, v] : m["values"].items())
                if (v.is_number()) fx->set(fx->index(k), v.get<double>());
        fx->prepare();
        json r{{"resp", nullptr}, {"transfer", nullptr}};
        std::vector<double> freqs = m.value("freqs", std::vector<double>{}), out;
        if (!freqs.empty() && fx->response_db(freqs, out)) r["resp"] = out;
        const int n = m.value("transfer_n", 129);
        const double tin = fx->info.transfer_in;
        std::vector<double> x(n);
        for (int i = 0; i < n; ++i) x[i] = (i == n - 1) ? tin : -tin + i * (2 * tin / (n - 1));
        if (n > 1 && fx->transfer(x, out))
            r["transfer"] = json{{"in", tin}, {"label", fx->info.transfer_label}, {"y", out}};
        return r;
    }

    json cab_view_reply(const json& m) {
        std::string why;
        const CabView v = cab_view(m.value("ir_file", ""), RATE, why);
        if (!v.ok) return json{{"error", why}};
        auto round_all = [](const std::vector<double>& a, int d) {
            json o = json::array();
            for (double x : a) o.push_back(rnd(x, d));
            return o;
        };
        return json{{"file", v.entry.path},
                    {"sel", {{"mic", v.entry.mic}, {"ts", v.entry.ts}, {"dist", v.entry.dist},
                             {"pos", v.entry.pos.empty() ? json(nullptr) : json(v.entry.pos)}, {"pres", v.entry.pres}}},
                    {"taps", v.taps}, {"ms", rnd(v.ms, 1)}, {"ms999", rnd(v.ms999, 1)}, {"macs", v.macs},
                    {"resp_f", round_all(v.resp_f, 1)}, {"resp_db", round_all(v.resp_db, 2)},
                    {"ir10", round_all(v.ir10, 4)}};
    }

    // --------------------------------------------------------- status loop
    json status() {
        const uint64_t n = std::max<uint64_t>(cb_n_.exchange(0), 1);
        const double load = cb_sum_ns_.exchange(0) / 1e9 / n / BUDGET * 100;
        const double cb_max = cb_max_ns_.exchange(0) / 1e6;
        const int recent = RATE / STATUS_HZ;
        const size_t p = pos_pub_.load(std::memory_order_relaxed);
        auto peak = [&](const float* r) {
            float m = 0;
            for (int k = 0; k < recent; ++k) m = std::max(m, std::abs(r[(p + RING_N - recent + k) % RING_N]));
            return m;
        };
        auto db = [](float a) { return rnd(20 * std::log10(std::max(double(a), 1e-6)), 1); };
        json st{{"type", "status"}, {"audio", live_.load() ? "live" : "none"}};
        st["latency"] = live_.load() ? json::array({rnd(lat_in_ * 1000, 1), rnd(lat_out_ * 1000, 1)}) : json(nullptr);
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            st["device"] = live_.load() ? json(open_dev_) : json(nullptr);
            st["device_name"] = live_.load() ? json(open_name_) : json(nullptr);
            st["want_device"] = want_dev_;
            st["input"] = in_idx_.load();
            st["inputs"] = live_.load() ? in_n_.load() : 0;
            st["outputs"] = live_.load() ? out_n_.load() : 0;
            st["audio_note"] = audio_note_;
        }
        st["rt"] = rt_text(rt_code_.load());
        st["load"] = rnd(load, 1);
        st["cb_max_ms"] = rnd(cb_max, 2);
        st["worst_ms"] = rnd(worst_ns_.load() / 1e6, 2);
        st["dropouts"] = dropouts_.load();
        st["blocks"] = blocks_.load();
        st["over"] = over_.load();
        st["reopens"] = reopens_.load();
        st["peak_in"] = db(peak(ring_in_));
        st["peak_out"] = db(peak(ring_out_));
        st["scope_peak"] = rnd(std::max(peak(tap_in_), peak(tap_out_)), 5);
        {
            std::lock_guard<std::mutex> g(state_mutex_);
            st["scope_id"] = chain_owner_->tap >= 0 ? json(scope_id_) : json(nullptr);
            const Source& s = *source_owner_;
            const size_t sn = s.data ? s.frames : 0;
            st["src"] = s.sid;
            st["loop"] = s.loop.load();
            st["playing"] = s.data != nullptr && s.playing.load();
            st["src_pos"] = rnd(double(std::min(s.pos.load(), sn)) / RATE, 2);
            st["src_len"] = rnd(double(sn) / RATE, 2);
        }
        st["ab"] = ab_dry_.load();
        st["tuner"] = tuner_status(p);
        const int d = dest_.load();
        st["dest"] = d == 1 ? "browser" : d == 2 ? "both" : "phones";
        bool armed;
        { std::lock_guard<std::mutex> r(rec_mutex_); armed = rec_armed_; }
        const size_t tn = take_n_.load();
        st["rec"] = json{{"on", rec_on_.load() || armed}, {"secs", rnd(double(rec_pos_.load()) / RATE, 2)},
                         {"max", REC_MAX_S}, {"peak", rnd(rec_peak_.load(), 4)},
                         {"take", tn ? json(rnd(double(tn) / RATE, 2)) : json(nullptr)}};
        return st;
    }

    // the tuner: pitch of the input (before the chain) over the latest 59 ms
    json tuner_status(size_t p) {
        if (!tuner_on_.load()) return json{{"on", false}};
        for (int k = 0; k < Tuner::SPAN; ++k) tune_buf_[k] = ring_in_[(p + RING_N - Tuner::SPAN + k) % RING_N];
        const TunerReading r = tuner_->estimate(tune_buf_.data());
        json t{{"on", true}, {"level_db", rnd(r.level_db, 1)}};
        if (r.pitch) {
            t["note"] = r.note; t["octave"] = r.octave; t["cents"] = rnd(r.cents, 1);
            t["hz"] = rnd(r.hz, 2); t["confidence"] = rnd(r.confidence, 2);
        } else {
            t["note"] = nullptr;
        }
        return t;
    }

    void status_loop() {
        double next = now_s(), cards_t = 0;
        while (!quit.load()) {
            if (now_s() - cards_t >= 1.0) { cards_t = now_s(); send_devices(false); }
            next += 1.0 / STATUS_HZ;
            const double d = next - now_s();
            if (d > 0) std::this_thread::sleep_for(std::chrono::duration<double>(d));
            const uint64_t dr = dropouts_.load();
            if (dr != last_drop_) { last_drop_ = dr; say("dropout! total %llu", (unsigned long long)dr); }
            bool finish;
            { std::lock_guard<std::mutex> r(rec_mutex_); finish = rec_armed_ && (!rec_on_.load() || !live_.load()); }
            if (finish) finish_recording();
            emit(status());
        }
    }

    // ---------------------------------------------------- audio devices
    // the device to open: the chosen one if it's there and usable; automatic:
    // the one already open if it's still there, else the first usable one
    Card pick_card(const std::vector<Card>& cards) {
        std::lock_guard<std::mutex> g(dev_mutex_);
        const std::string want = want_dev_.empty() && live_.load() ? open_dev_ : want_dev_;
        for (const Card& c : cards)
            if (c.usable() && (want.empty() || c.id == want)) return c;
        if (want_dev_.empty())
            for (const Card& c : cards) if (c.usable()) return c;
        return Card{};
    }
    void set_note(const std::string& text) { std::lock_guard<std::mutex> g(dev_mutex_); audio_note_ = text; }

    // audio_device: which device, and the guitar's input per device
    void set_device(const json& m) {
        bool reopen;
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            want_dev_ = m.contains("device") && m["device"].is_string() ? m["device"].get<std::string>() : "";
            want_in_.clear();
            if (m.contains("inputs") && m["inputs"].is_object())
                for (auto& [k, v] : m["inputs"].items())
                    if (v.is_number_integer() && v.get<int>() >= 0) want_in_[k] = v.get<int>();
            reopen = live_.load() && !want_dev_.empty() && want_dev_ != open_dev_;
            if (live_.load()) {                          // same device: switch the input at the next block
                auto it = want_in_.find(open_dev_);
                const int ci = it != want_in_.end() ? it->second : default_input(open_dev_);
                if (ci < in_n_.load()) in_idx_.store(ci);
            }
            reopen_ = reopen;
        }
        wake();
        send_devices(true);
    }

    // devices: every sound card, sent when the list changes (or asked)
    void send_devices(bool always) {
        std::lock_guard<std::mutex> g(cards_mutex_);
        const std::vector<Card> cards = list_cards();
        bool same = cards.size() == cards_.size();
        for (size_t i = 0; same && i < cards.size(); ++i)
            same = cards[i].id == cards_[i].id && cards[i].in == cards_[i].in && cards[i].out == cards_[i].out;
        if (same && !always) return;
        cards_ = cards;
        json list = json::array();
        for (const Card& c : cards)
            list.push_back(json{{"id", c.id}, {"name", c.name}, {"in", c.in}, {"out", c.out},
                                {"default_input", default_input(c.id)}});
        emit(json{{"type", "devices"}, {"devices", list}});
        if (!same) wake();                               // a device came or went: the manager looks now
    }

    // ---------------------------------------------------- interface manager
    PaStream* open_stream(std::string& err) {
        Pa_Terminate();                                  // PortAudio lists devices only when it starts:
        pa_init_quietly();                               // restart it so it sees a Scarlett plugged in later
        const Card card = pick_card(list_cards());
        if (!card.usable()) { err = "no usable device"; return nullptr; }
        const std::string hw = "(hw:" + std::to_string(card.index) + ",0)";
        int dev = -1;
        for (int i = 0; i < Pa_GetDeviceCount(); ++i) {
            const PaDeviceInfo* di = Pa_GetDeviceInfo(i);
            if (di && std::string(di->name).find(hw) != std::string::npos && di->maxInputChannels > 0
                && di->maxOutputChannels > 0) { dev = i; break; }
        }
        if (dev < 0) { err = card.name + " is not in PortAudio's device list"; return nullptr; }
        const PaDeviceInfo* di = Pa_GetDeviceInfo(dev);
        const int n_in = std::min(di->maxInputChannels, 64), n_out = std::min(di->maxOutputChannels, 2);
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            auto it = want_in_.find(card.id);
            const int ci = it != want_in_.end() && it->second < n_in ? it->second : std::min(default_input(card.id), n_in - 1);
            in_n_ = n_in; in_idx_ = ci; out_n_ = n_out;
            open_dev_ = card.id; open_name_ = card.name;
        }
        PaStreamParameters in{dev, n_in, paFloat32, di->defaultLowInputLatency, nullptr};
        PaStreamParameters out{dev, n_out, paFloat32, di->defaultLowOutputLatency, nullptr};
        PaStream* st = nullptr;
        say("audio: opening %s (%d in, %d out; guitar on input %d)", card.name.c_str(), n_in, n_out, in_idx_.load() + 1);
        PaError e = Pa_OpenStream(&st, &in, &out, RATE, BLOCK, paNoFlag, &Engine::pa_callback, this);
        if (e != paNoError) { err = Pa_GetErrorText(e); return nullptr; }
        rt_code_.store(-1);                              // the new callback thread sets its priority
        e = Pa_StartStream(st);
        if (e != paNoError) { err = Pa_GetErrorText(e); Pa_CloseStream(st); return nullptr; }
        const PaStreamInfo* si = Pa_GetStreamInfo(st);
        lat_in_ = si ? si->inputLatency : 0;
        lat_out_ = si ? si->outputLatency : 0;
        return st;
    }

    // close in a helper thread: on an unplugged device PortAudio may hang
    static void close_stream(PaStream* st) {
        auto done = std::make_shared<std::promise<void>>();
        auto fut = done->get_future();
        std::thread([st, done] { Pa_AbortStream(st); Pa_CloseStream(st); done->set_value(); }).detach();
        if (fut.wait_for(std::chrono::seconds(2)) != std::future_status::ready)
            say("audio: closing the old stream hangs; leaving it behind");
    }

    void timer_start() {
        if (timer_running_) return;
        timer_running_ = true;
        timer_ = std::thread([this] {
            rt_code_.store(-1);
            ensure_rt();
            timespec next;
            clock_gettime(CLOCK_MONOTONIC, &next);
            const long step = long(BUDGET * 1e9);
            while (timer_running_) {
                run_block(nullptr, nullptr, BLOCK);
                next.tv_nsec += step;
                while (next.tv_nsec >= 1000000000L) { next.tv_nsec -= 1000000000L; next.tv_sec++; }
                timespec nowt;
                clock_gettime(CLOCK_MONOTONIC, &nowt);
                const double behind = (nowt.tv_sec - next.tv_sec) + (nowt.tv_nsec - next.tv_nsec) / 1e9;
                if (behind > 0.1) next = nowt;          // far behind: don't race to catch up
                else clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, nullptr);
            }
        });
    }
    void timer_stop() {
        if (!timer_running_) return;
        timer_running_ = false;
        if (timer_.joinable()) timer_.join();
    }
    void clear_rings() {
        for (float* r : {ring_in_, ring_out_, tap_in_, tap_out_}) std::fill(r, r + RING_N, 0.0f);
    }
    bool riff_playing() {
        std::lock_guard<std::mutex> g(state_mutex_);
        return source_owner_->data != nullptr;
    }

    void audio_manager() {
        pa_init_quietly();
        PaStream* st = nullptr;
        std::string last_err;
        uint64_t seen = 0, d_prev = 0, opened_at = 0;
        double seen_t = 0, d_t = 0, storm_since = -1;
        bool silent_before = false;                      // the last open gave no audio at all
        while (!quit.load()) {
            if (!st) {
                { std::lock_guard<std::mutex> g(dev_mutex_); reopen_ = false; }
                if (pick_card(list_cards()).usable()) {
                    timer_stop();
                    std::string err;
                    st = open_stream(err);
                    if (!st && err != last_err) {
                        say("audio: device seen but not opened yet: %s", err.c_str()); last_err = err;
                        set_note("Can't open it: " + err);
                    }
                    if (st) {
                        last_err.clear();
                        live_ = true;
                        say("Audio running: %d Hz, block %d, latency in/out %.1f/%.1f ms", RATE, BLOCK, lat_in_.load() * 1000, lat_out_.load() * 1000);
                        seen = opened_at = blocks_.load(); seen_t = now_s();
                        d_prev = dropouts_.load(); d_t = seen_t; storm_since = -1;
                        continue;
                    }
                } else {
                    const std::vector<Card> cards = list_cards();
                    std::lock_guard<std::mutex> g(dev_mutex_);
                    audio_note_ = want_dev_.empty() ? "No audio device with both an input and an output"
                                                    : want_dev_ + " is not connected";
                    for (const Card& c : cards)
                        if (c.id == want_dev_)
                            audio_note_ = c.name + (c.in == 0 ? " has no input" : " has no output") + ": choose another device";
                }
                if (riff_playing()) timer_start();
                else if (timer_running_) { timer_stop(); clear_rings(); }
                wait_wake(RETRY_S);
            } else {
                wait_wake(0.5);
                const double now = now_s();
                if (blocks_.load() != seen) { seen = blocks_.load(); seen_t = now; }
                const bool stalled = now - seen_t > 1.0;
                if (now - d_t >= 0.25) {
                    const double rate = (dropouts_.load() - d_prev) / (now - d_t);
                    d_prev = dropouts_.load(); d_t = now;
                    storm_since = rate > STORM_RATE ? (storm_since < 0 ? now : storm_since) : -1;
                }
                if (storm_since >= 0 && now - storm_since >= STORM_S) {
                    reopens_++;
                    say("audio: dropout storm (over %.0f/s for %.0f s); reopening the stream (reopen #%llu)",
                        STORM_RATE, STORM_S, (unsigned long long)reopens_.load());
                    live_ = false;
                    close_stream(st);
                    st = nullptr;
                    continue;
                }
                bool switch_dev, present = false;
                {
                    std::lock_guard<std::mutex> g(dev_mutex_);
                    switch_dev = reopen_;
                    for (const Card& c : list_cards()) present |= c.id == open_dev_;
                }
                if (switch_dev) {
                    say("audio: switching device");
                    live_ = false;
                    close_stream(st);
                    st = nullptr;
                    clear_rings();
                    silent_before = false;
                    continue;
                }
                if (stalled || Pa_IsStreamActive(st) != 1 || !present) {
                    const bool silent = blocks_.load() == opened_at;    // opened, but never a single block
                    std::string name;
                    { std::lock_guard<std::mutex> g(dev_mutex_); name = open_name_; }
                    if (silent && present) {
                        if (!silent_before) say("audio: %s opened but no audio comes through; retrying every %.0f s", name.c_str(), RETRY_S);
                        set_note(name + " opened, but no audio comes through it");
                    } else {
                        say("audio: %s gone (unplugged?); retrying every %.0f s", name.c_str(), RETRY_S);
                        set_note("");
                    }
                    silent_before = silent && present;
                    live_ = false;
                    close_stream(st);
                    st = nullptr;
                    clear_rings();
                    if (silent_before) wait_wake(RETRY_S);      // don't reopen it in a tight loop
                } else if (blocks_.load() != opened_at) {
                    silent_before = false;
                    set_note("");
                }
            }
        }
        timer_stop();
        if (st) { live_ = false; close_stream(st); }
        Pa_Terminate();
    }
};

// ------------------------------------------------------------------ main
std::atomic<bool> g_stop{false};
void on_term(int) { g_stop = true; }

std::string default_root() {
    std::error_code ec;
    const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
    return ec ? "." : exe.parent_path().parent_path().parent_path().string();   // cpp/build/xupedal-engine -> repo
}

}  // namespace

int main(int argc, char** argv) {
    std::string sock = std::getenv("XUPEDAL_ENGINE_SOCK") ? std::getenv("XUPEDAL_ENGINE_SOCK") : "/tmp/xupedal-engine.sock";
    std::string root = default_root();
    bool child = false;
    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        if (a == "--sock" && i + 1 < argc) sock = argv[++i];
        else if (a == "--root" && i + 1 < argc) root = argv[++i];
        else if (a == "--child") child = true;
        else { std::fprintf(stderr, "usage: xupedal-engine [--sock PATH] [--root DIR] [--child]\n"); return 2; }
    }
    set_root(root);
    signal(SIGPIPE, SIG_IGN);
    signal(SIGTERM, on_term);
    signal(SIGINT, child ? SIG_IGN : on_term);          // with --child, Ctrl-C goes to the web server
    const char* cpu = std::getenv("XUPEDAL_ENGINE_CPU");
    const std::string core = cpu ? cpu : "3";
    if (!core.empty()) {                                 // before any thread starts: they all inherit it
        cpu_set_t set;
        CPU_ZERO(&set);
        CPU_SET(std::stoi(core), &set);
        if (sched_setaffinity(0, sizeof set, &set) == 0) say("engine: pinned to CPU core %s", core.c_str());
        else say("engine: not pinned to a core (%s)", std::strerror(errno));
    }

    const int srv = socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    std::strncpy(addr.sun_path, sock.c_str(), sizeof addr.sun_path - 1);
    ::unlink(sock.c_str());
    if (bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof addr) != 0 || listen(srv, 1) != 0) {
        say("engine: can't listen on %s: %s", sock.c_str(), std::strerror(errno));
        return 1;
    }
    chmod(sock.c_str(), 0600);
    say("engine: listening on %s (pid %d, C++)", sock.c_str(), getpid());

    std::mutex out_mutex;
    int conn = -1;
    std::vector<std::string> backlog;                   // events before the web server connects
    Engine eng;
    eng.emit = [&](const json& m) {
        const std::string line = m.dump() + "\n";
        std::lock_guard<std::mutex> g(out_mutex);
        if (conn < 0) {
            if (m.value("type", "") != "status") backlog.push_back(line);
            return;
        }
        size_t off = 0;
        while (off < line.size()) {
            const ssize_t w = send(conn, line.data() + off, line.size() - off, MSG_NOSIGNAL);
            if (w <= 0) break;
            off += size_t(w);
        }
    };
    ir_catalog();                                        // scan irs/ once, before audio starts
    nam_catalog();                                       // ...and nam/
    if (!eng.init()) return 1;
    eng.start();

    while (!g_stop && !eng.quit) {
        pollfd pf{srv, POLLIN, 0};
        if (poll(&pf, 1, 500) <= 0) continue;
        const int c = accept(srv, nullptr, nullptr);
        if (c < 0) continue;
        timeval tv{1, 0};
        setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
        {
            std::lock_guard<std::mutex> g(out_mutex);
            conn = c;
            for (const auto& line : backlog) send(c, line.data(), line.size(), MSG_NOSIGNAL);
            backlog.clear();
        }
        std::string buf;
        char chunk[65536];
        while (!g_stop && !eng.quit) {                   // the control thread: one message per line
            pollfd cp{c, POLLIN, 0};
            if (poll(&cp, 1, 500) <= 0) continue;
            const ssize_t r = recv(c, chunk, sizeof chunk, 0);
            if (r <= 0) break;
            buf.append(chunk, size_t(r));
            // every complete line that has arrived; of several "nam" messages
            // for one pedal (a RAT knob turned fast while a capture loads) only
            // the last is loaded
            std::vector<json> batch;
            size_t nl;
            while ((nl = buf.find('\n')) != std::string::npos) {
                const std::string line = buf.substr(0, nl);
                buf.erase(0, nl + 1);
                if (line.find_first_not_of(" \r\t") == std::string::npos) continue;
                try {
                    batch.push_back(json::parse(line));
                } catch (const std::exception& e) {
                    say("engine: bad message %.200s: %s", line.c_str(), e.what());
                }
            }
            std::set<std::string> later_nam;
            std::vector<bool> skip(batch.size(), false);
            for (size_t i = batch.size(); i-- > 0;) {
                const json& m = batch[i];
                if (!m.is_object() || m.value("type", "") != "nam") continue;
                const std::string id = m.value("id", "");
                skip[i] = !later_nam.insert(id).second;
            }
            for (size_t i = 0; i < batch.size(); ++i) {
                if (skip[i]) continue;
                try {
                    eng.handle(batch[i]);
                } catch (const std::exception& e) {
                    say("engine: bad message %.200s: %s", batch[i].dump().c_str(), e.what());
                }
            }
        }
        {
            std::lock_guard<std::mutex> g(out_mutex);
            conn = -1;
        }
        ::close(c);
        if (child) break;                                // the web server went away: so do we
    }
    eng.stop();
    ::close(srv);
    ::unlink(sock.c_str());
    return 0;
}
