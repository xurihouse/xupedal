// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Neural captures (NAM, Neural Amp Modeler): a real pedal recorded at one knob
// setting and learned by a neural network (a WaveNet: stacks of dilated 1-D
// convolutions that look up to 6346 samples, 132 ms, into the past). The
// network runs with NeuralAmpModelerCore (MIT); the capture files come from
// TONE3000 and stay in nam/, outside git (T3K license: not to be shared).
//
// The files are "SlimmableContainer"s holding two networks: A2-Lite (3
// channels, ~36 us per block on the Pi 5) and A2-Full (8 channels, ~150 us,
// 11 % of the budget). Each pedal runs one or the other (the Lite/Full switch,
// 2026-12-07); a pedal built without a choice runs Full.
//
// The model is loaded, reset for 48 kHz / 64-sample blocks and prewarmed in
// the control thread, then handed to the audio thread through an atomic
// pointer; the audio thread only ever calls process(), which doesn't allocate.
// Another capture (Setting buttons, the RAT's knobs) doesn't cut over: the new
// network first runs on the playing input for 40 ms (its 132 ms memory starts
// empty), then the two crossfade over 30 ms. Both run meanwhile (+1 network).
#include "nam.hpp"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <regex>
#include <thread>
#include <nlohmann/json.hpp>
#include "NAM/container.h"
#include "NAM/dsp.h"
#include "NAM/get_dsp.h"
#include "../dsp.hpp"
#if defined(__x86_64__) || defined(_M_X64)
#include <xmmintrin.h>
#endif

namespace fs = std::filesystem;

