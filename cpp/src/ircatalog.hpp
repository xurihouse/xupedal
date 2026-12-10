// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The God's Cab IR pack in irs/: every usable file as mic, TS folder,
// distance, position, presence and path (same rules as the old Python effects/ircab.py (in git history)).
#pragma once
#include <cstddef>
#include <string>
#include <vector>

namespace xp {

struct IrEntry {
    std::string mic, dist, pos, path;   // pos "" = none
    bool ts = false;
    int pres = 0;
};

const std::vector<IrEntry>& ir_catalog();          // scanned once, sorted by path
size_t ir_rescan();                                 // read irs/ again (control thread); returns the count
const IrEntry* ir_find_path(const std::string& rel);
const IrEntry* ir_find(const std::string& mic, bool ts, const std::string& dist, const std::string& pos, int pres);
extern const char* DEFAULT_IR;                     // SM57/NO-TS/57_1_inch_cone_near_pres_3.wav

}  // namespace xp
