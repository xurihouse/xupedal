// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Reverb (Freeverb): eight comb filters in parallel (a delay with feedback and
// a damping low-pass inside the loop) make a dense tail; four all-passes in
// series smear it smooth. Decay = comb feedback, Tone = damping, Mix = how much
// is added to the dry guitar. (the old Python effects/reverb.py (in git history) has the whole picture.)
#include <array>
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
constexpr std::array<int, 8> COMBS{1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};   // at 44.1 kHz
constexpr std::array<int, 4> ALLPASSES{556, 441, 341, 225};
constexpr long COMB_N = 2048, AP_N = 1024;
constexpr double IN_GAIN = 0.015, WET_GAIN = 1.8;

const EffectInfo INFO{
    "Reverb", "Reverb", "reverb", "theory", "",
    "A room's reflections, faked: eight comb filters in parallel make a tail, four "
    "all-passes smear it smooth.",
    "comb and all-pass filters, damping, feedback networks",
    {{"decay", "%", "Decay", 60.0, 0.0, 100.0}, {"tone", "%", "Tone", 50.0, 0.0, 100.0},
     {"mix", "%", "Mix", 25.0, 0.0, 100.0}}};

class Reverb final : public Effect {
public:
    explicit Reverb(double rate) : Effect(INFO, rate) {
        const double s = rate / 44100;
        for (size_t c = 0; c < COMBS.size(); ++c) {
            cd_[c] = static_cast<long>(std::nearbyint(COMBS[c] * s));
            cbuf_[c].assign(COMB_N, 0.0);
        }
        for (size_t a = 0; a < ALLPASSES.size(); ++a) {
            ad_[a] = static_cast<long>(std::nearbyint(ALLPASSES[a] * s));
            abuf_[a].assign(AP_N, 0.0);
        }
        init();
    }
protected:
    void update() override {
        fb_ = 0.70 + 0.27 * v(0) / 100;
        damp_ = 0.7 * (1 - v(1) / 100) + 0.02;
        b0_ = 1 - damp_;
        mix_ = v(2) / 100;
    }
    void process(double* x, int n) override {
        const long cm = COMB_N - 1, am = AP_N - 1;
        const double gain = mix_ * WET_GAIN;
        for (int k = 0; k < n; ++k) {
            double y = 0;
            for (size_t c = 0; c < COMBS.size(); ++c) {     // the combs (all delays > a block)
                const double r = cbuf_[c][(w_ - cd_[c] + k) & cm];
                const double damped = b0_ * r + zc_[c];   // one-pole low-pass in the loop
                zc_[c] = damp_ * damped;
                cbuf_[c][(w_ + k) & cm] = IN_GAIN * x[k] + fb_ * damped;
                y += r;
            }
            for (size_t a = 0; a < ALLPASSES.size(); ++a) {  // the all-passes, in series
                const double back = abuf_[a][(w_ - ad_[a] + k) & am];
                abuf_[a][(w_ + k) & am] = y + 0.5 * back;
                y = back - y;
            }
            x[k] = x[k] + gain * y;
        }
        w_ = (w_ + n) & (COMB_N * AP_N - 1);
    }
private:
    std::array<long, 8> cd_{};
    std::array<long, 4> ad_{};
    std::array<std::vector<double>, 8> cbuf_;
    std::array<std::vector<double>, 4> abuf_;
    std::array<double, 8> zc_{};
    long w_ = 0;
    double fb_ = 0, damp_ = 0, b0_ = 1, mix_ = 0;
};
}  // namespace
const EffectInfo& reverb_info() { return INFO; }
EffectPtr make_reverb(double rate) { return std::make_unique<Reverb>(rate); }
}  // namespace xp
