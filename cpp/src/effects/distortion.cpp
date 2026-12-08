// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Distortion (RAT / DS-1 style): a high-pass and a gentle low-pass BEFORE the
// clipper decide what gets distorted; the clipper chops the wave flat at ±1
// (hard clipping: sharp corners, many high harmonics); Tone and a fixed 7 kHz
// low-pass AFTER it tame the fizz. See the old Python effects/distortion.py (in git history) for the long story.
#include <algorithm>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"Distortion", "Distortion", "distortion", "theory", "",
                 "Hard clipping: the wave's tops chopped off flat, with a tight high-pass "
                 "before and a tone filter after. Buzzier and more aggressive than overdrive.",
                 "hard clipping, filtering before and after the clipper",
                 {{"dist_db", "dB", "Distortion", 34.0, 10.0, 60.0},
                  {"tone_hz", "Hz", "Tone", 2500.0, 600.0, 8000.0},
                  {"level_db", "dB", "Level", -28.0, -40.0, 0.0}}};
    i.transfer_in = 0.1;
    i.transfer_label = "out = level · clip(gain · in, ±1)";
    return i;
}();

class Distortion final : public Effect {
public:
    explicit Distortion(double rate) : Effect(INFO, rate) {
        auto hp = butter(1, 120, true, rate), lp = butter(1, 5000, false, rate);
        pre_.set({hp[0], lp[0]});
        post_ = butter(2, 7000, false, rate)[0];
        init();
    }
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        out = sos_db({pre_.s[0], pre_.s[1], after_.s[0], post_}, f, rate);
        for (auto& d : out) d += v(0) + v(2);
        return true;
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i) out[i] = level_ * std::clamp(gain_ * x[i], -1.0, 1.0);
        return true;
    }
protected:
    void update() override {
        gain_ = db_to_gain(v(0));
        level_ = db_to_gain(v(2));
        after_.set({butter(1, v(1), false, rate)[0], post_});   // Tone + fixed low-pass, one cascade
    }
    void process(double* x, int n) override {
        pre_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] = std::clamp(gain_ * x[k], -1.0, 1.0);
        after_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] *= level_;
    }
private:
    Cascade<2> pre_, after_;
    Sos post_{};
    double gain_ = 1, level_ = 1;
};
}  // namespace
const EffectInfo& distortion_info() { return INFO; }
EffectPtr make_distortion(double rate) { return std::make_unique<Distortion>(rate); }
}  // namespace xp
