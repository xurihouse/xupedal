// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-engine on the desktop (Windows): the engine core (cpp/src/engine/core.hpp)
// in its own process, speaking docs/engine-protocol.md like the Pi's engine
// (cpp/src/platform/pi/main.cpp). Differences from the Pi:
//   - the control link is TCP on 127.0.0.1 (--port), not a Unix socket;
//   - the rings are Windows named shared memory ("xupedal-taps", ...), not /dev/shm;
//   - a riff arrives as a file in --shmdir, which the engine reads and deletes;
//   - devices come from PortAudio (WASAPI): an input and an output endpoint of the
//     same hardware form one device, named after it ("Focusrite USB Audio");
//   - ASIO drivers (the maker's own, lowest latency) come first in the device list; else
//     WASAPI, exclusive mode if the device allows it, else shared;
//   - real-time priority: PortAudio's audio threads use MMCSS ("Pro Audio");
//   - the driver's buffer can be 64, 128 or 256 samples (Settings > Devices, "buffer"
//     in audio_device): the callback runs the core once per 64 samples of it, so the
//     effects always see 64-sample blocks and only the latency changes.
//
// Threads as on the Pi: audio (PortAudio's callback, or the timer when no device
// is open), control (the socket), status (~25 times a second), manager (opens,
// watches and reopens the device).
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <mmsystem.h>

#include <portaudio.h>
#include <pa_win_wasapi.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "../../engine/core.hpp"
#include "../../effects/nam.hpp"
#include "../../ircatalog.hpp"

using namespace xp;
namespace fs = std::filesystem;

namespace {

constexpr double RETRY_S = 3.0, STORM_RATE = 50, STORM_S = 2.0;
constexpr uint32_t MAGIC = 0x4C445058, PROTOCOL = 1;      // "XPDL"
constexpr int HEADER = 64;
const char* SRC_PREFIX = "xupedal-src-";

// ------------------------------------------------------------- shared memory
// A ring in Windows named shared memory: the same layout as on the Pi (64-byte
// header: magic, version, rate, channels, length, write index; then the channels).
struct NamedRing {
    std::string name;
    HANDLE h = nullptr;
    void* base = nullptr;
    int channels = 0, length = 0;

