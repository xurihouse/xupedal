# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""Where Xupedal keeps the user's things: board.json, presets/, riffs/, irs/,
nam/ (with the USER pedals in nam/user/) and the recorded take.

- A git checkout (the Raspberry Pi install, the lab): the program folder
  itself, as always.
- The installed Windows app (no .git next to it): %APPDATA%\\Xupedal, so an
  update or a reinstall never touches them and Program Files stays read-only.
  The first start copies the shipped presets there (seed()).
- XUPEDAL_DATA overrides both (tests).
Settings and logins stay in STATE_DIR (webapp.py)."""

import os
import shutil
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent


def _data():
    env = os.environ.get("XUPEDAL_DATA")
    if env:
        return Path(env)
    if sys.platform == "win32" and not (APP / ".git").exists():
        return Path(os.environ.get("APPDATA", Path.home())) / "Xupedal"
    return APP


DATA = _data()


def seed():
    """Make the data folders; when DATA isn't the program folder and holds no
    presets yet, copy in the shipped ones (with their order and Stage list)."""
    for d in ("presets", "riffs", "irs", "nam/user"):
        (DATA / d).mkdir(parents=True, exist_ok=True)
    if DATA == APP or any((DATA / "presets").glob("*.json")):
        return
    for f in (APP / "presets").iterdir():
        if f.is_file() and f.suffix in (".json", ".txt"):
            shutil.copy2(f, DATA / "presets" / f.name)
