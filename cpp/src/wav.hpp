// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal WAV reading and writing: PCM 16/24/32-bit and IEEE float 32/64-bit.
// Enough for the IR files, the riffs and xupedal-render; no library needed.
#pragma once
#include <string>
#include <vector>

namespace xp {

struct Wav {
    int rate = 0, channels = 0;
    std::vector<double> data;          // interleaved, scaled to -1..1 like scipy (int / max+1)
    size_t frames() const { return channels ? data.size() / channels : 0; }
};

// Returns false (and a reason) if the file can't be read.
bool read_wav(const std::string& path, Wav& out, std::string& why);
// Mono output as 32-bit float (bits = 32) or 64-bit float (bits = 64).
bool write_wav(const std::string& path, const std::vector<double>& mono, int rate, int bits, std::string& why);

}  // namespace xp