    bool create(const std::string& n, int chans, int len) {
        name = n;
        channels = chans;
        length = len;
        const uint64_t size = HEADER + uint64_t(chans) * len * sizeof(float);
        h = CreateFileMappingA(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, DWORD(size >> 32), DWORD(size), n.c_str());
        if (!h) return false;
        base = MapViewOfFile(h, FILE_MAP_ALL_ACCESS, 0, 0, size_t(size));
        if (!base) return false;
        std::memset(base, 0, size_t(size));
        const uint32_t hd[6] = {MAGIC, PROTOCOL, uint32_t(RATE), uint32_t(chans), uint32_t(len), 0};
        std::memcpy(base, hd, sizeof hd);
        return true;
    }
    RingMem mem() const {
        return RingMem{reinterpret_cast<float*>(static_cast<char*>(base) + HEADER), channels, length,
                       reinterpret_cast<uint64_t*>(static_cast<char*>(base) + 24)};
    }
    void close() {
        if (base) UnmapViewOfFile(base);
        if (h) CloseHandle(h);
        base = nullptr; h = nullptr;
    }
};

fs::path g_shmdir;                                       // where the web server leaves riff files

// a riff the web server wrote to <shmdir>/<name> (float32): read into memory, file deleted
RiffData open_file_riff(const json& m, std::string& err) {
    const std::string name = m.value("shm", "");
    err = name;
    if (name.rfind(SRC_PREFIX, 0) != 0 || name.find_first_of("/\\:") != std::string::npos) return {};
    const fs::path path = g_shmdir / name;
    std::ifstream f(path, std::ios::binary);
    if (!f) return {};
    auto buf = std::make_shared<std::vector<float>>();
    f.seekg(0, std::ios::end);
    const auto bytes = size_t(f.tellg());
    f.seekg(0);
    buf->resize(bytes / sizeof(float));
    f.read(reinterpret_cast<char*>(buf->data()), std::streamsize(buf->size() * sizeof(float)));
    f.close();
    std::error_code ec;
    fs::remove(path, ec);                                // the engine owns it now
    if (buf->empty()) return {};
    return RiffData{buf->data(), buf->size(), buf};
}

// ------------------------------------------------------- audio devices
// One device = an input and an output endpoint of the same hardware. WASAPI
// names them "Microphone (Focusrite USB Audio)" and "Speakers (Focusrite USB
// Audio)": the part in brackets is the device's id.
struct Card {
    std::string id, name;
    int pa_in = -1, pa_out = -1;                         // PortAudio device indexes
    int in = 0, out = 0;
    bool asio = false;                                   // an ASIO driver (one device, in and out)
    bool usable() const { return in > 0 && out > 0; }
};

std::string hardware_of(const std::string& endpoint) {
    const size_t b = endpoint.rfind(')');                // the last bracket pair, which may nest:
    if (b == std::string::npos || b + 1 != endpoint.size()) return endpoint;   // "Speakers (Realtek(R) Audio)"
    int depth = 0;
    for (size_t i = b + 1; i-- > 0;) {
        if (endpoint[i] == ')') ++depth;
        else if (endpoint[i] == '(' && --depth == 0) return i + 1 < b ? endpoint.substr(i + 1, b - i - 1) : endpoint;
    }
    return endpoint;
}

PaHostApiIndex wasapi() { return Pa_HostApiTypeIdToHostApiIndex(paWASAPI); }

// every device PortAudio sees: ASIO drivers first (the lowest latency: the maker's
// own driver), then WASAPI (only while PortAudio is initialised)
std::vector<Card> pa_cards() {
    std::vector<Card> cards;
    const PaHostApiIndex asio = Pa_HostApiTypeIdToHostApiIndex(paASIO);
    for (int i = 0; asio >= 0 && i < Pa_GetDeviceCount(); ++i) {
        const PaDeviceInfo* di = Pa_GetDeviceInfo(i);
        if (!di || di->hostApi != asio) continue;
        Card c{di->name, di->name, i, i, di->maxInputChannels, di->maxOutputChannels, true};
        cards.push_back(c);
    }
    const PaHostApiIndex api = wasapi();
    if (api < 0) return cards;
    auto find = [&](const std::string& id) -> Card& {
        for (Card& c : cards) if (c.id == id) return c;
        cards.push_back(Card{id, id});
        return cards.back();
    };
    for (int i = 0; i < Pa_GetDeviceCount(); ++i) {
        const PaDeviceInfo* di = Pa_GetDeviceInfo(i);
        if (!di || di->hostApi != api) continue;
        Card& c = find(hardware_of(di->name));
        if (di->maxInputChannels > c.in) { c.in = di->maxInputChannels; c.pa_in = i; }
        if (di->maxOutputChannels > c.out) { c.out = di->maxOutputChannels; c.pa_out = i; }
    }
    return cards;
}

int default_input(const std::string& id) { return id.find("Scarlett Solo") != std::string::npos ? 1 : 0; }

// ------------------------------------------------------------------ engine
class Engine {
public:
    std::function<void(const json&)> emit;
    std::atomic<bool> quit{false};

    bool init() {
        if (!taps_.create("xupedal-taps", 4, RING_N) || !listen_.create("xupedal-listen", 1, LISTEN_N)
            || !rec_.create("xupedal-rec", 1, REC_MAX_S * RATE)) {
            say("engine: can't create the shared-memory rings");
            return false;
        }
        core_ = std::make_unique<Core>(Rings{taps_.mem(), listen_.mem(), rec_.mem()});
        core_->emit = [this](const json& m) { emit(m); };
        core_->open_riff = open_file_riff;
        core_->on_source_change = [this] { wake(); };
        Pa_Initialize();
        refresh_cards();
        return true;
    }

    void start() {
        if (!pick_card(cards()).usable())
            say("No audio interface: running without sound, looking for one every %.0f s", RETRY_S);
        manager_ = std::thread([this] { audio_manager(); });
        status_thread_ = std::thread([this] { status_loop(); });
        emit(json{{"type", "hello"}, {"protocol", PROTOCOL}, {"rate", RATE}, {"block", BLOCK},
                  {"pid", int(GetCurrentProcessId())}, {"impl", "cpp"},
                  {"shm", {{"taps", "xupedal-taps"}, {"listen", "xupedal-listen"}, {"rec", "xupedal-rec"}}}});
    }

