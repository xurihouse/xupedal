// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Tuner: pitch detection with YIN (de Cheveigné & Kawahara, 2002).
//
// The idea: a periodic signal looks like itself shifted by one period. For
// every candidate shift tau, YIN measures how different the signal is from
// its shifted copy (the "difference function" d(tau) = sum (x[j] - x[j+tau])^2),
// normalises it so a perfect match is 0 and "no match" is about 1, and takes
// the FIRST shift that dips under a threshold (the first dip is the period;
// later dips are 2, 3... periods, and dips before it would be overtones).
// A parabola through the three points around the dip gives the period to a
// fraction of a sample, which is what makes ±1 cent possible at 48 kHz.
//
// d(tau) is computed with FFTs (the cross term is a correlation), so one
// estimate costs a few 8192-point FFTs instead of 3 million multiply-adds.
// Runs on the engine's status thread, never in the audio callback.
#pragma once
#include <fftw3.h>

#include <string>
#include <vector>

struct TunerReading {
    bool pitch = false;        // false: too quiet, or no clear pitch
    double hz = 0;
    std::string note;          // "E", "F#", ...
    int octave = 0;            // scientific pitch: A4 = 440 Hz, E2 = low E string
    double cents = 0;          // -50 .. +50 from the nearest note
    double confidence = 0;     // 0..1 (1 - YIN's normalised difference at the period)
    double level_db = -120;    // RMS of the window, dBFS
};

class Tuner {
public:
    static constexpr int W = 2048;          // window: 43 ms
    static constexpr int TAU_MAX = 800;     // longest period: 60 Hz (a 6-string down to B standard, 61.7 Hz)
    static constexpr int TAU_MIN = 20;      // shortest period: 2400 Hz
    static constexpr int SPAN = W + TAU_MAX;  // samples needed per estimate (59 ms)

    explicit Tuner(double rate);
    ~Tuner();
    Tuner(const Tuner&) = delete;
    Tuner& operator=(const Tuner&) = delete;

    // x: the latest SPAN input samples, oldest first
    TunerReading estimate(const float* x);

private:
    static constexpr int N = 8192;          // FFT size: >= W + SPAN for a linear correlation
    double rate_;
    double *a_, *b_;                        // time-domain buffers (N)
    fftw_complex *A_, *B_;                  // spectra (N/2 + 1)
    fftw_plan pa_, pb_, pinv_;
    std::vector<double> x_, sq_, d_, cmnd_;
};
