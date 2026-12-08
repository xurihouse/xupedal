#!/bin/sh
# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
# Creates the hotspot profile and installs xupedal-net + its boot service.
# Run from the repo: sh deploy/install-hotspot.sh  (asks for the network name
# and password; the password is stored only by NetworkManager, root only).
# Doesn't switch networks: test with  sudo xupedal-net test 180
set -e
cd "$(dirname "$0")/.."
printf "Hotspot name [Xupedal]: "; read -r ssid; ssid=${ssid:-Xupedal}
printf "Hotspot password (8+ characters): "; stty -echo; read -r psk; stty echo; echo
sudo nmcli con delete xupedal-hotspot >/dev/null 2>&1 || true
sudo nmcli con add type wifi ifname wlan0 con-name xupedal-hotspot autoconnect no \
    ssid "$ssid" 802-11-wireless.mode ap 802-11-wireless.band bg 802-11-wireless.channel 6 \
    ipv4.method shared ipv4.addresses 192.168.4.1/24 ipv6.method disabled \
    wifi-sec.key-mgmt wpa-psk wifi-sec.proto rsn wifi-sec.pairwise ccmp wifi-sec.group ccmp \
    wifi-sec.psk "$psk" >/dev/null
sudo install -m 755 deploy/xupedal-net /usr/local/sbin/xupedal-net
sudo cp deploy/xupedal-net.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable xupedal-net
echo "Done. Test: sudo xupedal-net test 180"