    void stop() {
        quit = true;
        wake();
        if (manager_.joinable()) manager_.join();
        if (status_thread_.joinable()) status_thread_.join();
        say("%s", core_->summary().c_str());
        Pa_Terminate();
        taps_.close(); listen_.close(); rec_.close();
    }

    static int pa_callback(const void* in, void* out, unsigned long frames, const PaStreamCallbackTimeInfo*,
                           PaStreamCallbackFlags flags, void* user) {
        auto* e = static_cast<Engine*>(user);
        if (flags & (paInputOverflow | paOutputUnderflow)) e->core_->count_dropout();
        const float* x = static_cast<const float*>(in);
        float* y = static_cast<float*>(out);
        const int n_in = e->core_->in_n(), n_out = e->core_->out_n();
        for (unsigned long k = 0; k < frames; k += BLOCK) {       // one core block per 64 samples
            const int n = static_cast<int>(std::min<unsigned long>(BLOCK, frames - k));
            e->core_->run_block(x ? x + k * n_in : nullptr, y ? y + k * n_out : nullptr, n);
        }
        return paContinue;
    }

    void handle(const json& m) {
        const std::string t = m.value("type", "");
        if (t == "audio_device") set_device(m);
        else if (t == "quit") quit = true;
        else core_->handle(m);
    }

private:
    NamedRing taps_, listen_, rec_;
    std::unique_ptr<Core> core_;
    std::mutex dev_mutex_;
    std::string want_dev_;
    std::map<std::string, int> want_in_;
    std::string open_dev_, open_name_, audio_note_;
    std::mutex cards_mutex_;
    std::vector<Card> cards_, sent_;                     // the last list seen / sent (under cards_mutex_)
    bool reopen_ = false;
    std::atomic<bool> timer_running_{false};
    std::atomic<double> lat_in_{0}, lat_out_{0};
    int want_buf_ = BLOCK;                               // the buffer asked for (under dev_mutex_)
    std::atomic<int> open_buf_{BLOCK};                   // the open stream's buffer
    const char* mode_ = "";                              // WASAPI mode of the open stream
    std::mutex wake_mutex_;
    std::condition_variable wake_cv_;
    bool woken_ = false;
    std::thread manager_, status_thread_, timer_;

    void wake() {
        { std::lock_guard<std::mutex> g(wake_mutex_); woken_ = true; }
        wake_cv_.notify_all();
    }
    void wait_wake(double secs) {
        std::unique_lock<std::mutex> g(wake_mutex_);
        wake_cv_.wait_for(g, std::chrono::duration<double>(secs), [this] { return woken_ || quit.load(); });
        woken_ = false;
    }
    bool live() const { return core_->live(); }

    // PortAudio lists devices only when it starts, and it can't restart while a
    // stream is open: the list is refreshed by the manager while no stream runs
    // (manager thread only, or before it starts)
    void refresh_cards() {
        Pa_Terminate();
        Pa_Initialize();
        std::lock_guard<std::mutex> g(cards_mutex_);
        cards_ = pa_cards();
    }
    std::vector<Card> cards() {
        std::lock_guard<std::mutex> g(cards_mutex_);
        return cards_;
    }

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
        st["rt"] = live() ? std::string(mode_) : "";
        st["buffer"] = open_buf_.load();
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

    Card pick_card(const std::vector<Card>& cards) {
        std::lock_guard<std::mutex> g(dev_mutex_);
        const std::string want = want_dev_.empty() && live() ? open_dev_ : want_dev_;
        for (const Card& c : cards)
            if (c.usable() && (want.empty() || c.id == want)) return c;
        if (want_dev_.empty()) {                         // automatic: an ASIO driver, else Windows' default input
            for (const Card& c : cards) if (c.usable() && c.asio) return c;
            const PaHostApiInfo* hi = wasapi() >= 0 ? Pa_GetHostApiInfo(wasapi()) : nullptr;
            for (const Card& c : cards) if (c.usable() && hi && c.pa_in == hi->defaultInputDevice) return c;
            for (const Card& c : cards) if (c.usable()) return c;
        }
        return Card{};
    }
    void set_note(const std::string& text) { std::lock_guard<std::mutex> g(dev_mutex_); audio_note_ = text; }

