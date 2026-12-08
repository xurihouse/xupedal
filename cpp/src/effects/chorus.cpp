// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Chorus: the guitar plus a copy delayed by 12 ms ± depth, the delay swept by
// a slow LFO. The moving delay detunes the copy slightly (Doppler), and the
// detuned copy beating against the dry guitar is the shimmer.
#include "chorus.hpp"

namespace xp {
namespace {
const EffectInfo INFO{
    "Chorus", "Chorus", "modulation", "theory", "",
    "A delayed copy of your guitar, its delay swept by a slow LFO, mixed back with the dry "
    "sound: shimmer and width.",
    "LFOs, modulated delay lines, fractional delay with linear interpolation",
    {{"rate_hz", "Hz", "", 0.6, 0.1, 5.0}, {"depth_ms", "ms", "", 3.0, 0.0, 8.0}, {"mix", "%", "", 50.0, 0.0, 100.0}}};

class Chorus final : public ModDelay {
public:
    explicit Chorus(double rate) : ModDelay(INFO, rate, 12.0) { init(); }
protected:
    void update() override { set_lfo(v(0), v(1), v(2) / 100, 1.0 - v(2) / 100); }
};
}  // namespace
const EffectInfo& chorus_info() { return INFO; }
EffectPtr make_chorus(double rate) { return std::make_unique<Chorus>(rate); }
}  // namespace xp
