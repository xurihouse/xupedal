# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""The pedalboard: pedals placed anywhere on a 2D board, joined by cables.

Each pedal has one input jack and one output jack, and each jack holds one
cable. The sound follows the cables from "in" (the guitar) to "out" (the
interface output). Pedals that are not on that path are not processed. If the
cables don't make a complete path, the output is silent, like a real board.

This module only keeps the layout and the settings: each pedal is a plain
record (type, knob values, bypass, the cab's IR, a capture pedal's .nam
file), never an effect object. The
audio engine (C++) builds the real effects from what webapp.py sends
it, and also tells the web server what effects exist (the library: names,
knobs, ranges) and which IR files there are; both are passed in here.
"""
import json
import os
from pathlib import Path

from paths import DATA

BOARD_FILE = DATA / "board.json"
CARD_W, CARD_H = 180, 200        # pedal card size on the board (cards with knobs are up to ~200 px tall)
BOARD_W, BOARD_H = 3200, 640     # board area: widest a pedal may sit (big screens); the page grows it downwards
SPOT_W = 1400                    # new pedals are placed within this width, so a laptop sees them
BOARD_MAX_H = 2000
DEFAULT_SEL = dict(mic="SM57", ts=False, dist="1_inch", pos="cone_near", pres=3)
SEL_KEYS = ("mic", "ts", "dist", "pos", "pres")

# Neural captures (NAM): the files in nam/ (from the engine's nam_catalog) and
# each capture pedal's default file. Set once by webapp.py at startup.
# Stepped capture pedals (the RAT): their knobs choose the file; "grid" lists
# each playable file with the knob values it was captured at.
NAM = {"entries": {}, "default": {}, "grid": {}}


def set_nam_catalog(reply):
    NAM["entries"] = {e["path"]: e for e in reply["entries"]}
    NAM["default"] = {t: f for t, f in reply["default"].items() if f}
    NAM["grid"] = {}
    for e in reply["entries"]:
        if e.get("knobs") and e["pedal"]:
            NAM["grid"].setdefault(e["pedal"], []).append((e["knobs"], e["path"]))


OTHER_KNOB_WEIGHT = 0.1


def nearest_capture(grid, values, key=None, hold=None):
    """The RAT's knobs: which capture plays. key = the knob being turned. The
    capture with the smallest (turned knob's miss)^2 + 0.1 x (other knob's
    move)^2 wins: the turned knob goes where it's pointed, unless that would
    swing the other knob far (a 1-step miss is worth a ~3-step swing). The
    other knob's move is counted from `hold`, where it was when the turn
    started, so turning back brings it back. Ties: the other knob nearest to
    where it is now, then the lower. Without key (a preset loaded, a pasted
    pedal): the nearest pair, both knobs weighed alike. Same rule in
    web/static/knobs.js. Returns (knobs, path)."""
    keys = list(grid[0][0])
    if key not in keys:
        return min(grid, key=lambda g: sum((g[0][k] - values[k]) ** 2 for k in keys))
    others = [k for k in keys if k != key]
    want = {k: values[k] if hold is None else hold for k in others}
    return min(grid, key=lambda g: ((g[0][key] - values[key]) ** 2
                                    + OTHER_KNOB_WEIGHT * sum((g[0][k] - want[k]) ** 2 for k in others),
                                    sum(abs(g[0][k] - values[k]) for k in others),
                                    [g[0][k] for k in others]))


def find_ir(sel, catalog):
    """Path of the IR (relative to irs/) matching the choice sel exactly, or None."""
    for e in catalog:
        if all(e[k] == sel.get(k) for k in SEL_KEYS):
            return e["path"]
    return None


class Pedal:
    """One pedal's settings. info = its library entry from the engine
    (name, kind, origin, params with default/min/max/unit/label, ...)."""

    def __init__(self, type_name, info, values=None, bypass=False):
        self.type, self.info = type_name, info
        self.values = {k: p["default"] for k, p in info["params"].items()}
        for k, v in (values or {}).items():
            if k in self.values:
                self.set(k, v)
        self.bypass = bool(bypass)
        self.sel = None              # God's Cab: the IR choice and its file
        self.ir_file = None
        self.nam_file = None         # capture pedal: its .nam file, relative to nam/
        self.lite = False            # capture pedal: run the file's Lite network (the Lite/Full switch)
        self.kept = {}               # a capture whose files are missing: its "nam"/"lite", kept for saving

    @property
    def params(self):
        return self.info["params"]

    def set(self, key, value):
        p = self.params[key]
        self.values[key] = max(p["min"], min(p["max"], float(value)))

    @property
    def is_cab(self):
        return self.type == "IRCab"

    @property
    def missing(self):
        """Files this pedal needs and doesn't have: "ir" (God's Cab, irs/ empty),
        "nam" (a built-in capture with no file in nam/), else None. The pedal
        stays on the board as a "files missing" card and the sound passes it."""
        if self.is_cab and self.ir_file is None:
            return "ir"
        if self.info.get("missing"):
            return "nam"
        return None

    @property
    def is_nam(self):
        return self.type in NAM["default"]

    @property
    def has_lite(self):
        """The capture file holds a Lite network too (an A2 SlimmableContainer)."""
        e = NAM["entries"].get(self.nam_file)
        return bool(self.is_nam and e and e.get("lite"))

    @property
    def runs_lite(self):
        """What the engine plays: Lite when switched to Lite and the file has one."""
        return self.lite and self.has_lite

    @property
    def grid(self):
        """Stepped capture pedal (RAT): [(knobs, path)], else None."""
        return NAM["grid"].get(self.type)

    def select_nam(self, path):
        """Capture pedal: choose its .nam file. False if it isn't one of this
        pedal's. A stepped pedal's knobs move to the file's values."""
        e = NAM["entries"].get(path)
        if not self.is_nam or not e or e["pedal"] != self.type:
            return False
        self.nam_file = path
        for k, v in (e.get("knobs") or {}).items():
            self.values[k] = float(v)
        return True

    def turn(self, key, value, hold=None):
        """Set a knob. On a stepped pedal, Distortion / Filter snap to the
        nearest capture (nearest_capture) and may move each other. Returns
        True when the capture file changed."""
        self.set(key, value)
        g = self.grid
        if not g or key not in g[0][0]:
            return False
        _, path = nearest_capture(g, self.values, key, hold)
        before = self.nam_file
        self.select_nam(path)
        return path != before

    def snap(self):
        """Stepped pedal: knobs onto the nearest capture (after loading values)."""
        if self.grid:
            self.select_nam(nearest_capture(self.grid, self.values)[1])

    def select(self, sel, catalog):
        """God's Cab: choose an IR. False if no file matches."""
        path = find_ir(sel, catalog)
        if path is None:
            return False
        self.sel = {k: sel[k] for k in SEL_KEYS}
        self.ir_file = path
        return True