    void set_device(const json& m) {
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            want_dev_ = m.contains("device") && m["device"].is_string() ? m["device"].get<std::string>() : "";
            want_in_.clear();
            if (m.contains("inputs") && m["inputs"].is_object())
                for (auto& [k, v] : m["inputs"].items())
                    if (v.is_number_integer() && v.get<int>() >= 0) want_in_[k] = v.get<int>();
            if (m.contains("buffer") && m["buffer"].is_number_integer()) {
                const int b = m["buffer"].get<int>();
                if (b == 64 || b == 128 || b == 256) want_buf_ = b;
            }
            const bool reopen = live() && ((!want_dev_.empty() && want_dev_ != open_dev_) || want_buf_ != open_buf_);
            if (live()) {
                auto it = want_in_.find(open_dev_);
                const int ci = it != want_in_.end() ? it->second : default_input(open_dev_);
                if (ci < core_->in_n()) core_->set_input(ci);
            }
            reopen_ = reopen;
        }
        wake();
        send_devices(true);
    }

    void send_devices(bool always) {
        std::vector<Card> list = cards();
        bool same;
        {
            std::lock_guard<std::mutex> g(cards_mutex_);
            same = list.size() == sent_.size();
            for (size_t i = 0; same && i < list.size(); ++i)
                same = list[i].id == sent_[i].id && list[i].in == sent_[i].in && list[i].out == sent_[i].out;
            if (same && !always) return;
            sent_ = list;
        }
        json devs = json::array();
        for (const Card& c : list)
            devs.push_back(json{{"id", c.id}, {"name", c.name}, {"in", c.in}, {"out", c.out},
                                {"default_input", default_input(c.id)}, {"asio", c.asio}});
        emit(json{{"type", "devices"}, {"devices", devs}});
    }

    PaStream* open_stream(const Card& card, std::string& err) {
        const PaDeviceInfo* din = Pa_GetDeviceInfo(card.pa_in);
        const PaDeviceInfo* dout = Pa_GetDeviceInfo(card.pa_out);
        if (!din || !dout) { err = "not in PortAudio's device list"; return nullptr; }
        const int n_in = std::min(din->maxInputChannels, 64), n_out = std::min(dout->maxOutputChannels, 2);
        {
            std::lock_guard<std::mutex> g(dev_mutex_);
            auto it = want_in_.find(card.id);
            const int ci = it != want_in_.end() && it->second < n_in ? it->second : std::min(default_input(card.id), n_in - 1);
            core_->set_layout(n_in, ci, n_out);
            open_dev_ = card.id; open_name_ = card.name;
            open_buf_ = want_buf_;
        }
        const int buf = open_buf_;
        // exclusive mode first (the lowest latency WASAPI has; other programs can't use
        // the device meanwhile), else shared mode (Windows converts the rate if needed)
        PaStream* st = nullptr;
        say("audio: opening %s (%d in, %d out; guitar on input %d)", card.name.c_str(), n_in, n_out, core_->in_idx() + 1);
        PaError e = paNoError;
        if (card.asio) {
            const double lat = double(buf) / RATE;        // the chosen buffer if the driver allows (else its nearest)
            PaStreamParameters in{card.pa_in, n_in, paFloat32, lat, nullptr};
            PaStreamParameters out{card.pa_out, n_out, paFloat32, lat, nullptr};
            e = Pa_OpenStream(&st, &in, &out, RATE, buf, paNoFlag, &Engine::pa_callback, this);
            mode_ = "asio";
        } else for (const bool exclusive : {true, false}) {
            PaWasapiStreamInfo wi{};
            wi.size = sizeof wi;
            wi.hostApiType = paWASAPI;
            wi.version = 1;
            wi.flags = exclusive ? paWinWasapiExclusive : paWinWasapiAutoConvert;
            PaWasapiStreamInfo wo = wi;
            PaStreamParameters in{card.pa_in, n_in, paFloat32, std::max(din->defaultLowInputLatency, double(buf) / RATE), &wi};
            PaStreamParameters out{card.pa_out, n_out, paFloat32, std::max(dout->defaultLowOutputLatency, double(buf) / RATE), &wo};
            e = Pa_OpenStream(&st, &in, &out, RATE, buf, paNoFlag, &Engine::pa_callback, this);
            if (e == paNoError) { mode_ = exclusive ? "WASAPI exclusive" : "WASAPI shared"; break; }
            say("audio: WASAPI %s mode refused: %s", exclusive ? "exclusive" : "shared", Pa_GetErrorText(e));
        }
        if (e != paNoError) { err = Pa_GetErrorText(e); return nullptr; }
        e = Pa_StartStream(st);
        if (e != paNoError) { err = Pa_GetErrorText(e); Pa_CloseStream(st); return nullptr; }
        const PaStreamInfo* si = Pa_GetStreamInfo(st);
        lat_in_ = si ? si->inputLatency : 0;
        lat_out_ = si ? si->outputLatency : 0;
        return st;
    }

