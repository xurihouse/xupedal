# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""USER pedals: capture pedals the user creates in the app from uploaded .nam files.

Each one is a folder nam/user/<slug>/ with a pedal.json and its .nam files:

    {"version": 1, "name": "Klon mid", "short_name": "Klon", "kind": "overdrive",
     "description": "...", "source": "TONE3000 · someone", "learn": "...",
     "created": 1764950000, "updated": 1764950000,
     "settings": [{"file": "Klon mid.nam", "name": "Mid gain", "us": 151.2}, ...],
     "default": "Klon mid.nam",
     "knob": {"show": true, "name": "Drive",
              "positions": [{"file": "Klon low.nam", "label": "Low"}, ...]}}

"knob" (optional, 2026-12-06): a setting knob on the Board card and in
the pedal view, with one discrete position per chosen setting (2-6, in the
chosen order, each with a short label written around it). It is only another
way to pick the setting a preset plays: no value of its own.

Its effect type is "User:<slug>" (the slug never changes, so presets keep
working after a rename), its origin "user" (the USER tag), its knobs Input and
Level. The engine reads these folders (cpp/src/effects/nam.cpp) and is told to
read them again after every change here (the "nam_rescan" request).

Licence safety: nam/ is
git-ignored, so nothing here ever reaches git, pedal.json included; the app has
no way to download or export a user pedal's files; deleting a pedal or a
setting deletes its files.

