// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
#include "wav.hpp"
#include <cstdint>
#include <cstring>
#include <fstream>

namespace xp {

namespace {
uint32_t u32(const unsigned char* p) { return p[0] | p[1] << 8 | p[2] << 16 | uint32_t(p[3]) << 24; }
uint16_t u16(const unsigned char* p) { return uint16_t(p[0] | p[1] << 8); }
}  // namespace

bool read_wav(const std::string& path, Wav& out, std::string& why) {
    std::ifstream f(path, std::ios::binary);
    if (!f) { why = "can't open " + path; return false; }
    std::vector<unsigned char> b((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    if (b.size() < 12 || std::memcmp(b.data(), "RIFF", 4) || std::memcmp(b.data() + 8, "WAVE", 4)) {
        why = "not a WAV file"; return false;
    }
    int fmt = 0, bits = 0;
    size_t pos = 12;
    while (pos + 8 <= b.size()) {
        const uint32_t len = u32(&b[pos + 4]);
        const unsigned char* c = &b[pos + 8];
        if (!std::memcmp(&b[pos], "fmt ", 4) && len >= 16) {
            fmt = u16(c);
            out.channels = u16(c + 2);
            out.rate = static_cast<int>(u32(c + 4));
            bits = u16(c + 14);
            if (fmt == 0xFFFE && len >= 26) fmt = u16(c + 24);   // WAVE_FORMAT_EXTENSIBLE: sub-format
        } else if (!std::memcmp(&b[pos], "data", 4)) {
            const size_t n = std::min<size_t>(len, b.size() - pos - 8);
            const int bps = bits / 8;
            if (!out.channels || !bps) { why = "no fmt chunk before data"; return false; }
            out.data.resize(n / bps);
            for (size_t i = 0; i < out.data.size(); ++i) {
                const unsigned char* s = c + i * bps;
                double v;
                if (fmt == 1 && bits == 16) v = int16_t(u16(s)) / 32768.0;
                else if (fmt == 1 && bits == 24) {
                    const int32_t i24 = int32_t(uint32_t(s[0]) << 8 | uint32_t(s[1]) << 16 | uint32_t(s[2]) << 24) >> 8;
                    v = i24 / 8388608.0;
                }
                else if (fmt == 1 && bits == 32) v = int32_t(u32(s)) / 2147483648.0;
                else if (fmt == 3 && bits == 32) { float x; std::memcpy(&x, s, 4); v = x; }
                else if (fmt == 3 && bits == 64) { double x; std::memcpy(&x, s, 8); v = x; }
                else { why = "unsupported WAV format " + std::to_string(fmt) + "/" + std::to_string(bits); return false; }
                out.data[i] = v;
            }
            return true;
        }
        pos += 8 + len + (len & 1);
    }
    why = "no data chunk";
    return false;
}

bool write_wav(const std::string& path, const std::vector<double>& mono, int rate, int bits, std::string& why) {
    std::ofstream f(path, std::ios::binary);
    if (!f) { why = "can't write " + path; return false; }
    const uint32_t bps = bits / 8, data = static_cast<uint32_t>(mono.size() * bps);
    auto w32 = [&](uint32_t v) { f.write(reinterpret_cast<const char*>(&v), 4); };
    auto w16 = [&](uint16_t v) { f.write(reinterpret_cast<const char*>(&v), 2); };
    f.write("RIFF", 4); w32(36 + data); f.write("WAVEfmt ", 8);
    w32(16); w16(3); w16(1); w32(rate); w32(rate * bps); w16(static_cast<uint16_t>(bps)); w16(static_cast<uint16_t>(bits));
    f.write("data", 4); w32(data);
    for (double v : mono) {
        if (bits == 64) f.write(reinterpret_cast<const char*>(&v), 8);
        else { const float x = static_cast<float>(v); f.write(reinterpret_cast<const char*>(&x), 4); }
    }
    return static_cast<bool>(f);
}

}  // namespace xp
