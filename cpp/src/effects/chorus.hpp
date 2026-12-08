// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The modulated delay line shared by Chorus and Vibrato: a circular buffer,
// a sine LFO sweeping the delay around a centre, and a fractional read with
// linear interpolation. Chorus mixes it with the dry guitar; Vibrato plays
// only the delayed copy. (the old Python effects/chorus.py (in git history) explains it step by step.)
#pragma once
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {

class ModDelay : public Effect {
public:
    ModDelay(const EffectInfo& info, double rate, double base_ms)
        : Effect(info, rate), base_ms_(base_ms), buf_(BUF_N, 0.0) {}
protected:
    static constexpr int BUF_N = 2048;          // 42.7 ms; a power of two: wrap = bit mask
    static constexpr long MASK = BUF_N - 1;
    void set_lfo(double rate_hz, double depth_ms, double wet, double dry) {
        dphase_ = 2 * PI * rate_hz / rate;
        base_ = base_ms_ / 1000 * rate;
        depth_ = depth_ms / 1000 * rate;
        wet_ = wet;
        dry_ = dry;
    }
    void process(double* x, int n) override {
        // 1. write the whole block first (as the Python version does)
        for (int k = 0; k < n; ++k) buf_[(w_ + k) & MASK] = x[k];
        for (int k = 0; k < n; ++k) {
            // 2. the LFO, continuing from the last block's phase
            const double lfo = std::sin(phase_ + dphase_ * k);
            // 3. where to read: "delay samples ago", fractional
            const double pos = static_cast<double>(w_ + k) - (base_ + depth_ * lfo);
            const double f0 = std::floor(pos);
            const double frac = pos - f0;
            const long i0 = static_cast<long>(f0) & MASK, i1 = (i0 + 1) & MASK;
            // 4. linear interpolation between the two stored samples around pos
            const double wet = buf_[i0] * (1.0 - frac) + buf_[i1] * frac;
            x[k] = dry_ * x[k] + wet_ * wet;
        }
        phase_ = std::fmod(phase_ + dphase_ * n, 2 * PI);
        w_ = (w_ + n) & MASK;
    }
private:
    double base_ms_;
    std::vector<double> buf_;
    long w_ = 0;
    double phase_ = 0, dphase_ = 0, base_ = 0, depth_ = 0, wet_ = 0, dry_ = 1;
};

}  // namespace xp
