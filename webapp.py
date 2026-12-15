# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""Xupedal Web lab: serves the pages, keeps the board layout and the presets.
The audio runs in a separate engine process, started and watched from here:
by default the C++ engine (cpp/build/xupedal-engine). The engine also tells
the web server which effects exist, which IR files there are, and computes
the theory curves and the cab's plots, so no effect code runs in here.

How the web server and the engine talk: docs/engine-protocol.md.

Run:  python webapp.py   then open http://<pi>:8000
Login: off since 2026-11-30 (not needed on a home network). The code
is kept: XUPEDAL_LOGIN=1 XUPEDAL_PASSWORD=... python webapp.py turns it back on.
"""
import asyncio
import gc
import itertools
import json
import hmac
import os
import re
import secrets
import sys
import time
import traceback
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np
import uvicorn
from fastapi import FastAPI, Request, WebSocket
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

import cpuload
import paths
import sources
import userpedals as up
from paths import DATA
from board import BOARD_FILE, Board, SEL_KEYS, NAM, DEFAULT_SEL, set_nam_catalog
from presets import Presets, same_board, board_changes, IMPORT_MAX
from engine_shm import (Ring, RATE, BLOCK, RING_N, LISTEN_N, REC_MAX_S, SOCK, SHM_DIR, SRC_PREFIX,
                        WINDOWS, ENGINE_PORT, THE_PI, cpp_tool)

if WINDOWS and not sys.flags.utf8_mode and __name__ == "__main__":
    # every file here is UTF-8; Windows' Python would read them in the old code page
    # (run as a child: os.execv on Windows would leave a detached copy behind)
    import subprocess
    sys.exit(subprocess.call([sys.executable, "-X", "utf8", *sys.argv]))

PORT = int(os.environ.get("XUPEDAL_PORT", "8000"))
# the desktop version serves only this computer; the Pi serves its network (phones, laptops)
HOST = "127.0.0.1" if WINDOWS else "0.0.0.0"
FPS = 25                      # visual updates per second
SCOPE_N = 1024                # samples shown in the scope (~21 ms)
FFT_N = 4096                  # spectrum window (~85 ms, 11.7 Hz per bin)
LISTEN_EVERY = 0.04           # send the browser a chunk every 40 ms
WEB = Path(__file__).parent / "web"
ROOT = Path(__file__).resolve().parent
ENGINE_CPP = cpp_tool("xupedal-engine")
if not ENGINE_CPP.exists():
    sys.exit(f"No audio engine at {ENGINE_CPP}: build it first:"
             "  cmake -S cpp -B cpp/build && cmake --build cpp/build -j4")

ENGINE_CPU = os.environ.get("XUPEDAL_ENGINE_CPU", "3")     # the core the engine pins itself to
if ENGINE_CPU.isdigit() and hasattr(os, "sched_setaffinity"):
    # keep the web server (and the threads it starts from now on) off the
    # engine's core; the engine is a child and moves itself onto it
    others = set(range(os.cpu_count() or 1)) - {int(ENGINE_CPU)}
    if others:
        try:
            os.sched_setaffinity(0, others)
        except OSError:
            pass

# the login page (password + cookie), off unless XUPEDAL_LOGIN=1
LOGIN = os.environ.get("XUPEDAL_LOGIN", "0") == "1"
PASSWORD = os.environ.get("XUPEDAL_PASSWORD", "")
if LOGIN and not PASSWORD:
    sys.exit("XUPEDAL_LOGIN=1 needs a password:  export XUPEDAL_PASSWORD='something'")

# ------------------------------------------------------------- board, presets
# The web server's board: layout, knob values, bypass, the cab's IR choice
# (plain records). It's loaded once the engine has said which effects and IR
# files exist (lib, ircat); the engine builds the real effects from chain_msg().
board = None
STARTED = time.time()
lib = {}                 # effect type -> its library entry (from the engine)
ircat = []               # the IR files (from the engine)
FIRST_PRESET = "clean"   # what a first start opens (no board.json yet); first in the preset lists too
paths.seed()             # the data folders (the installed Windows app: %APPDATA%\Xupedal, shipped presets copied in)
presets = Presets()
# the preset the board was loaded from (or last saved to); None = not a preset
current = {"id": None, "sent": None}
scope_id = None          # pedal the pedal view is looking at (last page to ask wins)
# what the engine should be doing; sent again in full if it restarts
want = {"src": "guitar", "loop": True, "ab": False, "dest": "both"}   # dest: "both" = interface on, "browser" = off
take = {"frames": 0}     # the last recording, not saved yet (it lives in the engine's rec ring)


def _run(*cmd):
    """A short command's output, or "" (for Settings -> About)."""
    import subprocess
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=3, cwd=ROOT).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _read(path):
    try:
        return Path(path).read_text().strip().strip("\x00")
    except OSError:
        return ""


# Settings -> About: the software itself (version from the VERSION file).
APP = {"name": "Xupedal", "author": "Ramon Rocha Moreira", "year": "2026",
       "license": "GPL-3.0-or-later",
       "source": "https://github.com/xurihouse/xupedal",
       "website": "https://xupedal.com"}


# "A new version is available" (2026-12-11): once a day the app asks the website for
# the newest version number (version.json, written by tools/release.py). Nothing is
# sent but a plain request; no internet (the Pi's hotspot) = quietly no answer.
# Settings > About can switch it off (setting updateCheck "off").
UPDATE_URL = os.environ.get("XUPEDAL_UPDATE_URL", "https://xupedal.com/version.json")   # (the env var: tests)
UPDATE_PAGE = "https://xupedal.com"
UPDATE_EVERY_S = 24 * 3600
latest_version = None


def _vtuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3]) or (0,)


def update_state():
    """What the page shows: the running version, the newest known one, whether
    it is newer (only while the check is on) and the page to get it from."""
    cur = _read(ROOT / "VERSION") or "?"
    on = settings.get("updateCheck", "on") != "off"
    newer = bool(on and latest_version and cur != "?" and _vtuple(latest_version) > _vtuple(cur))
    return {"current": cur, "latest": latest_version if on else None, "newer": newer, "url": UPDATE_PAGE}


