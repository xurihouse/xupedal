// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Compressor (Dyna Comp / Keeley style): loud notes are turned down, quiet
// ones (and the tail of a note) are brought up, so everything sustains at a
// more even level.
//
// 1. An envelope follower tracks how loud the guitar is right now: it rises
//    fast when the level jumps (Attack) and falls slowly (release, 150 ms).
// 2. The gain computer: above a threshold, every dB of input gives only
//    1/ratio dB of output. Sustain sets both: more sustain = lower threshold
//    and higher ratio (from -24 dB, 2:1 to -54 dB, 10:1).
// 3. Make-up gain: a note whose envelope is at -30 dBFS (a normal DI note:
//    picks peak higher, but the envelope of a held note sits around there)
//    comes out at the same level as it went in, so quieter notes and tails
//    end up louder: that's the sustain.
// 4. Blend mixes the compressed sound with the dry guitar (parallel
//    compression: keeps the pick attack); Level is the output volume.
// Per sample because the gain follows the envelope sample by sample.
#include <algorithm>
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"Compressor", "Compressor", "dynamics", "theory", "",
                 "Turns loud notes down and lifts quiet ones and the tails of notes: even "
                 "level and long sustain, with a Blend to keep the pick attack.",
                 "envelope followers, gain computers (threshold, ratio), attack and release, parallel compression",
                 {{"sustain", "%", "Sustain", 50.0, 0.0, 100.0}, {"attack_ms", "ms", "Attack", 10.0, 0.5, 50.0},
                  {"level_db", "dB", "Level", 0.0, -20.0, 20.0}, {"blend", "%", "Blend", 100.0, 0.0, 100.0}}};
    i.transfer_in = 0.1;
    i.transfer_label = "out vs in for a steady note (after the envelope settles)";
    return i;
}();

constexpr double REF_DB = -30.0, RELEASE_MS = 150.0;

class Compressor final : public Effect {
public:
    explicit Compressor(double rate) : Effect(INFO, rate) { init(); }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i)    // a steady level: the envelope equals |x|
            out[i] = level_ * (blend_ * x[i] * gain_at(std::abs(x[i])) + (1 - blend_) * x[i]);
        return true;
    }
protected:
    void update() override {
        const double s = v(0) / 100;
        thr_db_ = -24.0 - 30.0 * s;
        ratio_ = 2.0 + 8.0 * s;
        makeup_db_ = std::max(0.0, REF_DB - thr_db_) * (1 - 1 / ratio_);   // a -30 dB note comes out at -30 dB
        att_ = 1 - std::exp(-1.0 / (v(1) / 1000 * rate));
        rel_ = 1 - std::exp(-1.0 / (RELEASE_MS / 1000 * rate));
        level_ = db_to_gain(v(2));
        blend_ = v(3) / 100;
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) {
            const double a = std::abs(x[k]);
            env_ += (a > env_ ? att_ : rel_) * (a - env_);       // the envelope follower
            const double comp = x[k] * gain_at(env_);
            x[k] = level_ * (blend_ * comp + (1 - blend_) * x[k]);
        }
    }
private:
    // the gain computer: linear gain for an envelope level (linear)
    double gain_at(double env) const {
        const double in_db = 20 * std::log10(std::max(env, 1e-9));
        const double over = std::max(0.0, in_db - thr_db_);
        return db_to_gain(makeup_db_ - over * (1 - 1 / ratio_));
    }
    double env_ = 0, thr_db_ = -40, ratio_ = 4, makeup_db_ = 0, att_ = 0.1, rel_ = 0.01, level_ = 1, blend_ = 1;
};
}  // namespace
const EffectInfo& compressor_info() { return INFO; }
EffectPtr make_compressor(double rate) { return std::make_unique<Compressor>(rate); }
}  // namespace xp
