// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-namcheck: is an uploaded .nam file fit to become a USER pedal's
// setting? Run by the web server (userpedals.py) on every upload, as its own
// process: a broken or hostile file can then only crash this checker, never
// the audio engine.
//
//   xupedal-namcheck file.nam
//
// Prints one line of JSON and exits 0:
//   {"ok": true, "rate": 48000, "name", "gear", "by", "gear_type", "arch",
//    "loudness": dB or null, "us_mean": 151.2, "us_p99": 170.4, "load_ms": 34,
//    "lite": true, "us_lite_mean": 36.1, "us_lite_p99": 44.0}   (lite: the file holds a Lite network)
//   {"ok": false, "why": "captured at 44100 Hz, Xupedal runs at 48000 Hz", ...}
// The checks: a readable NAM file (JSON with a model NeuralAmpModelerCore
// v0.6.0 can build), made for 48 kHz (a file that doesn't say is taken as
// 48 kHz, as the engine does), an output that stays finite, and the time per
// 64-sample block, run the way the engine runs it (A2 "Full" size, double).
// The CPU cap itself is applied by the web server (USER_CPU_CAP_US there).
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <random>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>
#include "NAM/container.h"
#include "NAM/dsp.h"
#include "NAM/get_dsp.h"
#include "effects/nam.hpp"

using json = nlohmann::json;

namespace {
constexpr int B = 64;
constexpr double RATE = 48000.0;
constexpr int WARM = 50, TIMED = 400;               // blocks: 67 ms of warm-up, then 0.53 s timed
constexpr double GIVE_UP_US = 5000;                  // a block this slow: stop timing early (it's far over any cap)

int answer(json j) {
    std::printf("%s\n", j.dump().c_str());
    return 0;
}
}  // namespace

int main(int argc, char** argv) {
    if (argc != 2) { std::fprintf(stderr, "usage: xupedal-namcheck file.nam\n"); return 2; }
    const std::string path = argv[1];
    json out{{"ok", false}};
    xp::NamEntry meta;
    if (!xp::nam_read_meta(path, meta)) {
        out["why"] = "not a NAM file (it isn't readable as one)";
        return answer(out);
    }
    out["name"] = meta.name; out["gear"] = meta.gear; out["by"] = meta.by;
    out["gear_type"] = meta.gear_type; out["arch"] = meta.arch;
    out["loudness"] = meta.has_loudness ? json(std::round(meta.loudness * 100) / 100) : json(nullptr);

    std::unique_ptr<nam::DSP> m;
    const auto t0 = std::chrono::steady_clock::now();
    try {
        m = nam::get_dsp(std::filesystem::path(path));
    } catch (const std::exception& e) {
        out["why"] = std::string("the model can't be loaded: ") + e.what();
        return answer(out);
    }
    if (!m) { out["why"] = "the model can't be loaded"; return answer(out); }
    const double sr = m->GetExpectedSampleRate();
    out["rate"] = sr > 0 ? sr : RATE;
    if (sr > 0 && sr != RATE) {
        out["why"] = "captured at " + std::to_string(int(std::lround(sr))) + " Hz; Xupedal runs at 48000 Hz, so only 48 kHz captures can be used";
        return answer(out);
    }
    if (auto* slim = dynamic_cast<nam::SlimmableModel*>(m.get())) slim->SetSlimmableSize(1.0);   // Full, as the engine
    try {
        m->Reset(RATE, B);                           // buffers for 64-sample blocks, then prewarm
    } catch (const std::exception& e) {
        out["why"] = std::string("the model can't be prepared: ") + e.what();
        return answer(out);
    }
    out["load_ms"] = std::round(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());

    // a guitar-like test signal: plucked decaying tones plus a little noise, about -20 dBFS;
    // the time per block of the network the model is set to (Full, then Lite)
    auto time_it = [&](double& mean, double& p99) {
        std::mt19937 rng(1);
        std::normal_distribution<double> noise(0.0, 0.003);
        double in[B], o[B];
        std::vector<double> ts;
        bool finite = true;
        for (int b = 0; b < WARM + TIMED; ++b) {
            for (int k = 0; k < B; ++k) {
                const double t = double(b * B + k) / RATE, ph = std::fmod(t, 0.25);
                in[k] = 0.1 * std::exp(-ph * 8) * std::sin(2 * M_PI * (110.0 * (1 + int(t * 4) % 3)) * t) + noise(rng);
            }
            double* pi = in;
            double* po = o;
            const auto s0 = std::chrono::steady_clock::now();
            m->process(&pi, &po, B);
            const double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - s0).count();
            for (int k = 0; k < B; ++k) finite = finite && std::isfinite(o[k]);
            if (b >= WARM) ts.push_back(us);
            if (us > GIVE_UP_US && b >= 5) { ts.push_back(us); break; }
        }
        double sum = 0;
        for (double t : ts) sum += t;
        std::sort(ts.begin(), ts.end());
        mean = std::round(sum / ts.size() * 10) / 10;
        p99 = std::round(ts[std::min(ts.size() - 1, size_t(ts.size() * 0.99))] * 10) / 10;
        return finite;
    };
    double mean = 0, p99 = 0;
    if (!time_it(mean, p99)) { out["why"] = "the model's output isn't a number (NaN or infinite): a broken file"; return answer(out); }
    out["us_mean"] = mean;
    out["us_p99"] = p99;
    // the Lite network too, when the file has one (the Lite/Full switch, 2026-12-07)
    out["lite"] = false;
    if (auto* slim = dynamic_cast<nam::SlimmableModel*>(m.get())) {
        try {
            slim->SetSlimmableSize(0.0);
            m->Reset(RATE, B);
            if (time_it(mean, p99)) { out["lite"] = true; out["us_lite_mean"] = mean; out["us_lite_p99"] = p99; }
        } catch (const std::exception&) {
        }
    }
    out["ok"] = true;
    return answer(out);
}
