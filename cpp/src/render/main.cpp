// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-render: run one effect or a chain over a WAV file, write a WAV.
//
//   xupedal-render in.wav out.wav Overdrive drive_db=30 tone_hz=2500 -- Delay time_ms=250
//   options: --f64 (write 64-bit float, for exact comparisons), --root DIR (where irs/ is),
//            --ir FILE (God's Cab IR, relative to irs/), --nam FILE (capture, relative to nam/),
//            --block N (default 64), --time (time the whole chain per block, printed),
//            --lite (with --nam: the capture runs its file's Lite network)
//   xupedal-render --bench in.wav : time every effect (defaults) per block over the file
// Effects run in 64-sample blocks, in double precision, exactly as in the engine.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include "../effect.hpp"
#include "../effects/ircab.hpp"
#include "../effects/nam.hpp"
#include "../wav.hpp"

using namespace xp;

int main(int argc, char** argv) {
    std::vector<std::string> args(argv + 1, argv + argc);
    int bits = 32, block = 64;
    std::string root = ".", ir, namf;
    bool timing = false, lite = false;
    std::vector<std::string> rest;
    for (size_t i = 0; i < args.size(); ++i) {
        if (args[i] == "--f64") bits = 64;
        else if (args[i] == "--root" && i + 1 < args.size()) root = args[++i];
        else if (args[i] == "--ir" && i + 1 < args.size()) ir = args[++i];
        else if (args[i] == "--block" && i + 1 < args.size()) block = std::stoi(args[++i]);
        else if (args[i] == "--nam" && i + 1 < args.size()) namf = args[++i];
        else if (args[i] == "--time") timing = true;
        else if (args[i] == "--lite") lite = true;
        else if (args[i] == "--bench" && i + 1 < args.size()) {
            set_root(root);
            Wav in;
            std::string why;
            if (!read_wav(args[++i], in, why)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
            std::printf("%-11s %10s %10s %10s   (us per %d-sample block)\n", "effect", "mean", "99.9%", "max", block);
            for (const auto* e : library()) {
                EffectPtr fx = make_effect(e->type, in.rate);
                std::vector<double> buf(block), ts;
                for (size_t s = 0; s + block <= in.frames(); s += block) {
                    for (int k = 0; k < block; ++k) buf[k] = in.data[(s + k) * in.channels];
                    const auto t0 = std::chrono::steady_clock::now();
                    fx->run(buf.data(), block);
                    ts.push_back(std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - t0).count());
                }
                double sum = 0;
                for (double t : ts) sum += t;
                std::vector<double> srt = ts;
                std::sort(srt.begin(), srt.end());
                std::printf("%-11s %10.2f %10.2f %10.2f\n", e->type.c_str(), sum / ts.size(),
                            srt[std::min(srt.size() - 1, size_t(srt.size() * 0.999))], srt.back());
            }
            return 0;
        } else if (args[i] == "--list") {
            for (const auto* e : library()) std::printf("%s\n", e->type.c_str());
            return 0;
        } else rest.push_back(args[i]);
    }
    if (rest.size() < 3) {
        std::fprintf(stderr, "usage: xupedal-render in.wav out.wav Effect [key=value ...] [-- Effect ...]\n"
                             "       [--f64] [--root DIR] [--ir FILE] [--nam FILE] [--block N] [--time] | --list\n");
        return 2;
    }
    set_root(root);
    Wav in;
    std::string why;
    if (!read_wav(rest[0], in, why)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
    std::vector<EffectPtr> chain;
    for (size_t i = 2; i < rest.size(); ++i) {
        if (rest[i] == "--") continue;
        EffectPtr fx = make_effect(rest[i], in.rate);
        if (!fx) { std::fprintf(stderr, "unknown effect %s\n", rest[i].c_str()); return 1; }
        while (i + 1 < rest.size() && rest[i + 1].find('=') != std::string::npos) {
            const std::string kv = rest[++i];
            const auto eq = kv.find('=');
            const int idx = fx->index(kv.substr(0, eq));
            if (idx < 0) { std::fprintf(stderr, "%s has no knob %s\n", fx->info.type.c_str(), kv.substr(0, eq).c_str()); return 1; }
            fx->set(idx, std::stod(kv.substr(eq + 1)));
        }
        if (!ir.empty() && fx->info.type == "IRCab") {
            KernelPtr old;
            if (!ircab_select(*fx, ir, why, old)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
        }
        if (!namf.empty() && is_nam(fx->info.type)) {
            if (!nam_select(*fx, namf, lite, why, false)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
        }
        chain.push_back(std::move(fx));
    }
    const size_t n = in.frames();
    std::vector<double> out(n);
    std::vector<double> buf(block), ts;
    for (size_t s = 0; s + block <= n; s += block) {     // whole blocks only, like the engine
        for (int k = 0; k < block; ++k) buf[k] = in.data[(s + k) * in.channels];
        const auto t0 = std::chrono::steady_clock::now();
        for (auto& fx : chain) fx->run(buf.data(), block);
        if (timing) ts.push_back(std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - t0).count());
        for (int k = 0; k < block; ++k) out[s + k] = buf[k];
    }
    out.resize(n / block * block);
    if (timing && !ts.empty()) {
        double sum = 0;
        for (double t : ts) sum += t;
        std::sort(ts.begin(), ts.end());
        std::printf("chain of %zu: mean %.1f us, 99.9%% %.1f us, max %.1f us per %d-sample block\n", chain.size(),
                    sum / ts.size(), ts[std::min(ts.size() - 1, size_t(ts.size() * 0.999))], ts.back(), block);
    }
    double e = 0;
    for (double v : out) e += v * v;
    if (timing) std::printf("output rms %.2f dBFS\n", 10 * std::log10(e / std::max<size_t>(1, out.size()) + 1e-30));
    if (!write_wav(rest[1], out, in.rate, bits, why)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
    return 0;
}
