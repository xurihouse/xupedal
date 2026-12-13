// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The contract every Xupedal effect follows (the C++ twin of the old Python effects/base.py (in git history)).
//
// Threads: the engine's control thread creates effects and calls set(); the
// audio thread calls run(). set() only stores the new value in an atomic and
// bumps a version number; run() notices the new version at the start of the
// next block, copies the values and calls update() to recompute coefficients.
// So knob moves never lock and never allocate in the audio thread, and an
// effect never sees half-updated coefficients.
#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace xp {

struct Param {
    std::string key, unit, label;   // label: the name on the pedal ("" = made from the key)
    double def, min, max;
};

struct EffectInfo {
    std::string type, name, kind, origin = "theory", source, description, learn;
    std::vector<Param> params;
    double transfer_in = 1.0;                         // transfer curve: input -transfer_in..+transfer_in
    std::string transfer_label = "output vs input";
    std::vector<std::pair<std::string, int>> eq_bands; // EQ only: (knob, Hz)
    std::string short_name;                           // on Board cards, if the name is too long there ("" = name)
    std::string resp_label, resp_note;                // frequency response caption and note ("" = the drive pedals' default)
};

constexpr int MAX_PARAMS = 16;
constexpr int MAX_BLOCK = 4096;

class Effect {
public:
    Effect(const EffectInfo& info, double rate) : info(info), rate(rate) {}
    virtual ~Effect() = default;
    Effect(const Effect&) = delete;
    Effect& operator=(const Effect&) = delete;

    const EffectInfo& info;
    const double rate;
    std::atomic<bool> bypass{false};

    int index(const std::string& key) const {
        for (size_t i = 0; i < info.params.size(); ++i)
            if (info.params[i].key == key) return static_cast<int>(i);
        return -1;
    }
    // any thread: clamp to the knob's range; takes effect at the next block
    void set(int i, double value) {
        if (i < 0 || i >= static_cast<int>(info.params.size())) return;
        const Param& p = info.params[i];
        pending_[i].store(std::clamp(value, p.min, p.max), std::memory_order_relaxed);
        version_.fetch_add(1, std::memory_order_release);
    }
    double get(int i) const { return pending_[i].load(std::memory_order_relaxed); }

    // the thread that processes: apply new knob values, then one block, in place
    void run(double* x, int n) {
        prepare();
        process(x, n);
    }
    void prepare() {
        const unsigned v = version_.load(std::memory_order_acquire);
        if (v == seen_) return;
        seen_ = v;
        for (size_t i = 0; i < info.params.size(); ++i) values_[i] = pending_[i].load(std::memory_order_relaxed);
        update();
    }

    // theory curves (control thread, on an effect that isn't processing)
    virtual bool response_db(const std::vector<double>& freqs, std::vector<double>& out) { (void)freqs; (void)out; return false; }
    virtual bool transfer(const std::vector<double>& x, std::vector<double>& out) { (void)x; (void)out; return false; }

protected:
    virtual void update() {}                  // new knob values: recompute (no allocation!)
    virtual void process(double* x, int n) = 0;
    double v(int i) const { return values_[i]; }
    // call at the end of the derived constructor: defaults in, first update()
    void init() {
        for (size_t i = 0; i < info.params.size(); ++i) pending_[i].store(info.params[i].def);
        version_.fetch_add(1);
        prepare();
    }

private:
    std::array<std::atomic<double>, MAX_PARAMS> pending_{};
    std::array<double, MAX_PARAMS> values_{};
    std::atomic<unsigned> version_{1};
    unsigned seen_ = 0;
};

using EffectPtr = std::unique_ptr<Effect>;

// the library: every effect's description (built in + user pedals), and a factory by type name
std::vector<const EffectInfo*> library();
EffectPtr make_effect(const std::string& type, double rate);

// where irs/ lives (God's Cab); set once at startup
void set_root(const std::string& root);
const std::string& root_dir();

}  // namespace xp
