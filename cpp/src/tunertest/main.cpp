// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-tunertest: runs the tuner over a WAV file the way the engine does
// (one estimate every 40 ms on the latest 59 ms of channel 1) and prints the
// readings, or with --summary only the median note/cents/Hz of the readings.
//   xupedal-tunertest file.wav [--summary] [--channel N]
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <algorithm>

#include "tuner.hpp"
#include "wav.hpp"

int main(int argc, char** argv) {
    if (argc < 2) { std::fprintf(stderr, "usage: xupedal-tunertest file.wav [--summary] [--channel N]\n"); return 2; }
    bool summary = false;
    int ch = 0;
    for (int i = 2; i < argc; ++i) {
        if (!std::strcmp(argv[i], "--summary")) summary = true;
        else if (!std::strcmp(argv[i], "--channel") && i + 1 < argc) ch = std::atoi(argv[++i]);
    }
    xp::Wav w;
    std::string why;
    if (!xp::read_wav(argv[1], w, why)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
    if (ch >= w.channels) ch = 0;
    std::vector<float> x(w.frames());
    for (size_t k = 0; k < x.size(); ++k) x[k] = float(w.data[k * w.channels + ch]);
    Tuner t(w.rate);
    const size_t hop = size_t(w.rate) / 25;
    std::vector<double> cents, hz;
    std::map<std::string, int> notes;
    for (size_t end = Tuner::SPAN; end <= x.size(); end += hop) {
        const TunerReading r = t.estimate(&x[end - Tuner::SPAN]);
        if (!summary)
            std::printf("%7.3f s  %s\n", double(end) / w.rate, r.pitch
                ? (std::string(r.note) + std::to_string(r.octave) + "  " + std::to_string(r.cents).substr(0, 6) + " cents  "
                   + std::to_string(r.hz).substr(0, 8) + " Hz  conf " + std::to_string(r.confidence).substr(0, 4)).c_str()
                : "no pitch");
        if (r.pitch) { cents.push_back(r.cents); hz.push_back(r.hz); notes[r.note + std::to_string(r.octave)]++; }
    }
    if (summary) {
        if (cents.empty()) { std::printf("no pitch\n"); return 0; }
        auto med = [](std::vector<double> v) { std::sort(v.begin(), v.end()); return v[v.size() / 2]; };
        auto mm = std::minmax_element(cents.begin(), cents.end());
        std::string best; int bn = 0;
        for (auto& [k, n] : notes) if (n > bn) { best = k; bn = n; }
        std::printf("%s  median %+.2f cents (min %+.2f, max %+.2f)  %.3f Hz  %d of %zu readings on %s\n",
                    best.c_str(), med(cents), *mm.first, *mm.second, med(hz), bn, cents.size(), best.c_str());
    }
}
