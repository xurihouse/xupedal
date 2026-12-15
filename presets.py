# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""Presets: whole boards saved by name, one JSON file each in presets/.

A preset holds what the board holds: pedals (type, position, knob values,
bypass, the cab's IR choice) and cables, plus a name, notes and an icon
(one of ICONS, drawn by web/static/icons.js; "" = none):

    {"version": 1, "name": "Crunch lab", "notes": "...", "icon": "bolt",
     "created": 1764288000, "updated": 1764290000, "board": {...board.json...}}

Files are written atomically (a .tmp file, then renamed), so a crash can't
leave half a preset. They are read once at startup and kept in memory. The
folder is in git (the shipped presets come with the code); the app never runs
git. Nothing here touches the audio: webapp.py builds the board from a preset
outside the callback.
"""
import json
import os
import re
import time
from pathlib import Path

from paths import DATA

DIR = DATA / "presets"
NAME_MAX = 60
IMPORT_MAX = 2 * 1024 * 1024         # bytes
ORDER_FILE = DIR / "order.txt"       # the list order (not a preset: not *.json)
STAGE_FILE = DIR / "stage.txt"       # the presets on the Stage screen, in their Stage order
# the preset icons (the drawings are in web/static/icons.js, same names)
ICONS = ("bolt", "flame", "sparkles", "wave", "drop", "echo", "mountain", "moon", "sun", "star",
         "heart", "skull", "cloud", "snowflake", "leaf", "rocket", "crown", "eye", "spiral", "diamond",
         "wind", "rain", "bomb", "note", "feather")


def clean_icon(icon):
    return icon if icon in ICONS else ""


def clean_icon_color(color):
    """An icon colour: "#RRGGBB", or "" = the text colour."""
    return color.upper() if isinstance(color, str) and re.fullmatch(r"#[0-9A-Fa-f]{6}", color) else ""


def slug(name):
    """File name part from a preset name: a-z, 0-9 and - only."""
    s = re.sub(r"[^a-z0-9]+", "-", str(name).lower()).strip("-")
    return s[:40] or "preset"


def clean_name(name):
    name = re.sub(r"\s+", " ", str(name or "")).strip()
    return name[:NAME_MAX]


class Presets:
    def __init__(self):
        self.items = {}               # id (= file stem) -> preset dict
        self.load_all()

    # ---------------------------------------------------------------- files
    def load_all(self):
        DIR.mkdir(exist_ok=True)
        for f in sorted(DIR.glob("*.json")):
            try:
                d = json.loads(f.read_text())
                if not isinstance(d.get("board"), dict):
                    raise ValueError("no board in it")
                d["name"] = clean_name(d.get("name")) or f.stem
                d.setdefault("notes", "")
                d["icon"] = clean_icon(d.get("icon", ""))
                d.setdefault("created", f.stat().st_mtime)
                d.setdefault("updated", d["created"])
                self.items[f.stem] = d
            except Exception as e:
                print(f"presets/{f.name} skipped: {e}", flush=True)
        print(f"Presets: {len(self.items)} loaded from presets/", flush=True)

    def write(self, pid):
        tmp = DIR / f".{pid}.tmp"
        tmp.write_text(json.dumps(self.items[pid], indent=1))
        os.replace(tmp, DIR / f"{pid}.json")

    # ---------------------------------------------------------------- order
    def order(self):
        """Ids in the order of the list and the prev/next arrows: the user's order
        from presets/order.txt (one id per line, set by dragging in the Presets
        tab), then any preset not in it, oldest first (new ones go last)."""
        rest = sorted(self.items, key=lambda k: (self.items[k]["created"], k))
        try:
            saved = [i for i in ORDER_FILE.read_text().split() if i in self.items]
        except OSError:
            saved = []
        saved = list(dict.fromkeys(saved))           # no duplicates
        return saved + [i for i in rest if i not in saved]

    def set_order(self, ids):
        """A new order from the page: known ids in that order; anything left
        out keeps its place after them."""
        ids = [i for i in dict.fromkeys(ids) if isinstance(i, str) and i in self.items]
        ids += [i for i in self.order() if i not in ids]
        tmp = DIR / ".order.tmp"
        tmp.write_text("\n".join(ids) + "\n")
        os.replace(tmp, ORDER_FILE)

    # ---------------------------------------------------------------- stage
    def stage(self):
        """Ids on the Stage screen, in the Stage order (presets/stage.txt, one id
        per line). No file yet: every preset, in the list order (how Stage
        worked before), written down the first time it is changed."""
        try:
            ids = [i for i in STAGE_FILE.read_text().split() if i in self.items]
        except OSError:
            return self.order()
        return list(dict.fromkeys(ids))

    def write_stage(self, ids):
        tmp = DIR / ".stage.tmp"
        tmp.write_text("".join(i + "\n" for i in ids))
        os.replace(tmp, STAGE_FILE)

    def set_on_stage(self, pid, on):
        """Add a preset to the Stage (at the end) or take it off."""
        ids = [i for i in self.stage() if i != pid]
        if on:
            ids.append(pid)
        self.write_stage(ids)

    def set_stage_order(self, ids):
        """A new Stage order (tiles dragged on Stage): only presets already on it."""
        cur = self.stage()
        ids = [i for i in dict.fromkeys(ids) if i in cur]
        self.write_stage(ids + [i for i in cur if i not in ids])

    def listing(self):
        out, stage = [], {pid: n for n, pid in enumerate(self.stage(), 1)}
        for n, pid in enumerate(self.order(), 1):
            d = self.items[pid]
            b = d["board"]
            # pedal names along the cables, for the list (no effect objects needed)
            names = {p.get("id"): p.get("type") for p in b.get("pedals") or []}
            byp = {p.get("id"): bool(p.get("bypass")) for p in b.get("pedals") or []}
            cables = {s: t for s, t in (b.get("cables") or []) if isinstance(s, str)}
            chain, cur, seen = [], cables.get("in"), set()
            while cur in names and cur not in seen:
                seen.add(cur)
                chain.append([names[cur], byp[cur]])
                cur = cables.get(cur)
            out.append({"id": pid, "n": n, "name": d["name"], "notes": d.get("notes", ""), "icon": d.get("icon", ""),
                        "icon_color": d.get("icon_color", ""), "updated": d["updated"], "chain": chain, "complete": cur == "out",
                        "pedals": len(names), "stage": stage.get(pid)})
        return out

    # ---------------------------------------------------------------- edits
    def unique_name(self, name, skip=None):
        names = {d["name"].lower() for k, d in self.items.items() if k != skip}
        base, n = name, 2
        while name.lower() in names:
            name, n = f"{base} ({n})", n + 1
        return name

    def new_id(self, name):
        base, pid, n = slug(name), slug(name), 2
        while pid in self.items or (DIR / f"{pid}.json").exists():
            pid, n = f"{base}-{n}", n + 1
        return pid

    def create(self, name, board_dict, notes=""):
        name = self.unique_name(clean_name(name) or "Untitled")
        pid, now = self.new_id(name), time.time()
        self.items[pid] = {"version": 1, "name": name, "notes": str(notes)[:4000],
                           "created": now, "updated": now, "board": board_dict}
        self.write(pid)
        return pid

    def save_board(self, pid, board_dict):
        self.items[pid]["board"] = board_dict
        self.items[pid]["updated"] = time.time()
        self.write(pid)

    def save_pedal(self, pid, pedal):
        """Stage's per-pedal Save: write one pedal (knobs, on/off, IR, capture)
        into the preset, leaving the rest of it as it was saved. False if the
        preset has no pedal with that id and type (an added pedal: save the
        whole preset instead)."""
        for i, q in enumerate(self.items[pid]["board"].get("pedals") or []):
            if q.get("id") == pedal["id"] and q.get("type") == pedal["type"]:
                self.items[pid]["board"]["pedals"][i] = dict(pedal, xy=q.get("xy", pedal.get("xy")))
                self.items[pid]["updated"] = time.time()
                self.write(pid)
                return True
        return False

    def rename(self, pid, name):
        name = clean_name(name)
        if not name:
            return False
        self.items[pid]["name"] = self.unique_name(name, skip=pid)
        self.items[pid]["updated"] = time.time()
        self.write(pid)
        return True

    def set_icon_color(self, pid, color):
        self.items[pid]["icon_color"] = clean_icon_color(color)
        self.write(pid)

    def set_icon(self, pid, icon):
        self.items[pid]["icon"] = clean_icon(icon)
        self.write(pid)

    def set_notes(self, pid, notes):
        self.items[pid]["notes"] = str(notes)[:4000]
        self.write(pid)

    def duplicate(self, pid):
        d = self.items[pid]
        pid2 = self.create(d["name"] + " copy", json.loads(json.dumps(d["board"])), d.get("notes", ""))
        if d.get("icon"):
            self.set_icon(pid2, d["icon"])
        if d.get("icon_color"):
            self.set_icon_color(pid2, d["icon_color"])
        return pid2

    def delete(self, pid):
        on_stage = self.stage()
        self.items.pop(pid)
        (DIR / f"{pid}.json").unlink(missing_ok=True)
        if STAGE_FILE.exists():
            self.write_stage([i for i in on_stage if i != pid])

    # ------------------------------------------------------- import / export
    def export_one(self, pid):
        d = dict(self.items[pid])
        d["xupedal_preset"] = 1
        return d

    def export_all(self):
        return {"xupedal_presets": 1, "exported": time.time(),
                "presets": [self.export_one(pid) for pid in self.order()]}

    def import_data(self, data):
        """One preset or an "export all" bundle. Returns (names added, problems).
        Boards are checked again when loaded (unknown effects etc.)."""
        items = data.get("presets") if isinstance(data, dict) and "presets" in data else [data]
        added, problems = [], []
        for i, d in enumerate(items if isinstance(items, list) else [], 1):
            if not isinstance(d, dict) or not isinstance(d.get("board"), dict) \
                    or not isinstance(d["board"].get("pedals", []), list):
                problems.append(f"item {i}: not a Xupedal preset")
                continue
            pid = self.create(d.get("name") or f"Imported {i}", d["board"], d.get("notes", ""))
            if clean_icon(d.get("icon", "")):
                self.set_icon(pid, d["icon"])
            if clean_icon_color(d.get("icon_color", "")):
                self.set_icon_color(pid, d["icon_color"])
            added.append(self.items[pid]["name"])
        if not items:
            problems.append("no presets in the file")
        return added, problems


def same_board(a, b):
    """Does the board differ from the preset in its sound or wiring? Compares
    pedals, knobs, on/off, IR, capture and cables, with knob values rounded
    (so 0.1 + 0.2 vs 0.3 doesn't count as edited). Positions don't count:
    moving a pedal or Tidy up is saved into the preset by itself
    (2026-12-04)."""
    def norm(d):
        pedals = sorted(
            (p.get("id"), p.get("type"), bool(p.get("bypass")),
             tuple(sorted((k, round(float(v), 4)) for k, v in (p.get("values") or {}).items())),
             json.dumps(p.get("ir"), sort_keys=True), p.get("nam"), p.get("lite") is True)
            for p in d.get("pedals") or [])
        cables = tuple(sorted(tuple(c) for c in d.get("cables") or []))
        return pedals, cables
    try:
        return norm(a) == norm(b)
    except (TypeError, ValueError):
        return False


def knob_label(key, param):
    """A knob's name as the page shows it: its "label", else from the key
    ("drive_db" -> "Drive"), like label() in web/static/pedal.js."""
    if isinstance(param, dict) and param.get("label"):
        return param["label"]
    unit = (param or {}).get("unit", "") if isinstance(param, dict) else ""
    parts = key.split("_")
    if len(parts) > 1 and parts[-1].lower() == unit.lower():
        parts.pop()
    s = " ".join(parts)
    return s[:1].upper() + s[1:]


def board_changes(cur, saved, lib):
    """What differs from the saved preset, pedal by pedal, for the unsaved-
    changes dialog: [{"pedal": name, "what": "Drive, Tone"}, ...]."""
    def name(p):
        e = lib.get(p.get("type"), {})
        if not e and str(p.get("type", "")).startswith("User:"):
            return "Deleted USER pedal"
        return e.get("short_name") or e.get("name") or p.get("type", "?")
    try:
        a = {p["id"]: p for p in cur.get("pedals") or []}
        b = {p["id"]: p for p in saved.get("pedals") or []}
        out = []
        for pid, p in a.items():
            q = b.get(pid)
            if q is None or q.get("type") != p.get("type"):
                out.append({"id": pid, "pedal": name(p), "what": "added"})
                continue
            what = []
            params = lib.get(p.get("type"), {}).get("params") or {}
            pv, qv = p.get("values") or {}, q.get("values") or {}
            for k in list(params) + [k for k in pv if k not in params]:
                if k in pv and round(float(pv[k]), 4) != round(float(qv.get(k, pv[k])), 4):
                    what.append(knob_label(k, params.get(k)))
            if bool(p.get("bypass")) != bool(q.get("bypass")):
                what.append("switched " + ("off" if p.get("bypass") else "on"))
            if json.dumps(p.get("ir"), sort_keys=True) != json.dumps(q.get("ir"), sort_keys=True):
                what.append("impulse response")
            if p.get("nam") != q.get("nam"):
                what.append("capture setting")
            if (p.get("lite") is True) != (q.get("lite") is True):
                what.append("Lite" if p.get("lite") is True else "Full")
            if what:
                out.append({"id": pid, "pedal": name(p), "what": ", ".join(what)})
        for pid, q in b.items():
            if pid not in a or a[pid].get("type") != q.get("type"):
                out.append({"pedal": name(q), "what": "removed"})
        ca = {tuple(c) for c in cur.get("cables") or []}
        cb = {tuple(c) for c in saved.get("cables") or []}
        if ca != cb:
            ends = []
            for s, d in sorted(ca ^ cb):
                for k in (s, d):
                    n = {"in": "Guitar", "out": "Output"}.get(k) or name(a.get(k) or b.get(k) or {"type": k})
                    if n not in ends:
                        ends.append(n)
            out.append({"pedal": "Cables", "what": "re-plugged around " + ", ".join(ends)})
        return out
    except (TypeError, ValueError, KeyError):
        return []