    // on the manager thread, which opened it (PortAudio's WASAPI code hangs when
    // another thread stops the stream)
    static void close_stream(PaStream* st) {
        const double t0 = now_s();
        Pa_AbortStream(st);
        Pa_CloseStream(st);
        if (now_s() - t0 > 0.5) say("audio: closing the stream took %.1f s", now_s() - t0);
    }

    void timer_start() {
        if (timer_running_) return;
        timer_running_ = true;
        core_->set_timer_running(true);
        timer_ = std::thread([this] {
            SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
            timeBeginPeriod(1);
            auto next = std::chrono::steady_clock::now();
            const auto step = std::chrono::nanoseconds(static_cast<long long>(BUDGET * 1e9));
            while (timer_running_) {
                core_->run_block(nullptr, nullptr, BLOCK);
                next += step;
                const auto nowt = std::chrono::steady_clock::now();
                if (nowt - next > std::chrono::milliseconds(100)) next = nowt;
                else std::this_thread::sleep_until(next);
            }
            timeEndPeriod(1);
        });
    }
    void timer_stop() {
        if (!timer_running_) return;
        timer_running_ = false;
        core_->set_timer_running(false);
        if (timer_.joinable()) timer_.join();
    }

    void audio_manager() {
        PaStream* st = nullptr;
        std::string last_err;
        uint64_t seen = 0, d_prev = 0, opened_at = 0;
        double seen_t = 0, d_t = 0, storm_since = -1;
        bool silent_before = false;
        while (!quit.load()) {
            if (!st) {
                { std::lock_guard<std::mutex> g(dev_mutex_); reopen_ = false; }
                refresh_cards();                         // no stream open: PortAudio may restart
                const Card card = pick_card(cards());
                if (card.usable()) {
                    timer_stop();
                    std::string err;
                    st = open_stream(card, err);
                    if (!st && err != last_err) {
                        say("audio: device seen but not opened yet: %s", err.c_str()); last_err = err;
                        set_note("Can't open it: " + err);
                    }
                    if (st) {
                        last_err.clear();
                        core_->set_live(true);
                        say("Audio running: %d Hz, block %d, buffer %d, %s, latency in/out %.1f/%.1f ms", RATE, BLOCK, open_buf_.load(), mode_, lat_in_.load() * 1000, lat_out_.load() * 1000);
                        seen = opened_at = core_->blocks(); seen_t = now_s();
                        d_prev = core_->dropouts(); d_t = seen_t; storm_since = -1;
                        set_note("");
                        continue;
                    }
                } else {
                    const std::vector<Card> cs = cards();
                    std::lock_guard<std::mutex> g(dev_mutex_);
                    audio_note_ = want_dev_.empty() ? "No audio device with both an input and an output"
                                                    : want_dev_ + " is not connected";
                    for (const Card& c : cs)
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
                    core_->set_live(false);
                    close_stream(st);
                    st = nullptr;
                    continue;
                }
                bool switch_dev;
                { std::lock_guard<std::mutex> g(dev_mutex_); switch_dev = reopen_; }
                if (switch_dev) {
                    say("audio: switching device or buffer size");
                    core_->set_live(false);
                    close_stream(st);
                    st = nullptr;
                    core_->clear_rings();
                    silent_before = false;
                    continue;
                }
                if (stalled || Pa_IsStreamActive(st) != 1) {
                    const bool silent = core_->blocks() == opened_at;
                    std::string name;
                    { std::lock_guard<std::mutex> g(dev_mutex_); name = open_name_; }
                    if (silent) {
                        if (!silent_before) say("audio: %s opened but no audio comes through; retrying every %.0f s", name.c_str(), RETRY_S);
                        set_note(name + " opened, but no audio comes through it");
                    } else {
                        say("audio: %s gone (unplugged?); retrying every %.0f s", name.c_str(), RETRY_S);
                        set_note("");
                    }
                    silent_before = silent;
                    core_->set_live(false);
                    close_stream(st);
                    st = nullptr;
                    core_->clear_rings();
                    if (silent_before) wait_wake(RETRY_S);
                }
            }
        }
        timer_stop();
        if (st) { core_->set_live(false); close_stream(st); }
    }
};

