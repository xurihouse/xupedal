// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Overdrive: high-pass, lots of gain into tanh (soft clipping: the tops are
// rounded, more and more as the gain grows), then a low-pass tone control.
#include <cmath>
#include "../dsp.hpp"
#include "../effect.hpp"

namespace xp {
namespace {
const EffectInfo INFO = [] {
    EffectInfo i{"Overdrive", "Overdrive", "overdrive", "theory", "",
                 "High-pass, lots of gain into a tanh soft clipper, then a low-pass tone "
                 "control: warm, amp-like drive.",
                 "soft clipping with tanh, odd harmonics",
                 {{"drive_db", "dB", "", 42.0, 0.0, 48.0},
                  {"tone_hz", "Hz", "", 3000.0, 1000.0, 8000.0},
                  {"level_db", "dB", "", -23.0, -40.0, 0.0}}};
    i.transfer_in = 0.1;                       // DI guitar peaks ~0.05-0.1
    i.transfer_label = "out = level · tanh(drive · in)";
    return i;
}();

class Overdrive final : public Effect {
public:
    explicit Overdrive(double rate) : Effect(INFO, rate) {
        pre_.set(butter(1, 300, true, rate));  // fixed: keeps the bass from farting out
        init();
    }
    bool response_db(const std::vector<double>& f, std::vector<double>& out) override {
        // filters, with drive and level as plain gains (tanh(d*x) ~ d*x for tiny x)
        std::vector<Sos> s = {pre_.s[0], tone_.s[0]};
        out = sos_db(s, f, rate);
        for (auto& d : out) d += v(0) + v(2);
        return true;
    }
    bool transfer(const std::vector<double>& x, std::vector<double>& out) override {
        out.resize(x.size());
        for (size_t i = 0; i < x.size(); ++i) out[i] = level_ * std::tanh(drive_ * x[i]);
        return true;
    }
protected:
    void update() override {
        drive_ = db_to_gain(v(0));
        level_ = db_to_gain(v(2));
        tone_.set(butter(1, v(1), false, rate));
    }
    void process(double* x, int n) override {
        pre_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] = std::tanh(drive_ * x[k]);
        tone_.process(x, n);
        for (int k = 0; k < n; ++k) x[k] *= level_;
    }
private:
    Cascade<1> pre_, tone_;
    double drive_ = 1, level_ = 1;
};
}  // namespace
const EffectInfo& overdrive_info() { return INFO; }
EffectPtr make_overdrive(double rate) { return std::make_unique<Overdrive>(rate); }
}  // namespace xp
