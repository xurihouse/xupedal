// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Rotary: a rotating-speaker cabinet. A crossover splits the guitar at
// 800 Hz: the highs go to a spinning horn, the lows to a spinning drum. A
// microphone stands beside the cabinet.
//
// For each rotor, at angle a (a = 0: facing the microphone):
// - its distance to the mic is d0 - r cos(a), so the sound arrives later
//   when it points away: a delay line read at  base - dt cos(a). A moving
//   delay changes the pitch (the Doppler effect): up while the horn swings
//   towards the mic, down while it swings away.
// - it is louder when it faces the mic: gain 1 + am cos(a).
// Horn: r ~ 15 cm -> dt up to 0.4 ms, am up to 0.45; drum: smaller, 0.15 ms, 0.3.
// Speed: real rotors are heavy, so they don't jump to a new speed: each
// follows the knob with its own inertia (horn ~0.7 s, drum ~3 s), which
// gives the famous slow speed-up and slow-down. Slow ~0.8 Hz, fast ~6.7 Hz.
// Crossover: Linkwitz-Riley, 4th order (two 2nd-order Butterworths in a
// row): its low and high halves add back up to a flat response.
// Mono here: a real cabinet heard by two mics is stereo, the engine is mono.
#include <cmath>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Rotary", "Rotary", "modulation", "theory", "",
    "A spinning-speaker cabinet: a horn for the highs and a drum for the lows, each with "
    "its own Doppler wobble and swell. Turn Speed and hear them speed up.",
    "Doppler shift, amplitude modulation, crossovers, inertia",
    {{"speed", "%", "Speed", 0.0, 0.0, 100.0}, {"depth", "%", "Depth", 70.0, 0.0, 100.0},
     {"balance", "%", "Balance", 50.0, 0.0, 100.0}}};

constexpr double XOVER = 800.0;
constexpr double HORN_SLOW = 0.8, HORN_FAST = 6.7, DRUM_SLOW = 0.7, DRUM_FAST = 5.8;
constexpr double HORN_TAU = 0.7, DRUM_TAU = 3.0;     // seconds to (about, 98 %) reach a new speed: 4 time constants
constexpr double HORN_DT = 0.4e-3, DRUM_DT = 0.15e-3, HORN_AM = 0.45, DRUM_AM = 0.3;
constexpr double BASE = 1.0e-3;                      // centre delay (room for the swing)

class Rotary final : public Effect {
public:
    explicit Rotary(double rate) : Effect(INFO, rate), hbuf_(N, 0.0), dbuf_(N, 0.0) {
        std::vector<Sos> lp = butter(2, XOVER, false, rate), hp = butter(2, XOVER, true, rate);
        lo_.set({lp[0], lp[0]});
        hi_.set({hp[0], hp[0]});
        init();
        hf_ = target_h_;
        df_ = target_d_;
    }
protected:
    void update() override {
        const double s = v(0) / 100;
        target_h_ = HORN_SLOW * std::pow(HORN_FAST / HORN_SLOW, s);   // exponential: halfway = in between musically
        target_d_ = DRUM_SLOW * std::pow(DRUM_FAST / DRUM_SLOW, s);
        depth_ = v(1) / 100;
        const double b = v(2) / 100;
        gh_ = std::min(1.0, 2 * b);
        gd_ = std::min(1.0, 2 * (1 - b));
    }
    void process(double* x, int n) override {
        double lo[MAX_BLOCK], hi[MAX_BLOCK];
        std::copy(x, x + n, lo);
        std::copy(x, x + n, hi);
        lo_.process(lo, n);
        hi_.process(hi, n);
        // inertia: the rotor speeds move towards the knob, once per block
        const double kb_h = 1 - std::exp(-n / (HORN_TAU / 4 * rate));
        const double kb_d = 1 - std::exp(-n / (DRUM_TAU / 4 * rate));
        hf_ += kb_h * (target_h_ - hf_);
        df_ += kb_d * (target_d_ - df_);
        const double dph = 2 * PI * hf_ / rate, dpd = 2 * PI * df_ / rate;
        for (int k = 0; k < n; ++k) {
            hbuf_[(w_ + k) & MASK] = hi[k];
            dbuf_[(w_ + k) & MASK] = lo[k];
        }
        for (int k = 0; k < n; ++k) {
            const double ch = std::cos(ph_h_), cdr = std::cos(ph_d_);
            const double h = read(hbuf_, w_ + k, (BASE - depth_ * HORN_DT * ch) * rate) * (1 + depth_ * HORN_AM * ch);
            const double d = read(dbuf_, w_ + k, (BASE - depth_ * DRUM_DT * cdr) * rate) * (1 + depth_ * DRUM_AM * cdr);
            x[k] = gh_ * h + gd_ * d;
            ph_h_ += dph;
            ph_d_ += dpd;
        }
        ph_h_ = std::fmod(ph_h_, 2 * PI);
        ph_d_ = std::fmod(ph_d_, 2 * PI);
        w_ = (w_ + n) & MASK;
    }
private:
    static constexpr long N = 512, MASK = N - 1;     // 10.7 ms: plenty for a 1.4 ms swing
    // linear interpolation "delay samples ago" from write position w
    static double read(const std::vector<double>& b, long w, double delay) {
        const double pos = static_cast<double>(w) - delay;
        const double f0 = std::floor(pos), fr = pos - f0;
        const long i0 = static_cast<long>(f0) & MASK;
        return b[i0] * (1 - fr) + b[(i0 + 1) & MASK] * fr;
    }
    Cascade<2> lo_, hi_;
    std::vector<double> hbuf_, dbuf_;
    long w_ = 0;
    double target_h_ = 1, target_d_ = 1, hf_ = 1, df_ = 1;
    double ph_h_ = 0, ph_d_ = 1.3, depth_ = 0.7, gh_ = 1, gd_ = 1;   // the rotors start at different angles
};
}  // namespace
const EffectInfo& rotary_info() { return INFO; }
EffectPtr make_rotary(double rate) { return std::make_unique<Rotary>(rate); }
}  // namespace xp