std::atomic<bool> g_stop{false};
void on_term(int) { g_stop = true; }

std::string default_root() {
    char p[MAX_PATH];
    const DWORD n = GetModuleFileNameA(nullptr, p, MAX_PATH);
    if (!n) return ".";
    return fs::path(p).parent_path().parent_path().parent_path().string();   // cpp/build-win/xupedal-engine.exe -> repo
}

}  // namespace

int main(int argc, char** argv) {
    int port = 47800;
    std::string root = default_root();
    g_shmdir = fs::temp_directory_path() / "xupedal";
    bool child = false;
    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        if (a == "--port" && i + 1 < argc) port = std::atoi(argv[++i]);
        else if (a == "--root" && i + 1 < argc) root = argv[++i];
        else if (a == "--shmdir" && i + 1 < argc) g_shmdir = argv[++i];
        else if (a == "--child") child = true;
        else { std::fprintf(stderr, "usage: xupedal-engine [--port N] [--root DIR] [--shmdir DIR] [--child]\n"); return 2; }
    }
    set_root(root);
    std::signal(SIGTERM, on_term);
    std::signal(SIGINT, child ? SIG_IGN : on_term);

    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    const SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(u_short(port));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);       // this computer only
    BOOL excl = TRUE;
    setsockopt(srv, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&excl), sizeof excl);
    if (bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof addr) != 0 || listen(srv, 1) != 0) {
        say("engine: can't listen on 127.0.0.1:%d (error %d)", port, WSAGetLastError());
        return 1;
    }
    say("engine: listening on 127.0.0.1:%d (pid %lu, C++)", port, GetCurrentProcessId());

    std::mutex out_mutex;
    SOCKET conn = INVALID_SOCKET;
    std::vector<std::string> backlog;
    Engine eng;
    eng.emit = [&](const json& m) {
        const std::string line = m.dump() + "\n";
        std::lock_guard<std::mutex> g(out_mutex);
        if (conn == INVALID_SOCKET) {
            if (m.value("type", "") != "status") backlog.push_back(line);
            return;
        }
        size_t off = 0;
        while (off < line.size()) {
            const int w = send(conn, line.data() + off, int(line.size() - off), 0);
            if (w <= 0) break;
            off += size_t(w);
        }
    };
    ir_catalog();
    nam_catalog();
    if (!eng.init()) return 1;
    eng.start();

    while (!g_stop && !eng.quit) {
        WSAPOLLFD pf{srv, POLLRDNORM, 0};
        if (WSAPoll(&pf, 1, 500) <= 0) continue;
        const SOCKET c = accept(srv, nullptr, nullptr);
        if (c == INVALID_SOCKET) continue;
        DWORD tv = 1000;
        setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&tv), sizeof tv);
        {
            std::lock_guard<std::mutex> g(out_mutex);
            conn = c;
            for (const auto& line : backlog) send(c, line.data(), int(line.size()), 0);
            backlog.clear();
        }
        std::string buf;
        static char chunk[65536];
        while (!g_stop && !eng.quit) {
            WSAPOLLFD cp{c, POLLRDNORM, 0};
            if (WSAPoll(&cp, 1, 500) <= 0) continue;
            const int r = recv(c, chunk, sizeof chunk, 0);
            if (r <= 0) break;
            buf.append(chunk, size_t(r));
            for (const json& m : Core::take_lines(buf)) {
                try {
                    eng.handle(m);
                } catch (const std::exception& e) {
                    say("engine: bad message %.200s: %s", m.dump().c_str(), e.what());
                }
            }
        }
        {
            std::lock_guard<std::mutex> g(out_mutex);
            conn = INVALID_SOCKET;
        }
        closesocket(c);
        if (child) break;
    }
    eng.stop();
    closesocket(srv);
    WSACleanup();
    return 0;
}
