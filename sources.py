# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""Riff library: the signals the Web lab can feed into the board instead of
the guitar, for studying without a guitar.

- "take":  the dry channel of od_take1.wav (a Telecaster)
- study signals made here: a single note, a chord, a sine sweep, steady tones
- any 48 kHz mono WAV in riffs/ (git-ignored; record_riff.py makes them)

Every source is a float32 array at 48 kHz, cut (or padded) to whole 64-sample
blocks, so the audio callback can take a block as a plain slice. Everything
here runs once, outside the audio callback.
"""
import json
import math
import os
import re
import secrets
import subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import lfilter, resample_poly

from engine_shm import THE_PI, WINDOWS, cpp_tool
from paths import DATA

ROOT = Path(__file__).resolve().parent
TAKE_FILE = DATA / "od_take1.wav"
RIFF_DIR = DATA / "riffs"
RATE, BLOCK = 48000, 64
DI_PEAK = 0.15            # generated signals peak here, like a DI guitar (the take peaks at 0.18)
UPLOAD_MAX = 20 * 1024 * 1024   # bytes
RIFF_MAX_S = 180                # uploads are cut to 3 min (a riff lives in memory while it plays)


def whole_blocks(x, fade_ms=5, pad=True):
    """float32, short fades at both ends (no click at the loop point), length
    rounded to whole blocks (padded with silence, or cut)."""
    x = np.asarray(x, dtype=np.float32).copy()
    n = int(RATE * fade_ms / 1000)
    if len(x) > 2 * n:
        f = np.linspace(0, 1, n, dtype=np.float32)
        x[:n] *= f
        x[-n:] *= f[::-1]
    if pad:
        return np.concatenate([x, np.zeros(-len(x) % BLOCK, np.float32)])
    return x[:len(x) // BLOCK * BLOCK]


def read_wav(path, channel=None):
    """(float signal, None) or (None, why not)."""
    try:
        r, d = wavfile.read(path)
    except Exception as e:
        return None, f"can't read it: {e}"
    if r != RATE:
        return None, f"{r} Hz (needs {RATE})"
    if d.ndim > 1:
        if channel is None:
            return None, f"{d.shape[1]} channels (needs mono)"
        d = d[:, channel]
    x = d.astype(np.float64)
    if d.dtype.kind == "i":
        x /= float(np.iinfo(d.dtype).max)
    elif d.dtype.kind == "u":                       # 8-bit wav
        x = (x - 128) / 128
    if len(x) < RATE // 4:
        return None, "shorter than 0.25 s"
    return x, None


def take():
    """The dry channel of od_take1.wav, from 10 ms before the first note."""
    if not TAKE_FILE.exists():
        return None, "od_take1.wav not found (not in git; record one with record_od.py)"
    x, why = read_wav(TAKE_FILE, channel=0)
    if x is None:
        return None, "od_take1.wav: " + why
    loud = np.nonzero(np.abs(x) > 0.001)[0]
    if len(loud):
        x = x[max(0, loud[0] - RATE // 100):]
    return whole_blocks(x, pad=False), None


# ------------------------------------------------------------ study signals
def pluck(freq, secs, decay=0.996, seed=0):
    """A plucked string (Karplus-Strong): a short burst of noise circulating
    in a delay line one period long, through an averaging filter that dulls
    and shortens it a little on every trip, like a real string losing its
    highs first. As one IIR filter:
        y[n] = x[n] + decay * (y[n-N] + y[n-N-1]) / 2
    """
    n = int(round(RATE / freq))                     # delay = one period
    rng = np.random.default_rng(seed)
    x = np.zeros(int(secs * RATE))
    burst = rng.uniform(-1, 1, n)
    x[:n] = lfilter([0.5, 0.5], [1], burst)         # a softer pick: less fizz
    a = np.zeros(n + 2)
    a[0], a[n], a[n + 1] = 1, -decay / 2, -decay / 2
    return lfilter([1], a, x)


def norm(x, peak=DI_PEAK):
    return x / np.max(np.abs(x)) * peak


def note():
    """A2 (open A string, 110 Hz), 3 s."""
    return whole_blocks(norm(pluck(110.0, 3.0))), None


def chord():
    """E major open chord, strummed down (15 ms between strings), 4 s."""
    freqs = [82.41, 123.47, 164.81, 207.65, 246.94, 329.63]
    y = np.zeros(int(4.0 * RATE))
    for i, f in enumerate(freqs):
        s = pluck(f, 4.0, seed=i)
        d = int(i * 0.015 * RATE)
        y[d:] += s[:len(y) - d]
    return whole_blocks(norm(y)), None


def sweep():
    """Sine sweeping 20 Hz -> 20 kHz in 10 s, logarithmic (equal time per
    octave), at DI level. Phase = integral of the frequency, so no jumps."""
    secs, f0, f1 = 10.0, 20.0, 20000.0
    t = np.arange(int(secs * RATE)) / RATE
    k = np.log(f1 / f0)
    phase = 2 * np.pi * f0 * secs / k * (np.exp(t / secs * k) - 1)
    return whole_blocks(DI_PEAK * np.sin(phase), fade_ms=20), None


TONE_SECS = 10.0          # a steady tone is 10 s long and loops without a seam


def tone(freq):
    """A steady sine at DI level, made to loop seamlessly: the 10 s hold a
    whole number of cycles, so the end meets the start exactly (no fade, no
    click at the loop point). For that the frequency is rounded to the
    nearest 0.1 Hz (E2 82.41 -> 82.40 Hz, E4 329.63 -> 329.60 Hz)."""
    n = int(TONE_SECS * RATE)                       # 480000 = 7500 whole blocks
    cycles = round(freq * TONE_SECS)
    t = np.arange(n) / RATE
    return (DI_PEAK * np.sin(2 * np.pi * cycles / TONE_SECS * t)).astype(np.float32), None


# steady tones for studying: the open strings at both ends of the guitar,
# the A string and the A4 tuning reference
TONES = [("tone:e2", "E2 82.4 Hz, open low E string", 82.41),
         ("tone:a2", "A2 110 Hz, open A string", 110.0),
         ("tone:e4", "E4 329.6 Hz, open high E string", 329.63),
         ("tone:a4", "A4 440 Hz, tuning reference", 440.0)]


BUILTIN = [
    ("take", "Telecaster take (od_take1, dry)", take),
    ("note", "Study: single note (A2, 110 Hz)", note),
    ("chord", "Study: chord (E major strum)", chord),
    ("sweep", "Study: sine sweep 20 Hz – 20 kHz (10 s)", sweep),
] + [(i, "Study: steady tone " + n, lambda f=f: tone(f)) for i, n, f in TONES]


def riff_files():
    """[(id, name, path)] for every .wav in riffs/ (checked when loaded)."""
    if not RIFF_DIR.is_dir():
        return []
    return [("riff:" + f.name, "riffs/" + f.name, f)
            for f in sorted(RIFF_DIR.iterdir())
            if f.suffix.lower() == ".wav" and not f.name.startswith(".")]


# Built-ins that the user deleted: the study signals are made in code, so their
# ids are kept in riffs/.removed.json and they stay off the list for good
# (deleting that file brings them back). Deleting the take also deletes
# od_take1.wav itself.
REMOVED_FILE = RIFF_DIR / ".removed.json"


def removed():
    try:
        ids = json.loads(REMOVED_FILE.read_text())
        return [i for i in ids if isinstance(i, str)]
    except (OSError, ValueError):
        return []


def _write_removed(ids):
    RIFF_DIR.mkdir(exist_ok=True)
    tmp = REMOVED_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(sorted(set(ids))))
    os.replace(tmp, REMOVED_FILE)


def listing():
    """What the page's source picker shows. Riff files are only checked by
    reading their header here; problems show up as a reason. "mine": a file
    in riffs/. "builtin": made in code (or the take); deleted ones are left out."""
    out = [{"id": "guitar", "name": "Guitar (live input)"}]
    gone = set(removed())
    out += [{"id": i, "name": n, "builtin": True} for i, n, _ in BUILTIN if i not in gone]
    for i, n, f in riff_files():
        why, secs = None, None
        try:
            r, d = wavfile.read(f, mmap=True)
            secs = round(len(d) / r, 1)
            if r != RATE:
                why = f"{r} Hz (needs {RATE})"
            elif d.ndim > 1:
                why = f"{d.shape[1]} channels (needs mono)"
            del d
        except Exception as e:
            why = f"can't read it: {e}"
        out.append({"id": i, "name": n, "why": why, "secs": secs, "mine": True})
    return out


# ------------------------------------------------- riffs/: add, save, delete
def safe_name(name):
    """A file name that can't escape riffs/: letters, digits, _ and - only
    (spaces and dots become _), at most 40 characters. "" if nothing is left."""
    stem = Path(str(name)).name                     # drop any folder part
    stem = re.sub(r"\.(wav|mp3|flac|ogg|m4a|aac|aiff?|opus)$", "", stem, flags=re.I)
    stem = re.sub(r"[^A-Za-z0-9_-]+", "_", stem).strip("_-")
    return stem[:40]


def free_path(stem):
    """riffs/<stem>.wav, or <stem>_2.wav, _3 ... if that is taken."""
    p, k = RIFF_DIR / f"{stem}.wav", 2
    while p.exists():
        p, k = RIFF_DIR / f"{stem}_{k}.wav", k + 1
    return p


def wav_upload(tmp):
    """A WAV file read without ffmpeg (the desktop has none; on the Pi it's just
    quicker): any rate, mono or stereo, integer or float -> 48 kHz mono float32,
    at most RIFF_MAX_S, the same as ffmpeg's conversion (channels averaged).
    (signal, None), (None, why) or (None, None) when it isn't a WAV file scipy
    can read (then ffmpeg tries)."""
    try:
        r, d = wavfile.read(tmp)
    except Exception:
        return None, None
    x = d.astype(np.float64)
    if d.dtype.kind == "i":
        x /= float(np.iinfo(d.dtype).max)
    elif d.dtype.kind == "u":                       # 8-bit wav
        x = (x - 128) / 128
    if x.ndim > 1:
        x = x.mean(axis=1)
    x = x[:int(RIFF_MAX_S * r) + r]                 # no resampling of what gets cut anyway
    if r != RATE:
        g = math.gcd(int(r), RATE)
        x = resample_poly(x, RATE // g, int(r) // g)
    x = x[:RIFF_MAX_S * RATE]
    if len(x) < RATE // 4:
        return None, "shorter than 0.25 s"
    return x.astype(np.float32), None


def windows_decode(tmp):
    """Windows only: xupedal-decode.exe (Media Foundation: MP3, M4A/AAC, FLAC,
    ALAC, WMA, ...) -> a float WAV, then wav_upload's 48 kHz mono.
    (signal, None) or (None, why)."""
    dec = RIFF_DIR / f".dec-{secrets.token_hex(4)}.wav"
    try:
        r = subprocess.run([str(cpp_tool("xupedal-decode")), str(tmp), str(dec), str(RIFF_MAX_S)],
                           capture_output=True, text=True, timeout=120, creationflags=0x08000000)  # no console
        if r.returncode != 0:
            return None, (r.stderr.strip().splitlines() or ["Windows can't read this file"])[-1][:120]
        x, why = wav_upload(dec)
        return (x, None) if x is not None else (None, why or "Windows couldn't decode this file")
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, f"Windows couldn't decode this file ({type(e).__name__})"
    finally:
        dec.unlink(missing_ok=True)


def convert_upload(tmp, name):
    """Any audio file ffmpeg can read (WAV, MP3, FLAC, ...) -> riffs/<name>.wav,
    48 kHz mono float, at most RIFF_MAX_S. Returns (source id, None) or
    (None, why). Runs ffmpeg, so call it outside the audio callback."""
    stem = safe_name(name) or "riff"
    RIFF_DIR.mkdir(exist_ok=True)
    out = free_path(stem)
    part = RIFF_DIR / f".part-{secrets.token_hex(4)}.wav"   # hidden until it's complete
    x, why = wav_upload(tmp)
    if why:
        return None, why
    win_why = None
    if x is None and WINDOWS:                       # MP3, M4A, FLAC, WMA, ...: Windows' own decoders
        x, win_why = windows_decode(tmp)
    if x is not None:
        wavfile.write(part, RATE, x)
        os.replace(part, out)
        return "riff:" + out.name, None
    cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(tmp),
           "-t", str(RIFF_MAX_S), "-vn", "-ac", "1", "-ar", str(RATE), "-c:a", "pcm_f32le", str(part)]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    except FileNotFoundError:
        if win_why:
            return None, f"couldn't read {Path(str(name)).name or 'it'}: {win_why} (convert it to WAV or MP3)"
        return None, (f"only WAV files can be added on {THE_PI}: convert it to WAV first "
                      "(ffmpeg, which reads MP3, FLAC and others, isn't installed)")
    except subprocess.TimeoutExpired:
        part.unlink(missing_ok=True)
        return None, "converting took too long (over 2 min)"
    if r.returncode != 0 or not part.exists():
        part.unlink(missing_ok=True)
        msg = (r.stderr.strip().splitlines() or ["unknown error"])[-1]
        msg = msg.replace(str(tmp) + ": ", "").replace(str(tmp), "the file")   # no server paths
        return None, f"couldn't read {Path(str(name)).name or 'it'} as audio ({msg[:100]})"
    x, why = read_wav(part)
    if x is None:
        part.unlink(missing_ok=True)
        return None, why
    os.replace(part, out)
    return "riff:" + out.name, None


def save_recording(x, name):
    """A recording (float32 at 48 kHz) -> riffs/<name>.wav. (id, None) or (None, why)."""
    stem = safe_name(name)
    if not stem:
        return None, "give it a name (letters, digits, _ or -)"
    RIFF_DIR.mkdir(exist_ok=True)
    out = RIFF_DIR / f"{stem}.wav"
    if out.exists():
        return None, f"riffs/{out.name} already exists: choose another name"
    part = RIFF_DIR / f".part-{secrets.token_hex(4)}.wav"
    wavfile.write(part, RATE, np.asarray(x, dtype=np.float32))
    os.replace(part, out)
    return "riff:" + out.name, None


def delete_riff(sid):
    """Delete a riff for good: a file in riffs/, or a built-in (the take: its
    file od_take1.wav; a study signal: off the list for good).
    (True, None) or (False, why)."""
    if any(i == sid for i, _, _ in BUILTIN):
        if sid == "take":
            TAKE_FILE.unlink(missing_ok=True)
            _cache.pop("take", None)
        _write_removed(removed() + [sid])
        return True, None
    for i, _, f in riff_files():
        if i == sid and f.resolve().parent == RIFF_DIR.resolve():
            f.unlink()
            return True, None
    return False, "no such riff"


_cache = {}


def load(sid):
    """(signal, None) or (None, why). Built-ins are made once and cached."""
    if sid in _cache:
        return _cache[sid], None
    for i, _, make in BUILTIN:
        if i == sid:
            x, why = make()
            if x is not None:
                _cache[sid] = x
            return x, why
    for i, _, f in riff_files():
        if i == sid:
            x, why = read_wav(f)
            return (whole_blocks(x), None) if x is not None else (None, f.name + ": " + why)
    return None, "unknown source"
