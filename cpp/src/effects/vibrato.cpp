// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Vibrato: the Chorus delay line with no dry signal. Only the delayed copy is
// heard, so its pitch wobble (Doppler from the moving delay) is a vibrato.
// Centre delay 4 ms, just enough for the deepest setting (4 - 3 = 1 ms).
#include "chorus.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Vibrato", "Vibrato", "modulation", "theory", "",
    "Only the copy from a delay line swept by an LFO: one guitar whose pitch wavers, no dry "
    "sound to beat against.",
    "pitch change through a modulated delay (Doppler)",
    {{"rate_hz", "Hz", "Rate", 5.0, 0.5, 10.0}, {"depth_ms", "ms", "Depth", 0.6, 0.0, 3.0}}};

class Vibrato final : public ModDelay {
public:
    explicit Vibrato(double rate) : ModDelay(INFO, rate, 4.0) { init(); }
protected:
    void update() override { set_lfo(v(0), v(1), 1.0, 0.0); }
};
}  // namespace
const EffectInfo& vibrato_info() { return INFO; }
EffectPtr make_vibrato(double rate) { return std::make_unique<Vibrato>(rate); }
}  // namespace xp