namespace xp {

// Chosen so the default TS9 capture (D5-T6-L5) is as loud as our Overdrive at
// its defaults on od_take1.wav (RMS over the riff; measured with xupedal-render)
const double NAM_TARGET_DB = -20.4;

namespace {
constexpr int B = 64;

struct Pedal { const char* type; const char* folder; const char* def; };
const Pedal PEDALS[] = {
    {"NamTS9", "TS9", "TS9/Ibanez-TS9-D5-T6-L5.nam"},
    {"NamCentaur", "Centaur", "Centaur/Centaur OD (mid gain).nam"},
    {"NamJCM800", "JCM800", "JCM800/Jcm800.nam"},
    {"NamRAT", "RAT", "RAT/ProCo Rat 2 - D_F_V - 6_6_6.nam"},
};
const Pedal* pedal_of(const std::string& type) {
    for (const auto& p : PEDALS) if (type == p.type) return &p;
    return nullptr;
}

const std::vector<Param> KNOBS = {{"input_db", "dB", "Input", 0.0, -24.0, 12.0},
                                  {"level_db", "dB", "Level", 0.0, -24.0, 12.0}};
// names without "(capture)": the CAPTURE origin tag already says it. Names of
// our own (2026-12-08): brand and model names appear only in the descriptions,
// which say what was captured
const EffectInfo TS9 = [] {
    EffectInfo i{"NamTS9", "Green Screamer", "overdrive", "capture", "TONE3000 · Mad Hatter Amp Lab",
                 "A neural capture (NAM) of a real Ibanez TS9 Tube Screamer at five knob settings, "
                 "made by Mad Hatter Amp Lab and shared on TONE3000.",
                 "how a neural network (WaveNet) imitates a real pedal",
                 KNOBS};
    return i;
}();
const EffectInfo CENTAUR = [] {
    EffectInfo i{"NamCentaur", "Horse OD", "overdrive", "capture", "TONE3000 · voncaps",
                 "A neural capture (NAM) of a real Behringer Centaur Overdrive (a Klon-style "
                 "pedal) at mid and high gain, made by voncaps and shared on TONE3000.",
                 "how a neural network (WaveNet) imitates a real pedal",
                 KNOBS};
    return i;
}();
const EffectInfo JCM800 = [] {
    EffectInfo i{"NamJCM800", "Brit 800", "amp", "capture", "TONE3000 · flaviospanker",
                 "A neural capture (NAM) of a real Marshall JCM800 amp in British crunch, played through "
                 "its Marshall 1960 cabinet with Celestion V30 speakers, made by flaviospanker and shared on "
                 "TONE3000. Includes cabinet: no cab sim or God's Cab needed after it.",
                 "how a neural network (WaveNet) imitates a real amp and its cabinet",
                 KNOBS};
    return i;
}();
// the RAT: like the real pedal, three knobs. Distortion and Filter choose the
// capture (nearest recorded pair, worked out by the web server); Volume is a
// gain on top of the level-matched capture: 5 = matched, ±RAT_VOL_DB at 0 / 10
constexpr double RAT_VOL_DB = 12.0;
const EffectInfo RAT = [] {
    EffectInfo i{"NamRAT", "Rodent", "distortion", "capture", "TONE3000 · gloo",
                 "A neural capture (NAM) of a real ProCo RAT 2 at 23 settings of Distortion and Filter, "
                 "made by gloo and shared on TONE3000. The two knobs step between the settings that were "
                 "captured; a higher Filter is darker, as on the real pedal.",
                 "how a neural network (WaveNet) imitates a real pedal",
                 {{"distortion", "", "Distortion", 6.0, 0.0, 10.0},
                  {"filter", "", "Filter", 6.0, 0.0, 10.0},
                  {"volume", "", "Volume", 5.0, 0.0, 10.0}}};
    return i;
}();

// flush denormals to zero while the network runs (only there: the other
// effects keep their exact double results)
struct FlushDenormals {
#if defined(__aarch64__)
    uint64_t saved;
    FlushDenormals() {
        asm volatile("mrs %0, fpcr" : "=r"(saved));
        asm volatile("msr fpcr, %0" : : "r"(saved | (uint64_t(1) << 24)));   // FZ
    }
    ~FlushDenormals() { asm volatile("msr fpcr, %0" : : "r"(saved)); }
#elif defined(__x86_64__) || defined(_M_X64)               // desktop: SSE flush-to-zero + denormals-are-zero
    unsigned saved;
    FlushDenormals() : saved(_mm_getcsr()) { _mm_setcsr(saved | 0x8040); }
    ~FlushDenormals() { _mm_setcsr(saved); }
#endif
};

std::string str(const nlohmann::json& j, const char* k) {
    return j.contains(k) && j[k].is_string() ? j[k].get<std::string>() : "";
}
}  // namespace

// ------------------------------------------------------------- catalogue
bool nam_read_meta(const std::string& path, NamEntry& e) {
    try {
        std::ifstream f(path);
        const auto j = nlohmann::json::parse(f);
        if (!j.is_object()) return false;
        e.arch = str(j, "architecture");
        if (j.contains("metadata") && j["metadata"].is_object()) {
            const auto& m = j["metadata"];
            e.name = str(m, "name");
            e.name.erase(e.name.find_last_not_of(' ') + 1);
            const std::string make = str(m, "gear_make"), model = str(m, "gear_model");
            e.gear = model.rfind(make, 0) == 0 ? model : (make.empty() ? model : make + " " + model);
            e.by = str(m, "modeled_by");
            e.gear_type = str(m, "gear_type");
            if (m.contains("loudness") && m["loudness"].is_number()) { e.loudness = m["loudness"]; e.has_loudness = true; }
            if (m.contains("t3k_id") && m["t3k_id"].is_number_integer()) e.t3k_id = m["t3k_id"];
        }
    } catch (const std::exception&) {
        return false;
    }
    return true;
}

namespace {
// ----------------------------------------------------------- user pedals
// nam/user/<slug>/pedal.json, written by webapp.py (userpedals.py):
//   {"name", "short_name", "kind", "description", "source", "learn", "created",
//    "settings": [{"file": "x.nam", "name": "Mid gain", "us": 151.2}, ...], "default": "x.nam"}
struct UserPedal {
    std::string slug;
    const EffectInfo* info = nullptr;
    std::vector<std::pair<std::string, std::string>> settings;   // file (in its folder), setting name
    std::string def;                                             // default file (in its folder)
    double created = 0;
};
std::vector<UserPedal> g_users;
// every EffectInfo a user pedal ever had: never freed, because an effect holds
// a reference to its info (an effect built before a rename keeps the old one
// until the chain is rebuilt)
std::vector<std::unique_ptr<EffectInfo>> g_user_infos;
const UserPedal* user_of(const std::string& type) {
    for (const auto& u : g_users) if (u.info->type == type) return &u;
    return nullptr;
}
const std::vector<Param> USER_KNOBS = KNOBS;   // Input and Level, like the TS9 (not renamable)

void scan_users() {
    g_users.clear();
    const fs::path root = fs::path(root_dir()) / "nam" / "user";
    std::error_code ec;
    for (auto it = fs::directory_iterator(root, ec); !ec && it != fs::directory_iterator(); it.increment(ec)) {
        const std::string slug = it->path().filename().string();
        if (!it->is_directory() || slug.empty() || slug[0] == '.') continue;   // .incoming/: uploads being checked
        try {
            std::ifstream f(it->path() / "pedal.json");
            if (!f) continue;
            const auto j = nlohmann::json::parse(f);
            UserPedal u;
            u.slug = slug;
            auto info = std::make_unique<EffectInfo>();
            info->type = "User:" + slug;
            info->name = str(j, "name");
            if (info->name.empty()) info->name = slug;
            info->short_name = str(j, "short_name");
            info->kind = str(j, "kind");
            if (info->kind.empty()) info->kind = "overdrive";
            info->origin = "user";
            info->source = str(j, "source");
            info->description = str(j, "description");
            info->learn = str(j, "learn");
            if (info->learn.empty()) info->learn = "how a neural network (WaveNet) imitates a real pedal";
            info->params = USER_KNOBS;
            if (j.contains("settings") && j["settings"].is_array())
                for (const auto& st : j["settings"]) {
                    const std::string file = str(st, "file");
                    if (file.empty() || file.find('/') != std::string::npos) continue;
                    std::string name = str(st, "name");
                    u.settings.emplace_back(file, name.empty() ? fs::path(file).stem().string() : name);
                }
            u.def = str(j, "default");
            if (j.contains("created") && j["created"].is_number()) u.created = j["created"];
            u.info = info.get();
            g_user_infos.push_back(std::move(info));
            g_users.push_back(std::move(u));
        } catch (const std::exception&) {
            continue;                                // a broken pedal.json: that pedal is left out
        }
    }
    std::sort(g_users.begin(), g_users.end(), [](const UserPedal& a, const UserPedal& b) {
        return a.created != b.created ? a.created < b.created : a.slug < b.slug;
    });
}

std::vector<NamEntry> g_cat;
bool g_scanned = false;

void scan() {
    scan_users();
    std::vector<NamEntry> cat;
    const fs::path root = fs::path(root_dir()) / "nam";
    std::error_code ec;
    const std::regex ts9_re("D(\\d+)-T(\\d+)-L(\\d+)");
    const std::regex rat_re("(\\d+(?:\\.\\d+)?)_(\\d+(?:\\.\\d+)?)_(\\d+(?:\\.\\d+)?)$");   // D_F_V
    for (auto it = fs::recursive_directory_iterator(root, ec); !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
        if (it->is_directory() && it->path().filename().string().rfind('.', 0) == 0) {
            it.disable_recursion_pending();              // nam/user/.incoming/: not checked yet
            continue;
        }
        if (!it->is_regular_file() || it->path().extension() != ".nam") continue;
        NamEntry e;
        e.path = fs::relative(it->path(), root).generic_string();
        const std::string folder = e.path.substr(0, e.path.find('/'));
        bool user = false;
        if (folder == "user") {                          // user/<slug>/<file>: a setting of a user pedal
            user = true;
            const fs::path rel(e.path);
            auto part = rel.begin();
            ++part;
            const std::string slug = part != rel.end() ? part->string() : "";
            const std::string file = rel.filename().string();
            if (const UserPedal* u = user_of("User:" + slug); u && e.path == "user/" + slug + "/" + file)
                for (size_t i = 0; i < u->settings.size(); ++i)
                    if (u->settings[i].first == file) { e.pedal = u->info->type; e.setting = u->settings[i].second; e.order = int(i); }
        } else {
            for (const auto& p : PEDALS) if (folder == p.folder && e.path.find('/') != std::string::npos) e.pedal = p.type;
        }
        if (!nam_read_meta(it->path().string(), e)) continue;   // not a readable .nam: left out
        e.gain_db = e.has_loudness ? NAM_TARGET_DB - e.loudness : (user ? 0.0 : NAM_TARGET_DB);
        const std::string stem = it->path().stem().string();
        std::smatch s;
        if (user) {
            if (e.pedal.empty()) { e.setting = stem; e.order = 1000000; }
        } else if (e.pedal == "NamTS9" && std::regex_search(stem, s, ts9_re)) {
            e.setting = "Drive " + std::string(s[1]) + " · Tone " + std::string(s[2]) + " · Level " + std::string(s[3]);
            e.order = std::stoi(s[1]) * 10000 + std::stoi(s[2]) * 100 + std::stoi(s[3]);
        } else if (e.pedal == "NamCentaur" && stem.find("mid gain") != std::string::npos) {
            e.setting = "Mid gain"; e.detail = "Gain 5 · Treble 5 · Output 10"; e.order = 1;
        } else if (e.pedal == "NamCentaur" && stem.find("high gain") != std::string::npos) {
            e.setting = "High gain"; e.detail = "Gain 10 · Treble 5 · Output 8"; e.order = 2;
        } else if (e.pedal == "NamRAT" && std::regex_search(stem, s, rat_re)) {
            const double d = std::stod(s[1]), f = std::stod(s[2]);
            e.setting = "Dist " + std::string(s[1]) + " · Filter " + std::string(s[2]);
            e.knobs = {{"distortion", d}, {"filter", f}};
            e.order = int(d * 10) * 1000 + int(f * 10);
        } else if (e.pedal == "NamJCM800") {
            e.setting = "Amp + 60s 4x12 cab"; e.order = 1;
        } else {
            e.setting = stem; e.order = 1000000;
        }
        cat.push_back(e);
    }
    // two captures at the same knobs (the RAT's 6_6_5 and 6_6_6): keep the
    // newer upload, the other isn't offered
    for (auto& a : cat)
        for (const auto& b : cat)
            if (&a != &b && !a.knobs.empty() && a.pedal == b.pedal && a.knobs == b.knobs && a.t3k_id < b.t3k_id)
                a.pedal.clear();
    std::sort(cat.begin(), cat.end(), [](const NamEntry& a, const NamEntry& b) {
        return a.pedal != b.pedal ? a.pedal < b.pedal : a.order != b.order ? a.order < b.order : a.path < b.path;
    });
    g_cat = std::move(cat);
    g_scanned = true;
}
}  // namespace

const std::vector<NamEntry>& nam_catalog() {
    if (!g_scanned) scan();
    return g_cat;
}
void nam_rescan() { scan(); }

const NamEntry* nam_find(const std::string& rel) {
    for (const auto& e : nam_catalog()) if (e.path == rel) return &e;
    return nullptr;
}
bool is_user_nam(const std::string& type) {
    nam_catalog();
    return user_of(type) != nullptr;
}
bool is_nam(const std::string& type) { return pedal_of(type) != nullptr || is_user_nam(type); }
std::vector<std::string> nam_pedals() {
    std::vector<std::string> v;
    for (const auto& p : PEDALS) v.push_back(p.type);
    nam_catalog();
    for (const auto& u : g_users) v.push_back(u.info->type);
    return v;
}
std::vector<const EffectInfo*> nam_user_infos() {
    nam_catalog();
    std::vector<const EffectInfo*> v;
    for (const auto& u : g_users) v.push_back(u.info);
    return v;
}
std::string nam_default(const std::string& type) {
    std::string def;
    if (const Pedal* p = pedal_of(type)) def = p->def;
    else if (const UserPedal* u = user_of(type)) def = "user/" + u->slug + "/" + u->def;
    else return "";
    if (const NamEntry* e = nam_find(def); e && e->pedal == type) return def;
    for (const auto& e : nam_catalog()) if (e.pedal == type) return e.path;   // the default file is gone: the first one
    return "";
}

// ---------------------------------------------------------------- model
struct NamModel {
    std::string file;
    std::unique_ptr<nam::DSP> dsp;
    bool lite = false;                                   // its Lite network runs
    double gain = 1;                                     // level match: target - loudness
};
void free_nam(NamModel* m) { delete m; }

namespace {
NamPtr load_model(const std::string& rel, double rate, bool lite, std::string& why) {
    const NamEntry* e = nam_find(rel);
    if (!e) { why = "not a known capture: " + rel; return nullptr; }
    NamPtr m(new NamModel);
    m->file = rel;
    try {
        m->dsp = nam::get_dsp(fs::path(root_dir()) / "nam" / rel);
    } catch (const std::exception& ex) {
        why = rel + ": " + ex.what();
        return nullptr;
    }
    if (!m->dsp) { why = rel + ": not loaded"; return nullptr; }
    const double sr = m->dsp->GetExpectedSampleRate();
    if (sr > 0 && sr != rate) { why = rel + ": captured at " + std::to_string(int(sr)) + " Hz, not 48000"; return nullptr; }
    if (auto* slim = dynamic_cast<nam::SlimmableModel*>(m->dsp.get())) {
        m->lite = lite;
        slim->SetSlimmableSize(lite ? 0.0 : 1.0);        // 0 = Lite, 1 = Full
    }
    m->dsp->Reset(rate, B);                              // buffers for 64-sample blocks, then prewarm
    m->gain = db_to_gain(e->gain_db);
    return m;
}

class Nam final : public Effect {
public:
    Nam(const EffectInfo& info, double rate, bool load) : Effect(info, rate) {
        in_i_ = index("input_db"); lvl_i_ = index("level_db"); vol_i_ = index("volume");
        if (load) {
            std::string why;
            select_file(nam_default(info.type), false, why, false);
        }
        init();
    }
    bool select_file(const std::string& rel, bool lite, std::string& why, bool live) {
        const NamEntry* e = nam_find(rel);
        if (!e || e->pedal != info.type) { why = "not a capture for " + info.name + ": " + rel; return false; }
        NamPtr m = load_model(rel, rate, lite, why);
        if (!m) return false;
        // the previous swap must be over: the audio thread ends it after
        // ~70 ms; a bypassed pedal (not processing) is ended here
        const double t0 = now();
        while (live && next_.load() != cur_.load() && now() - t0 < 0.2)
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        if (next_.load() != cur_.load()) settle();
        if (!live || !cur_.load()) {                     // at once
            next_.store(m.get());
            cur_.store(m.get());
            wait_out();                                  // the audio thread has let go of the old ones
            fading_.reset();
            owner_ = std::move(m);
            return true;
        }
        fading_ = std::move(owner_);                     // still playing until the crossfade ends
        owner_ = std::move(m);
        next_.store(owner_.get());
        return true;
    }
    std::string file() const { return owner_ ? owner_->file : ""; }
    bool lite() const { return owner_ && owner_->lite; }
protected:
    void update() override {
        in_ = in_i_ >= 0 ? db_to_gain(v(in_i_)) : 1.0;
        level_ = lvl_i_ >= 0 ? db_to_gain(v(lvl_i_)) : 1.0;
        if (vol_i_ >= 0) level_ = db_to_gain((v(vol_i_) - 5.0) / 5.0 * RAT_VOL_DB);
    }
    void process(double* x, int n) override {
        active_.store(true);                             // (seq_cst: see settle())
        NamModel* c = cur_.load();
        NamModel* nx = next_.load();
        if (c) {
            FlushDenormals ftz;
            for (int off = 0; off < n; off += B) {
                const int cnt = std::min(B, n - off);
                double* io = x + off;
                double in[B], out[B], out2[B];
                for (int k = 0; k < cnt; ++k) in[k] = io[k] * in_;
                run(c, in, out, cnt);
                if (nx && nx != c) {                     // a swap: the new one warms up, then fades in
                    run(nx, in, out2, cnt);
                    for (int k = 0; k < cnt; ++k) {
                        const double a = xf_ < WARM ? 0.0 : std::min(1.0, ((xf_ - WARM) * B + k + 1.0) / (FADE * B));
                        out[k] = out[k] * c->gain * (1 - a) + out2[k] * nx->gain * a;
                    }
                    if (++xf_ >= WARM + FADE) { cur_.store(nx); c = nx; xf_ = 0; }
                } else {
                    xf_ = 0;
                    for (int k = 0; k < cnt; ++k) out[k] *= c->gain;
                }
                for (int k = 0; k < cnt; ++k) io[k] = out[k] * level_;
            }
        }                                                // no capture loaded: the sound passes through
        active_.store(false);
    }
private:
    static constexpr int WARM = 30, FADE = 23;           // blocks of 64: 40 ms warm-up, 31 ms crossfade
    static double now() { return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
    static void run(NamModel* m, double* in, double* out, int cnt) {
        double* pi = in;
        double* po = out;
        m->dsp->process(&pi, &po, cnt);
    }
    // end a swap from the control thread (pedal bypassed, or no audio): the
    // new model plays from the next block on
    void settle() { cur_.store(next_.load()); wait_out(); }
    // wait until the audio thread isn't inside process(): any process() that
    // starts after this has seen cur_ / next_ as they are now
    void wait_out() const { while (active_.load()) std::this_thread::yield(); }

    NamPtr owner_, fading_;                              // control thread: next_'s model, and the one it replaces
    std::atomic<NamModel*> cur_{nullptr}, next_{nullptr};
    std::atomic<bool> active_{false};
    int xf_ = 0;                                         // audio thread: blocks into the swap
    int in_i_ = -1, lvl_i_ = -1, vol_i_ = -1;
    double in_ = 1, level_ = 1;
};
}  // namespace

EffectPtr make_nam(const std::string& type, double rate, bool load_default) {
    nam_catalog();                                       // (scanned: the user pedals are known)
    if (const UserPedal* u = user_of(type)) return std::make_unique<Nam>(*u->info, rate, load_default);
    if (type == TS9.type) return std::make_unique<Nam>(TS9, rate, load_default);
    if (type == CENTAUR.type) return std::make_unique<Nam>(CENTAUR, rate, load_default);
    if (type == JCM800.type) return std::make_unique<Nam>(JCM800, rate, load_default);
    if (type == RAT.type) return std::make_unique<Nam>(RAT, rate, load_default);
    return nullptr;
}
bool nam_select(Effect& fx, const std::string& rel, bool lite, std::string& why, bool live) {
    auto* p = dynamic_cast<Nam*>(&fx);
    if (!p) { why = "not a capture pedal"; return false; }
    return p->select_file(rel, lite, why, live);
}
std::string nam_file(const Effect& fx) {
    auto* p = dynamic_cast<const Nam*>(&fx);
    return p ? p->file() : "";
}
bool nam_lite(const Effect& fx) {
    auto* p = dynamic_cast<const Nam*>(&fx);
    return p && p->lite();
}

const EffectInfo& namts9_info() { return TS9; }
const EffectInfo& namcentaur_info() { return CENTAUR; }
EffectPtr make_namts9(double rate) { return make_nam("NamTS9", rate, true); }
EffectPtr make_namcentaur(double rate) { return make_nam("NamCentaur", rate, true); }
const EffectInfo& namjcm800_info() { return JCM800; }
const EffectInfo& namrat_info() { return RAT; }
EffectPtr make_namjcm800(double rate) { return make_nam("NamJCM800", rate, true); }
EffectPtr make_namrat(double rate) { return make_nam("NamRAT", rate, true); }

}  // namespace xp
