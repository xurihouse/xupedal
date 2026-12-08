// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// God's Cab extras the engine needs besides the Effect interface.
#pragma once
#include <memory>
#include <string>
#include <vector>
#include "../effect.hpp"
#include "../ircatalog.hpp"

namespace xp {
struct IrKernel;
void free_kernel(IrKernel* k);
struct KernelDeleter { void operator()(IrKernel* k) const { free_kernel(k); } };
using KernelPtr = std::unique_ptr<IrKernel, KernelDeleter>;

// control thread: load irs/<rel> into a God's Cab. On success the old kernel
// is moved into `old` (free it once the audio thread has moved on).
bool ircab_select(Effect& fx, const std::string& rel, std::string& why, KernelPtr& old);
std::string ircab_file(const Effect& fx);
EffectPtr make_ircab(double rate, bool load_ir);

struct CabView {
    bool ok = false;
    IrEntry entry;
    int taps = 0;
    double ms = 0, ms999 = 0, macs = 0;
    std::vector<double> resp_f, resp_db, ir10;
};
CabView cab_view(const std::string& rel, double rate, std::string& why);
}  // namespace xp
