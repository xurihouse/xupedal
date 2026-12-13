# Xupedal

**Website: [xupedal.com](https://xupedal.com)**

A guitar pedal simulator on a Raspberry Pi 5. Plug a guitar into a USB audio
interface, then build a pedalboard from your phone or laptop: pick pedals,
patch them with cables, turn the knobs, save presets and play them on a
Stage page. The audio runs in a C++ engine on the Pi (48 kHz, 64-sample
blocks). The page is served by the Pi itself, so
any browser on the same network can use it.

![Xupedal on a laptop (the Board: pedals patched with cables, knobs and on/off buttons) and on a phone (the same board as a list, one row per pedal with an on/off switch)](docs/images/board.png)

**Bring your own captures.** Any [NAM](https://www.neuralampmodeler.com)
capture (a `.nam` file of a pedal or an amp, yours or one of the many free
ones on [TONE3000](https://www.tone3000.com)) becomes a pedal on your board:
upload it from the browser (Library → New pedal…), name it, add more captures
of the same gear as settings and switch between them with a knob. The Pi
checks each file first (48 kHz, plays cleanly, light enough for real time).

**Also on Windows (beta).** The same app in a window on your PC, through
your audio interface: see [Windows (beta)](#windows-beta).

Built by Ramon Rocha Moreira, step by step, while learning audio DSP, with
the code written by Claude Code. Free software under the GNU GPL
(version 3 or later).

## Windows (beta)

The same pedals, presets and pages as on the Pi, in a window on a Windows PC.

**You need** Windows 10 or 11 (64-bit) and an audio interface with an
instrument input, ideally with an ASIO driver (see below).

### Download and install

1. Download **Xupedal-Setup-*version*.exe** from the [latest release](https://github.com/xurihouse/xupedal/releases/latest) (under Assets).
2. The beta isn't signed with a code-signing certificate yet, so Windows warns
   twice the first time:
   - the browser may say the file "isn't commonly downloaded": open the
     download's menu (…) and choose **Keep**;
   - when you open it, "Windows protected your PC": click **More info**, then
     **Run anyway**.
3. Install it (no administrator rights needed) and open Xupedal from the Start
   menu or the desktop icon.
4. In **Settings → Devices**, pick your interface (the entry marked "low
   latency") and the input the guitar is on.

### Which audio interface works

Xupedal plays your guitar live, so the time from the input to your ears
matters: under about 10 ms feels immediate, 20 ms feels behind, 40 ms makes
playing impossible. That time depends on your interface's **driver** more than
on the interface itself.

- **Works well: interfaces with an ASIO driver.** Most interfaces made for
  music have one (Focusrite, Behringer UMC, Steinberg, Audient, PreSonus, MOTU,
  RME, Universal Audio, Native Instruments, Arturia, M-Audio, ...). Install
  the driver from the maker's website. Xupedal picks the ASIO driver by itself;
  Settings → Devices marks it "low latency". On a Focusrite Scarlett it takes
  3.9 ms in and 3.9 ms out.
- **Slow: interfaces without an ASIO driver** (USB guitar cables, headsets,
  cheap no-name interfaces, or an interface whose driver isn't installed).
  Xupedal can then only use Windows audio, marked "slower": typically 20 to
  50 ms, too slow to play through. A free generic ASIO driver such as
  [ASIO4ALL](https://asio4all.org) or [FlexASIO](https://github.com/dechamps/FlexASIO)
  often helps; it shows up like any ASIO driver.
- The same interface can appear twice (for example "Focusrite USB ASIO" and
  "Focusrite USB Audio"): choose the ASIO one.
- **Clicks?** Settings → Devices → **Buffer size**: 128 or 256 samples instead
  of 64 gives fewer clicks on a slower computer, with a little more delay (on
  a Scarlett 6/8 ms and 12/14 ms in/out); the sound of the pedals doesn't change.
- **Other programs** (a browser, Discord) can keep using the interface through
  Windows audio while Xupedal uses its ASIO driver, on most interfaces: set the
  interface to 48 kHz in Windows' sound settings (the device's Properties →
  Advanced). Many ASIO drivers let only one music program use them at a time:
  close your DAW or other amp simulators first. Without an ASIO driver, Xupedal
  takes the interface for itself while it's open.

Tested so far: Focusrite Scarlett Solo (3rd gen). Tested another interface?
Tell us how it went: [open an issue](https://github.com/xurihouse/xupedal/issues).

### Your files on Windows

Presets, riffs, IR files and captures live in **`%APPDATA%\Xupedal`** (paste
that into File Explorer's address bar). Where this guide says `~/xupedal/irs/`,
`~/xupedal/nam/` or `~/xupedal/riffs/`, use the `irs`, `nam` and `riffs`
folders there.

### Update and uninstall

To update, download the new `Xupedal-Setup-<version>.exe` and run it; your presets and
settings stay. Xupedal tells you when there is one: an orange dot on the
Settings gear, and a link in Settings > About. To remove Xupedal: Windows Settings → Apps → Xupedal →
Uninstall. Your files in `%APPDATA%\Xupedal` stay; delete that folder too to
remove everything.

## What you need (Raspberry Pi)

- A **Raspberry Pi 5** with **Raspberry Pi OS 64-bit (bookworm)**, on your Wi-Fi.
- A **USB audio interface** with an instrument input. Tested with a Focusrite
  Scarlett Solo (3rd gen) and a Scarlett 16i16 (4th gen); other class-compliant
  interfaces should work.
- Headphones or an amp/monitors on the interface's output.

## Install (Raspberry Pi)

On the Pi, in a terminal (over SSH or on its desktop):

1. Download Xupedal and run the installer:

   ```sh
   git clone https://github.com/xurihouse/xupedal ~/xupedal
   cd ~/xupedal
   sh deploy/install.sh
   ```

   It installs the packages it needs, builds the audio engine (the first build
   takes several minutes) and starts Xupedal as a service, so it also starts
   by itself every time the Pi boots. It asks for your password for `sudo`.

2. On a phone or laptop on the same Wi-Fi, open
   **`http://<your-pi's-name>.local:8000`** (the installer prints the address;
   the Pi's name is usually `raspberrypi`). On an iPhone, Share → Add to Home
   Screen makes it an app.

3. Plug in the guitar. In **Settings → Devices**, pick your interface and the
   input the guitar is on.

## Add the sounds that aren't in this repository

Some pedals use files that can't be shared, so they are not in the repository.
Each person downloads them for themselves. Xupedal runs without them: the
main presets that come with it (the ones on Stage) use only pedals built into
Xupedal, so they play fully on a fresh install. Six more, marked "(capture)"
at the end of the list, are the same presets with God's Cab or the capture
pedals: they play fully once you add the files below. A preset of your own that uses a pedal whose files
are missing still loads and plays, and that pedal shows a red "IR files missing" or "Capture file missing" in place
of its On button; the sound passes through it unchanged. Its pedal view says
what to download and where to put it. A capture pedal without its files is
also left out of the Library. Once the files are in place, press **Look for new
files** (in the Library, or in that pedal's view): the pedal plays them, no
restart needed.

### Cabinet impulse responses (the God's Cab pedal)

Download **God's Cab 1.4** by SignalsAudio (free; their site is gone, the
[archived download](https://web.archive.org/web/20150325152659/http://www.signalsaudio.com/free/Gods_Cab_1.4.zip)
still works), unzip it and copy the **48 kHz**
folder's contents into `~/xupedal/irs/`, so you get for example
`irs/SM57/NO-TS/57_1_inch_cone_near_pres_3.wav` (that one is the default).

### Neural captures (the Green Screamer, Horse OD, Brit 800 and Rodent pedals)

These are NAM captures of real pedals from [TONE3000](https://www.tone3000.com)
(free account). Their licence allows playing and recording only: never upload
or share the `.nam` files. Download them and put them in `~/xupedal/nam/`
with these folder and file names:

| Pedal          | Folder         | Files |
|----------------|----------------|-------|
| Green Screamer | `nam/TS9/`     | [Ibanez TS9 Tube Screamer](https://www.tone3000.com/tones/ibanez-ts9-tube-screamer-86314): `Ibanez-TS9-D5-T6-L5.nam` (the default) and the other `Ibanez-TS9-D…` files |
| Horse OD       | `nam/Centaur/` | [Centaur Overdrive](https://www.tone3000.com/tones/centaur-overdrive--79454): `Centaur OD (mid gain).nam`, `Centaur OD (high gain).nam` |
| Brit 800       | `nam/JCM800/`  | `Jcm800.nam` (Marshall JCM800 amp and cabinet) |
| Rodent         | `nam/RAT/`     | the ProCo Rat 2 "D_F_V" pack: `ProCo Rat 2 - D_F_V - 6_6_6.nam` (the default) and the others |

Your **own pedals** from any `.nam` file need no folders: in the app,
Library → New pedal… (on a laptop or tablet) uploads them. They stay on your Pi.

### Riffs (optional)

To play without a guitar, put 48 kHz `.wav` recordings in `~/xupedal/riffs/`;
they show up under Source → Riffs….

## The pedals

Every pedal carries a tag that says where its sound comes from:

- **THEORY**: written from scratch for Xupedal, from textbook DSP and circuit
  analysis, as study pieces. Each one has a pedal view that shows what it does
  (curves, the wave in and out, the spectrum) and a short "you'll learn" note.
- **CAPTURE**: a recording of real gear played back: the four neural captures
  (Green Screamer, Horse OD, Rodent, Brit 800) and God's Cab's impulse
  responses. You download those files yourself (see above).
- **USER**: your own pedals, made from any `.nam` file (Library → New pedal…).

### The theory pedals

They were first written in Python while learning each idea, then ported to
the C++ engine and checked sample by sample against the Python versions.

| Pedal | Type | How it works | Source |
|---|---|---|---|
| Boost | Boost | Clean gain: every sample × 10^(dB/20) | textbook |
| Overdrive | Overdrive | High-pass, lots of gain into a `tanh` soft clipper, low-pass tone | textbook soft clipping |
| Japanese Drive | Overdrive | The clean signal plus a diode-clipped copy of its mids and highs (only above ~720 Hz gets the gain): keeps the dynamics and the mid hump | our analysis of the published circuit (component values from its schematic) |
| Distortion | Distortion | Filters before and after a hard clipper that chops the wave flat | textbook hard clipping |
| Fuzz | Fuzz | Huge gain into a lopsided, biased clipper (even harmonics, sputter), then a mid-scooped tone | textbook |
| Chorus | Modulation | The guitar plus a copy delayed ~12 ms, the delay swept by a slow LFO | textbook delay modulation |
| Vibrato | Modulation | The chorus delay line with no dry signal: only the pitch wobble | textbook |
| Flanger | Modulation | A 0.2–15 ms delay swept by an LFO with feedback: a moving comb filter | textbook comb filters |
| Phaser | Modulation | Four first-order all-pass filters swept by an LFO, mixed with the dry signal: two moving notches | textbook all-pass filters |
| Tremolo | Modulation | Volume follows an LFO, sine bent towards square by Shape | textbook |
| Rotary | Modulation | A spinning-speaker cabinet: a crossover splits horn and drum, each rotor a moving delay (Doppler) and a swell, with inertia when Speed changes | textbook Doppler and crossovers |
| Delay | Delay | A circular buffer with a darkening feedback loop | textbook |
| Reverb | Reverb | Eight feedback comb filters in parallel, four all-passes in series | [Freeverb](https://ccrma.stanford.edu/~jos/pasp/Freeverb.html), public-domain C++ by Jezar at Dreampoint |
| Compressor | Dynamics | Envelope follower, gain computer (threshold and ratio), make-up gain, Blend for the pick attack | textbook dynamics |
| Noise gate | Dynamics | Envelope follower, open/close thresholds (hysteresis), hold time and a smooth release | textbook dynamics |
| EQ | Filter | Seven peaking biquads one octave apart (100 Hz–6.4 kHz), ±15 dB | [Audio EQ Cookbook](https://www.w3.org/TR/audio-eq-cookbook/) by Robert Bristow-Johnson |
| Envelope filter | Filter | An auto-wah: the picking envelope sweeps a resonant state-variable filter from 200 Hz to 3.2 kHz | textbook state-variable filter |
| Amp sim | Amp and cab | Two triode-like preamp stages, the classic three-knob tone stack from its circuit equations, a push-pull power amp with sag; runs at 4x oversampling. Add a cab after it | tone stack after Yeh & Smith (DAFx 2006) |
| Cab sim v1.5 | Amp and cab | A speaker cabinet faked with fixed filters: high-pass 80 Hz, low-pass 5 kHz, three peaking bands | Audio EQ Cookbook (as above) |

God's Cab (CAPTURE) applies a real cabinet's impulse response by FFT
convolution (uniformly partitioned, with [FFTW](https://www.fftw.org)).

## Update (Raspberry Pi)

What changed in each version: [CHANGELOG.md](CHANGELOG.md). Xupedal tells you
when there is a new one: an orange dot on the Settings gear (on a phone: on
More), and a link in Settings > About. To check, it asks xupedal.com for the
newest version number once a day (nothing else is sent; without internet it
just waits); switch it off in Settings > About.

```sh
cd ~/xupedal
git pull
sh deploy/install.sh
```

## Useful commands

| What | Command |
|------|---------|
| Stop / start / restart | `sudo systemctl stop xupedal` (`start`, `restart`) |
| See what it's doing | `journalctl -u xupedal -f` |
| Run by hand instead | `sudo systemctl stop xupedal`, then `.venv/bin/python webapp.py` |

## If something doesn't work

- **The page doesn't open:** check that the phone and the Pi are on the same
  Wi-Fi, and try the Pi's IP address instead of the name (`hostname -I` on the Pi).
- **"No audio interface":** plug the interface in before or after starting;
  Xupedal looks for it every 3 seconds. Check it is listed by `aplay -l`.
- **No sound from the guitar:** in Settings → Devices, try the other input.
- **Clicks or dropouts:** capture pedals cost the most. Settings → Appearance
  → CPU meter (More on a phone) shows how much of the Pi's time the board needs. Set capture pedals to **Lite** in their
  pedal view, or use fewer of them.
- **Windows: clicks, or other programs lose their sound:** see
  [Which audio interface works](#which-audio-interface-works).
- **Scarlett 16i16 (4th gen) makes no sound at all:** this Pi's kernel needs a
  workaround for that interface: `sudo cp deploy/xupedal-scarlett16i16.conf
  /etc/modprobe.d/` and reboot.

## Extras

- `deploy/install-hotspot.sh`: makes the Pi start its own Wi-Fi network
  ("Xupedal", at `192.168.4.1`) when your home Wi-Fi isn't found at boot,
  for playing away from home. Optional; read the script first.
- `docs/engine-protocol.md` describes how the web server and the audio
  engine talk to each other.

## Licence

Copyright © 2026 Ramon Rocha Moreira. Xupedal is free software: you can share
it and change it under the terms of the GNU General Public License, version 3
or (at your option) any later version; see [LICENSE](LICENSE). It comes with
no warranty. The libraries, fonts and sounds it uses are listed with their
licences in [THIRD_PARTY.md](THIRD_PARTY.md).

The pedals and presets have names of our own. Product names in their
descriptions are trademarks of their owners, who are not associated with
Xupedal; they only say which gear was studied or captured.
