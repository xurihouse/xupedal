// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Boost: clean gain. Multiplies every sample by 10^(dB/20).
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Boost", "Boost", "boost", "theory", "",
    "Clean gain: makes the signal louder or quieter without changing its shape.",
    "gain, decibels, gain staging",
    {{"gain_db", "dB", "", 6.0, -12.0, 24.0}}};

class Boost final : public Effect {
public:
    explicit Boost(double rate) : Effect(INFO, rate) { init(); }
protected:
    void update() override { gain_ = db_to_gain(v(0)); }
    void process(double* x, int n) override { for (int k = 0; k < n; ++k) x[k] *= gain_; }
private:
    double gain_ = 1.0;
};
}  // namespace
const EffectInfo& boost_info() { return INFO; }
EffectPtr make_boost(double rate) { return std::make_unique<Boost>(rate); }
}  // namespace xp
