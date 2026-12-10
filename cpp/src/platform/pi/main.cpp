// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-engine on the Raspberry Pi: the engine core (cpp/src/engine/core.hpp)
// in its own process, implementing docs/engine-protocol.md. webapp.py starts it
// and talks to it over a Unix socket (JSON lines); audio-rate data goes through
// rings in /dev/shm.
//
// Threads:
//   audio    PortAudio's callback (or the timer thread when no interface is
//            open): runs one 64-sample block (Core::run_block). No allocation,
//            no locks, no printing.
//   control  reads the socket, handles messages (Core::handle, or the device
//            and quit messages here).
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

#include "../../engine/core.hpp"
#include "../../effects/nam.hpp"
#include "../../ircatalog.hpp"

using namespace xp;

namespace {

constexpr double RETRY_S = 3.0, STORM_RATE = 50, STORM_S = 2.0;
constexpr uint32_t MAGIC = 0x4C445058, PROTOCOL = 1;      // "XPDL"
constexpr int HEADER = 64;
constexpr int RT_PRIO = 70;
const char* SRC_PREFIX = "xupedal-src-";

// ------------------------------------------------------------- shared memory
// A ring in /dev/shm/<name>: 64-byte header (magic, version, rate, channels,
// length, write index), then `channels` blocks of `length` float32.
struct ShmRing {
    std::string name;
    void* base = nullptr;
    size_t size = 0;
    int channels = 0, length = 0;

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
    RingMem mem() const {
        return RingMem{reinterpret_cast<float*>(static_cast<char*>(base) + HEADER), channels, length,
                       reinterpret_cast<uint64_t*>(static_cast<char*>(base) + 24)};
    }
    void unlink() const { ::unlink(("/dev/shm/" + name).c_str()); }
};

// riff samples handed over by the web server (mapped read-only, already unlinked)
struct Mapping {
    void* p = nullptr;
    size_t len = 0;
    ~Mapping() { if (p) munmap(p, len); }
};

RiffData open_shm_riff(const json& m, std::string& err) {
    const std::string name = m.value("shm", "");
    err = name;
    if (name.rfind(SRC_PREFIX, 0) != 0 || name.find('/') != std::string::npos) return {};
    const std::string path = "/dev/shm/" + name;
    const int fd = ::open(path.c_str(), O_RDONLY);
    if (fd < 0) return {};
    struct stat st{};
    fstat(fd, &st);
    auto mp = std::make_shared<Mapping>();
    mp->len = static_cast<size_t>(st.st_size);
    mp->p = mp->len ? mmap(nullptr, mp->len, PROT_READ, MAP_SHARED, fd, 0) : nullptr;
    ::close(fd);
    ::unlink(path.c_str());                              // the engine owns it now
    if (mp->p == MAP_FAILED || !mp->p) { mp->p = nullptr; return {}; }
    return RiffData{static_cast<const float*>(mp->p), mp->len / 4, mp};
}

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
        core_ = std::make_unique<Core>(Rings{taps_.mem(), listen_.mem(), rec_.mem()});
        core_->emit = [this](const json& m) { emit(m); };
        core_->open_riff = open_shm_riff;
        core_->on_source_change = [this] { wake(); };     // the manager starts/stops the timer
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
        say("%s", core_->summary().c_str());
    }

    // ------------------------------------------------------ the audio path
    static int pa_callback(const void* in, void* out, unsigned long frames, const PaStreamCallbackTimeInfo*,
                           PaStreamCallbackFlags flags, void* user) {
        auto* e = static_cast<Engine*>(user);
        if (flags & (paInputOverflow | paOutputUnderflow)) e->core_->count_dropout();
        e->ensure_rt();
        e->core_->run_block(static_cast<const float*>(in), static_cast<float*>(out), static_cast<int>(frames));
        return paContinue;
    }

    // --------------------------------------------------- control messages
    void handle(const json& m) {
        const std::string t = m.value("type", "");
        if (t == "audio_device") set_device(m);
        else if (t == "quit") quit = true;
        else core_->handle(m);
    }

