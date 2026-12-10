// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
//
// xupedal-decode.exe (Windows only): turns an audio file Windows can read (MP3, M4A/AAC,
// FLAC, ALAC, WMA, WAV, ...) into a 32-bit float WAV at the file's own sample rate and
// channel count, with Windows' own decoders (Media Foundation). sources.py runs it for a
// riff upload, then makes 48 kHz mono from the WAV (wav_upload), as ffmpeg does on the Pi.
//
//   xupedal-decode IN OUT.wav [MAX_SECONDS]
//
// Exit 0: written. 2: usage. 3: Media Foundation isn't there (a Windows "N" edition without
// the Media Feature Pack). 4: Windows can't read this file (format or codec). 5: can't write.
// The reason is printed on stderr, one line.
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {

template <class T> void release(T*& p) { if (p) { p->Release(); p = nullptr; } }

int fail(int code, const char* why) {
    std::fprintf(stderr, "%s\n", why);
    return code;
}

bool write_wav(const wchar_t* path, const std::vector<float>& x, uint32_t rate, uint16_t ch) {
    FILE* f = _wfopen(path, L"wb");
    if (!f) return false;
    const uint32_t data = static_cast<uint32_t>(x.size() * sizeof(float));
    auto u32 = [&](uint32_t v) { std::fwrite(&v, 4, 1, f); };
    auto u16 = [&](uint16_t v) { std::fwrite(&v, 2, 1, f); };
    std::fwrite("RIFF", 1, 4, f); u32(36 + data); std::fwrite("WAVE", 1, 4, f);
    std::fwrite("fmt ", 1, 4, f); u32(16); u16(3 /* IEEE float */); u16(ch); u32(rate);
    u32(rate * ch * 4); u16(static_cast<uint16_t>(ch * 4)); u16(32);
    std::fwrite("data", 1, 4, f); u32(data);
    const bool ok = std::fwrite(x.data(), sizeof(float), x.size(), f) == x.size();
    return std::fclose(f) == 0 && ok;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) return fail(2, "usage: xupedal-decode IN OUT.wav [MAX_SECONDS]");
    const double max_s = argc > 3 ? _wtof(argv[3]) : 0.0;
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)))
        return fail(3, "can't start COM");
    // Media Foundation is loaded at run time: a Windows without it ("N" editions) still
    // starts this program and gets a clear answer instead of a missing-DLL error.
    HMODULE plat = LoadLibraryW(L"mfplat.dll"), rw = LoadLibraryW(L"mfreadwrite.dll");
    if (!plat || !rw) return fail(3, "Windows' media decoders aren't installed (Media Feature Pack)");
    using StartupFn = HRESULT(WINAPI*)(ULONG, DWORD);
    using ShutdownFn = HRESULT(WINAPI*)();
    using CreateTypeFn = HRESULT(WINAPI*)(IMFMediaType**);
    using ReaderFn = HRESULT(WINAPI*)(LPCWSTR, IMFAttributes*, IMFSourceReader**);
    auto mf_startup = reinterpret_cast<StartupFn>(GetProcAddress(plat, "MFStartup"));
    auto mf_shutdown = reinterpret_cast<ShutdownFn>(GetProcAddress(plat, "MFShutdown"));
    auto create_type = reinterpret_cast<CreateTypeFn>(GetProcAddress(plat, "MFCreateMediaType"));
    auto create_reader = reinterpret_cast<ReaderFn>(GetProcAddress(rw, "MFCreateSourceReaderFromURL"));
    if (!mf_startup || !mf_shutdown || !create_type || !create_reader || FAILED(mf_startup(MF_VERSION, MFSTARTUP_LITE)))
        return fail(3, "Windows' media decoders aren't installed (Media Feature Pack)");

    int code = 0;
    IMFSourceReader* reader = nullptr;
    IMFMediaType* want = nullptr;
    IMFMediaType* got = nullptr;
    std::vector<float> x;
    UINT32 rate = 0, ch = 0;
    do {
        if (FAILED(create_reader(argv[1], nullptr, &reader))) { code = fail(4, "Windows can't read this file"); break; }
        const DWORD audio = static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM);
        reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_ALL_STREAMS), FALSE);
        if (FAILED(reader->SetStreamSelection(audio, TRUE))) { code = fail(4, "no sound in this file"); break; }
        // ask for 32-bit float at the file's own rate and channels (Windows converts)
        if (FAILED(create_type(&want))) { code = fail(4, "can't make a media type"); break; }
        want->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio);
        want->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
        if (FAILED(reader->SetCurrentMediaType(audio, nullptr, want))) {
            code = fail(4, "Windows has no decoder for this format");
            break;
        }
        if (FAILED(reader->GetCurrentMediaType(audio, &got)) ||
            FAILED(got->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &rate)) ||
            FAILED(got->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &ch)) || !rate || !ch || ch > 32) {
            code = fail(4, "can't tell the file's sample rate or channels");
            break;
        }
        const size_t cap = max_s > 0 ? static_cast<size_t>((max_s + 1.0) * rate) * ch : SIZE_MAX;
        for (;;) {
            DWORD flags = 0;
            IMFSample* s = nullptr;
            if (FAILED(reader->ReadSample(audio, 0, nullptr, &flags, nullptr, &s))) {
                if (x.empty()) code = fail(4, "Windows couldn't decode this file");
                break;
            }
            if (s) {
                IMFMediaBuffer* b = nullptr;
                if (SUCCEEDED(s->ConvertToContiguousBuffer(&b))) {
                    BYTE* p = nullptr;
                    DWORD n = 0;
                    if (SUCCEEDED(b->Lock(&p, nullptr, &n))) {
                        const float* f = reinterpret_cast<const float*>(p);
                        x.insert(x.end(), f, f + n / sizeof(float));
                        b->Unlock();
                    }
                    release(b);
                }
                release(s);
            }
            if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) || x.size() >= cap) break;
        }
        if (code) break;
        if (x.size() > cap) x.resize(cap - cap % ch);
        if (x.empty()) { code = fail(4, "no sound in this file"); break; }
        if (!write_wav(argv[2], x, rate, static_cast<uint16_t>(ch))) code = fail(5, "can't write the WAV file");
    } while (false);
    release(got);
    release(want);
    release(reader);
    mf_shutdown();
    CoUninitialize();
    return code;
}
