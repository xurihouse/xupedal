// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// God's Cab: a real cabinet + mic + room, captured as an impulse response (the
// God's Cab IR pack), applied by convolution: every output sample is the sum
// of the last L input samples, each weighted by one IR sample (L = 1115 to
// 8916 here). Done directly that's up to 430 million multiply-adds per second,
// so it's done with the FFT instead ("uniformly partitioned convolution"):
//
// - The IR is cut into partitions of 64 samples (one block). Each partition is
//   zero-padded to 128 and turned into a spectrum once, when the IR is loaded.
// - Each block, the last 128 input samples (previous block + this one) are
//   turned into a spectrum and stored in a ring of past spectra.
// - Multiplying spectra = convolving signals. Output spectrum = sum over p of
//   (input spectrum from p blocks ago) x (IR partition p). One inverse FFT,
//   keep the last 64 samples (the first 64 are wrapped-around garbage:
//   "overlap-save"). Same result as the direct sum, to ~1e-13.
//
// The IR and its convolution memory live together in one Kernel object. Loading
// another IR builds a new Kernel in the control thread and swaps a pointer;
// the audio thread picks it up at the next block (fresh memory, like Python).
#include <fftw3.h>
#include <atomic>
#include <cmath>
#include <complex>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include "../dsp.hpp"
#include "../effect.hpp"
#include "../ircatalog.hpp"
#include "../wav.hpp"
#include "ircab.hpp"

