// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
#include "ircatalog.hpp"
#include <algorithm>
#include <filesystem>
#include <mutex>
#include <regex>
#include "effect.hpp"

namespace fs = std::filesystem;

namespace xp {

const char* DEFAULT_IR = "SM57/NO-TS/57_1_inch_cone_near_pres_3.wav";

namespace {
std::vector<IrEntry>& store() {
    static std::vector<IrEntry> cat;
    return cat;
}

std::vector<IrEntry> scan() {
    std::vector<IrEntry> cat;
    {
        // after the mic prefix and an optional "TS_", before "_pres_N.wav":
        //   1_inch_cone_near / 2_foot / room_1 / left_live_room (NT5 only)
        const std::regex close_re("(1_inch|2_inch|grill)_(cap|cone_near|cone_far|edge)");
        const std::regex far_re("(\\d_foot|room_\\d)");
        const std::regex nt5_re("(left|right)_(dead|live)_room");
        const std::regex name_re("[^_]+_(TS_)?(.+)_pres_(\\d)\\.wav");
        const fs::path root = fs::path(root_dir()) / "irs";
        std::vector<fs::path> files;
        std::error_code ec;
        for (auto it = fs::recursive_directory_iterator(root, ec); !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
            if (!it->is_regular_file()) continue;
            std::string ext = it->path().extension().string();
            std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
            if (ext == ".wav") files.push_back(it->path());
        }
        std::sort(files.begin(), files.end());
        for (const auto& f : files) {
            const fs::path rel = fs::relative(f, root);
            std::vector<std::string> parts;
            for (const auto& p : rel) parts.push_back(p.string());
            if (parts.size() < 2) continue;
            const std::string mic = parts[0], folder = parts[parts.size() - 2];
            if (mic.rfind("1.0", 0) == 0 || std::find(parts.begin(), parts.end(), "Stereo") != parts.end()
                || (folder != "TS" && folder != "NO-TS")) continue;
            std::smatch m, c;
            const std::string name = f.filename().string();
            if (!std::regex_match(name, m, name_re)) continue;
            const std::string rest = m[2];
            IrEntry e{mic, "", "", rel.generic_string(), folder == "TS", std::stoi(m[3])};
            if (std::regex_match(rest, c, close_re)) { e.dist = c[1]; e.pos = c[2]; }
            else if (std::regex_match(rest, c, far_re)) { e.dist = c[1]; }
            else if (std::regex_match(rest, c, nt5_re)) { e.dist = std::string(c[2]) + "_room"; e.pos = c[1]; }
            else continue;
            cat.push_back(e);
        }
    }
    return cat;
}
}  // namespace

const std::vector<IrEntry>& ir_catalog() {
    static std::once_flag once;
    std::call_once(once, [] { store() = scan(); });
    return store();
}

// "Look for new files" (the page): read irs/ again. Only the control thread
// reads the catalogue once audio runs, and it is the one calling this.
size_t ir_rescan() {
    ir_catalog();
    store() = scan();
    return store().size();
}

const IrEntry* ir_find_path(const std::string& rel) {
    for (const auto& e : ir_catalog()) if (e.path == rel) return &e;
    return nullptr;
}

const IrEntry* ir_find(const std::string& mic, bool ts, const std::string& dist, const std::string& pos, int pres) {
    for (const auto& e : ir_catalog())
        if (e.mic == mic && e.ts == ts && e.dist == dist && e.pos == pos && e.pres == pres) return &e;
    return nullptr;
}

}  // namespace xp
