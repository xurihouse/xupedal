// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The engine core (see core.hpp). The audio path, the chain, the sources, the
// recorder, the tuner and the replies, moved unchanged out of the Pi engine.
#include "core.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <set>
#include <thread>

#include "../effects/ircab.hpp"
#include "../effects/nam.hpp"
#include "../ircatalog.hpp"

namespace xp {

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
double rnd(double x, int digits) {                         // like Python's round(x, digits)
    const double m = std::pow(10.0, digits);
    return std::nearbyint(x * m) / m;
}

namespace {
uint64_t now_ns() {
    return uint64_t(std::chrono::duration_cast<std::chrono::nanoseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count());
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
void atomic_max(std::atomic<uint64_t>& a, uint64_t v) {
    uint64_t cur = a.load(std::memory_order_relaxed);
    while (v > cur && !a.compare_exchange_weak(cur, v, std::memory_order_relaxed)) {}
}
}  // namespace

// what plays instead of the guitar
struct Core::Source {
    std::string sid = "guitar";
    const float* data = nullptr;                          // null: the guitar
    size_t frames = 0;
    std::atomic<size_t> pos{0};
    std::atomic<bool> loop{true};
    std::atomic<bool> playing{true};                      // false: paused (silence, position kept)
    std::shared_ptr<void> keep;                           // the riff's memory, shared by restarts
};

// what the audio thread runs: effects in signal order, complete?, tapped index
struct Core::Chain {
    std::vector<Effect*> fx;
    bool complete = false;
    int tap = -1;
};

Core::Core(const Rings& r) : rings_(r) {
    ring_in_ = r.taps.ch(0); ring_out_ = r.taps.ch(1); tap_in_ = r.taps.ch(2); tap_out_ = r.taps.ch(3);
    listen_ring_ = r.listen.ch(0);
    rec_buf_ = r.rec.ch(0);
    chain_owner_ = std::make_unique<Chain>();
    chain_.store(chain_owner_.get());
    source_owner_ = std::make_unique<Source>();
    source_.store(source_owner_.get());
    tuner_ = std::make_unique<Tuner>(RATE);              // (its FFT plans are made here, once)
    tune_buf_.resize(Tuner::SPAN);
    t_start_ = now_s();
}
Core::~Core() = default;

std::string Core::summary() {
    char b[400];
    std::snprintf(b, sizeof b, "Engine session: %.0f s, %llu blocks, dropouts %llu, worst callback %.2f ms, "
                  "%llu blocks over the %.2f ms budget, stream reopened %llux after dropout storms",
                  now_s() - t_start_, (unsigned long long)blocks_.load(), (unsigned long long)dropouts_.load(),
                  worst_ns_.load() / 1e6, (unsigned long long)over_.load(), BUDGET * 1000,
                  (unsigned long long)reopens.load());
    return b;
}

void Core::run_block(const float* in, float* out, int frames) {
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
                rings_.rec.set_write(r + frames);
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
    rings_.listen.set_write(lnum_);
    pos_ = (i + frames) % RING_N;
    pos_pub_.store(pos_, std::memory_order_relaxed);
    total_ += frames;
    rings_.taps.set_write(total_);
    const uint64_t dt = now_ns() - t0;
    cb_sum_ns_.fetch_add(dt, std::memory_order_relaxed);
    cb_n_.fetch_add(1, std::memory_order_relaxed);
    atomic_max(cb_max_ns_, dt);
    atomic_max(worst_ns_, dt);
    if (dt > uint64_t(BUDGET * 1e9)) over_.fetch_add(1, std::memory_order_relaxed);
    blocks_.fetch_add(1, std::memory_order_release);
}
bool Core::handle(const json& m) {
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
    } else if (t == "rec_start") rec_start();
    else if (t == "rec_stop") finish_recording();
    else if (t == "take_saved") {
        std::lock_guard<std::mutex> g(state_mutex_);
        if (source_owner_->sid == "rec:take") source_owner_->sid = m.value("id", "rec:take");
        take_n_ = 0;
    } else if (t == "take_discard") {
        std::lock_guard<std::mutex> g(state_mutex_);
        take_n_ = 0;
        if (source_owner_->sid == "rec:take") replace_source(std::make_unique<Source>());
        if (on_source_change) on_source_change();
    } else if (t == "library") reply(m, library_reply());
    else if (t == "ir_catalog") reply(m, catalog_reply());
    else if (t == "ir_rescan") reply(m, json{{"irs", ir_rescan()}});   // "Look for new files"
    else if (t == "theory") reply(m, theory_reply(m));
    else if (t == "cab_view") reply(m, cab_view_reply(m));
    else if (t == "nam_catalog") reply(m, nam_catalog_reply());
    else if (t == "nam_rescan") {                    // a user pedal was added, changed or deleted
        nam_rescan();                                // (the running chain keeps its loaded captures)
        reply(m, json{{"pedals", nam_user_infos().size()}});
    } else return false;
    return true;
}
void Core::quiesce() {
    if (!running()) return;
    const uint64_t b = blocks_.load(std::memory_order_acquire);
    const double t0 = now_s();
    while (blocks_.load(std::memory_order_acquire) < b + 2 && now_s() - t0 < 0.1)
        std::this_thread::sleep_for(std::chrono::microseconds(300));
}
void Core::note(const std::string& text) { emit(json{{"type", "note"}, {"text", text}}); }
void Core::reply(const json& req, json r) {
    json out{{"type", "reply"}, {"req", req.value("req", 0)}};
    for (auto& [k, v] : r.items()) out[k] = v;
    emit(out);
}
Effect* Core::find_fx(const std::string& id) {
    auto it = fx_.find(id);
    return it == fx_.end() ? nullptr : it->second.get();
}
// a new Chain from fx_/ids_/scope (caller holds state_mutex_), swapped in
void Core::publish_chain() {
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

EffectPtr Core::build(const json& p) {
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
void Core::set_board(const json& m) {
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

std::unique_ptr<Core::Source> Core::clone_source(const Source& s, bool loop, size_t pos, bool playing) {
    auto n = std::make_unique<Source>();
    n->sid = s.sid; n->data = s.data; n->frames = s.frames; n->keep = s.keep;
    n->loop.store(loop);
    n->pos.store(pos);
    n->playing.store(playing);
    return n;
}
// caller holds state_mutex_
void Core::replace_source(std::unique_ptr<Source> s) {
    source_.store(s.get(), std::memory_order_release);
    quiesce();
    source_owner_ = std::move(s);
    if (on_source_change) on_source_change();        // the host starts/stops its timer
}

void Core::set_source(const json& m) {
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
        std::string err;
        RiffData d = open_riff ? open_riff(m, err) : RiffData{};
        if (!d.data) { note("Engine can't read the riff (" + err + ")"); return; }
        s->data = d.data;
        s->frames = std::min<size_t>(m.value("frames", size_t(0)), d.frames) / BLOCK * BLOCK;
        s->keep = d.keep;
    }
    std::lock_guard<std::mutex> g(state_mutex_);
    replace_source(std::move(s));
}

void Core::rec_start() {
    std::lock_guard<std::mutex> r(rec_mutex_);
    bool guitar;
    { std::lock_guard<std::mutex> g(state_mutex_); guitar = source_owner_->data == nullptr; }
    if (!live_.load() || !guitar || rec_armed_) {
        note("Recording needs an audio interface and the live guitar as the source.");
        return;
    }
    take_n_ = 0;
    rings_.rec.set_write(0);
    rec_pos_.store(0);
    rec_peak_.store(0);
    rec_armed_ = true;
    rec_on_.store(true, std::memory_order_release);  // last: the callback starts copying now
}

// rec_stop, a source change (control thread), 30 s full or the Scarlett gone
// (status thread): the lock makes sure it's finished once
void Core::finish_recording() {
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
    rings_.rec.set_write(n);
    auto s = std::make_unique<Source>();
    s->sid = "rec:take"; s->data = rec_buf_; s->frames = n; s->loop.store(true);
    {
        std::lock_guard<std::mutex> g(state_mutex_);
        replace_source(std::move(s));
    }
    emit(json{{"type", "rec_done"}, {"frames", n}});
}
json Core::library_reply() {
    json effects = json::array();
    for (const EffectInfo* e : library()) {
        json params = json::object();
        for (const Param& p : e->params) {
            json d{{"default", p.def}, {"min", p.min}, {"max", p.max}, {"unit", p.unit}};
            if (!p.label.empty()) d["label"] = p.label;
            params[p.key] = d;
        }
        // no capture files in nam/: listed as missing (a preset keeps the pedal as a
        // "files missing" card; the Library leaves it out)
        const bool missing = is_nam(e->type) && nam_default(e->type).empty();
        // which theory curves it has: ask a throw-away instance
        EffectPtr probe = missing ? nullptr : blank_effect(e->type);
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
        if (missing) effects.back()["missing"] = true;
        if (!e->short_name.empty()) effects.back()["short_name"] = e->short_name;
        if (!e->resp_label.empty()) effects.back()["resp_label"] = e->resp_label;
        if (!e->resp_note.empty()) effects.back()["resp_note"] = e->resp_note;
    }
    return json{{"effects", effects}};
}

json Core::catalog_reply() {
    json entries = json::array();
    for (const IrEntry& e : ir_catalog())
        entries.push_back(json{{"mic", e.mic}, {"ts", e.ts}, {"dist", e.dist},
                               {"pos", e.pos.empty() ? json(nullptr) : json(e.pos)}, {"pres", e.pres}, {"path", e.path}});
    return json{{"entries", entries}};
}

json Core::nam_catalog_reply() {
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

json Core::theory_reply(const json& m) {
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

json Core::cab_view_reply(const json& m) {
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
void Core::status(json& st) {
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
    st["load"] = rnd(load, 1);
    st["cb_max_ms"] = rnd(cb_max, 2);
    st["worst_ms"] = rnd(worst_ns_.load() / 1e6, 2);
    st["dropouts"] = dropouts_.load();
    st["blocks"] = blocks_.load();
    st["over"] = over_.load();
    st["reopens"] = reopens.load();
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
}
// the tuner: pitch of the input (before the chain) over the latest 59 ms
json Core::tuner_status(size_t p) {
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

std::vector<json> Core::take_lines(std::string& buf) {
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
    std::vector<json> keep;
    std::vector<bool> skip(batch.size(), false);
    for (size_t i = batch.size(); i-- > 0;) {
        const json& m = batch[i];
        if (!m.is_object() || m.value("type", "") != "nam") continue;
        skip[i] = !later_nam.insert(m.value("id", "")).second;
    }
    for (size_t i = 0; i < batch.size(); ++i)
        if (!skip[i]) keep.push_back(std::move(batch[i]));
    return keep;
}

void Core::poll() {
    const uint64_t dr = dropouts_.load();
    if (dr != last_drop_) { last_drop_ = dr; say("dropout! total %llu", (unsigned long long)dr); }
    bool finish;
    { std::lock_guard<std::mutex> r(rec_mutex_); finish = rec_armed_ && (!rec_on_.load() || !live_.load()); }
    if (finish) finish_recording();
}

void Core::clear_rings() {
    for (float* r : {ring_in_, ring_out_, tap_in_, tap_out_}) std::fill(r, r + RING_N, 0.0f);
}
bool Core::riff_playing() {
    std::lock_guard<std::mutex> g(state_mutex_);
    return source_owner_->data != nullptr;
}

}  // namespace xp