namespace xp {

namespace {
constexpr int B = 64, NFFT = 2 * B, NBIN = B + 1;

// FFTW plans are made once (making plans isn't thread-safe; running them on
// other arrays of the same size and alignment is)
struct Plans {
    fftw_plan fwd, inv;
    Plans() {
        double* r = fftw_alloc_real(NFFT);
        fftw_complex* c = fftw_alloc_complex(NBIN);
        fwd = fftw_plan_dft_r2c_1d(NFFT, r, c, FFTW_ESTIMATE);
        inv = fftw_plan_dft_c2r_1d(NFFT, c, r, FFTW_ESTIMATE);
        fftw_free(r);
        fftw_free(c);
    }
};
const Plans& plans() {
    static Plans p;
    return p;
}
std::mutex plan_mutex;   // only for making plans of other sizes (view())

const EffectInfo INFO{
    "IRCab", "God's Cab", "amp", "capture", "the God's Cab IR pack",
    "A real cabinet, mic and room, captured as an impulse response (God's Cab pack) and "
    "applied by convolution.",
    "convolution with an impulse response",
    {{"trim_db", "dB", "", -7.5, -24.0, 12.0}}};
}  // namespace

struct IrKernel {
    std::string file;
    std::vector<double> ir;                 // normalised to unit energy
    int parts = 0;
    std::vector<std::complex<double>> H;    // parts x NBIN: the IR partitions' spectra
    std::vector<std::complex<double>> X;    // parts x NBIN: ring of past input spectra
    int head = 0;                           // newest slot in X
    double* time = nullptr;                 // NFFT: last two input blocks / output
    fftw_complex* spec = nullptr;           // NBIN
    ~IrKernel() { fftw_free(time); fftw_free(spec); }
};

void free_kernel(IrKernel* k) { delete k; }

KernelPtr load_kernel(const std::string& rel, std::string& why) {
    Wav w;
    if (!read_wav(root_dir() + "/irs/" + rel, w, why)) return nullptr;
    KernelPtr k(new IrKernel);
    k->file = rel;
    const size_t n = w.frames();
    k->ir.resize(n);
    double e = 0;
    for (size_t i = 0; i < n; ++i) { k->ir[i] = w.data[i * w.channels]; e += k->ir[i] * k->ir[i]; }
    const double norm = std::sqrt(e);
    for (auto& v : k->ir) v /= norm;        // unit energy: every IR about as loud
    k->parts = static_cast<int>((n + B - 1) / B);
    k->H.assign(static_cast<size_t>(k->parts) * NBIN, 0.0);
    k->X.assign(static_cast<size_t>(k->parts) * NBIN, 0.0);
    k->time = fftw_alloc_real(NFFT);
    k->spec = fftw_alloc_complex(NBIN);
    for (int p = 0; p < k->parts; ++p) {
        for (int i = 0; i < NFFT; ++i) {
            const size_t j = static_cast<size_t>(p) * B + i;
            k->time[i] = (i < B && j < n) ? k->ir[j] : 0.0;
        }
        fftw_execute_dft_r2c(plans().fwd, k->time, k->spec);
        for (int b = 0; b < NBIN; ++b) k->H[p * NBIN + b] = {k->spec[b][0], k->spec[b][1]};
    }
    std::fill(k->time, k->time + NFFT, 0.0);
    return k;
}

class IRCab final : public Effect {
public:
    IRCab(double rate, bool load) : Effect(INFO, rate) {
        if (load) {
            std::string why;
            kernel_owner_ = load_kernel(DEFAULT_IR, why);
            kernel_.store(kernel_owner_.get());
        }
        init();
    }
    // control thread: load another IR. The old kernel is handed back to the
    // caller, to be freed once the audio thread no longer uses it.
    bool select_file(const std::string& rel, std::string& why, KernelPtr& old) {
        if (!ir_find_path(rel)) { why = "not a known IR: " + rel; return false; }
        KernelPtr k = load_kernel(rel, why);
        if (!k) return false;
        old = std::move(kernel_owner_);
        kernel_owner_ = std::move(k);
        kernel_.store(kernel_owner_.get(), std::memory_order_release);
        return true;
    }
    std::string file() const { return kernel_owner_ ? kernel_owner_->file : ""; }
    const IrKernel* kernel() const { return kernel_owner_.get(); }
protected:
    void update() override { trim_ = db_to_gain(v(0)); }
    void process(double* x, int n) override {
        IrKernel* k = kernel_.load(std::memory_order_acquire);
        if (!k || n != B) {                  // (the engine always runs 64-sample blocks)
            for (int i = 0; i < n; ++i) x[i] = 0;
            return;
        }
        // input spectrum of [previous block | this block]
        std::copy(k->time + B, k->time + NFFT, k->time);
        std::copy(x, x + B, k->time + B);
        fftw_execute_dft_r2c(plans().fwd, k->time, k->spec);
        k->head = (k->head + k->parts - 1) % k->parts;
        std::complex<double>* xh = &k->X[static_cast<size_t>(k->head) * NBIN];
        for (int b = 0; b < NBIN; ++b) xh[b] = {k->spec[b][0], k->spec[b][1]};
        // sum of (input spectrum p blocks ago) x (partition p)
        std::complex<double> acc[NBIN] = {};
        for (int p = 0; p < k->parts; ++p) {
            const std::complex<double>* xp = &k->X[static_cast<size_t>((k->head + p) % k->parts) * NBIN];
            const std::complex<double>* hp = &k->H[static_cast<size_t>(p) * NBIN];
            for (int b = 0; b < NBIN; ++b) acc[b] += xp[b] * hp[b];
        }
        for (int b = 0; b < NBIN; ++b) { k->spec[b][0] = acc[b].real(); k->spec[b][1] = acc[b].imag(); }
        alignas(64) double out[NFFT];       // FFTW wants the plan's alignment
        fftw_execute_dft_c2r(plans().inv, k->spec, out);
        // (the time buffer still holds the input for the next block: c2r wrote to out)
        for (int i = 0; i < B; ++i) x[i] = out[B + i] / NFFT * trim_;
    }
private:
    KernelPtr kernel_owner_;
    std::atomic<IrKernel*> kernel_{nullptr};
    double trim_ = 1;
};

const EffectInfo& ircab_info() { return INFO; }
EffectPtr make_ircab(double rate, bool load_ir) { return std::make_unique<IRCab>(rate, load_ir); }

bool ircab_select(Effect& fx, const std::string& rel, std::string& why, KernelPtr& old) {
    auto* c = dynamic_cast<IRCab*>(&fx);
    if (!c) { why = "not a God's Cab"; return false; }
    return c->select_file(rel, why, old);
}
std::string ircab_file(const Effect& fx) {
    auto* c = dynamic_cast<const IRCab*>(&fx);
    return c ? c->file() : "";
}
// What the cab's pedal view draws for one IR (the old Python effects/ircab.py (in git history) view()):
// frequency response (1/12-octave smoothed, 0 dB = loudest), first 10 ms.
CabView cab_view(const std::string& rel, double rate, std::string& why) {
    CabView v;
    const IrEntry* e = ir_find_path(rel);
    if (!e) { why = "not a known IR: " + rel; return v; }
    auto k = load_kernel(rel, why);
    if (!k) return v;
    v.ok = true;
    v.entry = *e;
    const auto& ir = k->ir;
    const int N = 16384, nb = N / 2 + 1;
    std::vector<double> in(N, 0.0);
    for (size_t i = 0; i < ir.size() && i < static_cast<size_t>(N); ++i) in[i] = ir[i];
    std::vector<std::complex<double>> H(nb);
    {
        std::lock_guard<std::mutex> g(plan_mutex);
        fftw_plan pl = fftw_plan_dft_r2c_1d(N, in.data(), reinterpret_cast<fftw_complex*>(H.data()), FFTW_ESTIMATE);
        fftw_execute(pl);
        fftw_destroy_plan(pl);
    }
    std::vector<double> f(nb), cum(nb + 1, 0.0);
    for (int i = 0; i < nb; ++i) { f[i] = i * rate / N; cum[i + 1] = cum[i] + std::norm(H[i]); }
    const int points = 160;
    double mx = -1e300;
    for (int i = 0; i < points; ++i) {
        const double fq = (i == 0) ? 20.0 : (i == points - 1) ? 20000.0
                        : std::pow(10.0, std::log10(20.0) + i * (std::log10(20000.0) - std::log10(20.0)) / (points - 1));
        const long lo = std::lower_bound(f.begin(), f.end(), fq * std::pow(2.0, -1.0 / 24)) - f.begin();
        long hi = std::lower_bound(f.begin(), f.end(), fq * std::pow(2.0, 1.0 / 24)) - f.begin();
        hi = std::max(hi, lo + 1);
        const double db = 10 * std::log10(std::max((cum[hi] - cum[lo]) / (hi - lo), 1e-18));
        v.resp_f.push_back(fq);
        v.resp_db.push_back(db);
        mx = std::max(mx, db);
    }
    for (auto& d : v.resp_db) d -= mx;
    const size_t head = std::min(ir.size(), static_cast<size_t>(rate / 100));
    double hmax = 0;
    for (size_t i = 0; i < head; ++i) hmax = std::max(hmax, std::abs(ir[i]));
    for (size_t i = 0; i < head; ++i) v.ir10.push_back(ir[i] / hmax);
    double en = 0;
    size_t i999 = ir.size();
    for (size_t i = 0; i < ir.size(); ++i) {
        en += ir[i] * ir[i];
        if (en >= 0.999 && i999 == ir.size()) i999 = i;
    }
    v.taps = static_cast<int>(ir.size());
    v.ms = ir.size() / rate * 1000;
    v.ms999 = i999 / rate * 1000;
    v.macs = static_cast<double>(ir.size()) * rate;
    return v;
}

}  // namespace xp
