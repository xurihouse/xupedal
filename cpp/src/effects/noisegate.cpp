// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Noise gate: silence between notes. A fast envelope follower watches the
// guitar; the gate opens when it rises above Threshold and closes only when
// it falls below Threshold minus Hysteresis, and only after Hold has passed.
//
// 1. Envelope: a peak follower (instant rise, 10 ms fall), so the gate sees
//    a note at once but doesn't flicker on every zero crossing of the wave.
// 2. Hysteresis: two thresholds, open and close. With one, a note fading
//    through the threshold would open and close many times (chatter).
// 3. Hold: after the envelope drops below the close threshold the gate
//    waits Hold ms before it starts closing (keeps short gaps in a riff open).
// 4. The gain moves smoothly: opens in 0.5 ms (no click, keeps the pick
//    attack), closes over Release ms (the tail fades instead of chopping).
//    Closed = -80 dB, not zero.
// Per sample because the gain follows the envelope sample by sample.
#include <algorithm>
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"NoiseGate", "Noise gate", "dynamics", "theory", "",
                 "Silences the hiss and hum between notes: opens when you play above Threshold, "
                 "closes a little below it, after Hold, fading out over Release.",
                 "envelope followers, threshold and hysteresis, hold time, attack and release",
                 {{"threshold_db", "dB", "Threshold", -60.0, -90.0, -20.0},
                  {"hyst_db", "dB", "Hyst.", 6.0, 0.0, 20.0},
                  {"hold_ms", "ms", "Hold", 50.0, 0.0, 500.0},
                  {"release_ms", "ms", "Release", 80.0, 5.0, 1000.0}}};
    i.transfer_in = 0.004;                   // -48 dBFS: the threshold sits in view
    i.transfer_label = "out vs in for a steady note: zero below Threshold (gate shut)";
    return i;
}();

constexpr double FLOOR = 1e-4;              // -80 dB: "closed"
constexpr double DET_MS = 10.0, OPEN_MS = 0.5;

class NoiseGate final : public Effect {
public:
    explicit NoiseGate(double rate) : Effect(INFO, rate) {
        det_ = std::exp(-1.0 / (DET_MS / 1000 * rate));
        open_ = 1 - std::exp(-1.0 / (OPEN_MS / 1000 * rate));
        init();
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i) out[i] = std::abs(x[i]) >= thr_open_ ? x[i] : FLOOR * x[i];
        return true;
    }
protected:
    void update() override {
        thr_open_ = db_to_gain(v(0));
        thr_close_ = db_to_gain(v(0) - v(1));
        hold_n_ = static_cast<long>(v(2) / 1000 * rate);
        close_ = 1 - std::exp(-1.0 / (v(3) / 1000 * rate));
    }
    void process(double* x, int n) override {
        for (int k = 0; k < n; ++k) {
            const double a = std::abs(x[k]);
            env_ = std::max(a, env_ * det_);                     // 1. the envelope
            if (env_ >= thr_open_) { open_state_ = true; held_ = 0; }   // 2. open
            else if (open_state_ && env_ < thr_close_) {         //    below the lower threshold:
                if (++held_ > hold_n_) open_state_ = false;      // 3. close after Hold
            } else held_ = 0;
            const double target = open_state_ ? 1.0 : FLOOR;     // 4. smooth gain
            g_ += (target > g_ ? open_ : close_) * (target - g_);
            x[k] *= g_;
        }
    }
private:
    double env_ = 0, g_ = FLOOR, det_ = 0.99, open_ = 0.1, close_ = 0.001;
    double thr_open_ = 1e-3, thr_close_ = 5e-4;
    long hold_n_ = 0, held_ = 0;
    bool open_state_ = false;
};
}  // namespace
const EffectInfo& noisegate_info() { return INFO; }
EffectPtr make_noisegate(double rate) { return std::make_unique<NoiseGate>(rate); }
}  // namespace xp
