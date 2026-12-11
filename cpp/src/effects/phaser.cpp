// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Phaser (MXR Phase 90 style): the guitar goes through four first-order
// all-pass filters and is mixed with the dry signal. An all-pass passes every
// frequency at the same level but shifts its phase: 0 degrees far below its
// break frequency, 180 far above, 90 right at it. Four in a row shift up to
// 720 degrees, so at two frequencies the shift is exactly 180 and 540: there
// the delayed-in-phase copy cancels the dry guitar (two notches). An LFO moves
// the break frequency (here from ~150 Hz up to ~2.5 kHz, exponentially), the
// notches sweep: the phaser's swoosh. Feedback sends part of the output back
// to the input and sharpens the notches (the Phase 90's "script" mod and
// many later phasers have it).
//
// One first-order all-pass, per sample:  y = a*x + x1 - a*y1,
//   a = (tan(pi*fc/fs) - 1) / (tan(pi*fc/fs) + 1),  x1/y1 = last input/output.
// Per sample because fc moves every sample and the feedback is one sample long.
#include <array>
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Phaser", "Phaser", "modulation", "theory", "",
    "Four all-pass filters swept by an LFO, mixed with your guitar: two moving notches, "
    "the classic swoosh of a 70s phaser.",
    "all-pass filters and phase, notches from phase cancellation, feedback",
    {{"rate_hz", "Hz", "Rate", 0.5, 0.05, 5.0}, {"depth", "%", "Depth", 70.0, 0.0, 100.0},
     {"feedback", "%", "Feedback", 20.0, 0.0, 80.0}}};

constexpr double F_LO = 150.0, OCTAVES = 4.0;    // sweep 150 Hz .. 2.4 kHz at full depth
constexpr double MIX = 0.8;                       // (dry + wet) * 0.8: about as loud as bypass on a DI guitar

class Phaser final : public Effect {
public:
    explicit Phaser(double rate) : Effect(INFO, rate) { init(); }
protected:
    void update() override {
        dphase_ = 2 * PI * v(0) / rate;
        depth_ = v(1) / 100;
        fb_ = v(2) / 100;
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) {
            // LFO 0..1 (raised sine), break frequency swept in octaves
            const double lfo = 0.5 - 0.5 * std::cos(phase_);
            phase_ += dphase_;
            if (phase_ >= 2 * PI) phase_ -= 2 * PI;
            const double fc = F_LO * std::exp2(OCTAVES * depth_ * lfo);
            const double t = std::tan(PI * fc / rate);
            const double a = (t - 1) / (t + 1);
            double s = x[k] + fb_ * last_;        // feedback: one sample late
            for (int st = 0; st < 4; ++st) {
                const double y = a * s + x1_[st] - a * y1_[st];
                x1_[st] = s;
                y1_[st] = y;
                s = y;
            }
            last_ = s;
            x[k] = MIX * (x[k] + s);              // dry + phase-shifted: the notches
        }
    }
private:
    std::array<double, 4> x1_{}, y1_{};
    double phase_ = 0, dphase_ = 0, depth_ = 0, fb_ = 0, last_ = 0;
};
}  // namespace
const EffectInfo& phaser_info() { return INFO; }
EffectPtr make_phaser(double rate) { return std::make_unique<Phaser>(rate); }
}  // namespace xp
