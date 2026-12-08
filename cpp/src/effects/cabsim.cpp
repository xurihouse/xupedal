// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Cab sim v1.5: a speaker cabinet faked with fixed filters: a high-pass at
// 80 Hz, a steep low-pass at 5 kHz and three peaking bands (110 Hz +4 dB,
// 500 Hz -3 dB, 2.8 kHz +4 dB). No knobs.
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "CabSim", "Cab sim v1.5", "amp", "theory", "",
    "A guitar speaker cabinet faked with filters: high-pass, low-pass and three peaking bands.",
    "high/low-pass and peaking filters", {}};

class CabSim final : public Effect {
public:
    explicit CabSim(double rate) : Effect(INFO, rate) {
        std::vector<Sos> s = butter(2, 80, true, rate);
        for (const Sos& q : butter(4, 5000, false, rate)) s.push_back(q);
        s.push_back(peaking(110, 4.0, 1.2, rate));
        s.push_back(peaking(500, -3.0, 0.8, rate));
        s.push_back(peaking(2800, 4.0, 1.0, rate));
        sos_.set(s);
        init();
    }
protected:
    void process(double* x, int n) override { sos_.process(x, n); }
private:
    Cascade<6> sos_;
};
}  // namespace
const EffectInfo& cabsim_info() { return INFO; }
EffectPtr make_cabsim(double rate) { return std::make_unique<CabSim>(rate); }
}  // namespace xp
