# Changelog

What changed in each release of Xupedal, newest first. Versions follow the
`VERSION` file; the app shows it in Settings → About.

## Website – 2026-12-16

- In Portuguese too, at xupedal.com/pt/.
- A new headline: a guitar multi-effects rig on your computer.

## 0.2.3 – 2026-12-15

- Stage on laptop and desktop: every pedal's knobs and EQ sliders, turnable.
- Stage: a Knobs button shows or hides them.
- Stage: save or revert one pedal, or all changes at once.
- Stage: switching presets asks to save changes, except while locked.
- Stage: the Row layout now fills the whole screen.
- Stage: unlocking with a mouse no longer locks it again.
- A Tuner button in the header opens the tuner from any tab.
- Settings → About and the website: shorter credits line.
- Website: a Contact section (email, Instagram, GitHub Issues).

## 0.2.2 – 2026-12-13

- New pedals: Rotary, Envelope filter, Noise gate, Amp sim.
- The Windows installer's file name shows its version.
- The planned phaser capture pedal is now called Xu-96 Phaser.
- Settings → About on Windows no longer shows "build ?".

## 0.2.1 – 2026-12-11

- The header stays at the top while the page scrolls.
- Tidy up is now an icon next to the board tools.
- Xupedal tells you when a new version is out.
- Presets on Stage play fully on a fresh install.
- New preset Broken Radio from Mars, also on Stage.
- New names for the Library's pedals and their descriptions.
- A trademark note in Settings → About and the README.

## 0.2.0 – 2026-12-10

- **Xupedal for Windows (beta).** The same app, pedals, presets and pages as on
  the Raspberry Pi, in a window on a Windows 10 or 11 PC, through your audio
  interface (ASIO drivers for low latency). Download `Xupedal-Setup.exe` from
  the release page; the README's "Windows (beta)" section says which
  interfaces work. The code that builds it is in `cpp/src/platform/desktop/`
  and `tools/desktop/`.
- A pedal whose files are missing (God's Cab without its IR files, a capture
  pedal without its `.nam` file) now stays on the board with a red
  **"IR files missing"** / **"Capture file missing"** line in place of its On
  button, and the sound passes through it. Before, God's Cab was switched off
  and a preset with a capture pedal could go silent. Its pedal view says what
  to download and where to put it.
- A **Look for new files** button (in the Library, and in the view of a pedal
  whose files are missing): after you add IR or capture files, the pedals play
  them at once, without restarting Xupedal.
- Loading such a preset no longer marks it as edited, so saving it can't lose
  the missing pedal.
- The New pedal and Add setting windows no longer show the note about which
  captures you may upload.
- The **Look for new files** button in the Library shows only while some
  pedal's files are missing.
- A first start opens the **Clean** preset, and Clean is first in the preset
  list and on Stage.
- Until you zoom the board yourself, a board too big for the window is zoomed
  out just enough to fit it.
- The theory overdrive modelled on the Tube Screamer's circuit is now called
  **Japanese Drive**, and the Brit 800 capture's setting is **Amp + 60s 4x12
  cab** (names of our own; the real gear stays in the descriptions). Presets
  that use them keep working.
- WAV riffs are added without ffmpeg (any sample rate, mono or stereo); other
  formats still need ffmpeg on the Raspberry Pi, and without it Xupedal says so
  plainly.
- Every start opens the board centred and, if it's bigger than the window,
  zoomed out to fit; a zoom you choose while playing stays until the next start.
- Windows: the window's title bar takes the app's colours (light or dark theme,
  dark on Stage), and a
  loading window (logo, a sliding bar, what is starting) shows while the
  audio engine and the board start.
- Windows: Settings > Devices has a **Buffer size** choice (64, 128 or 256
  samples): a bigger buffer gives fewer clicks on a slower computer, with a
  little more delay; the sound of the pedals doesn't change. The device list
  marks ASIO drivers "low latency" and the others "slower".
- Settings → About: the list of libraries is replaced by one link to them and
  their licences (THIRD_PARTY.md); the sounds' sources stay. On Windows it says
  "for desktop" and shows the Windows version.
- Inside: the audio engine is split into a shared core and a Raspberry Pi part
  (no change in sound), the groundwork for a desktop version.

## 0.1.2 – 2026-12-09

- The website moved to **[xupedal.com](https://xupedal.com)** (HTTPS). The
  About screen and the README link to it; the old github.io address redirects.
- Sharing a link to xupedal.com now shows a proper preview image (logo,
  headline, the app on a laptop and a phone).

## 0.1.1 – 2026-12-08

- The capture pedals have names of their own: **Green Screamer**, **Horse OD**,
  **Rodent** and **Brit 800**. Their descriptions still say what was captured.
  Your presets keep working: only the names changed.
- Two presets renamed to names without brands: **British Crunch** and
  **Rodent Stack**.
- README: a new section, "The pedals", on the THEORY / CAPTURE / USER tags and
  where each theory pedal comes from.

## 0.1.0 – 2026-12-08

- First public release: the Raspberry Pi app (C++ engine, 20 built-in effects,
  neural captures, God's Cab IRs, USER pedals from any `.nam` file, presets,
  Stage, tuner, phone layout, CPU meter), the installer and the README.
- Licensed GPL-3.0-or-later; Settings → About shows the version, credits and
  licence.
- The website, on GitHub Pages.
