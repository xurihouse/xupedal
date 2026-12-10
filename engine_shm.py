# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""What the web server and every audio engine (C++ or Python) share: the
fixed rate and sizes, the socket path, and the shared-memory rings in
/dev/shm (layout in docs/engine-protocol.md). No effects, no audio here, so
the web server can import it without loading any DSP code."""
import mmap
import os
import struct
import tempfile
from pathlib import Path

import numpy as np

RATE, BLOCK = 48000, 64
RING_N = 8192                 # taps history per channel (multiple of BLOCK)
LISTEN_N = 1 << 16            # output kept for "Play on this device" (1.4 s)
REC_MAX_S = 30
SOCK = os.environ.get("XUPEDAL_ENGINE_SOCK", "/tmp/xupedal-engine.sock")
SHM_DIR = Path("/dev/shm")
# The desktop version (Windows): the engine listens on a TCP port on this computer
# (no Unix sockets there), the rings are Windows named shared memory (same layout,
# same names), and riff files go to a folder in the temp directory.
WINDOWS = os.name == "nt"
THE_PI = "this computer" if WINDOWS else "the Pi"       # in messages the page shows
ENGINE_PORT = int(os.environ.get("XUPEDAL_ENGINE_PORT", "47800"))
if WINDOWS:
    SHM_DIR = Path(tempfile.gettempdir()) / "xupedal"
    SHM_DIR.mkdir(exist_ok=True)


def cpp_tool(name):
    """A program built from cpp/: cpp/build/<name> on the Pi, cpp/build-win/<name>.exe on Windows."""
    root = Path(__file__).resolve().parent / "cpp"
    return root / "build-win" / f"{name}.exe" if WINDOWS else root / "build" / name

SHM_TAPS, SHM_LISTEN, SHM_REC = "xupedal-taps", "xupedal-listen", "xupedal-rec"
SRC_PREFIX = "xupedal-src-"   # riff samples handed over by the web server
PROTOCOL = 1
MAGIC = 0x4C445058            # "XPDL", little-endian
HEADER = 64                   # bytes before the samples


class Ring:
    """A ring buffer in POSIX shared memory (/dev/shm/<name>), layout in
    docs/engine-protocol.md: a 64-byte header (magic, version, rate,
    channels, length, write index), then `channels` blocks of `length`
    float32 samples. Sample number n of a channel is at index n % length.
    The engine creates and writes it; the web server only reads."""

    def __init__(self, name, mm, channels, length):
        self.name, self.mm, self.channels, self.length = name, mm, channels, length
        self.write = np.frombuffer(mm, dtype="<u8", count=1, offset=24)   # write index (frames)
        self.ch = [np.frombuffer(mm, dtype="<f4", count=length, offset=HEADER + c * length * 4)
                   for c in range(channels)]

    @classmethod
    def create(cls, name, channels, length):
        path = SHM_DIR / name
        size = HEADER + channels * length * 4
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.ftruncate(fd, size)              # zero-filled
            mm = mmap.mmap(fd, size)
        finally:
            os.close(fd)
        mm[:24] = struct.pack("<6I", MAGIC, PROTOCOL, RATE, channels, length, 0)
        return cls(name, mm, channels, length)

    @classmethod
    def open(cls, name):
        """Read side (web server). Raises OSError/ValueError if it isn't there or valid."""
        if WINDOWS:                                  # named shared memory: the header says how big
            head = mmap.mmap(-1, HEADER, tagname=name)
            magic, ver, rate, channels, length, _ = struct.unpack("<6I", head[:24])
            head.close()
            if magic != MAGIC or ver != PROTOCOL:
                raise ValueError(f"{name}: not a Xupedal ring (or another version)")
            return cls(name, mmap.mmap(-1, HEADER + channels * length * 4, tagname=name), channels, length)
        fd = os.open(SHM_DIR / name, os.O_RDONLY)
        try:
            size = os.fstat(fd).st_size
            mm = mmap.mmap(fd, size, prot=mmap.PROT_READ)
        finally:
            os.close(fd)
        magic, ver, rate, channels, length, _ = struct.unpack("<6I", mm[:24])
        if magic != MAGIC or ver != PROTOCOL or size < HEADER + channels * length * 4:
            raise ValueError(f"/dev/shm/{name}: not a Xupedal ring (or another version)")
        return cls(name, mm, channels, length)

    def unlink(self):
        if WINDOWS:                                  # named shared memory goes when nobody holds it
            return
        try:
            (SHM_DIR / self.name).unlink()
        except FileNotFoundError:
            pass