class Board:
    def __init__(self, lib, catalog):
        self.lib = lib            # type -> library entry (from the engine)
        self.catalog = catalog    # the IR files (from the engine)
        self.fx = {}              # pedal id -> Pedal
        self.pos = {}             # pedal id, "in" or "out" -> [x, y] on the board
        self.cables = {}          # source ("in" or pedal id) -> destination (pedal id or "out")
        self.next_id = 1

    def new_pedal(self, type_name, values=None, bypass=False, sel=None, nam=None, lite=False):
        """A pedal with its defaults (then values); the cab gets its IR (sel,
        or the default when sel isn't in the pack), a capture pedal its .nam
        file (nam, or its default) and Lite or Full (lite). KeyError: unknown type."""
        p = Pedal(type_name, self.lib[type_name], values, bypass)
        p.lite = bool(lite) and p.is_nam
        if p.is_cab and not (sel and p.select(dict(DEFAULT_SEL, **sel), self.catalog)):
            if not p.select(DEFAULT_SEL, self.catalog):
                # irs/ is empty (a new install without the God's Cab pack): keep
                # the choice for when the files arrive (p.missing; the sound passes)
                p.sel = dict(DEFAULT_SEL, **(sel or {}))
        if p.is_nam and not (nam and p.select_nam(nam)):
            if p.grid and values:             # stepped (RAT): the knobs say which capture
                p.snap()
            else:
                p.select_nam(NAM["default"][type_name])
        return p

    # ------------------------------------------------------------ structure
    def new_id(self):
        i = f"p{self.next_id}"
        self.next_id += 1
        return i

    def free_spot(self):
        """First place on a grid where a new card doesn't cover another one."""
        taken = [xy for k, xy in self.pos.items()]
        for y in range(40, BOARD_H - CARD_H, CARD_H + 30):
            for x in range(180, SPOT_W - CARD_W - 160, CARD_W + 40):
                if all(abs(x - tx) > CARD_W + 10 or abs(y - ty) > CARD_H + 10 for tx, ty in taken):
                    return [x, y]
        return [200 + 20 * (len(self.fx) % 10), 60 + 20 * (len(self.fx) % 10)]

    def add(self, pid, fx, xy=None):
        self.fx[pid] = fx
        self.pos[pid] = list(xy) if xy else self.free_spot()

    def remove(self, pid):
        """Remove a pedal and unplug its cables (its neighbours stay unplugged)."""
        self.fx.pop(pid, None)
        self.pos.pop(pid, None)
        self.cables = {s: d for s, d in self.cables.items() if s != pid and d != pid}

    def connect(self, src, dst):
        """Plug a cable from src's output to dst's input. A busy jack gives up
        its old cable. Returns False if the cable isn't allowed."""
        if src == dst or (src != "in" and src not in self.fx) or (dst != "out" and dst not in self.fx):
            return False
        self.cables = {s: d for s, d in self.cables.items() if d != dst}   # dst input: one cable
        self.cables[src] = dst                                             # src output: one cable
        return True

    def disconnect(self, src):
        self.cables.pop(src, None)

    def move(self, key, x, y):
        if key in self.pos:
            self.pos[key] = [max(0, min(BOARD_W - 40, float(x))), max(0, min(BOARD_MAX_H - 40, float(y)))]

    def path(self):
        """Follow the cables from the guitar. Returns (pedal ids in order,
        complete) where complete means the path reaches the output."""
        ids, seen, cur = [], set(), self.cables.get("in")
        while cur is not None and cur != "out" and cur not in seen:
            seen.add(cur)
            ids.append(cur)
            cur = self.cables.get(cur)
        return ids, cur == "out"

    # ----------------------------------------------------------- persistence
    def to_dict(self):
        pedals = []
        for pid, fx in self.fx.items():
            p = {"id": pid, "type": fx.type, "xy": self.pos[pid], "bypass": fx.bypass, "values": fx.values}
            if fx.is_cab:
                p["ir"] = fx.sel
            if fx.is_nam:
                p["nam"] = fx.nam_file
                if fx.lite:                   # absent = Full (presets from before the switch)
                    p["lite"] = True
            elif fx.missing == "nam":
                p.update(fx.kept)
            pedals.append(p)
        return {"version": 1, "nodes": {"in": self.pos["in"], "out": self.pos["out"]},
                "pedals": pedals, "cables": [[s, d] for s, d in self.cables.items()]}

    def save(self, preset=None):
        """Write board.json (atomically: a crash mid-write can't corrupt it),
        with the id of the preset it was loaded from, if any."""
        d = self.to_dict()
        d["preset"] = preset
        tmp = BOARD_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1))
        os.replace(tmp, BOARD_FILE)

    @classmethod
    def from_dict(cls, d, lib, catalog):
        """Build a board from a saved dict (board.json or a preset), forgiving
        old or hand-edited files: unknown effects and knobs are skipped,
        values clamped to their range, a missing IR falls back to the default,
        a missing capture file to the pedal's default with the pedal bypassed;
        with no IR files at all, or no file for a capture, the pedal stays as it
        was saved and shows "files missing" (no warning: the card says it),
        cables to pedals that aren't there are dropped. Returns (board, warnings)."""
        b, warn = cls(lib, catalog), []

        def xy(v, default):
            try:
                x, y = float(v[0]), float(v[1])
                return [max(0.0, min(BOARD_W - 40, x)), max(0.0, min(BOARD_MAX_H - 40, y))]
            except (TypeError, ValueError, IndexError):
                return list(default)

        nodes = d.get("nodes") or {}
        b.pos["in"], b.pos["out"] = xy(nodes.get("in"), [30, 250]), xy(nodes.get("out"), [1270, 250])
        for p in d.get("pedals") or []:
            pid, t = str(p.get("id", "")), p.get("type")
            if t not in lib:
                warn.append(f"USER pedal {t[5:]!r} was deleted: skipped" if str(t).startswith("User:")
                            else f"unknown effect {t!r} skipped")
                continue
            if not pid or pid in b.fx or pid in ("in", "out"):
                pid = b.new_id_free()
            info = lib[t]
            values = {}
            for k, v in (p.get("values") or {}).items():
                if k not in info["params"]:
                    warn.append(f"{info['name']}: unknown knob {k!r} skipped")
                    continue
                try:
                    v = float(v)
                except (TypeError, ValueError):
                    warn.append(f"{info['name']}: {k} = {v!r} is not a number, default used")
                    continue
                lo, hi = info["params"][k]["min"], info["params"][k]["max"]
                if not lo <= v <= hi:
                    warn.append(f"{info['name']}: {k} {v:g} outside {lo:g}..{hi:g}, clamped")
                values[k] = v
            sel, nam = p.get("ir"), p.get("nam")
            fx = b.new_pedal(t, values, p.get("bypass"), sel, nam if isinstance(nam, str) else None,
                             p.get("lite") is True)
            if fx.missing == "nam":
                fx.kept = {"nam": nam} if isinstance(nam, str) else {}
                if p.get("lite") is True:
                    fx.kept["lite"] = True
            if fx.is_cab and fx.ir_file is not None and sel and any(fx.sel.get(k) != sel.get(k) for k in fx.sel):
                warn.append(f"God's Cab: IR {sel} not found, default IR used")
            if fx.is_nam and nam and fx.nam_file != nam and not fx.grid:
                if t.startswith("User:"):     # a deleted setting: the default plays (2026-12-05)
                    warn.append(f"{info['name']}: setting {nam.rsplit('/', 1)[-1]!r} was deleted, the default setting is used")
                else:
                    fx.bypass = True
                    warn.append(f"{info['name']}: capture nam/{nam} not found, pedal bypassed")
            b.add(pid, fx, xy(p.get("xy"), b.free_spot()))
        for c in d.get("cables") or []:
            try:
                s, dst = c
            except (TypeError, ValueError):
                continue
            if not b.connect(s, dst):
                warn.append(f"cable {s} -> {dst} dropped (pedal missing)")
        nums = [int(k[1:]) for k in b.fx if k[1:].isdigit()]
        b.next_id = max(nums, default=0) + 1
        return b, warn

    def new_id_free(self):
        """A pedal id not used yet (while building from a file)."""
        while True:
            i = self.new_id()
            if i not in self.fx:
                return i

    @classmethod
    def load(cls, lib, catalog):
        """board.json if it is there and readable, else the default board.
        Returns (board, the preset id it came from or None)."""
        try:
            d = json.loads(BOARD_FILE.read_text())
            b, warn = cls.from_dict(d, lib, catalog)
            for w in warn:
                print(f"board.json: {w}", flush=True)
            print(f"Board loaded from {BOARD_FILE.name}: {len(b.fx)} pedals", flush=True)
            return b, d.get("preset")
        except FileNotFoundError:
            pass
        except Exception as e:                         # broken file: keep it, start fresh
            print(f"board.json unreadable ({e!r}); using the default board", flush=True)
        return cls.default(lib, catalog), None

    @classmethod
    def empty(cls, lib, catalog):
        """Just the Guitar and the Output (a new preset starts from this)."""
        b = cls(lib, catalog)
        b.pos["in"], b.pos["out"] = [30, 256], [905, 256]
        return b

    @classmethod
    def default(cls, lib, catalog):
        """Guitar -> Boost (bypassed) -> Overdrive -> God's Cab -> Output."""
        b = cls(lib, catalog)
        y = 220
        b.pos["in"], b.pos["out"] = [30, y + 36], [905, y + 36]   # (the end nodes are 116 x 78)
        prev = "in"
        for i, (t, byp) in enumerate([("Boost", True), ("Overdrive", False), ("IRCab", False)]):
            pid = b.new_id()
            b.add(pid, b.new_pedal(t, bypass=byp), [230 + i * 225, y])
            b.connect(prev, pid)
            prev = pid
        b.connect(prev, "out")
        return b
