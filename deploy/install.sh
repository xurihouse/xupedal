#!/bin/sh
# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs Xupedal on a Raspberry Pi 5 (Raspberry Pi OS 64-bit, bookworm).
# Run from the repo folder:  sh deploy/install.sh
# Steps: apt packages, Python venv, the C++ audio engine, the system service.
# Safe to run again after a git pull (it rebuilds and restarts).
# XUPEDAL_NO_SERVICE=1 skips the service (then run: .venv/bin/python webapp.py).
set -e
cd "$(dirname "$0")/.."

echo "== 1/4 apt packages"
sudo apt-get update
sudo apt-get install -y build-essential cmake pkg-config git \
    portaudio19-dev libfftw3-dev nlohmann-json3-dev libeigen3-dev \
    python3-venv python3-pip python3-numpy python3-scipy

echo "== 2/4 Python venv (.venv)"
[ -d .venv ] || python3 -m venv --system-site-packages .venv
.venv/bin/pip install -r requirements.txt

echo "== 3/4 audio engine (C++; the first build takes several minutes)"
cmake -S cpp -B cpp/build -DCMAKE_BUILD_TYPE=Release
cmake --build cpp/build -j4

mkdir -p irs nam riffs
if [ "${XUPEDAL_NO_SERVICE:-0}" = 1 ]; then
    echo "== 4/4 service skipped. Start by hand:  .venv/bin/python webapp.py"
else
    echo "== 4/4 system service"
    sh deploy/install-service.sh
fi
host=$(hostname)
echo "Done. Open http://$host.local:8000 on a phone or laptop on the same network."
