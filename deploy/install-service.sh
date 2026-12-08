#!/bin/sh
# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs or updates the Xupedal service (started at boot, restarted if it
# stops), for the user running this script and this repo folder.
# Run from the repo: sh deploy/install-service.sh
# The login page is off. To turn it on, put these two lines in
# /etc/xupedal.env (root only, mode 600, never in git) and rerun this script:
#   XUPEDAL_LOGIN=1
#   XUPEDAL_PASSWORD=...
set -e
cd "$(dirname "$0")/.."
dir=$(pwd)
user=$(id -un)
group=$(id -gn)
sed -e "s|@USER@|$user|g" -e "s|@GROUP@|$group|g" -e "s|@DIR@|$dir|g" \
    deploy/xupedal.service | sudo tee /etc/systemd/system/xupedal.service >/dev/null
if [ -f /etc/xupedal.env ]; then
    sudo chown root:root /etc/xupedal.env
    sudo chmod 600 /etc/xupedal.env
fi
sudo systemctl daemon-reload
sudo systemctl enable xupedal
sudo systemctl restart xupedal
systemctl --no-pager status xupedal | head -5
