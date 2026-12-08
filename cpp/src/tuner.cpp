// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
#include "tuner.hpp"

#include <algorithm>
#include <cmath>

namespace {
constexpr double THRESHOLD = 0.15;     // YIN's absolute threshold on the normalised difference
constexpr double NO_PITCH = 0.35;      // if even the best dip is above this: no clear pitch
constexpr double GATE_RMS = 7e-4;      // about -63 dBFS: quieter than this is silence
constexpr double HALF_OK = 0.2;        // a dip at half the period this clear means we were an octave low
const char* NAMES[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
}

Tuner::Tuner(double rate) : rate_(rate), x_(SPAN), sq_(SPAN + 1), d_(TAU_MAX + 2), cmnd_(TAU_MAX + 2) {
    a_ = fftw_alloc_real(N);
    b_ = fftw_alloc_real(N);
    A_ = fftw_alloc_complex(N / 2 + 1);
    B_ = fftw_alloc_complex(N / 2 + 1);
    pa_ = fftw_plan_dft_r2c_1d(N, a_, A_, FFTW_ESTIMATE);
    pb_ = fftw_plan_dft_r2c_1d(N, b_, B_, FFTW_ESTIMATE);
    pinv_ = fftw_plan_dft_c2r_1d(N, B_, b_, FFTW_ESTIMATE);
}

Tuner::~Tuner() {
    fftw_destroy_plan(pa_);
    fftw_destroy_plan(pb_);
    fftw_destroy_plan(pinv_);
    fftw_free(a_); fftw_free(b_); fftw_free(A_); fftw_free(B_);
}

TunerReading Tuner::estimate(const float* in) {
    TunerReading r;
    // the window without its DC offset
    double mean = 0;
    for (int j = 0; j < SPAN; ++j) mean += in[j];
    mean /= SPAN;
    for (int j = 0; j < SPAN; ++j) x_[j] = in[j] - mean;
    double e0 = 0;                                   // energy of the first W samples
    for (int j = 0; j < W; ++j) e0 += x_[j] * x_[j];
    const double rms = std::sqrt(e0 / W);
    r.level_db = 20 * std::log10(std::max(rms, 1e-6));
    if (rms < GATE_RMS) return r;

    // cross term c(tau) = sum_{j<W} x[j] x[j+tau], as a correlation through the FFT
    std::fill(a_, a_ + N, 0.0);
    std::fill(b_, b_ + N, 0.0);
    std::copy(x_.begin(), x_.begin() + W, a_);
    std::copy(x_.begin(), x_.end(), b_);
    fftw_execute(pa_);
    fftw_execute(pb_);
    for (int k = 0; k <= N / 2; ++k) {               // B <- conj(A) * B
        const double ar = A_[k][0], ai = -A_[k][1], br = B_[k][0], bi = B_[k][1];
        B_[k][0] = ar * br - ai * bi;
        B_[k][1] = ar * bi + ai * br;
    }
    fftw_execute(pinv_);                             // b_[tau] = N * c(tau)

    // d(tau) = sum (x[j] - x[j+tau])^2 = e0 + e(tau) - 2 c(tau), e(tau) from running sums
    sq_[0] = 0;
    for (int j = 0; j < SPAN; ++j) sq_[j + 1] = sq_[j] + x_[j] * x_[j];
    for (int tau = 0; tau <= TAU_MAX; ++tau) {
        const double et = sq_[tau + W] - sq_[tau];
        d_[tau] = std::max(0.0, e0 + et - 2 * b_[tau] / N);
    }
    // normalised: d'(tau) = d(tau) / (mean of d(1..tau)); 1 = no match, 0 = perfect
    cmnd_[0] = 1;
    double run = 0;
    for (int tau = 1; tau <= TAU_MAX; ++tau) {
        run += d_[tau];
        cmnd_[tau] = run > 0 ? d_[tau] * tau / run : 1;
    }
    // the first dip under the threshold, followed down to its bottom
    int tau = -1;
    for (int t = TAU_MIN; t < TAU_MAX; ++t) {
        if (cmnd_[t] < THRESHOLD) {
            while (t + 1 < TAU_MAX && cmnd_[t + 1] < cmnd_[t]) ++t;
            tau = t;
            break;
        }
    }
    if (tau < 0) {                                   // none: the deepest dip, if it's clear enough
        tau = int(std::min_element(cmnd_.begin() + TAU_MIN, cmnd_.begin() + TAU_MAX) - cmnd_.begin());
        if (cmnd_[tau] > NO_PITCH) return r;
    }
    // octave-low guard: during a pick attack the first dip can miss the
    // threshold and the next one (two periods) wins; if there is a clear dip
    // at half the chosen period, that one is the real period
    for (;;) {
        const int h = tau / 2;
        if (h - 2 < TAU_MIN) break;
        int best = h - 2;
        for (int t = h - 2; t <= h + 2; ++t) if (cmnd_[t] < cmnd_[best]) best = t;
        if (cmnd_[best] >= HALF_OK || best == h - 2 || best == h + 2) break;   // must be a real dip, not an edge
        tau = best;
    }
    // a parabola through d at tau-1, tau, tau+1: the period to a fraction of a sample
    double shift = 0;
    const double d0 = d_[tau - 1], d1 = d_[tau], d2 = d_[tau + 1], den = d0 - 2 * d1 + d2;
    if (den > 0) shift = std::clamp(0.5 * (d0 - d2) / den, -0.5, 0.5);
    r.hz = rate_ / (tau + shift);
    r.confidence = std::clamp(1.0 - cmnd_[tau], 0.0, 1.0);
    const double midi = 69 + 12 * std::log2(r.hz / 440.0);
    const int n = int(std::lround(midi));
    r.cents = (midi - n) * 100;
    r.note = NAMES[((n % 12) + 12) % 12];
    r.octave = n / 12 - 1;
    r.pitch = true;
    return r;
}
