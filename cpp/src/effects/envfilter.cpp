// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Envelope filter (auto-wah): how hard you pick moves a resonant filter.
//
// 1. Envelope follower: |x| smoothed, rising in 4 ms, falling over Decay.
// 2. Sensitivity scales it; the result (0..1) moves the filter's cut-off
//    from 200 Hz up to 3.2 kHz (4 octaves, exponential: equal knob turns
//    give equal musical steps). Pick hard: the filter opens ("wow"), then
//    closes as the note dies.
// 3. The filter: a state-variable filter (SVF), which gives low-pass and
//    band-pass outputs at once and stays stable while its cut-off moves
//    every sample. This is the "TPT" (topology-preserving transform) form:
//        g = tan(pi fc / fs),  k = 1 / Q
//        hp = (x - (k + g) s1 - s2) / (1 + g (k + g))
//        bp = g hp + s1;  lp = g bp + s2;  s1 = g hp + bp;  s2 = g bp + lp
//    Peak is Q: the bump at the cut-off that makes the "quack".
// 4. Mode blends the low-pass (round, keeps the bass) into the band-pass
//    (thin, vocal); both peak at Q (= Peak) at the cut-off. The output is turned down by Peak^-0.4, so a higher
//    Peak doesn't make the pedal much louder than bypass.
// Per sample because the cut-off moves every sample.
#include <algorithm>
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"EnvelopeFilter", "Envelope filter", "filter", "theory", "",
                 "An auto-wah: the harder you pick, the higher a resonant filter opens, then "
                 "it closes as the note fades.",
                 "envelope followers driving a filter, state-variable filters, resonance (Q)",
                 {{"sens", "%", "Sensitivity", 50.0, 0.0, 100.0}, {"peak", "", "Peak", 5.0, 0.7, 12.0},
                  {"decay_ms", "ms", "Decay", 150.0, 20.0, 800.0}, {"mode", "%", "Mode", 0.0, 0.0, 100.0}}};
    i.short_name = "Env filter";
    i.resp_label = "the filter halfway up its sweep";
    i.resp_note = "It moves with your playing: from 200 Hz at rest up to 3.2 kHz when you pick hard. Peak is the bump at the cut-off.";
    return i;
}();

constexpr double F_LO = 200.0, OCTAVES = 4.0, ATTACK_MS = 4.0;

class EnvFilter final : public Effect {
public:
    explicit EnvFilter(double rate) : Effect(INFO, rate) {
        att_ = 1 - std::exp(-1.0 / (ATTACK_MS / 1000 * rate));
        init();
    }
    // the filter halfway up its sweep (it moves with your playing)
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        const double fc = F_LO * std::exp2(OCTAVES * 0.5);
        out.resize(f.size());
        for (size_t i = 0; i < f.size(); ++i) {
            // the analog prototype: lp = 1/(s^2 + k s + 1), bp = s/(...), s = j f/fc
            const cd s(0.0, f[i] / fc);
            const cd d = s * s + k_ * s + 1.0;
            const cd h = (1 - mode_) / d + mode_ * s / d;
            out[i] = 20 * std::log10(std::max(std::abs(out_ * h), 1e-12));
        }
        return true;
    }
protected:
    void update() override {
        sens_ = db_to_gain(-10 + 0.5 * v(0));     // -10..+40 dB on the envelope
        k_ = 1 / v(1);
        rel_ = 1 - std::exp(-1.0 / (v(2) / 1000 * rate));
        mode_ = v(3) / 100;
        out_ = std::pow(v(1), -0.4);              // more Peak = louder bump: turn it down to about bypass level
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) {
            const double a = std::abs(x[k]);
            env_ += (a > env_ ? att_ : rel_) * (a - env_);                       // 1.
            const double e = std::min(1.0, env_ * sens_);                        // 2.
            const double fc = F_LO * std::exp2(OCTAVES * e);
            const double g = std::tan(PI * fc / rate);                           // 3.
            const double hp = (x[k] - (k_ + g) * s1_ - s2_) / (1 + g * (k_ + g));
            const double bp = g * hp + s1_;
            const double lp = g * bp + s2_;
            s1_ = g * hp + bp;
            s2_ = g * bp + lp;
            x[k] = out_ * ((1 - mode_) * lp + mode_ * bp);                        // 4.
        }
    }
private:
    double env_ = 0, att_ = 0.01, rel_ = 0.001, sens_ = 1, k_ = 0.2, mode_ = 0, out_ = 1, s1_ = 0, s2_ = 0;
};
}  // namespace
const EffectInfo& envfilter_info() { return INFO; }
EffectPtr make_envfilter(double rate) { return std::make_unique<EnvFilter>(rate); }
}  // namespace xp