def _fetch_latest():
    import urllib.request
    req = urllib.request.Request(UPDATE_URL, headers={"User-Agent": "Xupedal", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=10) as r:
        v = json.loads(r.read(4096).decode("utf-8")).get("version")
    return v if isinstance(v, str) and re.fullmatch(r"\d+(\.\d+){0,2}", v) else None


update_wake = None                               # set by the "settings" message when the check is switched on


async def update_checker():
    global latest_version
    await asyncio.sleep(20)                      # after the start's own work
    while True:
        if settings.get("updateCheck", "on") != "off":
            try:
                v = await asyncio.to_thread(_fetch_latest)
                if v:
                    latest_version = v
                    await broadcast({"type": "update", "update": update_state()})
            except Exception:
                pass                             # offline, site down: try again tomorrow
        try:
            await asyncio.wait_for(update_wake.wait(), UPDATE_EVERY_S)
        except asyncio.TimeoutError:
            pass
        update_wake.clear()


def about_info():
    """Settings -> About: what is running, on what, how well. Runs off the event loop."""
    import platform
    commit = _run("git", "log", "-1", "--format=%h|%cs|%s").split("|", 2)
    osr = dict(line.split("=", 1) for line in _read("/etc/os-release").splitlines() if "=" in line)
    temp = _read("/sys/class/thermal/thermal_zone0/temp")
    net = _run("nmcli", "-t", "-f", "GENERAL.CONNECTION", "dev", "show", "wlan0").partition(":")[2]
    s = link.status
    return {
        "type": "about",
        "app": {**APP, "version": _read(ROOT / "VERSION") or "?"},
        "update": update_state(),
        "version": {"commit": commit[0] if commit[0] else "?", "date": commit[1] if len(commit) > 1 else "",
                    "subject": commit[2] if len(commit) > 2 else ""},
        "uptime_s": round(time.time() - STARTED),
        "engine": {"impl": getattr(link, "impl", None) or "cpp", "audio": s["audio"], "rate": RATE, "block": BLOCK,
                   "latency": s.get("latency"), "rt": s.get("rt", ""), "load": s.get("load", 0),
                   "worst_ms": s.get("worst_ms", 0), "dropouts": s.get("dropouts", 0), "reopens": s.get("reopens", 0)},
        "content": {"effects": sum(1 for e in lib.values() if not e.get("missing")), "irs": len(ircat), "presets": len(presets.items),
                    "pedals": len(board.fx) if board is not None else 0},
        "system": {"model": _read("/proc/device-tree/model"), "os": (f"Windows {platform.release()} · build {platform.version().rsplit('.', 1)[-1]}" if WINDOWS
                                                   else osr.get("PRETTY_NAME", "").strip('"')),
                   "kernel": platform.release(), "python": platform.python_version(),
                   "temp_c": round(int(temp) / 1000, 1) if temp.isdigit() else None,
                   "load_avg": [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else []},
        "network": {"hostname": platform.node(), "addresses": _run("hostname", "-I").split(),
                    "mode": "hotspot" if net == "xupedal-hotspot" else ("wifi" if net else "none"),
                    "login": LOGIN},
    }


def chain_msg(fade=False):
    """The board as the engine needs it: only the pedals on the cable path, in
    order, with type, bypass, knob values and (the cab) the IR file."""
    ids, complete = board.path()
    chain = []
    for pid in ids:
        fx = board.fx[pid]
        if fx.missing:                           # its files aren't there: the sound passes it
            continue
        p = {"id": pid, "type": fx.type, "bypass": fx.bypass, "values": dict(fx.values)}
        if fx.is_cab and fx.ir_file:             # None when irs/ has no match (e.g. not installed): the engine's default
            p["ir_file"] = fx.ir_file
        if fx.is_nam:
            p["nam_file"] = fx.nam_file
            p["nam_lite"] = fx.runs_lite
        chain.append(p)
    return {"type": "board", "chain": chain, "complete": complete, "fade": fade}


# ----------------------------------------------------------- the engine link
DEFAULT_STATUS = {
    "type": "status", "audio": "starting", "latency": None, "rt": "", "load": 0.0, "cb_max_ms": 0.0,
    "worst_ms": 0.0, "dropouts": 0, "blocks": 0, "over": 0, "reopens": 0,
    "peak_in": -120.0, "peak_out": -120.0, "scope_peak": 0.0, "scope_id": None,
    "src": "guitar", "loop": True, "playing": False, "src_pos": 0, "src_len": 0, "ab": False, "dest": "phones",
    "rec": {"on": False, "secs": 0, "max": REC_MAX_S, "peak": 0, "take": None},
    "device": None, "device_name": None, "want_device": "", "input": 0, "inputs": 0, "outputs": 0,
    "audio_note": "",
}


class EngineLink:
    """What the rest of the web server sees of the engine, either kind:
    status (the last status message), the shared-memory rings (None until the
    engine said hello), send(msg)."""
    def __init__(self):
        self.status = dict(DEFAULT_STATUS)
        self.taps = self.listen = self.rec = None
        self.pid = None
        self.impl = None
        self.pending = {}                       # req id -> future (requests waiting for a reply)
        self.req_ids = itertools.count(1)
        self.hello = None                       # an asyncio.Event, set at each hello
        self.devices = []                       # every sound card the engine sees (Settings -> Devices)

    async def request(self, msg, timeout=10.0):
        """Send a request (library, ir_catalog, theory, cab_view) and wait for
        its reply. Raises RuntimeError on an error reply or no answer."""
        rid = next(self.req_ids)
        fut = asyncio.get_running_loop().create_future()
        self.pending[rid] = fut
        await self.send(dict(msg, req=rid))
        try:
            r = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            raise RuntimeError(f"engine didn't answer {msg.get('type')}") from None
        finally:
            self.pending.pop(rid, None)
        if "error" in r:
            raise RuntimeError(r["error"])
        return r

    def open_rings(self, shm):
        self.taps, self.listen, self.rec = Ring.open(shm["taps"]), Ring.open(shm["listen"]), Ring.open(shm["rec"])

    def drop_rings(self):
        self.taps = self.listen = self.rec = None

    def dispatch(self, msg):
        t = msg.get("type")
        if t == "status":
            self.status = msg
        elif t == "reply":
            fut = self.pending.get(msg.get("req"))
            if fut and not fut.done():
                fut.set_result(msg)
        else:
            asyncio.get_running_loop().create_task(on_engine(msg))


class ProcessEngine(EngineLink):
    """The engine as a child process (cpp/build/xupedal-engine). If it
    dies, the page shows "engine stopped" and it is started again after 1 s,
    with the whole state."""
    def __init__(self):
        super().__init__()
        self.proc = None
        self.writer = None
        self.stopping = False
        self.task = None

    async def start(self):
        self.task = asyncio.create_task(self.run())

    async def run(self):
        while not self.stopping:
            if WINDOWS:
                cmd = [str(ENGINE_CPP), "--child", "--port", str(ENGINE_PORT), "--root", str(DATA),
                       "--shmdir", str(SHM_DIR)]
            else:
                cmd = [str(ENGINE_CPP), "--child", "--sock", SOCK, "--root", str(DATA)]
            self.proc = await asyncio.create_subprocess_exec(*cmd)
            self.pid = self.proc.pid
            reader = writer = None
            for _ in range(150):                # up to 15 s (first start reads the IR catalogue)
                if self.proc.returncode is not None:
                    break
                try:
                    if WINDOWS:
                        reader, writer = await asyncio.open_connection("127.0.0.1", ENGINE_PORT, limit=1 << 20)
                    else:
                        reader, writer = await asyncio.open_unix_connection(SOCK, limit=1 << 20)
                    break
                except OSError:
                    await asyncio.sleep(0.1)
            if writer is not None:
                self.writer = writer
                try:
                    while True:
                        line = await reader.readline()
                        if not line:
                            break
                        self.dispatch(json.loads(line))
                except Exception as e:
                    print(f"engine link: {e!r}", flush=True)
                self.writer = None
                writer.close()
            if self.stopping:
                break
            self.status = dict(self.status, audio="stopped")
            self.drop_rings()
            if self.proc.returncode is None:
                self.proc.kill()
            code = await self.proc.wait()
            print(f"engine stopped (exit code {code}); starting it again in 1 s", flush=True)
            await asyncio.sleep(1.0)

    async def send(self, msg):
        w = self.writer
        if w is None:
            return                              # not connected: the whole state goes again on hello
        try:
            w.write((json.dumps(msg, separators=(",", ":")) + "\n").encode())
            await w.drain()
        except (ConnectionError, RuntimeError):
            pass

    async def stop(self):
        self.stopping = True
        await self.send({"type": "quit"})
        if self.proc and self.proc.returncode is None:
            try:
                await asyncio.wait_for(self.proc.wait(), 8.0)
            except asyncio.TimeoutError:
                print("engine didn't quit in 8 s: killing it", flush=True)
                self.proc.kill()
                await self.proc.wait()
        if self.task:
            self.task.cancel()


link = ProcessEngine()


async def on_engine(msg):
    """Events from the engine (status messages are just kept in link.status)."""
    t = msg.get("type")
    if t == "hello":
        link.open_rings(msg["shm"])
        link.impl = msg.get("impl", "cpp")
        for ws in audio_clients:               # new engine: its listen ring starts at 0
            audio_clients[ws] = 0
        link.hello.set()
        if board is not None:                  # (at the first start the board is loaded after this)
            await send_state()
    elif t == "rec_done":                      # stopped, 30 s full, or the Scarlett went away
        take["frames"] = msg.get("frames", 0)
        await broadcast({"type": "sources", "sources": source_list()})
        if msg.get("why"):
            await broadcast({"type": "note", "text": "Recording " + msg["why"]})
    elif t == "note":
        await broadcast({"type": "note", "text": msg.get("text", "")})
    elif t == "devices":                       # a device came or went
        link.devices = msg.get("devices", [])
        await broadcast({"type": "devices", "devices": link.devices})


async def send_state():
    """Everything the engine needs to know, e.g. right after it (re)started."""
    take["frames"] = 0                          # a new engine has no recording
    await link.send(audio_device_msg())
    await link.send(chain_msg())
    await link.send({"type": "scope", "id": scope_id})
    await link.send({"type": "dest", "to": want["dest"]})
    await link.send({"type": "ab", "dry": want["ab"]})
    await link.send({"type": "tuner", "on": bool(tuner_owners)})
    src = want["src"] if want["src"] != "rec:take" else "guitar"
    if await send_source(src):                  # the riff is gone: back to the guitar
        await send_source("guitar")


_src_seq = itertools.count()


def write_shared(name, sig):
    (SHM_DIR / name).write_bytes(np.ascontiguousarray(sig, dtype="<f4").tobytes())


async def send_source(sid):
    """Play sid instead of the guitar. A riff's samples go to the engine in
    a shared-memory file (/dev/shm/xupedal-src-*), which the engine takes over.
    Returns None, or why not."""
    if sid in ("guitar", "rec:take"):
        if sid == "rec:take" and not take["frames"]:
            return "no recording"
        await link.send({"type": "source", "id": sid, "loop": want["loop"]})
    else:
        sig, why = await asyncio.to_thread(sources.load, sid)
        if sig is None:
            return why
        name = f"{SRC_PREFIX}{os.getpid()}-{next(_src_seq)}"
        await asyncio.to_thread(write_shared, name, sig)
        await link.send({"type": "source", "id": sid, "shm": name, "frames": len(sig), "loop": want["loop"]})
    want["src"] = sid
    return None


def clean_shared():
    """Riff files a dead engine never took over."""
    for f in SHM_DIR.glob(SRC_PREFIX + "*"):
        f.unlink(missing_ok=True)


# ------------------------------------------------------------ visual analysis
WINDOW = np.hanning(FFT_N).astype(np.float32)
FREQS = np.fft.rfftfreq(FFT_N, 1 / RATE)
EDGES = np.geomspace(40, 20000, 161)           # 160 log-spaced bands
BAND_BINS = [np.where((FREQS >= lo) & (FREQS < hi))[0] for lo, hi in zip(EDGES[:-1], EDGES[1:])]
# narrow low bands may hold no FFT bin: use the nearest one instead
BAND_BINS = [b if len(b) else np.array([np.argmin(np.abs(FREQS - np.sqrt(lo * hi)))])
             for b, lo, hi in zip(BAND_BINS, EDGES[:-1], EDGES[1:])]
# one row of FFT bin indices per band, padded by repeating its first bin, so a
# single numpy max does all bands at once
_w = max(len(b) for b in BAND_BINS)
BAND_IDX = np.array([np.concatenate([b, np.full(_w - len(b), b[0])]) for b in BAND_BINS])
SPEC_SCALE = 2 / WINDOW.sum()                  # full-scale sine -> 0 dB
ZEROS = np.zeros(RING_N, dtype=np.float32)


def taps_history():
    """The selected pedal's input and output from the taps ring, oldest first."""
    r = link.taps
    if r is None:
        return ZEROS, ZEROS
    p = int(r.write[0]) % RING_N
    return np.roll(r.ch[2], -p), np.roll(r.ch[3], -p)


def spectrum_db(x):
    mag = np.abs(np.fft.rfft(x[-FFT_N:] * WINDOW)) * SPEC_SCALE
    bands = mag[BAND_IDX].max(axis=1)
    return 20 * np.log10(np.maximum(bands, 1e-6))


def scope(xin, xout):
    """SCOPE_N samples starting at a rising zero crossing of the input, so the
    picture stands still on a held note; falls back to the newest samples."""
    search = xin[-(SCOPE_N + 2048):-SCOPE_N]
    start = len(xin) - SCOPE_N
    if np.max(np.abs(search)) > 0.002:         # (DI guitar peaks ~0.05-0.1)
        cross = np.where((search[:-1] < 0) & (search[1:] >= 0))[0]
        if len(cross):
            start = len(xin) - SCOPE_N - 2048 + cross[-1] + 1
    return xin[start:start + SCOPE_N:2], xout[start:start + SCOPE_N:2]   # 512 points each


def frame():
    """Returns (stats as a small dict, curves as float32 bytes:
    scope_in 512 | scope_out 512 | spec_in 160 | spec_out 160).
    Binary because json-encoding ~2700 floats is slow."""
    s = link.status
    tin, tout = taps_history()
    s_in, s_out = scope(tin, tout)
    curves = np.concatenate([s_in, s_out, spectrum_db(tin), spectrum_db(tout)]).astype("<f4").tobytes()
    return {
        "type": "frame",
        "peak_in": s["peak_in"], "peak_out": s["peak_out"], "scope_peak": s["scope_peak"],
        "scope_id": s["scope_id"], "dropouts": s["dropouts"],
        "audio": s["audio"], **transport(), "dev": device_status(),
        "tuner": s.get("tuner", {"on": False}),
        "load": s["load"], "cb_max_ms": s["cb_max_ms"],
        "bypass": {pid: fx.bypass for pid, fx in board.fx.items()},
    }, curves


# theory plots on the pedal view (frequency response, transfer curve): computed
# here after a knob change, with the web server's own effect objects
RESP_FREQS = np.geomspace(20, 20000, 200)
TRANSFER_N = 129


_theory_cache = {}
_cab_views = {}


async def theory(fx):
    """The pedal's optional theory curves (computed by the engine), rounded to
    keep the message small. Cached by type and knob values."""
    curves = fx.info.get("curves") or {}
    if not (curves.get("resp") or curves.get("transfer")):
        return {}
    key = (fx.type, tuple(sorted(fx.values.items())))
    if key in _theory_cache:
        return _theory_cache[key]
    try:
        r = await link.request({"type": "theory", "fx": fx.type, "values": fx.values,
                                "freqs": RESP_FREQS.tolist(), "transfer_n": TRANSFER_N})
    except RuntimeError as e:
        print(f"theory curves for {fx.type}: {e}", flush=True)
        return {}
    out = {}
    if r.get("resp") is not None:
        out["resp"] = np.round(r["resp"], 2).tolist()
    if r.get("transfer") is not None:
        t = r["transfer"]
        out["transfer"] = {"in": t["in"], "label": t["label"], "y": np.round(t["y"], 6).tolist()}
    if len(_theory_cache) > 2000:
        _theory_cache.clear()
    _theory_cache[key] = out
    return out


async def cab_view(ir_file):
    """What the God's Cab pedal view draws for one IR (computed by the engine);
    None without an IR (irs/ empty, e.g. a new install): the page then draws a
    plain pedal."""
    if not ir_file:
        return None
    if ir_file not in _cab_views:
        try:
            _cab_views[ir_file] = await link.request({"type": "cab_view", "ir_file": ir_file})
        except RuntimeError as e:                # the file went missing
            print(f"cab view: {e}")
            return None
        _cab_views[ir_file].pop("type", None)
        _cab_views[ir_file].pop("req", None)
    return _cab_views[ir_file]


def nam_msg(pid, fx):
    """The engine's "nam" message: play this capture file, Lite or Full."""
    return {"type": "nam", "id": pid, "nam_file": fx.nam_file, "lite": fx.runs_lite}


def nam_view(fx):
    """What a capture pedal's view shows: the chosen file's metadata and the
    Setting choices (this pedal's files in nam/)."""
    e = NAM["entries"].get(fx.nam_file) or {}
    v = {"file": fx.nam_file, "setting": e.get("setting"), "detail": e.get("detail"),
         "name": e.get("name"), "gear": e.get("gear"), "by": e.get("by"),
         "loudness": e.get("loudness"), "gain_db": e.get("gain_db"),
         "with_cab": e.get("gear_type") == "amp_cab",
         # the Lite/Full switch: lite = what plays; lite_on = the switch (a file
         # without a Lite network plays Full whatever it says); has_lite
         "lite": fx.runs_lite, "lite_on": fx.lite, "has_lite": fx.has_lite,
         "choices": [{"file": c["path"], "setting": c["setting"], "detail": c["detail"]}
                     for c in NAM["entries"].values() if c["pedal"] == fx.type]}
    if fx.grid:                                 # RAT: the knobs pick the capture, no Setting list
        v["grid"] = [{"knobs": k, "file": f} for k, f in fx.grid]
    if up.is_user(fx.type):                     # USER pedal: Setting buttons with names, default, editing
        v["user"] = True
        v["default"] = NAM["default"].get(fx.type)
    return v


def transport():
    """Source, riff player, Hear dry, routing and recording state for the header (from the engine)."""
    s = link.status
    return {"src": s["src"], "loop": s["loop"], "playing": s.get("playing", False), "src_pos": s["src_pos"], "src_len": s["src_len"],
            "ab": s["ab"], "dest": s["dest"], "listeners": len(audio_clients), "rec": s["rec"]}


def source_list():
    """The picker's list, with the unsaved recording when there is one."""
    lst = sources.listing()
    if take["frames"]:
        lst.insert(1, {"id": "rec:take", "name": "Recording (not saved yet)",
                       "secs": round(take["frames"] / RATE, 1)})
    return lst


async def fx_info(pid, fx):
    i = fx.info
    info = {"id": pid, "name": i["name"], "kind": i["kind"], "type": fx.type,
            "origin": i["origin"], "source": i["source"], "short_name": i.get("short_name"),
            "bypass": fx.bypass, "params": fx.params, "values": fx.values,
            "xy": board.pos[pid], "theory": await theory(fx)}
    if fx.is_cab:                               # no IR files: the choice only, for the dimmed controls
        info["cab"] = await cab_view(fx.ir_file) if fx.ir_file else {"sel": fx.sel, "missing": True}
    if fx.is_nam:
        info["nam"] = nam_view(fx)
    if fx.missing:
        info["missing"] = missing_info(fx.missing)
    if i.get("eq_bands"):                       # EQ: which knobs are bands, at which Hz
        info["eq"] = {"bands": i["eq_bands"]}
    return info


BUFFERS = (64, 128, 256)                       # Windows: the driver buffer sizes offered


def audio_choice():
    """Settings -> Devices, kept on the Pi: the device ("" = automatic, the
    first one with an input and an output) and the guitar's input chosen for
    each device (0-based; a device not listed uses its default). Windows also
    keeps the driver's buffer size (64, 128 or 256 samples; the effects always
    run in 64-sample blocks); the Pi's engine ignores it."""
    a = settings.get("audio")
    if not isinstance(a, dict):
        a = {}
    dev = a.get("device") if isinstance(a.get("device"), str) else ""
    ins = a.get("inputs") if isinstance(a.get("inputs"), dict) else {}
    buf = a.get("buffer") if a.get("buffer") in BUFFERS else BLOCK
    return {"device": dev, "inputs": {k: v for k, v in ins.items() if isinstance(v, int) and 0 <= v < 64},
            "buffer": buf}


def audio_device_msg():
    return {"type": "audio_device", **audio_choice()}


def device_status():
    """The open device and its layout, for Settings -> Devices and the header."""
    s = link.status
    return {k: s.get(k) for k in ("device", "device_name", "want_device", "input", "inputs", "outputs",
                                  "audio_note", "latency", "buffer")}


def hello():
    """Sent once per connection: things that never change while running."""
    return {
        "type": "hello", "rate": RATE, "block": BLOCK, "login": LOGIN,
        "audio": link.status["audio"], **transport(), "sources": source_list(),
        "band_edges": np.round(EDGES, 1).tolist(), "scope_points": SCOPE_N // 2,
        "resp_freqs": np.round(RESP_FREQS, 2).tolist(),
        # every IR in the pack as [mic, ts, dist, pos, pres], for the cab selectors
        "ir_catalog": ir_catalog_list(),
        "presets": presets.listing(), "preset": preset_state(), "settings": settings,
        "devices": link.devices, "dev": device_status(),
        "library": library_list(), "missing_files": missing_files(), "missing_meta": missing_meta(),
        "update": update_state(),
        "cpu_meter": costs.enabled,            # Raspberry Pi only: the CPU meter and its setting
    }


def missing_info(what):
    """What a "files missing" pedal shows (the card's red line, the box in the
    pedal view): which files, the folder they go in, and whether the page may
    offer to open that folder (the desktop app: it runs on this computer)."""
    folder = DATA / ("irs" if what == "ir" else "nam")
    shown = str(folder)
    if not WINDOWS:
        try:
            shown = "~/" + folder.relative_to(Path.home()).as_posix()
        except ValueError:
            pass
    return {"what": what, "folder": shown + os.sep, "open": WINDOWS}


def library_list():
    """The Library as the page gets it (in hello, and again in a "library"
    message after a USER pedal changed). A USER pedal's entry also carries
    what its Edit pedal… window and Setting buttons need (userpedals.info)."""
    out = []
    for e in lib.values():
        if e.get("missing"):                   # a capture without its files: only kept on boards
            continue
        d = {k: e[k] for k in ("type", "name", "kind", "description", "learn", "origin", "source")}
        for k in ("short_name", "resp_label", "resp_note"):   # only when the effect sets them
            if e.get(k):
                d[k] = e[k]
        slug = up.slug_of(e["type"])
        if slug:
            try:
                d["user"] = up.info(slug)
            except (OSError, ValueError, KeyError):
                pass
        out.append(d)
    return out


async def refresh_library():
    """A USER pedal was added, changed or deleted: the engine reads nam/ again,
    then the library, the capture catalogue, the board's pedals (a capture
    file that is gone: the pedal's default) and every page follow."""
    await link.request({"type": "nam_rescan"})
    new = {e["type"]: e for e in (await link.request({"type": "library"}))["effects"]}
    lib.clear()                                # in place: the board and presets hold this dict
    lib.update(new)
    set_nam_catalog(await link.request({"type": "nam_catalog"}))
    found = False
    for pid, fx in board.fx.items():
        if fx.type not in lib:
            continue
        was = fx.missing
        fx.info = lib[fx.type]
        if was == "nam" and fx.is_nam:         # its capture files arrived
            found = True
            if not (fx.kept.get("nam") and fx.select_nam(fx.kept["nam"])):
                fx.select_nam(NAM["default"][fx.type])
            fx.lite = bool(fx.kept.get("lite"))
            fx.kept = {}
            continue
        e = NAM["entries"].get(fx.nam_file)
        if fx.is_nam and (not e or e["pedal"] != fx.type) and fx.select_nam(NAM["default"][fx.type]):
            await link.send(nam_msg(pid, fx))
    if found:
        await link.send(chain_msg())
    await broadcast({"type": "library", "library": library_list(), "missing_files": missing_files(),
                     "missing_meta": missing_meta()})
    await broadcast(await board_info())
    save_soon()
    await push_presets()
    asyncio.create_task(remeasure())           # a new USER setting: time its capture


def missing_meta():
    """Name and kind of the built-in captures left out of the Library because
    their files are missing: the page still names them in preset chains."""
    return {t: {"name": e["name"], "kind": e["kind"]} for t, e in lib.items() if e.get("missing")}


def missing_files():
    """The built-in pedals whose files aren't on this computer (God's Cab with
    no IRs, a capture with no .nam), on the board or not: while any is missing
    the Library shows "Look for new files"."""
    out = [e["name"] for e in lib.values() if e.get("missing")]
    if not ircat:
        out += [e["name"] for e in lib.values() if e["type"] == "IRCab"]
    return out


def ir_catalog_list():
    return [[e["mic"], e["ts"], e["dist"], e["pos"], e["pres"]] for e in ircat]


async def look_for_files():
    """"Look for new files" (the Library, or a "files missing" pedal): the
    engine reads irs/ and nam/ again; pedals whose files arrived play them
    (God's Cab: the IR it was saved with, else the default), with no restart
    and without marking the preset edited. Returns what was found, in words."""
    irs_before = len(ircat)
    caps_before = {t for t, e in lib.items() if e.get("missing")}
    await link.request({"type": "ir_rescan"})
    ircat[:] = (await link.request({"type": "ir_catalog"}))["entries"]   # in place: boards hold this list
    for fx in board.fx.values():
        if fx.is_cab and fx.ir_file is None and not fx.select(dict(DEFAULT_SEL, **(fx.sel or {})), ircat):
            fx.select(DEFAULT_SEL, ircat)
    await broadcast({"type": "ir_catalog", "ir_catalog": ir_catalog_list()})
    await refresh_library()
    await link.send(chain_msg())               # pedals that came back join the sound (the others are kept as they are)
    await broadcast(await board_info())
    found = []
    if len(ircat) > irs_before:
        found.append("the God's Cab IR files" if not irs_before else f"{len(ircat) - irs_before} more IR files")
    found += [e["name"] for t, e in lib.items() if t in caps_before and not e.get("missing")]   # Library order
    still = sorted({board.fx[i].info["name"] for i in board.fx if board.fx[i].missing})
    text = ("Found " + ", ".join(found) + "." if found else "No new files found.")
    if still:
        text += " Still missing: " + ", ".join(still) + "."
    return text


async def board_info():
    ids, complete = board.path()
    return {
        "type": "board",
        "pedals": [await fx_info(pid, fx) for pid, fx in board.fx.items()],
        "nodes": {"in": board.pos["in"], "out": board.pos["out"]},
        "cables": [[s, d] for s, d in board.cables.items()],
        "path": ids, "complete": complete,
        "preset": preset_state(),
        "cpu": cpu_info(),
    }


def cpu_info():
    """The CPU meter's estimate for the pedals on the cable path (cpuload.py).
    A complete path's estimate is remembered: plugging in is refused only past
    the limit and above both the board now and the last complete board, so
    re-plugging a chain step by step (or a preset already over) still works."""
    c = path_estimate()[1]
    if c and board.path()[1] and c.get("est") is not None:
        current["cpu_settled"] = c["est"]
    return c


def path_estimate():
    """(pedal ids on the cable path, cpuload estimate dict or None)."""
    ids, _ = board.path()
    return ids, costs.estimate([(board.fx[i].type, board.fx[i].nam_file if board.fx[i].is_nam else None, board.fx[i].runs_lite)
                                for i in ids if not board.fx[i].missing])


async def cables_checked(change, note):
    """Run change() (it edits board.cables); if it plugs in more than the Pi can
    run (past cpuload's limit), put the cables back, say why and return False."""
    old_ids, before = path_estimate()
    old = dict(board.cables)
    if change() is False:
        return False
    new_ids, after = path_estimate()
    if not before or not after or before.get("est") is None or after.get("est") is None:
        return True
    lim = after["zones"]["limit"]
    if after["est"] > lim and after["est"] > max(before["est"], current.get("cpu_settled") or 0) + 0.05:
        board.cables = old
        names = ", ".join(pedal_name(i) for i in new_ids if i not in old_ids) or "that"
        await note(f"Too heavy for the Pi: plugging in {names} would take the board to {after['est']:.0f} % "
                   f"(the limit is {lim:.0f} %). Unplug or remove a heavy pedal first.")
        return False
    return True


def pedal_name(pid):
    e = lib.get(board.fx[pid].type, {})
    return e.get("short_name") or e.get("name") or board.fx[pid].type


def snapshot():
    """The board as a plain dict, deep-copied: board.to_dict() hands out the
    live knob-value dicts and position lists, which a stored preset must not share."""
    return json.loads(json.dumps(board.to_dict()))


def preset_state():
    """The loaded preset, whether the board differs from it (sound or wiring;
    positions don't count) and, if so, what changed, pedal by pedal."""
    pid = current["id"]
    if pid is None:
        return {"id": None, "edited": True, "changes": []}
    cur, saved = board.to_dict(), presets.items[pid]["board"]
    edited = not same_board(cur, saved)
    return {"id": pid, "edited": edited, "changes": board_changes(cur, saved, lib) if edited else []}


def save_positions():
    """Moving a pedal or Tidy up: write the new positions straight into the
    loaded preset (only positions: knob or cable changes stay unsaved). Pedals
    the preset doesn't have yet get theirs when the preset is saved."""
    pid = current["id"]
    if pid is None or pid not in presets.items:
        return
    saved = presets.items[pid]["board"]
    cur = board.to_dict()
    pos = {p["id"]: p["xy"] for p in cur["pedals"]}
    changed = False
    for p in saved.get("pedals") or []:
        xy = pos.get(p.get("id"))
        if xy is not None and list(p.get("xy") or []) != list(xy):
            p["xy"] = list(xy)
            changed = True
    nodes = {k: list(v) for k, v in cur["nodes"].items()}
    if saved.get("nodes") != nodes:
        saved["nodes"] = nodes
        changed = True
    if changed:
        presets.write(pid)


async def push_presets(listing=True):
    """Tell every page about the presets (list and/or loaded + edited)."""
    st = preset_state()
    current["sent"] = st
    msg = {"type": "presets", "state": st}
    if listing:
        msg["list"] = presets.listing()
    await broadcast(msg)


async def push_preset_state():
    """After any board edit: only when 'edited' or the loaded preset changed."""
    st = preset_state()
    if st != current["sent"]:
        await push_presets(listing=False)


async def swap_board(new):
    """Replace the whole board (preset load): the engine builds the new chain
    off its audio thread and swaps it with a 20 ms fade out and in."""
    global board
    board = new
    await link.send(chain_msg(fade=True))


async def broadcast(msg):
    for c in list(clients):
        try:
            await c.send_json(msg)
        except Exception:
            clients.discard(c)


# board.json is written about 1 s after the last change, so dragging a knob
# doesn't write the file 30 times a second
_save_handle = None


def save_soon():
    global _save_handle
    if _save_handle:
        _save_handle.cancel()
    _save_handle = asyncio.get_running_loop().call_later(1.0, save_now)


def save_now():
    global _save_handle
    _save_handle = None
    try:
        board.save(preset=current["id"])
    except OSError as e:
        print(f"could not write board.json: {e}", flush=True)


# ------------------------------------------------------------------ web server
# Logins: a random token in an HttpOnly cookie, valid for a year and renewed
# on every page load, so a phone stays logged in for rehearsals. Kept in a
# file outside the repo (mode 600), so a restart or a reboot doesn't log
# anyone out.
SESSION_DAYS = 365
_STATE_HOME = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Xupedal" if WINDOWS else Path.home() / ".local" / "state" / "xupedal"
STATE_DIR = Path(os.environ.get("XUPEDAL_STATE", _STATE_HOME))
SESSIONS_FILE = STATE_DIR / "sessions.json"
# Settings (theme, pedal size, cables, Library filters, Stage mode): kept on the
# Pi, so every browser and the home-screen app open the way they were left.
SETTINGS_FILE = STATE_DIR / "settings.json"
costs = cpuload.Costs(STATE_DIR)              # the CPU meter's timings (Raspberry Pi only)


async def remeasure():
    """Time new or changed effects and captures (cpuload.py), off the event
    loop; then every page gets the board again with the new estimate."""
    if not costs.enabled:
        return
    await asyncio.to_thread(costs.measure)
    await broadcast(await board_info())


def load_settings():
    try:
        d = json.loads(SETTINGS_FILE.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings():
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(settings, indent=1))
        os.replace(tmp, SETTINGS_FILE)
    except OSError as e:
        print(f"could not save the settings: {e}", flush=True)


settings = load_settings()


def load_sessions():
    try:
        data = json.loads(SESSIONS_FILE.read_text())
        now = time.time()
        return {t: exp for t, exp in data.items() if isinstance(exp, (int, float)) and exp > now}
    except (OSError, ValueError):
        return {}


def save_sessions():
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = SESSIONS_FILE.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(sessions, f)
        os.replace(tmp, SESSIONS_FILE)
    except OSError as e:
        print(f"could not save the logins: {e}", flush=True)


def set_session_cookie(resp, token):
    resp.set_cookie("xupedal_session", token, httponly=True, samesite="lax",
                    max_age=SESSION_DAYS * 24 * 3600)


sessions = load_sessions()     # token -> expiry (unix time)
clients = set()
# pages with their tuner open: the engine's tuner (and its output mute) is on
# while there is at least one; a page that goes away (closed, phone asleep,
# Wi-Fi gone) is dropped, so the output can't stay muted by accident
tuner_owners = set()


def logged_in(cookies):
    if not LOGIN:
        return True                            # login switched off: everyone is in
    exp = sessions.get(cookies.get("xupedal_session"))
    return exp is not None and exp > time.time()


def renewed(request, resp):
    """A page load: the login runs a year from now again (saved at most daily)."""
    token = request.cookies.get("xupedal_session")
    if not LOGIN or token not in sessions:
        return resp
    new = time.time() + SESSION_DAYS * 24 * 3600
    if new - sessions.get(token, 0) > 24 * 3600:
        sessions[token] = new
        save_sessions()
    set_session_cookie(resp, token)
    return resp


frame_errors = set()      # kinds of frame() errors already logged


async def broadcaster():
    loop = asyncio.get_running_loop()
    next_t = loop.time()
    while True:
        next_t += 1 / FPS                      # fixed beat, no drift
        await asyncio.sleep(max(0.0, next_t - loop.time()))
        if not clients:
            continue
        # an error in frame() used to end this task silently: every page then
        # stayed on "connecting" until a restart. Log it (once per kind) and go on.
        try:
            msg, curves = frame()
        except Exception as e:
            key = type(e).__name__ + str(e)[:80]
            if key not in frame_errors:
                frame_errors.add(key)
                print("status frame failed (the next frames go on):", file=sys.stderr)
                traceback.print_exc()
            continue
        # a page that went away without closing (a phone app deleted or killed)
        # can make a send wait forever, and then every page stops getting
        # frames ("connecting"): give each page 1 s, then drop it
        for ws in list(clients):
            try:
                await asyncio.wait_for(ws.send_json(msg), 1.0)
                await asyncio.wait_for(ws.send_bytes(curves), 1.0)
            except Exception:
                clients.discard(ws)


audio_clients = {}      # "Play on this device" sockets -> next sample to send them


async def streamer():
    """Every 40 ms, send each listening page the output written since its last
    chunk (from the engine's listen ring), as 16-bit PCM (96 kB/s)."""
    while True:
        await asyncio.sleep(LISTEN_EVERY)
        r = link.listen
        if not audio_clients or r is None:
            continue
        n = int(r.write[0])
        # with the Scarlett, "Sound to: Headphones" means the browser stays quiet
        send = link.status["audio"] != "live" or link.status["dest"] != "phones"
        for ws, start in list(audio_clients.items()):
            if start > n or n - start > LISTEN_N - RATE // 4:   # new engine, or far behind: skip ahead
                start = max(0, n - RATE // 10)
            if n <= start:
                continue
            audio_clients[ws] = n
            if not send:
                continue
            x = r.ch[0][np.arange(start, n) % LISTEN_N]
            pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
            try:
                await ws.send_bytes(pcm)
            except Exception:
                audio_clients.pop(ws, None)


@asynccontextmanager
async def lifespan(app):
    # Python's garbage collector stops every thread while it scans objects; a
    # full scan of everything loaded at startup took several ms (dropouts when
    # the audio ran here). freeze() moves all objects that exist now out of its
    # reach, so later scans only see new objects.
    gc.collect()
    gc.freeze()
    clean_shared()
    up.start()                                  # nam/user/ exists, old uploads gone
    print(f"Web lab: audio engine in C++ ({ENGINE_CPP.relative_to(ROOT).as_posix()})", flush=True)
    link.hello = asyncio.Event()
    await link.start()
    await load_board()
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    asyncio.create_task(remeasure())      # first start or a new engine: a few seconds
    task = asyncio.create_task(broadcaster())
    task2 = asyncio.create_task(streamer())
    global update_wake
    update_wake = asyncio.Event()
    task3 = asyncio.create_task(update_checker())
    yield
    task3.cancel()
    task.cancel()
    task2.cancel()
    save_now()
    await link.stop()
    clean_shared()
    print("Web lab stopped", flush=True)


async def load_board():
    """After the engine's hello: what effects and IR files exist, then the
    board (board.json) and the engine's first full state."""
    global board, lib, ircat
    try:
        await asyncio.wait_for(link.hello.wait(), 30)
    except asyncio.TimeoutError:
        sys.exit("The audio engine didn't start (no hello in 30 s)")
    lib = {e["type"]: e for e in (await link.request({"type": "library"}))["effects"]}
    ircat = (await link.request({"type": "ir_catalog"}))["entries"]
    set_nam_catalog(await link.request({"type": "nam_catalog"}))
    first = not BOARD_FILE.exists()
    board, loaded = Board.load(lib, ircat)
    if first and FIRST_PRESET in presets.items:  # a first start: the Clean preset, not the default board
        board, _ = Board.from_dict(presets.items[FIRST_PRESET]["board"], lib, ircat)
        loaded = FIRST_PRESET
        save_soon()
    current["id"] = loaded if loaded in presets.items else None
    await send_state()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class NoCacheStatic(StaticFiles):
    """Static files that the browser re-checks on every load ("no-cache": a
    304 if unchanged). Without it a browser could keep an old board.js next
    to a new knobs.js after an update and the page breaks."""
    async def get_response(self, path, scope):
        r = await super().get_response(path, scope)
        r.headers["Cache-Control"] = "no-cache"
        return r


app.mount("/static", NoCacheStatic(directory=WEB / "static"), name="static")


@app.get("/")
async def index(request: Request):
    if not logged_in(request.cookies):
        return RedirectResponse("/login", status_code=303)
    return renewed(request, HTMLResponse(versioned_index(), headers={"Cache-Control": "no-store"}))


@app.post("/app/quit")
async def app_quit(request: Request):
    """The desktop window (Xupedal.exe) is closing: stop as on Ctrl+C (the board
    is saved, the engine stopped). Only for the window that started this server."""
    token = os.environ.get("XUPEDAL_APP_TOKEN", "")
    if not WINDOWS or not token or not hmac.compare_digest(request.headers.get("x-xupedal-token", ""), token):
        return JSONResponse({"error": "not allowed"}, status_code=403)
    import signal
    asyncio.get_running_loop().call_later(0.1, signal.raise_signal, signal.SIGINT)
    return JSONResponse({"ok": True})


@app.get("/stage")
async def stage_page(request: Request):
    """The same page, opening on Stage (the address for Safari's Add to Home Screen)."""
    if not logged_in(request.cookies):
        return RedirectResponse("/login?next=stage", status_code=303)
    return renewed(request, HTMLResponse(versioned_index(), headers={"Cache-Control": "no-store"}))


def versioned_index():
    """index.html with each /static/ file asked for as name?v=<its mtime>: a
    changed file gets a new address, so no browser can keep running an old
    copy (that broke the Board once, and hid the built-in riffs)."""
    def ver(m):
        f = WEB / "static" / m.group(1)
        v = int(f.stat().st_mtime) if f.exists() else 0
        return f'/static/{m.group(1)}?v={v}"'
    page = re.sub(r'/static/([\w.-]+)"', ver, (WEB / "index.html").read_text())
    if WINDOWS:                                 # the desktop app: the page says "this computer", not "the Pi"
        page = page.replace('<html lang="en">', '<html lang="en" data-host="desktop">', 1)
    return page


@app.get("/login")
async def login_page():
    if not LOGIN:                              # switched off: straight to the page
        return RedirectResponse("/", status_code=303)
    return FileResponse(WEB / "login.html")


@app.post("/login")
async def login(request: Request):
    if not LOGIN:
        return RedirectResponse("/", status_code=303)
    form = parse_qs((await request.body()).decode())
    given = form.get("password", [""])[0]
    back = "/stage" if form.get("next", [""])[0] == "stage" else "/"     # only these two
    if not hmac.compare_digest(given.encode(), PASSWORD.encode()):
        await asyncio.sleep(1)                 # slow down guessing
        return RedirectResponse("/login?wrong=1" + ("&next=stage" if back == "/stage" else ""), status_code=303)
    token = secrets.token_urlsafe(32)
    sessions[token] = time.time() + SESSION_DAYS * 24 * 3600
    save_sessions()
    resp = RedirectResponse(back, status_code=303)
    set_session_cookie(resp, token)
    return resp


@app.get("/logout")
async def logout(request: Request):
    if sessions.pop(request.cookies.get("xupedal_session"), None) is not None:
        save_sessions()
    resp = RedirectResponse("/login", status_code=303)
    resp.delete_cookie("xupedal_session")
    return resp


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    if not logged_in(ws.cookies):
        await ws.close(code=4401)            # page sends you back to the login
        return
    await ws.send_json(hello())
    await ws.send_json(await board_info())
    clients.add(ws)
    try:
        while True:
            msg = await ws.receive_json()
            try:
                await handle(msg, ws)
            except (KeyError, IndexError, ValueError, TypeError) as e:
                print(f"bad message {msg!r}: {e!r}", flush=True)
    except Exception:                  # closed (also abruptly, e.g. a ping timeout): just end
        pass
    finally:
        clients.discard(ws)
        if ws in tuner_owners:             # its tuner was open: unmute if it was the last one
            tuner_owners.discard(ws)
            await link.send({"type": "tuner", "on": bool(tuner_owners)})


_wave_cache = {}           # riff id -> its peaks (the phone's riff player draws them)


@app.get("/riffs/wave")
async def riff_wave(request: Request, id: str = "", n: int = 160):
    """A riff's waveform for the phone's position bar: n peaks (0..1, the
    loudest = 1). The recording not saved yet (rec:take) lives in the engine:
    no peaks, the page draws a plain bar."""
    if not logged_in(request.cookies):
        return JSONResponse({"error": "not logged in"}, status_code=401)
    n = max(16, min(400, n))
    key = (id, n)
    if key not in _wave_cache:
        if id in ("guitar", "rec:take", ""):
            return JSONResponse({"peaks": []})
        sig, why = await asyncio.to_thread(sources.load, id)
        if sig is None:
            return JSONResponse({"error": why or "no such riff"}, status_code=404)
        x = np.abs(np.asarray(sig, dtype=np.float32).reshape(-1))
        parts = np.array_split(x, n)
        peaks = np.array([p.max() if len(p) else 0.0 for p in parts], dtype=np.float32)
        top = float(peaks.max()) or 1.0
        _wave_cache[key] = [round(float(v) / top, 3) for v in peaks]
    return JSONResponse({"peaks": _wave_cache[key]})


@app.post("/riffs/upload")
async def riff_upload(request: Request, name: str = ""):
    """Add a riff: the file is the raw request body (no form parsing needed),
    its name in ?name=. The Pi converts it with ffmpeg to 48 kHz mono WAV."""
    if not logged_in(request.cookies):
        return JSONResponse({"error": "not logged in"}, status_code=401)
    too_big = f"the file is over {sources.UPLOAD_MAX // (1024 * 1024)} MB"
    if int(request.headers.get("content-length") or 0) > sources.UPLOAD_MAX:
        return JSONResponse({"error": too_big}, status_code=413)
    sources.RIFF_DIR.mkdir(exist_ok=True)
    tmp = sources.RIFF_DIR / f".upload-{secrets.token_hex(6)}"
    size = 0
    try:
        with open(tmp, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > sources.UPLOAD_MAX:
                    return JSONResponse({"error": too_big}, status_code=413)
                f.write(chunk)
        if size == 0:
            return JSONResponse({"error": "the file is empty"}, status_code=400)
        sid, why = await asyncio.to_thread(sources.convert_upload, tmp, name)
        _wave_cache.clear()
    finally:
        tmp.unlink(missing_ok=True)
    if why:
        return JSONResponse({"error": why}, status_code=400)
    await broadcast({"type": "sources", "sources": await asyncio.to_thread(source_list)})
    return {"ok": True, "id": sid}


@app.post("/pedals/upload")
async def pedal_upload(request: Request, name: str = ""):
    """A .nam file for a new USER pedal or a new setting: the raw request body,
    its file name in ?name=. Checked at once (userpedals.check); kept for an
    hour under the returned token for upedal_create / upedal_setting_add."""
    if not logged_in(request.cookies):
        return JSONResponse({"error": "not logged in"}, status_code=401)
    if not name.lower().endswith(".nam"):
        return JSONResponse({"error": "choose a .nam file (a NAM capture)"}, status_code=400)
    too_big = f"the file is over {up.UPLOAD_MAX // (1024 * 1024)} MB"
    if int(request.headers.get("content-length") or 0) > up.UPLOAD_MAX:
        return JSONResponse({"error": too_big}, status_code=413)
    token, path = up.new_upload_path()
    size = 0
    with open(path, "wb") as f:
        async for chunk in request.stream():
            size += len(chunk)
            if size > up.UPLOAD_MAX:
                f.close()
                path.unlink(missing_ok=True)
                return JSONResponse({"error": too_big}, status_code=413)
            f.write(chunk)
    if size == 0:
        path.unlink(missing_ok=True)
        return JSONResponse({"error": "the file is empty"}, status_code=400)
    check, why = await asyncio.to_thread(up.check, token, path, Path(name).name)
    if why:
        path.unlink(missing_ok=True)
        return JSONResponse({"error": why, "check": check}, status_code=400)
    return {"ok": True, "token": token, "check": check}


async def handle_user_pedal(t, msg, ws):
    """USER pedals: create, edit, settings, delete (userpedals.py keeps the
    files; then everything is refreshed). Only USER pedals can be changed. Errors go back to the page that
    asked as an "upedal_error" with a text to show."""
    async def answer(**kw):
        if ws:
            await ws.send_json({"type": "upedal_done", "op": t, **kw})
    try:
        if t == "upedal_create":
            tname = await asyncio.to_thread(up.create, msg)
            await refresh_library()
            await answer(fx=tname, name=lib[tname]["name"] if tname in lib else "")
            return
        slug = up.slug_of(msg.get("fx"))
        if not slug:
            raise up.UserPedalError("That pedal doesn't exist any more (or isn't a USER pedal).")
        tname = up.PREFIX + slug
        if t == "upedal_usage":                # before Delete / in Edit pedal: which presets have it, per setting too
            if ws:
                on_board = {}
                for fx in board.fx.values():
                    if fx.type == tname:
                        on_board[fx.nam_file] = on_board.get(fx.nam_file, 0) + 1
                await ws.send_json({"type": "upedal_usage", "fx": tname, "presets": up.used_in(presets, tname),
                                    "board": sum(on_board.values()),
                                    "settings": up.setting_usage(presets, tname), "board_settings": on_board})
            return
        if t == "upedal_update":
            await asyncio.to_thread(up.update, slug, msg)
        elif t == "upedal_setting_add":
            path = await asyncio.to_thread(up.add_setting, slug, msg)
            fx = board.fx.get(msg.get("id"))
            await refresh_library()
            if fx is not None and fx.type == tname and fx.select_nam(path):   # play the new setting
                await link.send(nam_msg(msg["id"], fx))
                await broadcast({"type": "nam", "id": msg["id"], "nam": nam_view(fx)})
                save_soon()
                await push_preset_state()
            await answer(fx=tname, file=path)
            return
        elif t == "upedal_setting_rename":
            await asyncio.to_thread(up.rename_setting, slug, msg.get("file"), msg.get("name"))
        elif t == "upedal_knob":
            await asyncio.to_thread(up.set_knob, slug, msg)
        elif t == "upedal_setting_default":
            await asyncio.to_thread(up.set_default, slug, msg.get("file"))
        elif t == "upedal_setting_delete":
            # the presets that played it switch to the default now (2026-12-06);
            # the board follows in refresh_library (a setting that is gone: the default)
            old = msg.get("file")
            default = await asyncio.to_thread(up.delete_setting, slug, old)
            moved = await asyncio.to_thread(up.move_presets, presets, tname, old, default)
            await refresh_library()
            await push_preset_state()
            await answer(fx=tname, presets=moved)
            return
        elif t == "upedal_delete":
            # off the board first (the engine drops it from the chain), then the files
            gone = [pid for pid, fx in board.fx.items() if fx.type == tname]
            for pid in gone:
                board.remove(pid)
            if gone:
                await link.send(chain_msg())
            await asyncio.to_thread(up.delete, slug)
        else:
            return
        await refresh_library()
        await answer(fx=tname)
    except up.UserPedalError as e:
        if ws:
            await ws.send_json({"type": "upedal_error", "op": t, "text": str(e)})
    except OSError as e:
        print(f"{t}: {e!r}", flush=True)
        if ws:
            await ws.send_json({"type": "upedal_error", "op": t, "text": f"The Pi couldn't change the files ({e.strerror or e})."})
    except Exception as e:                     # anything else: logged, and the page hears about it
        import traceback
        traceback.print_exc()
        if ws:
            await ws.send_json({"type": "upedal_error", "op": t, "text": f"Something went wrong on {THE_PI} ({e!r})."})


async def handle_preset(t, msg, ws):
    """Preset messages from the Board's preset bar and the Presets tab. Any
    'unsaved changes' question was already asked by the page."""
    async def note(text):
        if ws:
            await ws.send_json({"type": "note", "text": text})
    pid = msg.get("id")
    if t != "preset_save_as" and pid is not None and pid not in presets.items:
        await note("That preset no longer exists.")
        await push_presets()
        return
    if t == "preset_load":
        new, warn = Board.from_dict(presets.items[pid]["board"], lib, ircat)
        await swap_board(new)
        current["id"] = pid
        save_soon()
        await broadcast(await board_info())
        name = presets.items[pid]["name"]
        for w in warn:
            print(f"preset {name!r}: {w}", flush=True)
        if warn:
            await broadcast({"type": "note", "text": f"Loaded {name}, with warnings: " + "; ".join(warn[:4])
                             + (f" (+{len(warn) - 4} more)" if len(warn) > 4 else "")})
    elif t == "preset_save":                   # overwrite the loaded preset with the board
        if current["id"] is None:
            return
        await asyncio.to_thread(presets.save_board, current["id"], snapshot())
    elif t == "preset_save_as":
        current["id"] = await asyncio.to_thread(presets.create, msg.get("name", ""), snapshot())
        save_soon()
    elif t == "preset_new":                    # New preset: an empty board, saved under the name
        await swap_board(Board.empty(lib, ircat))
        pid = current["id"] = await asyncio.to_thread(presets.create, msg.get("name", ""), snapshot())
        if msg.get("icon"):                    # chosen in the New preset window
            await asyncio.to_thread(presets.set_icon, pid, msg["icon"])
        if msg.get("icon_color"):
            await asyncio.to_thread(presets.set_icon_color, pid, msg["icon_color"])
        if "stage" in msg:                     # "Show on Stage" ticked or not
            await asyncio.to_thread(presets.set_on_stage, pid, bool(msg["stage"]))
        save_soon()
        await broadcast(await board_info())
    elif t == "preset_stage":                  # Add to stage / Remove from stage
        await asyncio.to_thread(presets.set_on_stage, pid, bool(msg.get("on")))
    elif t == "preset_stage_order":            # tiles dragged on the Stage screen
        await asyncio.to_thread(presets.set_stage_order, msg.get("ids") or [])
    elif t == "preset_rename":
        if not await asyncio.to_thread(presets.rename, pid, msg.get("name", "")):
            await note("A preset needs a name.")
    elif t == "preset_order":                  # dragged into a new order in the Presets tab
        await asyncio.to_thread(presets.set_order, msg.get("ids") or [])
    elif t == "preset_icon":                   # chosen in the Presets tab ("" = none)
        await asyncio.to_thread(presets.set_icon, pid, msg.get("icon", ""))
    elif t == "preset_icon_color":             # the icon's colour, chosen with the icon ("" = text colour)
        await asyncio.to_thread(presets.set_icon_color, pid, msg.get("color", ""))
    elif t == "preset_notes":
        await asyncio.to_thread(presets.set_notes, pid, msg.get("notes", ""))
    elif t == "preset_duplicate":
        await asyncio.to_thread(presets.duplicate, pid)
    elif t == "preset_delete":
        await asyncio.to_thread(presets.delete, pid)
        if current["id"] == pid:               # the board stays; it's just not a preset any more
            current["id"] = None
            save_soon()
    else:
        return
    await push_presets()


@app.get("/presets/export")
async def presets_export(request: Request, id: str = ""):
    """Download one preset (?id=) or all of them as a .json file."""
    if not logged_in(request.cookies):
        return JSONResponse({"error": "not logged in"}, status_code=401)
    if id:
        if id not in presets.items:
            return JSONResponse({"error": "no such preset"}, status_code=404)
        data, fname = presets.export_one(id), f"xupedal-preset-{id}.json"
    else:
        data, fname = presets.export_all(), f"xupedal-presets-{time.strftime('%Y-%m-%d')}.json"
    return JSONResponse(data, headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@app.post("/presets/import")
async def presets_import(request: Request):
    """Add presets from an exported file (one preset or 'export all')."""
    if not logged_in(request.cookies):
        return JSONResponse({"error": "not logged in"}, status_code=401)
    body = await request.body()
    if len(body) > IMPORT_MAX:
        return JSONResponse({"error": "the file is over 2 MB: not a preset file?"}, status_code=413)
    try:
        data = json.loads(body)
    except ValueError:
        return JSONResponse({"error": "not a JSON file"}, status_code=400)
    added, problems = await asyncio.to_thread(presets.import_data, data)
    if not added:
        return JSONResponse({"error": "; ".join(problems) or "nothing to import"}, status_code=400)
    await push_presets()
    return {"ok": True, "added": added, "problems": problems}


@app.websocket("/ws/audio")
async def ws_audio(ws: WebSocket):
    """'Play on this device': the processed output for this page, same login."""
    await ws.accept()
    if not logged_in(ws.cookies):
        await ws.close(code=4401)
        return
    audio_clients[ws] = int(link.listen.write[0]) if link.listen is not None else 0   # start from now
    try:
        while True:
            await ws.receive_text()            # nothing expected; wait for the close
    except Exception:                  # closed, normally or abruptly
        pass
    finally:
        audio_clients.pop(ws, None)


async def handle(msg, ws=None):
    """One message from a page. The web server updates its own board (layout,
    values, theory curves, presets) and tells the engine what changes the
    sound; nothing here waits for the audio."""
    global scope_id
    t = msg["type"]

    async def note(text):
        if ws:
            await ws.send_json({"type": "note", "text": text})

    if t == "look_for_files":                  # the Library's / a missing pedal's "Look for new files"
        await broadcast({"type": "files_found", "text": await look_for_files()})
        return

    if t == "open_folder" and WINDOWS:        # the desktop app: show where missing files go
        folder = DATA / ("irs" if msg.get("what") == "ir" else "nam")
        folder.mkdir(exist_ok=True)
        os.startfile(folder)
        return

    if t == "settings":                        # a page changed a setting: keep it, tell the others
        vals = msg.get("values")
        if isinstance(vals, dict):
            for k, v in list(vals.items())[:20]:
                if isinstance(k, str) and len(k) <= 32 and (v is None or isinstance(v, (str, int, float, bool))) \
                        and len(str(v)) <= 64:
                    if v is None:
                        settings.pop(k, None)
                    else:
                        settings[k] = v
            await asyncio.to_thread(save_settings)
            for c in list(clients):
                if c is not ws:
                    try:
                        await c.send_json({"type": "settings", "settings": settings})
                    except Exception:
                        clients.discard(c)
            if isinstance(vals, dict) and "updateCheck" in vals:   # switched: show or hide the note now
                if settings.get("updateCheck", "on") != "off" and update_wake is not None:
                    update_wake.set()                              # check at once
                await broadcast({"type": "update", "update": update_state()})
        return
    if t == "audio_device":                    # Settings -> Devices: a device and/or the guitar's input
        a = audio_choice()
        if isinstance(msg.get("device"), str) and len(msg["device"]) <= 128:
            a["device"] = msg["device"]
        inp, for_dev = msg.get("input"), msg.get("for")
        if isinstance(inp, int) and 0 <= inp < 64 and isinstance(for_dev, str) and len(for_dev) <= 128:
            a["inputs"][for_dev] = inp
        if WINDOWS and msg.get("buffer") in BUFFERS:
            a["buffer"] = msg["buffer"]
        settings["audio"] = a
        await asyncio.to_thread(save_settings)
        await link.send(audio_device_msg())
        for c in list(clients):
            try:
                await c.send_json({"type": "settings", "settings": settings})
            except Exception:
                clients.discard(c)
        return
    if t == "about":                           # Settings -> About
        if ws is not None:
            await ws.send_json(await asyncio.to_thread(about_info))
        return
    if t == "tuner":                           # a page opened/closed its tuner view
        if msg.get("on") and ws is not None:
            tuner_owners.add(ws)
        else:
            tuner_owners.discard(ws)
        await link.send({"type": "tuner", "on": bool(tuner_owners)})
        return
    if t == "source":                          # source picker: guitar or a riff
        why = await send_source(msg["id"])
        if why:
            await note(f"Can't play that: {why}")
        return
    if t == "restart":                         # play the riff from the start
        await link.send({"type": "restart"})
        return
    if t == "play":                            # riff player: play / pause
        await link.send({"type": "play", "on": bool(msg.get("on", True))})
        return
    if t == "stop":                            # riff player: pause and back to the start
        await link.send({"type": "stop"})
        return
    if t == "seek":                            # riff player: jump to t seconds
        await link.send({"type": "seek", "t": max(0.0, float(msg.get("t", 0)))})
        return
    if t == "loop":
        want["loop"] = bool(msg["on"])
        await link.send({"type": "loop", "on": want["loop"]})
        return
    if t == "ab":                              # True: dry input at the board's loudness
        want["ab"] = bool(msg["dry"])
        await link.send({"type": "ab", "dry": want["ab"]})
        return
    if t == "iface":                           # the interface's output on/off (header button, output node)
        want["dest"] = "both" if msg.get("on") else "browser"
        await link.send({"type": "dest", "to": want["dest"]})
        return
    if t == "dest" and msg["to"] in ("phones", "browser", "both"):
        want["dest"] = msg["to"]
        await link.send({"type": "dest", "to": want["dest"]})
        return
    if t == "sources":                         # the picker was opened: rescan riffs/
        if ws:
            await ws.send_json({"type": "sources", "sources": await asyncio.to_thread(source_list)})
        return
    if t == "riff_delete":                     # for good: a file in riffs/, or a built-in
        _wave_cache.clear()
        ok, why = await asyncio.to_thread(sources.delete_riff, msg["id"])
        if not ok:
            await note("Can't delete: " + why)
            return
        if link.status["src"] == msg["id"] or want["src"] == msg["id"]:   # it was playing
            await send_source("guitar")
        await broadcast({"type": "sources", "sources": await asyncio.to_thread(source_list)})
        return
    if t in ("rec_start", "rec_stop"):         # the engine checks and records; it answers rec_done
        await link.send({"type": t})
        return
    if t == "rec_save":                        # keep the take as riffs/<name>.wav
        _wave_cache.clear()
        n = take["frames"]
        if not n or link.rec is None:
            return
        x = np.array(link.rec.ch[0][:n])       # a copy out of the engine's rec ring
        sid, why = await asyncio.to_thread(sources.save_recording, x, msg.get("name", ""))
        if why:
            await note("Not saved: " + why)
            return
        take["frames"] = 0
        if want["src"] == "rec:take":
            want["src"] = sid
        await link.send({"type": "take_saved", "id": sid})
        await broadcast({"type": "sources", "sources": await asyncio.to_thread(source_list)})
        await broadcast({"type": "note", "text": f"Saved as riffs/{sid[5:]}"})
        return
    if t == "rec_discard":
        take["frames"] = 0
        if want["src"] == "rec:take":
            want["src"] = "guitar"
        await link.send({"type": "take_discard"})
        await broadcast({"type": "sources", "sources": source_list()})
        return
    if t.startswith("preset_"):
        await handle_preset(t, msg, ws)
        return
    if t.startswith("upedal_"):
        await handle_user_pedal(t, msg, ws)
        return
    if t == "scope":                           # the pedal view shows this pedal
        scope_id = msg["id"]
        await link.send({"type": "scope", "id": scope_id})
        return
    if t == "nam":                             # a capture pedal's Setting: another .nam file
        fx = board.fx.get(msg.get("id"))
        if fx is None or not fx.select_nam(str(msg.get("file", ""))):
            return
        await link.send(nam_msg(msg["id"], fx))
        await broadcast({"type": "nam", "id": msg["id"], "nam": nam_view(fx)})
        save_soon()
        await push_preset_state()
        return
    if t == "nam_lite":                        # the Lite/Full switch of a capture pedal
        fx = board.fx.get(msg.get("id"))
        if fx is None or not fx.is_nam:
            return
        fx.lite = bool(msg.get("on"))
        if fx.has_lite:                        # the other network of the same file, crossfaded
            await link.send(nam_msg(msg["id"], fx))
        save_soon()
        await broadcast(await board_info())    # cards (LITE tag), pedal view, CPU meter
        await push_preset_state()
        return
    if t == "paste":                           # Paste settings: a copied pedal's knobs (+ IR / capture file)
        pid = msg.get("id")
        fx = board.fx.get(pid)
        if fx is None or fx.type != msg.get("fx"):
            return
        for k, v in (msg.get("values") or {}).items():
            if k in fx.values:
                fx.set(k, float(v))
                await link.send({"type": "set", "id": pid, "key": k, "value": fx.values[k]})
        sel = msg.get("cab_sel")
        if fx.is_cab and isinstance(sel, dict) and all(k in sel for k in SEL_KEYS) and fx.select(sel, ircat):
            await link.send({"type": "cab", "id": pid, "ir_file": fx.ir_file})
            await broadcast({"type": "cab", "id": pid, "cab": await cab_view(fx.ir_file)})
        was = (fx.nam_file, fx.runs_lite)
        if fx.is_nam and isinstance(msg.get("lite"), bool):
            fx.lite = msg["lite"]               # the copied pedal's Lite/Full too
        if fx.is_nam and msg.get("nam_file"):
            fx.select_nam(str(msg["nam_file"]))
        if fx.is_nam and (fx.nam_file, fx.runs_lite) != was:
            await link.send(nam_msg(pid, fx))
            await broadcast({"type": "nam", "id": pid, "nam": nam_view(fx)})
            if fx.runs_lite != was[1]:
                await broadcast(await board_info())   # the CPU meter and the LITE tag
        save_soon()
        await broadcast({"type": "fx", "id": pid, "bypass": fx.bypass, "values": fx.values, "theory": await theory(fx)})
        await push_preset_state()
        return
    if t in ("pedal_save", "pedal_revert"):    # Stage: one pedal's changes kept in the preset, or undone
        pid, prid = msg.get("id"), current["id"]
        fx = board.fx.get(pid)
        if fx is None or prid is None or prid not in presets.items:
            return
        if t == "pedal_save":
            mine = next((p for p in snapshot()["pedals"] if p["id"] == pid), None)
            if mine is None or not await asyncio.to_thread(presets.save_pedal, prid, mine):
                await note("This pedal isn't in the saved preset yet: save the whole preset.")
                return
            await push_presets()
            return
        q = next((p for p in presets.items[prid]["board"].get("pedals") or []
                  if p.get("id") == pid and p.get("type") == fx.type), None)
        if q is None:
            return
        for k, v in (q.get("values") or {}).items():
            if k in fx.values:
                fx.set(k, float(v))
                await link.send({"type": "set", "id": pid, "key": k, "value": fx.values[k]})
        if fx.bypass != bool(q.get("bypass")):
            fx.bypass = bool(q.get("bypass"))
            await link.send({"type": "bypass", "id": pid, "on": fx.bypass})
        sel = q.get("ir")
        if fx.is_cab and isinstance(sel, dict) and sel != fx.sel and fx.select(sel, ircat):
            await link.send({"type": "cab", "id": pid, "ir_file": fx.ir_file})
            await broadcast({"type": "cab", "id": pid, "cab": await cab_view(fx.ir_file)})
        if fx.is_nam:
            was = (fx.nam_file, fx.runs_lite)
            fx.lite = q.get("lite") is True
            if q.get("nam"):
                fx.select_nam(str(q["nam"]))
            if (fx.nam_file, fx.runs_lite) != was:
                await link.send(nam_msg(pid, fx))
                await broadcast({"type": "nam", "id": pid, "nam": nam_view(fx)})
                if fx.runs_lite != was[1]:
                    await broadcast(await board_info())
        save_soon()
        await broadcast({"type": "fx", "id": pid, "bypass": fx.bypass, "values": fx.values, "theory": await theory(fx)})
        await push_preset_state()
        return
    if t in ("set", "bypass", "cab"):
        pid = msg["id"]
        fx = board.fx[pid]
        if t == "set":
            hold = msg.get("hold")
            new_file = fx.turn(msg["key"], float(msg["value"]), float(hold) if isinstance(hold, (int, float)) else None)
            keys = list(fx.grid[0][0]) if fx.grid and msg["key"] in fx.grid[0][0] else [msg["key"]]
            for k in keys:                     # a RAT knob may move the other one too
                await link.send({"type": "set", "id": pid, "key": k, "value": fx.values[k]})
            if new_file:                       # ...and play another capture (crossfaded)
                await link.send(nam_msg(pid, fx))
                await broadcast({"type": "nam", "id": pid, "nam": nam_view(fx)})
        elif t == "bypass":
            fx.bypass = bool(msg["on"])
            await link.send({"type": "bypass", "id": pid, "on": fx.bypass})
        else:
            if not fx.is_cab:
                return
            sel = {k: msg["sel"][k] for k in SEL_KEYS}
            if not fx.select(sel, ircat):
                return
            await link.send({"type": "cab", "id": pid, "ir_file": fx.ir_file})
            view = await cab_view(fx.ir_file)
            await broadcast({"type": "cab", "id": pid, "cab": view})
            save_soon()
            await push_preset_state()
            return
        save_soon()
        # tell every page, so two open tabs stay in sync
        await broadcast({"type": "fx", "id": pid, "bypass": fx.bypass, "values": fx.values,
                         "theory": await theory(fx) if t == "set" else None})
        await push_preset_state()
        return

    if t == "add":
        # a copied pedal comes with its settings (Paste <pedal> on the Board)
        sel = msg.get("cab_sel")
        # a new capture pedal starts Lite (2026-12-07); a copied one keeps its own
        fx = board.new_pedal(msg["fx"], msg.get("values") if isinstance(msg.get("values"), dict) else None,
                             bool(msg.get("bypass")), sel if isinstance(sel, dict) else None,
                             str(msg["nam_file"]) if msg.get("nam_file") else None,
                             msg["lite"] if isinstance(msg.get("lite"), bool) else True)
        pid = board.new_id()
        xy = (msg["x"], msg["y"]) if "x" in msg else None
        board.add(pid, fx, xy)               # not connected yet: not in the chain
    elif t == "remove":
        board.remove(msg["id"])
    elif t == "move":
        board.move(msg["id"], msg["x"], msg["y"])
        save_positions()                     # positions are saved into the preset by themselves
    elif t == "layout":                      # Tidy up: many moves at once, no new chain
        for key, (x, y) in msg["pos"].items():
            board.move(key, x, y)
        save_positions()
        save_soon()
        await broadcast(await board_info())
        await push_preset_state()
        return
    elif t == "connect":
        if not await cables_checked(lambda: board.connect(msg["src"], msg["dst"]), note):
            return
    elif t == "chain":                       # the phone: the whole cable path at once (plug in, reorder, unplug)
        ids = msg.get("ids")
        if not isinstance(ids, list) or len(set(ids)) != len(ids) or not all(i in board.fx for i in ids):
            return
        seq = ["in", *ids, "out"]
        if not await cables_checked(lambda: all([board.connect(a, b) for a, b in zip(seq, seq[1:])]), note):
            if ws:                           # the phone drew the new order already: back to the real one
                await ws.send_json(await board_info())
            return
    elif t == "disconnect":
        board.disconnect(msg["src"])
    else:
        return
    if t != "move":                          # moving a pedal doesn't change the sound
        await link.send(chain_msg())
    save_soon()
    info = await board_info()
    if t == "add":
        info["added"] = pid
    await broadcast(info)
    await push_preset_state()


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
