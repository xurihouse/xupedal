// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The effect library: every effect's description and a factory by type name.
// A new effect = a new .cpp file in effects/ plus one line in each list here.
#include <string>
#include <vector>
#include "../effect.hpp"
#include "ircab.hpp"
#include "nam.hpp"

namespace xp {

#define XP_EFFECT(n) const EffectInfo& n##_info(); EffectPtr make_##n(double rate);
XP_EFFECT(boost) XP_EFFECT(overdrive) XP_EFFECT(tsdrive) XP_EFFECT(distortion) XP_EFFECT(fuzz)
XP_EFFECT(chorus) XP_EFFECT(tremolo) XP_EFFECT(vibrato) XP_EFFECT(delay) XP_EFFECT(reverb)
XP_EFFECT(eq) XP_EFFECT(cabsim) XP_EFFECT(flanger) XP_EFFECT(phaser) XP_EFFECT(compressor)
XP_EFFECT(rotary) XP_EFFECT(envfilter) XP_EFFECT(noisegate) XP_EFFECT(ampsim)
const EffectInfo& ircab_info();
XP_EFFECT(namts9) XP_EFFECT(namcentaur) XP_EFFECT(namrat) XP_EFFECT(namjcm800)
#undef XP_EFFECT

namespace {
struct Entry { const EffectInfo& (*info)(); EffectPtr (*make)(double); };
EffectPtr make_ircab_loaded(double rate) { return make_ircab(rate, true); }
// the Library's order (as the old Python effects/__init__.py (in git history) LIBRARY)
const std::vector<Entry>& entries() {
    static const std::vector<Entry> e = {
        {boost_info, make_boost}, {overdrive_info, make_overdrive}, {tsdrive_info, make_tsdrive},
        {distortion_info, make_distortion},
        {fuzz_info, make_fuzz}, {namts9_info, make_namts9},
        {namcentaur_info, make_namcentaur}, {namrat_info, make_namrat}, {chorus_info, make_chorus}, {tremolo_info, make_tremolo},
        {vibrato_info, make_vibrato}, {flanger_info, make_flanger}, {phaser_info, make_phaser}, {rotary_info, make_rotary},
        {delay_info, make_delay}, {reverb_info, make_reverb}, {compressor_info, make_compressor},
        {noisegate_info, make_noisegate}, {eq_info, make_eq}, {envfilter_info, make_envfilter},
        {ampsim_info, make_ampsim}, {namjcm800_info, make_namjcm800}, {cabsim_info, make_cabsim}, {ircab_info, make_ircab_loaded},
    };
    return e;
}
std::string g_root = ".";
}  // namespace

// the built-in effects, then the user pedals (nam/user/, in the order they
// were created; they change when the engine rescans nam/)
std::vector<const EffectInfo*> library() {
    std::vector<const EffectInfo*> v;
    for (const auto& e : entries()) v.push_back(&e.info());
    for (const EffectInfo* u : nam_user_infos()) v.push_back(u);
    return v;
}

EffectPtr make_effect(const std::string& type, double rate) {
    for (const auto& e : entries())
        if (e.info().type == type) return e.make(rate);
    if (is_user_nam(type)) return make_nam(type, rate, true);
    return nullptr;
}

void set_root(const std::string& root) { g_root = root; }
const std::string& root_dir() { return g_root; }

}  // namespace xp