private:
    ShmRing taps_, listen_, rec_;
    std::unique_ptr<Core> core_;
    std::atomic<int> rt_code_{-1};                       // -1: not set yet (see set_realtime)
    // interface: the chosen device (control thread writes, manager reads, under dev_mutex_)
    std::mutex dev_mutex_;
    std::string want_dev_;                               // "" = automatic: the first usable one
    std::map<std::string, int> want_in_;                 // device id -> chosen input (0-based)
    std::string open_dev_, open_name_, audio_note_;      // the open device; why none is
    std::mutex cards_mutex_;
    std::vector<Card> cards_;                            // the last list sent (under cards_mutex_)
    bool reopen_ = false;
    std::atomic<bool> timer_running_{false};
    std::atomic<double> lat_in_{0}, lat_out_{0};
    std::mutex wake_mutex_;
    std::condition_variable wake_cv_;
    bool woken_ = false;
    std::thread manager_, status_thread_, timer_;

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
    void set_live(bool on) { core_->set_live(on); }
    bool live() const { return core_->live(); }

    // --------------------------------------------------------- status loop
    json status() {
        json st{{"type", "status"}, {"audio", live() ? "live" : "none"}};
        st["latency"] = live() ? json::array({rnd(lat_in_ * 1000, 1), rnd(lat_out_ * 1000, 1)}) : json(nullptr);
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            st["device"] = live() ? json(open_dev_) : json(nullptr);
            st["device_name"] = live() ? json(open_name_) : json(nullptr);
            st["want_device"] = want_dev_;
            st["input"] = core_->in_idx();
            st["inputs"] = live() ? core_->in_n() : 0;
            st["outputs"] = live() ? core_->out_n() : 0;
            st["audio_note"] = audio_note_;
        }
        st["rt"] = rt_text(rt_code_.load());
        core_->status(st);
        return st;
    }

    void status_loop() {
        double next = now_s(), cards_t = 0;
        while (!quit.load()) {
            if (now_s() - cards_t >= 1.0) { cards_t = now_s(); send_devices(false); }
            next += 1.0 / STATUS_HZ;
            const double d = next - now_s();
            if (d > 0) std::this_thread::sleep_for(std::chrono::duration<double>(d));
            core_->poll();
            emit(status());
        }
    }

    // ---------------------------------------------------- audio devices
    // the device to open: the chosen one if it's there and usable; automatic:
    // the one already open if it's still there, else the first usable one
    Card pick_card(const std::vector<Card>& cards) {
        std::lock_guard<std::mutex> g(dev_mutex_);
        const std::string want = want_dev_.empty() && live() ? open_dev_ : want_dev_;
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
            reopen = live() && !want_dev_.empty() && want_dev_ != open_dev_;
            if (live()) {                          // same device: switch the input at the next block
                auto it = want_in_.find(open_dev_);
                const int ci = it != want_in_.end() ? it->second : default_input(open_dev_);
                if (ci < core_->in_n()) core_->set_input(ci);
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
            core_->set_layout(n_in, ci, n_out);
            open_dev_ = card.id; open_name_ = card.name;
        }
        PaStreamParameters in{dev, n_in, paFloat32, di->defaultLowInputLatency, nullptr};
        PaStreamParameters out{dev, n_out, paFloat32, di->defaultLowOutputLatency, nullptr};
        PaStream* st = nullptr;
        say("audio: opening %s (%d in, %d out; guitar on input %d)", card.name.c_str(), n_in, n_out, core_->in_idx() + 1);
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
        core_->set_timer_running(true);
        timer_ = std::thread([this] {
            rt_code_.store(-1);
            ensure_rt();
            timespec next;
            clock_gettime(CLOCK_MONOTONIC, &next);
            const long step = long(BUDGET * 1e9);
            while (timer_running_) {
                core_->run_block(nullptr, nullptr, BLOCK);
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
        core_->set_timer_running(false);
        if (timer_.joinable()) timer_.join();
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
                        set_live(true);
                        say("Audio running: %d Hz, block %d, latency in/out %.1f/%.1f ms", RATE, BLOCK, lat_in_.load() * 1000, lat_out_.load() * 1000);
                        seen = opened_at = core_->blocks(); seen_t = now_s();
                        d_prev = core_->dropouts(); d_t = seen_t; storm_since = -1;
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
                if (core_->riff_playing()) timer_start();
                else if (timer_running_) { timer_stop(); core_->clear_rings(); }
                wait_wake(RETRY_S);
            } else {
                wait_wake(0.5);
                const double now = now_s();
                if (core_->blocks() != seen) { seen = core_->blocks(); seen_t = now; }
                const bool stalled = now - seen_t > 1.0;
                if (now - d_t >= 0.25) {
                    const double rate = (core_->dropouts() - d_prev) / (now - d_t);
                    d_prev = core_->dropouts(); d_t = now;
                    storm_since = rate > STORM_RATE ? (storm_since < 0 ? now : storm_since) : -1;
                }
                if (storm_since >= 0 && now - storm_since >= STORM_S) {
                    core_->reopens++;
                    say("audio: dropout storm (over %.0f/s for %.0f s); reopening the stream (reopen #%llu)",
                        STORM_RATE, STORM_S, (unsigned long long)core_->reopens.load());
                    set_live(false);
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
                    set_live(false);
                    close_stream(st);
                    st = nullptr;
                    core_->clear_rings();
                    silent_before = false;
                    continue;
                }
                if (stalled || Pa_IsStreamActive(st) != 1 || !present) {
                    const bool silent = core_->blocks() == opened_at;    // opened, but never a single block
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
                    set_live(false);
                    close_stream(st);
                    st = nullptr;
                    core_->clear_rings();
                    if (silent_before) wait_wake(RETRY_S);      // don't reopen it in a tight loop
                } else if (core_->blocks() != opened_at) {
                    silent_before = false;
                    set_note("");
                }
            }
        }
        timer_stop();
        if (st) { set_live(false); close_stream(st); }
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
            const std::vector<json> batch = Core::take_lines(buf);
            for (const json& m : batch) {
                try {
                    eng.handle(m);
                } catch (const std::exception& e) {
                    say("engine: bad message %.200s: %s", m.dump().c_str(), e.what());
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