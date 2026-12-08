// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Delay: a long circular buffer. What comes out after Time goes through the
// Tone low-pass and is fed back in (Repeats), so each echo is quieter and
// darker than the last. The loop delay (>= 50 ms) is longer than a block, so
// a whole block can be read before any of it is written (the old Python effects/delay.py (in git history)).
// A change of Time fades from the old read point to the new one over one block.
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Delay", "Delay", "delay", "theory", "",
    "Echoes: a copy of your guitar comes back after Time, and Repeats feeds it round again, "
    "each echo darker than the last.",
    "circular buffers, feedback and why it must stay below 1, filters inside a loop",
    {{"time_ms", "ms", "Time", 380.0, 50.0, 1000.0}, {"repeats", "%", "Repeats", 35.0, 0.0, 85.0},
     {"mix", "%", "Mix", 35.0, 0.0, 100.0}, {"tone_hz", "Hz", "Tone", 3000.0, 800.0, 10000.0}}};

class Delay final : public Effect {
public:
    explicit Delay(double rate) : Effect(INFO, rate), buf_(BUF_N, 0.0) { init(); }
protected:
    void update() override {
        d_ = static_cast<long>(std::nearbyint(v(0) / 1000 * rate));   // round half to even, like Python
        fb_ = v(1) / 100;
        mix_ = v(2) / 100;
        tone_.set(butter(1, v(3), false, rate));
    }
    void process(double* x, int n) override {
        double back[MAX_BLOCK];
        for (int k = 0; k < n; ++k) back[k] = buf_[(w_ - d_ + k) & MASK];
        if (d_now_ >= 0 && d_ != d_now_ && n <= 64) {     // Time changed: crossfade the read points
            for (int k = 0; k < n; ++k) {
                const double r = k / 64.0;
                back[k] = buf_[(w_ - d_now_ + k) & MASK] * (1 - r) + back[k] * r;
            }
        }
        d_now_ = d_;
        tone_.process(back, n);                           // back is now the (darker) echo
        for (int k = 0; k < n; ++k) {
            buf_[(w_ + k) & MASK] = x[k] + fb_ * back[k];
            x[k] = x[k] + mix_ * back[k];
        }
        w_ = (w_ + n) & MASK;
    }
private:
    static constexpr long BUF_N = 1 << 16, MASK = BUF_N - 1;
    std::vector<double> buf_;
    Cascade<1> tone_;
    long w_ = 0, d_ = 0, d_now_ = -1;
    double fb_ = 0, mix_ = 0;
};
}  // namespace
const EffectInfo& delay_info() { return INFO; }
EffectPtr make_delay(double rate) { return std::make_unique<Delay>(rate); }
}  // namespace xp
