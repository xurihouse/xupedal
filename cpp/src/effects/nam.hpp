// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Neural captures (NAM): pedals that run a capture file from nam/ with
// NeuralAmpModelerCore, and the catalogue of those files.
//
// Two kinds of capture pedal: the four built in (TS9, Centaur, JCM800, RAT:
// coded in nam.cpp, files in nam/TS9/ ...), and USER pedals that the user
// creates in the app by uploading .nam files: nam/user/<slug>/pedal.json
// (name, kind, texts, the settings = its .nam files with their names, the
// default one) plus those files. A user pedal's type is "User:<slug>", its
// origin "user", its knobs Input and Level. webapp.py (userpedals.py) writes
// the folders; the engine only reads them (nam_rescan after a change).
#pragma once
#include <memory>
#include <string>
#include <vector>
#include "../effect.hpp"

namespace xp {

// one .nam file under nam/, with what its metadata says
struct NamEntry {
    std::string path;          // relative to nam/, e.g. "TS9/Ibanez-TS9-D5-T6-L5.nam"
    std::string pedal;         // the effect type that plays it ("NamTS9", "NamRAT", ...), "" = none
    std::string name, gear, by;
    std::string gear_type;     // "pedal", "amp_cab" (the JCM800: amp and cabinet in one), ...
    std::string setting;       // "Drive 5 · Tone 6 · Level 5" / "Mid gain"
    std::string detail;        // Centaur: "Gain 5 · Treble 5 · Output 10" ("" for the TS9)
    std::string arch;          // "SlimmableContainer", "WaveNet", ...
    // the file holds a Lite network too (an A2 "SlimmableContainer": Lite 3
    // channels, ~36 us per block, and Full 8 channels, ~150 us)
    bool has_lite() const { return arch == "SlimmableContainer"; }
    double loudness = 0;       // metadata.loudness, dB (0 if missing)
    bool has_loudness = false;
    int order = 0;             // the Setting selector's order
    // stepped pedals (the RAT): the knob values the capture was made at,
    // e.g. {{"distortion", 6}, {"filter", 6}}; the knobs pick the file
    std::vector<std::pair<std::string, double>> knobs;
    long t3k_id = 0;           // metadata.t3k_id (two files at the same knobs: the newer is kept)
    double gain_db = 0;        // the level match: NAM_TARGET_DB - loudness; a user file without
                               // loudness: 0 dB (the player sets the level with the knobs)
};

// one .nam file's metadata (name, gear, by, gear_type, loudness, t3k_id,
// arch); false if it isn't a readable JSON file (nothing is loaded)
bool nam_read_meta(const std::string& path, NamEntry& e);

// nam/ is scanned on the first call (call before audio starts) and again by
// nam_rescan(). Control thread only: the reference is valid until the next
// nam_rescan().
const std::vector<NamEntry>& nam_catalog();
void nam_rescan();                                 // nam/ again (a user pedal was added, changed or deleted)
const NamEntry* nam_find(const std::string& rel);
bool is_nam(const std::string& type);
std::string nam_default(const std::string& type);  // the pedal's default capture, "" if none
std::vector<std::string> nam_pedals();             // the capture pedals' types (built in + user)
bool is_user_nam(const std::string& type);         // "User:<slug>" with a pedal.json
// the user pedals' library entries, in the order they were created (each stays
// valid for the engine's lifetime, also after a rescan: effects keep a reference)
std::vector<const EffectInfo*> nam_user_infos();

struct NamModel;
void free_nam(NamModel* m);
struct NamDeleter { void operator()(NamModel* m) const { free_nam(m); } };
using NamPtr = std::unique_ptr<NamModel, NamDeleter>;

// control thread: load nam/<rel> (reset for 48 kHz / 64-sample blocks and
// prewarmed here). live = the pedal is in the running chain: the new model
// warms up on the playing input, then crossfades in (~70 ms; this call waits
// for the previous swap of this pedal to finish first). Not live: swapped at
// once (a pedal being built, or no audio running). lite: run the file's Lite
// network (2026-12-07: a Lite/Full switch per pedal); a file without
// one runs Full.
bool nam_select(Effect& fx, const std::string& rel, bool lite, std::string& why, bool live);
std::string nam_file(const Effect& fx);
bool nam_lite(const Effect& fx);                   // it plays a Lite network
EffectPtr make_nam(const std::string& type, double rate, bool load_default);

// level match: output gain = NAM_TARGET_DB - metadata.loudness + Level
extern const double NAM_TARGET_DB;

}  // namespace xp
