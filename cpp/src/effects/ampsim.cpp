// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Amp sim: a valve guitar amp in four blocks, as its circuit is drawn.
// (No speaker: put Cab sim or God's Cab after it.)
//
// 1. Preamp, two triode stages. Each: gain, then a lopsided soft clipper
//    tanh(v + bias) - tanh(bias): a triode clips its two halves differently
//    (grid current on one side, cut-off on the other), which brings even
//    harmonics. Between them the coupling capacitor (a 150 Hz high-pass:
//    keeps the bass from turning to mud when it distorts) and the stray
//    capacitance of the valve (a low-pass near 8 kHz). Gain splits between
//    the stages: the first does most of it, the second adds the crunch.
// 2. Tone stack: the classic passive three-knob network (Treble, Bass,
//    Middle pots, three capacitors, a slope resistor). Its transfer function
//    comes from the circuit's node equations (worked out with sympy, checked
//    against a numeric solve; Yeh & Smith did the same for this network in
//    their DAFx 2006 paper on discretizing tone stacks): third order,
//        H(s) = (b1 s + b2 s^2 + b3 s^3) / (1 + a1 s + a2 s^2 + a3 s^3)
//    with b's and a's sums of R*C products and the pot positions t, m, l.
//    The knobs interact (as in the real amp) and it is never flat: even at
//    noon there is a scoop around 500-800 Hz. Turned into a digital filter
//    with the bilinear transform s = 2 fs (1 - 1/z) / (1 + 1/z).
// 3. Power amp: Master drives a push-pull output stage: symmetric soft
//    clipping (push-pull cancels the even harmonics), and sag: when you play
//    hard, the power supply droops and the stage clips earlier, so loud
//    chords squash and bloom. Here: headroom = 1 - sag * envelope.
// 4. Level: the output volume.
// Oversampling: clipping makes harmonics far above 24 kHz that would fold
// back as inharmonic noise (aliasing). So the amp runs at 4x the rate
// (192 kHz): zeros between the samples, an 8th-order low-pass at 16 kHz
// before and after, and every 4th sample kept.
#include <algorithm>
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"AmpSim", "Amp sim", "amp", "theory", "",
                 "A valve amp from its circuit: two triode preamp stages, the classic "
                 "three-knob tone stack and a power amp that sags. Add a cab after it.",
                 "preamp stages and asymmetric clipping, tone stacks from circuit equations, "
                 "power amp sag, oversampling",
                 {{"gain", "", "Gain", 5.0, 0.0, 10.0}, {"bass", "", "Bass", 5.0, 0.0, 10.0},
                  {"middle", "", "Middle", 5.0, 0.0, 10.0}, {"treble", "", "Treble", 5.0, 0.0, 10.0},
                  {"master", "", "Master", 5.0, 0.0, 10.0}, {"sag", "", "Sag", 5.0, 0.0, 10.0},
                  {"level_db", "dB", "Level", -21.0, -40.0, 10.0}}};
    i.transfer_in = 0.1;
    i.transfer_label = "both preamp stages and the power amp, filters and sag left out";
    i.resp_label = "the tone stack alone";
    i.resp_note = "Bass, Middle and Treble on the circuit's own curve: it is never flat (a dip near 500-800 Hz even at 5), and the knobs change each other.";
    return i;
}();

constexpr int OS = 4;
constexpr double BIAS = 0.3;
// tone stack parts (a common British-style set)
constexpr double R1 = 220e3, R2 = 1e6, R3 = 22e3, R4 = 33e3, C1 = 470e-12, C2 = 22e-9, C3 = 22e-9;

inline double triode(double v) { return std::tanh(v + BIAS) - std::tanh(BIAS); }

class AmpSim final : public Effect {
public:
    explicit AmpSim(double rate) : Effect(INFO, rate), fs_(rate * OS), buf_(OS * MAX_BLOCK, 0.0) {
        std::vector<Sos> aa = butter(4, 16000, false, fs_);
        aa.insert(aa.end(), aa.begin(), aa.end());          // 8th order
        up_.set(aa);
        down_.set(aa);
        in_hp_.set(butter(1, 30, true, fs_));
        mid_hp_.set(butter(1, 150, true, fs_));
        mid_lp_.set(butter(1, 8000, false, fs_));
        out_lp_.set(butter(1, 6000, false, fs_));
        sag_att_ = 1 - std::exp(-1.0 / (0.010 * fs_));
        sag_rel_ = 1 - std::exp(-1.0 / (0.150 * fs_));
        init();
    }
    // the tone stack alone (the part the Bass/Middle/Treble knobs shape)
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        out.resize(f.size());
        for (size_t i = 0; i < f.size(); ++i) {
            const cd s(0.0, 2 * PI * f[i]);
            const cd num = ((tb_[3] * s + tb_[2]) * s + tb_[1]) * s + tb_[0];
            const cd den = ((ta_[3] * s + ta_[2]) * s + ta_[1]) * s + ta_[0];
            out[i] = 20 * std::log10(std::max(std::abs(num / den), 1e-12));
        }
        return true;
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i)
            out[i] = level_ * std::tanh(master_ * triode(g2_ * triode(g1_ * x[i])));
        return true;
    }
