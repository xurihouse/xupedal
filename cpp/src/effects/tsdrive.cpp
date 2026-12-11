// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Japanese Drive (type "TSDrive"): a theory model of the Tube Screamer's clipping stage (TS808/TS9),
// built after docs/studies/ts9-vs-overdrive showed what our Overdrive misses.
//
// The circuit: a non-inverting op-amp. Its ground leg is 4.7k + 47 nF, so
// only frequencies above ~720 Hz get the big gain (the bass stays clean: the
// mid hump). Its feedback is Drive (51k + pot) in parallel with two diodes
// and 51 pF. The op-amp output is the input PLUS the voltage across that
// feedback, so:
//
//     out = in + Vd(i),   i = (in high-passed at 720 Hz) / 4.7k
//
// where Vd is the diode voltage that lets the current i through Rf and the
// diodes: i = Vd/Rf + Is1(e^(Vd/nVt) - 1) - Is2(e^(-Vd/nVt) - 1).
// Small notes: Vd = i·Rf (clean gain). Loud notes: Vd stops near ±0.6 V and
// the clean "in" keeps growing: the dynamics the TS keeps and tanh loses.
// Is2 = 2·Is1 (two slightly mismatched diodes) gives the even harmonics.
// The equation has no closed form, so it is solved per sample by Newton's
// method (with bisection as a safety net), starting from the last sample.
// Two more limits of the real box: coupling capacitors cut the deep bass
// (a 60 Hz high-pass first), and the op-amp can't swing past its 9 V supply:
// its output stops softly near ±3.5 V (only loud playing gets there; the
// TS9 capture shows it as THD rising again near 0 dBFS).
// Then a 1-pole low-pass Tone (the fit found ~1.3-1.6 kHz) and Level.
// Digital to volts: 0 dBFS = 16.3 dBu, as the TONE3000 TS9 captures.
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const double VREF = std::sqrt(1.2) * std::pow(10.0, 16.3 / 20.0);  // volts at 0 dBFS peak: 16.3 dBu, 0 dBu = sqrt(0.6) V rms
constexpr double RG = 4700.0;             // ground leg resistor
constexpr double CG = 47e-9;              // ground leg capacitor -> 720 Hz
constexpr double CF = 51e-12;             // feedback capacitor
constexpr double IS1 = 2.52e-9;           // 1N914 saturation current
constexpr double IS2 = 2.0 * IS1;         // its slightly different partner
constexpr double NVT = 1.752 * 0.02585;   // emission coefficient x thermal voltage
constexpr double VRAIL = 3.5;             // op-amp output swing on 9 V
constexpr double BASS_HZ = 60.0;          // coupling capacitors

const EffectInfo INFO = [] {
    EffectInfo i{"TSDrive", "Japanese Drive", "overdrive", "theory", "",
                 "A classic mid-boost overdrive built from its circuit: the clean signal plus a "
                 "diode-clipped copy of its mids and highs. Keeps the dynamics and the mid hump.",
                 "clean + clipped (op-amp feedback clipping), diode equation solved by Newton, op-amp rails",
                 {{"drive_db", "dB", "Drive", 24.0, 10.0, 44.0},
                  {"tone_hz", "Hz", "Tone", 1350.0, 500.0, 5000.0},
                  {"level_db", "dB", "Level", 0.0, -24.0, 12.0}}};
    i.transfer_in = 0.1;
    i.transfer_label = "out = level · rails(in + diodes(drive · in))";
    return i;
}();

// the op-amp's output near its rails: y up to ~±3 V passes, then bends to ±VRAIL
inline double rails(double y) {
    const double r = y / VRAIL, r2 = r * r;
    return y / std::sqrt(std::sqrt(1.0 + r2 * r2));
}

// diode voltage for the feedback current i (amps) with feedback resistor rf;
// v0: starting guess (the last sample's answer)
inline double diode_v(double i, double rf, double v0) {
    double lo, hi;
    if (i >= 0) { lo = 0; hi = std::min(i * rf, NVT * std::log1p(i / IS1)); }
    else        { hi = 0; lo = std::max(i * rf, -NVT * std::log1p(-i / IS2)); }
    if (hi - lo < 1e-15) return 0.5 * (lo + hi);
    double v = (v0 > lo && v0 < hi) ? v0 : 0.5 * (lo + hi);
    for (int it = 0; it < 60; ++it) {
        const double ep = std::exp(v / NVT), en = 1.0 / ep;
        const double g = v / rf + IS1 * (ep - 1) - IS2 * (en - 1) - i;
        if (g < 0) lo = v; else hi = v;
        const double dg = 1.0 / rf + (IS1 * ep + IS2 * en) / NVT;
        double vn = v - g / dg;
        if (vn <= lo || vn >= hi) vn = 0.5 * (lo + hi);   // Newton left the bracket: bisect
        if (std::abs(vn - v) < 1e-12) return vn;
        v = vn;
    }
    return v;
}

class TSDrive final : public Effect {
public:
    explicit TSDrive(double rate) : Effect(INFO, rate) {
        bass_.set(butter(1, BASS_HZ, true, rate));
        hp_.set(butter(1, 1.0 / (2 * PI * RG * CG), true, rate));
        init();
    }
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        // small signals: Vd = i·Rf, so out = in · (1 + Rf/4.7k · HP · LPcap), then Tone, Level
        out.resize(f.size());
        auto h = [&](const Sos& s, cd e1) { return (s[0] + s[1] * e1 + s[2] * e1 * e1) / (s[3] + s[4] * e1 + s[5] * e1 * e1); };
        for (size_t k = 0; k < f.size(); ++k) {
            const cd e1 = std::exp(cd(0.0, -2.0 * PI * f[k] / rate));
            const cd H = h(bass_.s[0], e1) * (1.0 + gain_ * h(hp_.s[0], e1) * h(cap_.s[0], e1)) * h(tone_.s[0], e1) * level_;
            out[k] = 20.0 * std::log10(std::max(std::abs(H), 1e-12));
        }
        return true;
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        // a high note (past the 720 Hz high-pass): out = in + Vd(in / 4.7k)
        out.resize(x.size());
        for (size_t k = 0; k < x.size(); ++k)
            out[k] = level_ * rails(x[k] * VREF + diode_v(x[k] * VREF / RG, rf_, 0.0)) / VREF;
        return true;
    }
protected:
    void update() override {
        gain_ = db_to_gain(v(0));
        rf_ = RG * gain_;
        cap_.set(butter(1, std::min(1.0 / (2 * PI * rf_ * CF), 20000.0), false, rate));
        tone_.set(butter(1, v(1), false, rate));
        level_ = db_to_gain(v(2));
    }
    void process(double* x, int n) override {
        double cur[MAX_BLOCK];
        bass_.process(x, n);
        for (int k = 0; k < n; ++k) cur[k] = x[k] * (VREF / RG);
        hp_.process(cur, n);
        cap_.process(cur, n);
        for (int k = 0; k < n; ++k) {
            vd_ = diode_v(cur[k], rf_, vd_);
            x[k] = rails(x[k] * VREF + vd_) / VREF;
        }
        tone_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] *= level_;
    }
private:
    Cascade<1> bass_, hp_, cap_, tone_;
    double gain_ = 1, rf_ = RG, level_ = 1, vd_ = 0;
};
}  // namespace
const EffectInfo& tsdrive_info() { return INFO; }
EffectPtr make_tsdrive(double rate) { return std::make_unique<TSDrive>(rate); }
}  // namespace xp
