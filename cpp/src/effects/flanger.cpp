// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Flanger: a very short delay (about 0.2 to 15 ms) swept up and down by an
// LFO, mixed with the dry guitar, with part of the delayed signal fed back
// into the delay line (Regen).
//
// Adding a signal to a copy of itself delayed by d makes a comb filter:
// frequencies whose period fits d an odd number of half-periods cancel
// (notches at 1/(2d), 3/(2d), ...). Sweeping d sweeps the notches: the jet-
// plane "whoosh". Regen feeds the delayed signal back in, which turns the
// notches' opposite (the peaks between them) into sharp resonances: metallic.
// Negative Regen flips the feedback's sign and moves those peaks.
//
// Why per sample: with feedback, each sample written into the delay line
// depends on what came out of it d samples ago, and d is shorter than a
// block (down to ~10 samples). So unlike the Delay pedal, the loop can't be
// computed a block at a time: it runs sample by sample (fine in C++).
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Flanger", "Flanger", "modulation", "theory", "",
    "A very short delay swept by a slow LFO, mixed with your guitar and fed back into itself: "
    "a moving comb filter, from a gentle whoosh to a metallic jet.",
    "very short delays with feedback, comb filters, why some loops need sample-by-sample processing",
    {{"manual_ms", "ms", "Manual", 2.5, 0.3, 8.0}, {"depth", "%", "Depth", 70.0, 0.0, 100.0},
     {"rate_hz", "Hz", "Rate", 0.3, 0.05, 5.0}, {"regen", "%", "Regen", 50.0, -90.0, 90.0}}};

class Flanger final : public Effect {
public:
    explicit Flanger(double rate) : Effect(INFO, rate), buf_(BUF_N, 0.0) { init(); }
protected:
    void update() override {
        centre_ = v(0) / 1000 * rate;            // samples
        depth_ = v(1) / 100;
        dphase_ = v(2) / rate;                    // LFO cycles per sample
        fb_ = v(3) / 100;
        // dry + wet, scaled so switching it on doesn't jump in volume (measured on a
        // DI guitar); with feedback g the comb's peaks rise towards 1/(1-|g|), so
        // more Regen gets a little less gain
        gain_ = 1.0 - 0.5 * std::abs(fb_);
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) {
            // triangle LFO, -1..+1 (flangers sweep at an even speed)
            const double tri = 4 * std::abs(phase_ - 0.5) - 1;
            phase_ += dphase_;
            if (phase_ >= 1) phase_ -= 1;
            // delay between centre*(1 - 0.9*depth) and centre*(1 + 0.9*depth), at least 2 samples
            const double d = std::max(2.0, centre_ * (1 + 0.9 * depth_ * tri));
            const double pos = static_cast<double>(w_) - d;
            const double f0 = std::floor(pos), frac = pos - f0;
            const long i0 = static_cast<long>(f0) & MASK;
            const double wet = buf_[i0] * (1 - frac) + buf_[(i0 + 1) & MASK] * frac;
            buf_[w_] = x[k] + fb_ * wet;          // feedback: what came out goes back in
            w_ = (w_ + 1) & MASK;
            x[k] = gain_ * (x[k] + wet);
        }
    }
private:
    static constexpr long BUF_N = 1024, MASK = BUF_N - 1;   // 21 ms
    std::vector<double> buf_;
    long w_ = 0;
    double phase_ = 0.25, dphase_ = 0, centre_ = 0, depth_ = 0, fb_ = 0, gain_ = 1;
};
}  // namespace
const EffectInfo& flanger_info() { return INFO; }
EffectPtr make_flanger(double rate) { return std::make_unique<Flanger>(rate); }
}  // namespace xp