protected:
    void update() override {
        const double drive_db = 6 * v(0);                 // 0..60 dB in all
        g1_ = db_to_gain(6 + 0.6 * drive_db);
        g2_ = db_to_gain(-6 + 0.4 * drive_db);
        tone_stack(v(3) / 10, v(2) / 10, v(1) / 10);
        master_ = db_to_gain(-12 + 3.6 * v(4));           // -12..+24 dB into the power amp
        sag_ = 0.08 * v(5);                               // headroom down to 1 - 0.8
        level_ = db_to_gain(v(6));
    }
    void process(double* x, int n) override {
        const int m = n * OS;
        double* u = buf_.data();
        for (int k = 0; k < n; ++k) {                     // upsample: the sample, then zeros
            u[OS * k] = OS * x[k];
            for (int j = 1; j < OS; ++j) u[OS * k + j] = 0;
        }
        up_.process(u, m);
        in_hp_.process(u, m);
        for (int k = 0; k < m; ++k) u[k] = triode(g1_ * u[k]);     // stage 1
        mid_hp_.process(u, m);
        mid_lp_.process(u, m);
        for (int k = 0; k < m; ++k) u[k] = triode(g2_ * u[k]);     // stage 2
        out_lp_.process(u, m);
        for (int k = 0; k < m; ++k) {                              // tone stack, 3rd order (TDF-II)
            const double y = tz_b_[0] * u[k] + z_[0];
            z_[0] = tz_b_[1] * u[k] - tz_a_[1] * y + z_[1];
            z_[1] = tz_b_[2] * u[k] - tz_a_[2] * y + z_[2];
            z_[2] = tz_b_[3] * u[k] - tz_a_[3] * y;
            u[k] = y;
        }
        for (int k = 0; k < m; ++k) {                              // power amp with sag
            const double h = 1 - sag_ * std::min(env_, 1.0);
            const double y = h * std::tanh(master_ * u[k] / h);
            const double a = std::abs(y);
            env_ += (a > env_ ? sag_att_ : sag_rel_) * (a - env_);
            u[k] = y;
        }
        down_.process(u, m);
        for (int k = 0; k < n; ++k) x[k] = level_ * u[OS * k];     // keep every 4th
    }
private:
    // t, m, l: treble, middle, bass pot positions 0..1
    void tone_stack(double t, double m, double l) {
        t = std::clamp(t, 1e-3, 1.0);
        m = std::clamp(m, 1e-3, 1.0);
        l = std::clamp(l * l, 1e-4, 1.0);                 // the bass pot is a log (audio) taper
        tb_ = {0.0,
               C1 * R1 * t + C1 * R2 * l + C1 * R3 * m + C2 * R2 * l + C2 * R3 * m + C3 * R3 * m,
               C1 * C2 * R1 * R2 * l + C1 * C2 * R1 * R3 * m + C1 * C2 * R1 * R4 * t + C1 * C2 * R2 * R4 * l +
                   C1 * C2 * R3 * R4 * m + C1 * C3 * R1 * R3 * m + C1 * C3 * R1 * R4 * t + C1 * C3 * R2 * R3 * l * m +
                   C1 * C3 * R2 * R4 * l + C1 * C3 * R3 * R4 * m + C2 * C3 * R2 * R3 * l * m,
               C1 * C2 * C3 * R2 * l * (R1 * R3 * m + R1 * R4 * t + R3 * R4 * m)};
        ta_ = {1.0,
               C1 * R1 + C1 * R2 * l + C1 * R3 * m + C2 * R2 * l + C2 * R3 * m + C2 * R4 + C3 * R3 * m + C3 * R4,
               C1 * C2 * R1 * R2 * l + C1 * C2 * R1 * R3 * m + C1 * C2 * R1 * R4 + C1 * C2 * R2 * R4 * l +
                   C1 * C2 * R3 * R4 * m + C1 * C3 * R1 * R3 * m + C1 * C3 * R1 * R4 + C1 * C3 * R2 * R3 * l * m +
                   C1 * C3 * R2 * R4 * l + C1 * C3 * R3 * R4 * m + C2 * C3 * R2 * R3 * l * m + C2 * C3 * R2 * R4 * l,
               C1 * C2 * C3 * R2 * l * (R1 * R3 * m + R1 * R4 + R3 * R4 * m)};
        // bilinear transform, c = 2 fs: each s^k becomes c^k (1-1/z)^k (1+1/z)^(3-k) / (1+1/z)^3
        const double c = 2 * fs_, c2 = c * c, c3 = c2 * c;
        auto bl = [&](const std::array<double, 4>& p, std::array<double, 4>& q) {
            q[0] = p[0] + p[1] * c + p[2] * c2 + p[3] * c3;
            q[1] = 3 * p[0] + p[1] * c - p[2] * c2 - 3 * p[3] * c3;
            q[2] = 3 * p[0] - p[1] * c - p[2] * c2 + 3 * p[3] * c3;
            q[3] = p[0] - p[1] * c + p[2] * c2 - p[3] * c3;
        };
        std::array<double, 4> B, A;
        bl(tb_, B);
        bl(ta_, A);
        for (int i = 0; i < 4; ++i) { tz_b_[i] = B[i] / A[0]; tz_a_[i] = A[i] / A[0]; }
    }
    const double fs_;
    std::vector<double> buf_;
    Cascade<8> up_, down_;
    Cascade<1> in_hp_, mid_hp_, mid_lp_, out_lp_;
    std::array<double, 4> tb_{}, ta_{}, tz_b_{}, tz_a_{};
    std::array<double, 3> z_{};
    double g1_ = 1, g2_ = 1, master_ = 1, sag_ = 0, level_ = 1, env_ = 0, sag_att_ = 0, sag_rel_ = 0;
};
}  // namespace
const EffectInfo& ampsim_info() { return INFO; }
EffectPtr make_ampsim(double rate) { return std::make_unique<AmpSim>(rate); }
}  // namespace xp
