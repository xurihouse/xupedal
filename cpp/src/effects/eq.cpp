// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// EQ: seven peaking biquads (Audio EQ Cookbook), one octave apart from 100 Hz
// to 6.4 kHz, Q 1.41 (one octave wide), in series: their dB add up. Level on top.
#include <string>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
constexpr int FREQS[7] = {100, 200, 400, 800, 1600, 3200, 6400};
constexpr double Q = 1.41;

const EffectInfo INFO = [] {
    EffectInfo i{"EQ", "EQ", "filter", "theory", "",
                 "Seven-band graphic EQ, like a Boss GE-7: boost or cut 100 Hz to 6.4 kHz in "
                 "octave steps, plus a level control.",
                 "biquads, peaking bands, how filters in series add up in dB", {}};
    for (int f : FREQS) {
        const std::string label = f >= 1000 ? std::to_string(f / 1000) + "." + std::to_string(f % 1000 / 100) + "k"
                                            : std::to_string(f);
        const std::string key = "b" + std::to_string(f) + "_db";
        i.params.push_back({key, "dB", label, 0.0, -15.0, 15.0});
        i.eq_bands.push_back({key, f});
    }
    i.params.push_back({"level_db", "dB", "Level", 0.0, -15.0, 15.0});
    return i;
}();

class EQ final : public Effect {
public:
    explicit EQ(double rate) : Effect(INFO, rate) { init(); }
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        std::vector<Sos> s(bands_.s.begin(), bands_.s.begin() + bands_.n);
        out = sos_db(s, f, rate);
        for (auto& d : out) d += v(7);
        return true;
    }
protected:
    void update() override {
        std::vector<Sos> s;
        for (int b = 0; b < 7; ++b) s.push_back(peaking(FREQS[b], v(b), Q, rate));
        bands_.set(s);
        level_ = db_to_gain(v(7));
    }
    void process(double* x, int n) override {
        bands_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] *= level_;
    }
private:
    Cascade<7> bands_;
    double level_ = 1;
};
}  // namespace
const EffectInfo& eq_info() { return INFO; }
EffectPtr make_eq(double rate) { return std::make_unique<EQ>(rate); }
}  // namespace xp
