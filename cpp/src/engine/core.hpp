// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The engine core: what every Xupedal host shares (the Pi engine process, later
// the desktop app and plugin). Portable C++20: no OS calls.
//
// It owns the audio path (one 64-sample block: source, chain, Hear dry, preset
// fade, tuner mute, output), the chain and the sources (guitar, riff, recorded
// take), the recorder, the tuner, the statistics, and the messages and replies
// of docs/engine-protocol.md that aren't about the audio device or the process.
//
// The host (cpp/src/platform/<name>/) supplies: the ring memory (Rings), a way
// to open a riff (open_riff), `emit` for events, and the audio thread that
// calls run_block(); it tells the core whether audio runs (set_live,
// set_timer_running) and the stream's channel layout (set_layout).
#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

#include "../effect.hpp"
#include "../tuner.hpp"

namespace xp {

using json = nlohmann::ordered_json;

constexpr int RATE = 48000, BLOCK = 64;
constexpr int RING_N = 8192, LISTEN_N = 1 << 16, REC_MAX_S = 30, STATUS_HZ = 25;
constexpr double BUDGET = double(BLOCK) / RATE;            // 1.33 ms

void say(const char* fmt, ...);                           // a log line on stdout; never from the audio thread
double now_s();
double rnd(double x, int digits);                         // like Python's round(x, digits)

// One ring of float32 channels and its write index (shared memory on the Pi,
// plain memory elsewhere: the host decides).
struct RingMem {
    float* base = nullptr;
    int channels = 0, length = 0;
    uint64_t* write = nullptr;
    float* ch(int c) const { return base + size_t(c) * length; }
    void set_write(uint64_t v) const { std::atomic_ref<uint64_t>(*write).store(v, std::memory_order_release); }
};
struct Rings {
    RingMem taps;                                         // 4 x RING_N: input, output, scope in, scope out
    RingMem listen;                                       // 1 x LISTEN_N: what goes to the output
    RingMem rec;                                          // 1 x REC_MAX_S * RATE: the recorded take
};

// riff samples the host opened: `keep` holds the memory as long as any source uses it
struct RiffData {
    const float* data = nullptr;
    size_t frames = 0;
    std::shared_ptr<void> keep;
};

class Core {
public:
    std::function<void(const json&)> emit;                // events to whoever controls the engine
    // open the riff a "source" message names; empty data + `err` on failure
    std::function<RiffData(const json& m, std::string& err)> open_riff;
    std::function<void()> on_source_change;               // the host may start / stop its timer

    explicit Core(const Rings& r);
    ~Core();

    // ---- the audio thread
    void run_block(const float* in, float* out, int frames);
    void count_dropout() { dropouts_.fetch_add(1, std::memory_order_relaxed); }

    // ---- the control thread: a protocol message. False: not the core's (the host's own)
    bool handle(const json& m);
    // every complete line in `buf` (the rest stays for later), parsed; of several "nam"
    // messages for one pedal (a RAT knob turned fast while a capture loads) only the last
    static std::vector<json> take_lines(std::string& buf);

    // ---- the host
    void set_live(bool on) { live_ = on; }
    bool live() const { return live_.load(); }
    void set_timer_running(bool on) { timer_running_ = on; }
    bool running() const { return live_.load() || timer_running_.load(); }
    void set_layout(int n_in, int in_idx, int n_out) { in_n_ = n_in; in_idx_ = in_idx; out_n_ = n_out; }
    void set_input(int in_idx) { in_idx_ = in_idx; }
    int in_n() const { return in_n_.load(); }
    int in_idx() const { return in_idx_.load(); }
    int out_n() const { return out_n_.load(); }
    bool riff_playing();
    void clear_rings();
    void status(json& st);                                // adds the core's fields to a status message
    void poll();                                          // the status thread, ~25 times a second
    uint64_t blocks() const { return blocks_.load(std::memory_order_acquire); }
    uint64_t dropouts() const { return dropouts_.load(); }
    std::string summary();                                // the session line printed at the end
    std::atomic<uint64_t> reopens{0};                     // the host's stream reopens (status, summary)

private:
    struct Source;
    struct Chain;

    Rings rings_;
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
    std::atomic<int> in_n_{2}, in_idx_{1}, out_n_{2};    // the open stream's layout (audio thread reads)
    std::atomic<bool> live_{false}, timer_running_{false};
    // stats
    std::atomic<uint64_t> dropouts_{0}, blocks_{0}, over_{0};
    std::atomic<uint64_t> cb_sum_ns_{0}, cb_n_{0}, cb_max_ns_{0}, worst_ns_{0};
    double t_start_ = 0;
    uint64_t last_drop_ = 0;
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

    void quiesce();
    void note(const std::string& text);
    void reply(const json& req, json r);
    Effect* find_fx(const std::string& id);
    void publish_chain();
    EffectPtr build(const json& p);
    void set_board(const json& m);
    std::unique_ptr<Source> clone_source(const Source& s, bool loop, size_t pos = 0, bool playing = true);
    void replace_source(std::unique_ptr<Source> s);
    void set_source(const json& m);
    void rec_start();
    void finish_recording();
    json library_reply();
    json catalog_reply();
    json nam_catalog_reply();
    json theory_reply(const json& m);
    json cab_view_reply(const json& m);
    json tuner_status(size_t p);
};

}  // namespace xp