An upload is checked before it can become a setting: xupedal-namcheck loads it
in its own process (a broken file can't crash the audio engine) and must say
48 kHz, finite output and at most USER_CPU_CAP_US per 64-sample block.
Uploads wait in nam/user/.incoming/ until a pedal or setting is created from
them (or are deleted after an hour).
"""
import json
import os
import re
import secrets
import shutil
import subprocess
import time
from pathlib import Path
from engine_shm import cpp_tool, THE_PI, WINDOWS
from paths import DATA

ROOT = Path(__file__).resolve().parent
USER_DIR = DATA / "nam" / "user"
INCOMING = USER_DIR / ".incoming"
CHECKER = cpp_tool("xupedal-namcheck")

UPLOAD_MAX = 20 * 1024 * 1024      # bytes (the TONE3000 captures are 0.3-2 MB)
USER_CPU_CAP_US = 400.0            # per 64-sample block (2026-12-05): ~30 % of the 1333 us budget;
                                   # a TS9 capture takes ~150 us
BUDGET_US = 64 / 48000 * 1e6       # 1333 us: one block at 48 kHz
UPLOAD_TTL = 3600                  # s: an upload not used by then is deleted
PREFIX = "User:"
KINDS = ("boost", "overdrive", "distortion", "fuzz", "modulation", "delay", "reverb",
         "filter", "pitch", "dynamics", "amp")
NAME_MAX, SHORT_MAX, SETTING_MAX = 40, 14, 40
DESC_MAX, SOURCE_MAX, LEARN_MAX = 400, 80, 120
KNOB_NAME_MAX, KNOB_LABEL_MAX = 12, 10  # the knob's name; a label around it
KNOB_MIN, KNOB_MAX = 2, 6                # positions on a shown knob
DEFAULT_LEARN = "how a neural network (WaveNet) imitates a real pedal"

uploads = {}                       # token -> {"path", "file" (the name it came with), "check", "t"}


class UserPedalError(Exception):
    """Something the page should show as it is ("A pedal needs a name.")."""


# ---------------------------------------------------------------- helpers
def clean(text, n):
    return re.sub(r"\s+", " ", str(text or "")).strip()[:n]


def slug_of(type_name):
    """'User:klon-mid' -> 'klon-mid', or None for any other type."""
    if not isinstance(type_name, str) or not type_name.startswith(PREFIX):
        return None
    s = type_name[len(PREFIX):]
    return s if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", s) and (USER_DIR / s / "pedal.json").is_file() else None


def is_user(type_name):
    return isinstance(type_name, str) and type_name.startswith(PREFIX)


def new_slug(name):
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32] or "pedal"
    s, n = base, 2
    while (USER_DIR / s).exists():
        s, n = f"{base}-{n}", n + 1
    return s


def file_name(original, folder):
    """A safe, unused .nam file name in folder, close to the uploaded one."""
    stem = re.sub(r"[^A-Za-z0-9 ._()+-]+", "", Path(str(original or "")).stem).strip(" .")[:60] or "capture"
    name, n = f"{stem}.nam", 2
    while (folder / name).exists():
        name, n = f"{stem} ({n}).nam", n + 1
    return name


def read(slug):
    return json.loads((USER_DIR / slug / "pedal.json").read_text())


def write(slug, d):
    d["updated"] = time.time()
    folder = USER_DIR / slug
    tmp = folder / ".pedal.json.tmp"
    tmp.write_text(json.dumps(d, indent=1, ensure_ascii=False))
    os.replace(tmp, folder / "pedal.json")


def rel(slug, file):
    """A setting's path as the engine and the page name it: relative to nam/."""
    return f"user/{slug}/{file}"


def file_of(slug, path):
    """'user/<slug>/x.nam' -> 'x.nam' if it is one of the pedal's settings."""
    d = read(slug)
    for s in d["settings"]:
        if rel(slug, s["file"]) == path:
            return s["file"]
    raise UserPedalError("That setting doesn't exist any more.")


def fields(msg, old=None):
    """The pedal's texts and type from a page message, checked."""
    old = old or {}
    name = clean(msg.get("name", old.get("name")), NAME_MAX)
    if not name:
        raise UserPedalError("A pedal needs a name.")
    kind = msg.get("kind", old.get("kind"))
    if kind not in KINDS:
        raise UserPedalError("Choose the pedal's type (its colour).")
    return {"name": name, "short_name": clean(msg.get("short_name", old.get("short_name")), SHORT_MAX),
            "kind": kind, "description": clean(msg.get("description", old.get("description")), DESC_MAX),
            "source": clean(msg.get("source", old.get("source")), SOURCE_MAX),
            "learn": clean(msg.get("learn", old.get("learn")), LEARN_MAX) or DEFAULT_LEARN}


def info(slug):
    """What the page needs to edit the pedal (added to its library entry)."""
    d = read(slug)
    k = d.get("knob") or {}
    files = {s["file"] for s in d["settings"]}
    pos = [{"file": rel(slug, q["file"]), "label": q["label"]} for q in k.get("positions", []) if q.get("file") in files]
    return {"slug": slug, "short_name": d.get("short_name", ""), "learn": d.get("learn", ""),
            "default": rel(slug, d["default"]),
            "settings": [{"file": rel(slug, s["file"]), "name": s["name"], "us": s.get("us")} for s in d["settings"]],
            "knob": {"show": bool(k.get("show")) and len(pos) >= KNOB_MIN, "name": k.get("name") or "Setting",
                     "positions": pos}}


# ----------------------------------------------------------------- uploads
def start():
    """At startup: the folders exist, half-finished uploads are gone."""
    USER_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(INCOMING, ignore_errors=True)
    INCOMING.mkdir()


def new_upload_path():
    forget_old()
    INCOMING.mkdir(parents=True, exist_ok=True)
    token = secrets.token_hex(8)
    return token, INCOMING / f"{token}.nam"


def forget_old():
    now = time.time()
    for t, u in list(uploads.items()):
        if now - u["t"] > UPLOAD_TTL:
            Path(u["path"]).unlink(missing_ok=True)
            uploads.pop(t, None)


def check(token, path, original):
    """Run xupedal-namcheck on an upload. Returns (check dict, why): why is
    None when the file may be used; then the upload is kept under token."""
    try:
        r = subprocess.run([str(CHECKER), str(path)], capture_output=True, text=True, timeout=60)
        c = json.loads(r.stdout.strip().splitlines()[-1])
    except subprocess.TimeoutExpired:
        return {}, f"checking the file took over a minute: far too heavy for {THE_PI}"
    except (OSError, ValueError, IndexError):
        return {}, "the file couldn't be checked (the checker crashed on it): probably not a NAM file"
    if not c.get("ok"):
        return c, str(c.get("why", "not usable")).replace(str(path), Path(original).name)
    c["cost_pct"] = round(c["us_mean"] / BUDGET_US * 100, 1)
    # the cap is the Pi's (its CPU); the desktop refuses only what can't keep up at all
    cap = BUDGET_US if WINDOWS else USER_CPU_CAP_US
    if c["us_mean"] > cap:
        return c, (f"too heavy for {THE_PI}: {c['us_mean']:.0f} µs per block ({c['cost_pct']:.0f} % of the audio budget); "
                   f"the limit is {cap:.0f} µs ({cap / BUDGET_US * 100:.0f} %). "
                   "A TS9 capture takes about 150 µs.")
    uploads[token] = {"path": str(path), "file": original, "check": c, "t": time.time()}
    return c, None


def take_upload(token):
    u = uploads.pop(str(token or ""), None)
    if not u or not Path(u["path"]).is_file():
        raise UserPedalError(f"The uploaded file is gone (over an hour old, or {THE_PI} restarted): choose it again.")
    return u


# ----------------------------------------------------------------- changes
def create(msg):
    """New pedal from an upload: its first setting, also its default. Returns the type."""
    f = fields(msg)
    u = take_upload(msg.get("token"))
    slug = new_slug(f["name"])
    folder = USER_DIR / slug
    folder.mkdir(parents=True)
    file = file_name(u["file"], folder)
    os.replace(u["path"], folder / file)
    setting = clean(msg.get("setting"), SETTING_MAX) or u["check"].get("name") or Path(file).stem
    d = {"version": 1, **f, "created": time.time(),
         "settings": [{"file": file, "name": clean(setting, SETTING_MAX), "us": u["check"].get("us_mean")}],
         "default": file}
    write(slug, d)
    return PREFIX + slug


def update(slug, msg):
    d = read(slug)
    d.update(fields(msg, d))
    write(slug, d)


def add_setting(slug, msg):
    u = take_upload(msg.get("token"))
    d = read(slug)
    folder = USER_DIR / slug
    file = file_name(u["file"], folder)
    os.replace(u["path"], folder / file)
    name = clean(msg.get("name"), SETTING_MAX) or u["check"].get("name") or Path(file).stem
    d["settings"].append({"file": file, "name": name, "us": u["check"].get("us_mean")})
    if msg.get("default"):
        d["default"] = file
    write(slug, d)
    return rel(slug, file)


def rename_setting(slug, path, name):
    name = clean(name, SETTING_MAX)
    if not name:
        raise UserPedalError("A setting needs a name.")
    file, d = file_of(slug, path), read(slug)
    for s in d["settings"]:
        if s["file"] == file:
            s["name"] = name
    write(slug, d)


def set_default(slug, path):
    file, d = file_of(slug, path), read(slug)
    d["default"] = file
    write(slug, d)


def set_knob(slug, msg):
    """The setting knob: shown or not, its name, and its positions (settings
    in order, each with a label up to KNOB_LABEL_MAX letters; an empty label
    is the setting's name cut short). Kept when hidden, for next time."""
    d = read(slug)
    names = {s["file"]: s["name"] for s in d["settings"]}
    pos, seen = [], set()
    for q in msg.get("positions") or []:
        if not isinstance(q, dict):
            continue
        file = file_of(slug, q.get("file"))
        if file in seen:
            continue
        seen.add(file)
        pos.append({"file": file, "label": clean(q.get("label"), KNOB_LABEL_MAX) or clean(names[file], KNOB_LABEL_MAX)})
    show = bool(msg.get("show"))
    if len(pos) > KNOB_MAX:
        raise UserPedalError(f"A setting knob has at most {KNOB_MAX} positions.")
    if show and len(pos) < KNOB_MIN:
        raise UserPedalError(f"A setting knob needs at least {KNOB_MIN} settings on it.")
    d["knob"] = {"show": show, "name": clean(msg.get("name"), KNOB_NAME_MAX) or "Setting", "positions": pos}
    write(slug, d)


def delete_setting(slug, path):
    """Delete one setting and its file. The default can't go
    (2026-12-06: make another one the default first), so neither can the last
    one (it is always the default). Returns the default's path."""
    file, d = file_of(slug, path), read(slug)
    if d["default"] == file:
        raise UserPedalError("The default setting can't be deleted: make another setting the default first.")
    d["settings"] = [s for s in d["settings"] if s["file"] != file]
    if d.get("knob"):                  # off the knob too; under 2 positions the knob hides (info)
        d["knob"]["positions"] = [q for q in d["knob"].get("positions", []) if q.get("file") != file]
    write(slug, d)
    (USER_DIR / slug / file).unlink(missing_ok=True)
    return rel(slug, d["default"])


def setting_usage(presets, type_name):
    """For each setting path of the pedal: [preset name, ...], one entry per
    preset that plays it on at least one copy of the pedal (saved boards)."""
    use = {}
    for pid in presets.order():
        p = presets.items[pid]
        files = {q.get("nam") for q in (p.get("board") or {}).get("pedals") or [] if q.get("type") == type_name}
        for f in files:
            if isinstance(f, str):
                use.setdefault(f, []).append(p["name"])
    return use


def move_presets(presets, type_name, old, new):
    """After a setting is deleted: every saved preset that played it plays
    new (the default) instead, written now (2026-12-06: switch them all
    at once, after a warning). Returns the names of the presets changed."""
    changed = []
    for pid in presets.order():
        p = presets.items[pid]
        hit = False
        for q in (p.get("board") or {}).get("pedals") or []:
            if q.get("type") == type_name and q.get("nam") == old:
                q["nam"], hit = new, True
        if hit:
            presets.write(pid)
            changed.append(p["name"])
    return changed


def delete(slug):
    shutil.rmtree(USER_DIR / slug)


def used_in(presets, type_name):
    """Names of the presets with this pedal on their board (cable path or not)."""
    return [p["name"] for pid, p in presets.items.items()
            if any(q.get("type") == type_name for q in (p.get("board") or {}).get("pedals") or [])]
