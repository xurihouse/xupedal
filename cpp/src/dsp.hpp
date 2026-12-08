// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Small DSP building blocks shared by the effects: biquad cascades (scipy's
// "sos" format and its sosfilt), Butterworth design done the way scipy does it
// (so the C++ pedals match the Python ones to ~1e-15), the Audio EQ Cookbook
// peaking band, and the frequency response of a cascade.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <vector>

namespace xp {

constexpr double PI = 3.14159265358979323846;
using cd = std::complex<double>;

// One second-order section: b0 b1 b2 a0 a1 a2, with a0 == 1 (scipy's sos row).
using Sos = std::array<double, 6>;

inline double db_to_gain(double db) { return std::pow(10.0, db / 20.0); }

// A cascade of biquads with their memory, run in "transposed direct form II",
// exactly like scipy.signal.sosfilt: per section
//   y = b0*x + z0;   z0 = b1*x - a1*y + z1;   z1 = b2*x - a2*y
// The memory (z0, z1) carries from one block to the next.
template <int MAXS>
struct Cascade {
    std::array<Sos, MAXS> s{};
    std::array<std::array<double, 2>, MAXS> z{};
    int n = 0;

    void set(const std::vector<Sos>& sections) {     // keeps the memory (no click on knob moves)
        n = static_cast<int>(std::min<size_t>(sections.size(), MAXS));
        for (int i = 0; i < n; ++i) s[i] = sections[i];
    }
    void process(double* x, int len) {
        for (int i = 0; i < n; ++i) {
            const Sos& c = s[i];
            double z0 = z[i][0], z1 = z[i][1];
            for (int k = 0; k < len; ++k) {
                const double xi = x[k];
                const double y = c[0] * xi + z0;
                z0 = c[1] * xi - c[4] * y + z1;
                z1 = c[2] * xi - c[5] * y;
                x[k] = y;
            }
            z[i][0] = z0;
            z[i][1] = z1;
        }
    }
};

// Butterworth low- or high-pass of order 1, 2 or 4, as second-order sections.
// Same steps as scipy.signal.butter(N, fc, btype, fs=fs, output="sos"):
// analog prototype poles, pre-warped cut-off, low->high-pass if needed, the
// bilinear transform, then sections ordered like scipy's zpk2sos (poles
// nearest the unit circle last, the overall gain in the first section).
inline std::vector<Sos> butter(int N, double fc, bool highpass, double fs) {
    const double Wn = 2.0 * fc / fs;                       // 1 = Nyquist
    const double warped = 4.0 * std::tan(PI * Wn / 2.0);   // scipy works with fs = 2
    std::vector<cd> p, z;
    for (int m = -N + 1; m < N; m += 2) p.push_back(-std::exp(cd(0.0, PI * m / (2.0 * N))));
    double k = 1.0;
    if (!highpass) {                                      // lp2lp_zpk
        for (auto& q : p) q *= warped;
        k = std::pow(warped, N);
    } else {                                              // lp2hp_zpk
        cd prod = 1.0;
        for (auto q : p) prod *= -q;
        k = std::real(1.0 / prod);
        for (auto& q : p) q = warped / q;
        z.assign(N, cd(0.0, 0.0));
    }
    const double fs2 = 4.0;                               // bilinear_zpk with fs = 2
    cd num = 1.0, den = 1.0;
    for (auto q : z) num *= (fs2 - q);
    for (auto q : p) den *= (fs2 - q);
    std::vector<cd> zz, pz;
    for (auto q : z) zz.push_back((fs2 + q) / (fs2 - q));
    for (auto q : p) pz.push_back((fs2 + q) / (fs2 - q));
    while (zz.size() < pz.size()) zz.push_back(-1.0);
    k *= std::real(num / den);

    std::vector<Sos> out;
    if (N == 1) {
        const double z1 = zz[0].real(), p1 = pz[0].real();
        out.push_back({k, -k * z1, 0.0, 1.0, -p1, 0.0});
        return out;
    }
    // conjugate pole pairs (one of each pair, upper half plane), farthest from
    // the unit circle first: the last section gets the poles nearest to it
    std::vector<cd> up;
    for (auto q : pz) if (q.imag() > 0) up.push_back(q);
    std::sort(up.begin(), up.end(), [](cd a, cd b) { return std::abs(a) < std::abs(b); });
    const double zr = zz[0].real();                       // zeros all at -1 (low-pass) or +1 (high-pass)
    for (size_t i = 0; i < up.size(); ++i) {
        const double g = (i == 0) ? k : 1.0;
        out.push_back({g, g * (-2.0 * zr), g * zr * zr, 1.0, -2.0 * up[i].real(), std::norm(up[i])});
    }
    return out;
}

// Order-1 Butterworth as plain coefficients b = (b0, b1), a = (1, a1)
// (scipy's butter(1, ..., output="ba")).
inline void butter1_ba(double fc, bool highpass, double fs, double b[2], double a[2]) {
    const Sos s = butter(1, fc, highpass, fs)[0];
    b[0] = s[0]; b[1] = s[1]; a[0] = 1.0; a[1] = s[4];
}

// Audio EQ Cookbook peaking band (as in the old Python effects/eq.py (in git history) and cabsim.py).
inline Sos peaking(double f0, double gain_db, double q, double fs) {
    const double A = std::pow(10.0, gain_db / 40.0);
    const double w0 = 2.0 * PI * f0 / fs;
    const double alpha = std::sin(w0) / (2.0 * q);
    const double b0 = 1 + alpha * A, b1 = -2 * std::cos(w0), b2 = 1 - alpha * A;
    const double a0 = 1 + alpha / A, a1 = -2 * std::cos(w0), a2 = 1 - alpha / A;
    return {b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0};
}

// Response of a cascade in dB at the frequencies f (Hz), like scipy's sosfreqz.
inline std::vector<double> sos_db(const std::vector<Sos>& sos, const std::vector<double>& f, double fs) {
    std::vector<double> out(f.size());
    for (size_t i = 0; i < f.size(); ++i) {
        const cd e1 = std::exp(cd(0.0, -2.0 * PI * f[i] / fs)), e2 = e1 * e1;
        cd h = 1.0;
        for (const Sos& s : sos) h *= (s[0] + s[1] * e1 + s[2] * e2) / (s[3] + s[4] * e1 + s[5] * e2);
        out[i] = 20.0 * std::log10(std::max(std::abs(h), 1e-12));
    }
    return out;
}

}  // namespace xp
