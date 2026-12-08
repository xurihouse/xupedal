// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// xupedal-namtest: load NAM captures (.nam) with NeuralAmpModelerCore and check
// they run the way the engine will run them.
//
//   xupedal-namtest riff.wav file.nam [file.nam ...]
//
// For each file: loads it, resets it for 48 kHz / 64-sample blocks (with
// prewarm), then runs the riff (channel 0) through both submodels of an A2
// "SlimmableContainer" (Lite = slimmable size 0, Full = 1) and prints the time
// per block, the output loudness and whether process() allocated any memory.
// Also says whether Eigen was built with NEON.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <string>
#include <vector>
#include <Eigen/Core>
#include "NAM/container.h"
#include "NAM/dsp.h"
#include "NAM/get_dsp.h"
#include "../wav.hpp"

// count heap allocations while `watch` is on (process() must not allocate)
static std::atomic<bool> watch{false};
static std::atomic<long> allocs{0};
void* operator new(std::size_t n) {
    if (watch.load(std::memory_order_relaxed)) allocs.fetch_add(1);
    if (void* p = std::malloc(n ? n : 1)) return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

int main(int argc, char** argv) {
    if (argc < 3) { std::fprintf(stderr, "usage: xupedal-namtest riff.wav file.nam ...\n"); return 2; }
#ifdef EIGEN_VECTORIZE_NEON
    std::printf("Eigen %d.%d.%d, NEON on (%s)\n", EIGEN_WORLD_VERSION, EIGEN_MAJOR_VERSION, EIGEN_MINOR_VERSION,
                Eigen::SimdInstructionSetsInUse());
#else
    std::printf("Eigen %d.%d.%d, NEON OFF (%s)\n", EIGEN_WORLD_VERSION, EIGEN_MAJOR_VERSION, EIGEN_MINOR_VERSION,
                Eigen::SimdInstructionSetsInUse());
#endif
    xp::Wav in;
    std::string why;
    if (!xp::read_wav(argv[1], in, why)) { std::fprintf(stderr, "%s\n", why.c_str()); return 1; }
    constexpr int B = 64;
    const size_t blocks = in.frames() / B;
    int bad = 0;
    for (int a = 2; a < argc; ++a) {
        const std::string path = argv[a];
        std::printf("\n%s\n", path.substr(path.find_last_of('/') + 1).c_str());
        std::unique_ptr<nam::DSP> m;
        const auto t0 = std::chrono::steady_clock::now();
        try {
            m = nam::get_dsp(std::filesystem::path(path));
        } catch (const std::exception& e) {
            std::printf("  LOAD FAILED: %s\n", e.what());
            ++bad;
            continue;
        }
        auto* slim = dynamic_cast<nam::container::ContainerModel*>(m.get());
        std::printf("  loaded in %.0f ms; container: %s; expected rate %.0f; loudness %s%.2f dB; breakpoints:",
                    std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count(),
                    slim ? "yes" : "no", m->GetExpectedSampleRate(), m->HasLoudness() ? "" : "(none) ",
                    m->HasLoudness() ? m->GetLoudness() : 0.0);
        if (slim) for (double b : slim->GetSlimmableSizeBreakpoints()) std::printf(" %.2f", b);
        std::printf("\n");
        std::vector<double> full_out;
        for (const double size : {0.0, 1.0}) {
            if (slim) slim->SetSlimmableSize(size);
            const auto r0 = std::chrono::steady_clock::now();
            m->Reset(48000.0, B);                       // allocates and prewarms: the control thread's job
            const double reset_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - r0).count();
            std::vector<double> out(blocks * B), ts;
            ts.reserve(blocks);
            double buf_in[B], buf_out[B];
            allocs = 0;
            for (size_t b = 0; b < blocks; ++b) {
                for (int k = 0; k < B; ++k) buf_in[k] = in.data[(b * B + k) * in.channels];
                double* pi = buf_in;
                double* po = buf_out;
                watch = true;
                const auto s0 = std::chrono::steady_clock::now();
                m->process(&pi, &po, B);
                const double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - s0).count();
                watch = false;
                ts.push_back(us);
                std::copy(buf_out, buf_out + B, out.begin() + b * B);
            }
            double sum = 0, e = 0, pk = 0;
            for (double t : ts) sum += t;
            for (double v : out) { e += v * v; pk = std::max(pk, std::abs(v)); }
            std::sort(ts.begin(), ts.end());
            const bool finite = std::all_of(out.begin(), out.end(), [](double v) { return std::isfinite(v); });
            if (size == 1.0) full_out = out;
            std::printf("  %-4s reset+prewarm %6.1f ms | per block: mean %6.1f us, 99.9%% %6.1f, max %6.1f | "
                        "out rms %6.1f dBFS, peak %5.3f | allocs in process: %ld%s\n",
                        size == 0.0 ? "Lite" : "Full", reset_ms, sum / ts.size(),
                        ts[std::min(ts.size() - 1, size_t(ts.size() * 0.999))], ts.back(),
                        10 * std::log10(e / out.size() + 1e-30), pk, allocs.load(), finite ? "" : "  NOT FINITE");
            if (!finite || allocs.load()) ++bad;
        }
    }
    std::printf("\n%s\n", bad ? "PROBLEMS (see above)" : "all files OK");
    return bad ? 1 : 0;
}
