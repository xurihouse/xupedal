// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Fuzz (Fuzz Face / Big Muff style): huge gain into a lopsided clipper (top
// flat at +1, bottom at -0.45) with a small bias added first. The bias makes
// the wave's halves unequal in time, which is what brings the even harmonics
// (the octave) and makes dying notes sputter. Then a Big Muff tone (a blend of
// a low-pass and a high-pass: one biquad) and a DC blocker. See the old Python effects/fuzz.py (in git history).
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
constexpr double NEG = 0.45, BIAS = 0.004;

const EffectInfo INFO = [] {
    EffectInfo i{"Fuzz", "Fuzz", "fuzz", "theory", "",
                 "Huge gain into a lopsided clipper: an almost square, sustaining wave with "
                 "even harmonics, and a Big Muff style tone that scoops the mids.",
                 "extreme clipping, asymmetry and even harmonics, DC blocking, tone blends",
                 {{"fuzz_db", "dB", "Fuzz", 50.0, 20.0, 70.0},
                  {"tone", "%", "Tone", 50.0, 0.0, 100.0},
                  {"level_db", "dB", "Volume", -19.0, -40.0, 0.0}}};
    i.transfer_in = 0.1;
    i.transfer_label = "out = volume · clip(gain · (in + bias)): top +1, bottom -0.45";
    return i;
}();

inline double lopsided(double y) { return y >= 0 ? std::tanh(y) : NEG * std::tanh(y / NEG); }

class Fuzz final : public Effect {
public:
    explicit Fuzz(double rate) : Effect(INFO, rate) {
        pre_.set(butter(1, 90, true, rate));
        butter1_ba(400, false, rate, bl_, al_);
        butter1_ba(1200, true, rate, bh_, ah_);
        dc_ = butter(1, 20, true, rate)[0];
        init();
    }
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        out = sos_db({pre_.s[0], after_.s[0], after_.s[1]}, f, rate);
        for (auto& d : out) d += v(0) + v(2);
        return true;
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i) out[i] = level_ * clip(x[i]);
        return true;
    }
protected:
    void update() override {
        gain_ = db_to_gain(v(0));
        level_ = db_to_gain(v(2));
        const double t = v(1) / 100;
        // (1-t)*bl/al + t*bh/ah = ((1-t)*bl*ah + t*bh*al) / (al*ah): two first-order
        // filters added are one second-order filter
        const double b[3] = {(1 - t) * bl_[0] * ah_[0] + t * bh_[0] * al_[0],
                             (1 - t) * (bl_[0] * ah_[1] + bl_[1] * ah_[0]) + t * (bh_[0] * al_[1] + bh_[1] * al_[0]),
                             (1 - t) * bl_[1] * ah_[1] + t * bh_[1] * al_[1]};
        const double a[3] = {al_[0] * ah_[0], al_[0] * ah_[1] + al_[1] * ah_[0], al_[1] * ah_[1]};
        after_.set({Sos{b[0] / a[0], b[1] / a[0], b[2] / a[0], a[0] / a[0], a[1] / a[0], a[2] / a[0]}, dc_});
        rest_ = lopsided(gain_ * BIAS);
    }
    void process(double* x, int n) override {
        pre_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] = clip(x[k]);
        after_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] *= level_;
    }
private:
    // bias, gain, clipper; minus where silence lands, so no input gives no output
    double clip(double x) const { return lopsided(gain_ * (x + BIAS)) - rest_; }
    Cascade<1> pre_;
    Cascade<2> after_;
    double bl_[2], al_[2], bh_[2], ah_[2];
    Sos dc_{};
    double gain_ = 1, level_ = 1, rest_ = 0;
};
}  // namespace
const EffectInfo& fuzz_info() { return INFO; }
EffectPtr make_fuzz(double rate) { return std::make_unique<Fuzz>(rate); }
}  // namespace xp
