# The Windows version: building it

How the Windows app is put together and how to build it and its installer yourself. To
just use it, download the installer (see the main README, "Windows (beta)").

## How it fits together

    Xupedal.exe  (cpp/src/platform/desktop/app.cpp: a window with WebView2)
      starts  python webapp.py           (the same web server as on the Pi)
                starts  xupedal-engine.exe  (cpp/src/platform/desktop/engine.cpp around the
                                            shared engine core, cpp/src/engine/)
      shows   http://127.0.0.1:<free port>/   (the same page as on the Pi)

- Engine <-> web server: TCP on 127.0.0.1 (the Pi: a Unix socket); the rings are Windows
  named shared memory with the Pi's layout; riffs go through %TEMP%\xupedal.
- Riff uploads: WAV in Python (sources.wav_upload); MP3, M4A/AAC, FLAC, ALAC, WMA with
  Windows' own decoders (xupedal-decode.exe, cpp/src/platform/desktop/decode.cpp, Media
  Foundation loaded at run time; OGG/Opus need Microsoft's optional Web Media Extensions);
  ffmpeg only if it happens to be installed.
- Audio: PortAudio. ASIO drivers first, else WASAPI (exclusive if the device allows it,
  else shared). Driver buffer 64 samples, or 128 / 256 (Settings > Devices > Buffer
  size, kept in settings "audio.buffer"): the callback runs the core once per 64 samples,
  so the effects always see 64-sample blocks. Focusrite ASIO: 64 -> 3.9/3.9 ms in/out,
  128 -> 6.2/8.2 ms, 256 -> 11.9/13.9 ms.
- Window: the title bar in the page's colours (DWM dark mode; caption and text colour on Windows 11):
  dark at start, then the page posts "titlebar dark|light #bg #text" (settings.js syncTitleBar: the
  theme's --bg/--text, dark while Stage is open). While the server starts, the window shows web/splash.html (served from the app's
  web/ folder as https://xupedal.app/); its status line follows app.log ("engine: listening",
  "Board loaded", "audio: opening ..."), then the page replaces it.
- The page knows it runs on the desktop (`<html data-host="desktop">`, set by webapp.py):
  texts say "this computer" instead of "the Pi"; Pi-only things (CPU meter, hotspot,
  network address) are hidden.
- Settings, the server's and engine's log (app.log) and the WebView2 profile:
  %LOCALAPPDATA%\Xupedal. In the lab, board.json, presets/, riffs/, irs/ and nam/ are in the
  repo folder, as on the Pi; the packaged app keeps them in %APPDATA%\Xupedal.

## Setting up a PC

1. Visual Studio 2022 with "Desktop development with C++"; Python 3.13.
2. vcpkg: `git clone https://github.com/microsoft/vcpkg %USERPROFILE%\vcpkg` and
   `%USERPROFILE%\vcpkg\bootstrap-vcpkg.bat -disableMetrics`.
3. `tools\desktop\build.cmd` (first run ~10 min: it builds FFTW, PortAudio with ASIO, ...).
4. Python packages, in the repo folder:

       py -m venv .venv-win
       .venv-win\Scripts\python -m pip install fastapi==0.165.0 uvicorn==0.54.0 numpy scipy websockets playwright

5. Optional: the sounds that aren't in the repository (God's Cab IRs, neural captures, riffs)
   in irs/, nam/ and riffs/ of the repo folder, as the main README says.
6. Start `cpp\build-win\Xupedal.exe`. Or by hand, to see the messages:
   `.venv-win\Scripts\python -X utf8 webapp.py` and http://127.0.0.1:8000 in a browser.

## The package (the download)

`.venv-win\Scripts\python tools\desktop\package.py` after build.cmd makes dist/Xupedal/ and
dist/Xupedal-<VERSION>-windows.zip (dist/ is not in git): the release copy of the app (the same
files and cleaned presets as tools/release.py, with its checks), the built programs, Microsoft's
C++ runtime and Python's embeddable package with the pinned packages. Nothing else needs to be
installed. Xupedal.exe sees webapp.py next to it and uses python/ there; the user's data goes to
%APPDATA%\Xupedal (paths.py). With Inno Setup installed (winget install JRSoftware.InnoSetup),
it also makes dist/Xupedal-Setup-<VERSION>.exe from that folder (tools/desktop/xupedal.iss): for the current
user, no administrator prompt, into %LOCALAPPDATA%\Programs\Xupedal; Start menu entry, optional
desktop shortcut, an uninstall entry; the uninstaller leaves %APPDATA%\Xupedal alone.

## Checks

- `.venv-win\Scripts\python -X utf8 tools\soak_stage.py 60 --preset "UEUEU Distortion"`
  with webapp.py running by hand (port 8000).
- `py cpp\tools\crossplatform.py render <dir>` and `compare` against the Pi's renders.
