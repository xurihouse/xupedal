// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Tremolo: the volume follows an LFO. gain = 1 - depth * (1 - shaped) / 2,
// where shaped = tanh(k * sin) / tanh(k) bends the sine towards a square as
// Shape goes up (k from 0.01 to 30). A make-up gain of 1 / RMS(gain over one
// cycle) keeps the average loudness the same as bypass.
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Tremolo", "Tremolo", "modulation", "theory", "",
    "The volume rises and falls with a slow LFO, from a smooth pulse (sine) to a choppy "
    "on-off (square).",
    "amplitude modulation, LFO shapes",
    {{"rate_hz", "Hz", "Rate", 5.0, 1.0, 12.0}, {"depth", "%", "Depth", 50.0, 0.0, 100.0},
     {"shape", "%", "Shape", 20.0, 0.0, 100.0}}};

class Tremolo final : public Effect {
public:
    explicit Tremolo(double rate) : Effect(INFO, rate) { init(); }
protected:
    void update() override {
        dphase_ = 2 * PI * v(0) / rate;
        depth_ = v(1) / 100;
        const double s = v(2) / 100;
        k_ = 0.01 + 30 * s * s;
        tk_ = std::tanh(k_);
        double sum = 0;                           // RMS of the gain over one LFO cycle
        for (int i = 0; i < 512; ++i) {
            const double g = gain_of(std::sin(i * (2 * PI / 512)));
            sum += g * g;
        }
        makeup_ = 1 / std::max(std::sqrt(sum / 512), 1e-3);
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) x[k] *= gain_of(std::sin(phase_ + dphase_ * k)) * makeup_;
        phase_ = std::fmod(phase_ + dphase_ * n, 2 * PI);
    }
private:
    double gain_of(double lfo) const { return 1 - depth_ * (1 - std::tanh(k_ * lfo) / tk_) / 2; }
    double phase_ = 0, dphase_ = 0, depth_ = 0, k_ = 0.01, tk_ = 1, makeup_ = 1;
};
}  // namespace
const EffectInfo& tremolo_info() { return INFO; }
EffectPtr make_tremolo(double rate) { return std::make_unique<Tremolo>(rate); }
}  // namespace xp
