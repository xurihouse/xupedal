# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""How much of the Pi's audio time a board needs (the CPU meter).

Raspberry Pi only (decided on 2026-12-07): a web release would not
need it, so everything here switches itself off when the server doesn't run
on a Pi (or XUPEDAL_CPU_METER=0).

Every effect is timed once and the result kept on the Pi
(~/.local/state/xupedal/costs.json):
  - built-in effects: `xupedal-render --bench` over a short made-up riff,
    again whenever the engine binary changes;
  - captures: every .nam file under nam/ (the built-in ones and the USER
    pedals' settings) with xupedal-namcheck, Full and (when the file has one)
    Lite network, again when the file changes or a new one appears (a USER
    pedal upload: the web server calls measure() then).
Both run niced, off the engine's core.

A board's estimate counts every pedal on the cable path as if it were on
(the Stage can switch any of them on at any time; the engine skips a
bypassed pedal, an unplugged one doesn't run at all):
    load % = PER_PEDAL * pedals + K * (sum of the pedals' us per block) / 1333 us * 100
Fitted on 2026-12-07 to the engine's measured load on boards with 11 light
pedals and 0-7 captures (within 3.4 points): PER_PEDAL
is the engine's own work per pedal (a few us), K > 1 because captures crowd
each other in the cache (the engine runs slower than each one timed alone).

Zones (agreed 2026-12-07): green up to 65 %, amber to 75 %, red to 85 %; past
85 % a pedal can't be plugged in (a preset already past it still loads).
"""
import json
import os
import subprocess
import threading
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile

from paths import DATA

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "cpp" / "build"
RENDER = BUILD / "xupedal-render"
ENGINE = BUILD / "xupedal-engine"
CHECKER = BUILD / "xupedal-namcheck"
NAM_DIR = DATA / "nam"

BLOCK_US = 64 / 48000 * 1e6                # 1333 us: the time one block has
PER_PEDAL = 0.28                           # % per pedal on the path (the engine's own work)
K = 1.06                                   # measured load / plain sum of the timings
LITE_K = 1.16                              # a Lite network runs this much slower in the engine than timed
                                           # alone (fitted 2026-12-07 on 6-24 Lite captures, 1.14-1.17)
ZONES = {"amber": 65.0, "red": 75.0, "limit": 85.0}
ENGINE_CORE = 3                            # the engine is pinned there: measure on the others
VERSION = 2                                # costs.json layout (2: Lite timings per capture file)


def on_pi():
    flag = os.environ.get("XUPEDAL_CPU_METER")
    if flag is not None:
        return flag not in ("0", "", "no", "off")
    try:
        return "Raspberry Pi" in Path("/proc/device-tree/model").read_text(errors="ignore")
    except OSError:
        return False


def _stamp(p):
    st = p.stat()
    return f"{st.st_mtime_ns}:{st.st_size}"


def _quiet_cmd(cmd):
    cores = ",".join(str(c) for c in range(os.cpu_count() or 4) if c != ENGINE_CORE) or "0"
    return ["nice", "-n", "10", "taskset", "-c", cores, *map(str, cmd)]


class Costs:
    """The stored timings and the estimate. measure() runs in a thread; the
    web server calls estimate() whenever the board changes."""

    def __init__(self, state_dir):
        self.file = Path(state_dir) / "costs.json"
        self.wav = Path(state_dir) / "cpu-bench.wav"
        self.enabled = on_pi()
        self.data = {"v": VERSION, "engine": None, "types": {}, "nam": {}}
        self.busy = False
        self._lock = threading.Lock()
        try:
            d = json.loads(self.file.read_text())
            if isinstance(d, dict) and d.get("v") == VERSION:      # an older layout: measured again
                self.data.update({k: d[k] for k in ("engine", "types", "nam") if k in d})
        except (OSError, ValueError):
            pass

    # ---------------------------------------------------------------- measuring
    def _riff(self):
        """4 s of plucked notes with a little noise: the effects' timing
        hardly depends on the sound, but a real-ish signal keeps them busy."""
        if self.wav.exists():
            return self.wav
        sr, n = 48000, 4 * 48000
        t = np.arange(n) / sr
        x = np.zeros(n)
        for i, f in enumerate((82.4, 110.0, 146.8, 196.0, 246.9, 329.6, 196.0, 110.0)):
            s = i * n // 8
            tt = t[: n - s]
            x[s:] += 0.25 * np.sin(2 * np.pi * f * tt) * np.exp(-tt * 3)
        x += 0.002 * np.random.default_rng(1).standard_normal(n)
        wavfile.write(self.wav, sr, (x / max(1e-9, np.abs(x).max()) * 0.5 * 32767).astype(np.int16))
        return self.wav

    def _bench(self):
        out = subprocess.run(_quiet_cmd([RENDER, "--bench", self._riff()]), cwd=ROOT,
                             capture_output=True, text=True, timeout=300).stdout
        types = {}
        for line in out.splitlines()[1:]:
            parts = line.split()
            if len(parts) < 4:
                continue
            try:
                mean, p999 = float(parts[-3]), float(parts[-2])
            except ValueError:
                continue
            types[" ".join(parts[:-3])] = {"us": round(mean, 2), "us_peak": round(p999, 2)}
        return types

    def _namcheck(self, path):
        try:
            out = subprocess.run(_quiet_cmd([CHECKER, path]), capture_output=True, text=True, timeout=60).stdout
            j = json.loads(out.strip().splitlines()[-1])
        except (OSError, ValueError, IndexError, subprocess.SubprocessError):
            return None
        if not j.get("ok") or j.get("us_mean") is None:
            return None
        c = {"us": round(j["us_mean"], 2), "us_peak": round(j.get("us_p99") or j["us_mean"], 2)}
        if j.get("lite") and j.get("us_lite_mean") is not None:
            c["us_lite"] = round(j["us_lite_mean"], 2)
        return c

    def measure(self):
        """Time whatever is new or changed. Returns True if anything changed."""
        if not self.enabled or self.busy:
            return False
        self.busy = True
        changed = False
        try:
            if RENDER.exists() and ENGINE.exists():
                stamp = _stamp(ENGINE)
                if self.data["engine"] != stamp or not self.data["types"]:
                    types = self._bench()
                    if types:
                        with self._lock:
                            self.data["types"], self.data["engine"] = types, stamp
                        changed = True
            if CHECKER.exists() and NAM_DIR.is_dir():
                seen = set()
                for p in sorted(NAM_DIR.rglob("*.nam")):
                    if any(part.startswith(".") for part in p.relative_to(NAM_DIR).parts):
                        continue        # nam/user/.incoming: uploads not checked yet
                    rel = p.relative_to(NAM_DIR).as_posix()
                    seen.add(rel)
                    stamp = _stamp(p)
                    old = self.data["nam"].get(rel)
                    if old and old.get("stamp") == stamp:
                        continue
                    c = self._namcheck(p)
                    if c:
                        c["stamp"] = stamp
                        with self._lock:
                            self.data["nam"][rel] = c
                        changed = True
                with self._lock:
                    for rel in [r for r in self.data["nam"] if r not in seen]:
                        del self.data["nam"][rel]
                        changed = True
            if changed:
                self.data["v"] = VERSION
                self.data["measured"] = time.time()
                tmp = self.file.with_suffix(".tmp")
                tmp.write_text(json.dumps(self.data, indent=1))
                tmp.replace(self.file)
        except Exception as e:                 # never take the web server down for a meter
            print(f"cpu meter: measuring failed: {e}", flush=True)
        finally:
            self.busy = False
        return changed

    # ---------------------------------------------------------------- estimate
    def pedal_us(self, fx_type, nam_file=None, lite=False):
        """us per block of one pedal (a capture: its Full or Lite network), or
        None if not measured yet."""
        with self._lock:
            if nam_file:
                c = self.data["nam"].get(nam_file)
                if c:
                    return c["us_lite"] * LITE_K if lite and "us_lite" in c else c["us"]
            c = self.data["types"].get(fx_type)
            return c["us"] if c else None

    def estimate(self, pedals):
        """pedals: [(type, nam_file or None, lite)] on the path. Returns the
        meter's dict for the page, or None (not on a Pi)."""
        if not self.enabled:
            return None
        if not self.data["types"]:
            return {"est": None, "zones": ZONES, "measuring": True}
        us, unknown = 0.0, 0
        for t, nf, lite in pedals:
            u = self.pedal_us(t, nf, lite)
            if u is None:
                unknown += 1
            else:
                us += u
        est = round(PER_PEDAL * len(pedals) + K * us / BLOCK_US * 100, 1)
        return {"est": est, "zone": zone(est), "zones": ZONES, "unknown": unknown,
                "measuring": self.busy}


def zone(est):
    if est is None:
        return None
    if est > ZONES["limit"]:
        return "over"
    if est > ZONES["red"]:
        return "red"
    if est > ZONES["amber"]:
        return "amber"
    return "green"
