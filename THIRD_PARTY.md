# Third-party software and content

Xupedal is licensed under the GNU General Public License, version 3 or later
(see [LICENSE](LICENSE)). It builds on the following work by others.

## Libraries

| Library | Used for | Licence | How it gets here |
|---|---|---|---|
| [PortAudio](https://www.portaudio.com) | audio in and out (engine) | MIT | apt (`portaudio19-dev`) |
| [FFTW 3](https://www.fftw.org) | fast convolution in the IR cab | GPL-2.0-or-later | apt (`libfftw3-dev`) |
| [NeuralAmpModelerCore](https://github.com/sdatkinson/NeuralAmpModelerCore) v0.6.0 | plays the neural captures | MIT | downloaded by CMake at build time |
| [Eigen](https://eigen.tuxfamily.org) | maths for NeuralAmpModelerCore | MPL-2.0 (a few files BSD-3-Clause or LGPL-2.1+/MPL-2.0) | apt (`libeigen3-dev`) |
| [nlohmann/json](https://github.com/nlohmann/json) | engine messages | MIT | apt (`nlohmann-json3-dev`) |
| [FastAPI](https://fastapi.tiangolo.com) | web server | MIT | pip (`requirements.txt`) |
| [Uvicorn](https://www.uvicorn.org) | web server | BSD-3-Clause | pip (`requirements.txt`) |
| [NumPy](https://numpy.org) | audio buffers in the web server | BSD-3-Clause | apt (`python3-numpy`) |

None of these are copied into this repository; the installer gets them.

## The Windows version

The Windows download (`Xupedal-Setup-<version>.exe`) is built with the same libraries as above, taken
from [vcpkg](https://vcpkg.io) (`cpp/vcpkg.json`), and brings these along:

| What | Used for | Licence |
|---|---|---|
| [PortAudio](https://www.portaudio.com) built with the [Steinberg ASIO SDK](https://www.steinberg.net/developers/) | audio through ASIO drivers | PortAudio: MIT; ASIO SDK: GPL-3.0 (Steinberg offers it under the GPLv3 or its own licence; Xupedal uses the GPLv3, so the Windows build is GPL-3.0) |
| [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) SDK (`WebView2Loader.dll`) | the app window, which shows the page with the Edge engine built into Windows | BSD-3-Clause |
| [Python](https://www.python.org) 3.13 (embeddable package) | runs the web server | PSF License |
| [FastAPI](https://fastapi.tiangolo.com), [Uvicorn](https://www.uvicorn.org), [Starlette](https://www.starlette.io), [Pydantic](https://docs.pydantic.dev), [websockets](https://websockets.readthedocs.io) and their helpers (anyio, click, h11, httptools, idna, python-dotenv, PyYAML, watchfiles, typing-extensions, annotated-types, opentelemetry-api) | web server | MIT, BSD-3-Clause, PSF-2.0 or Apache-2.0 (each package's licence file is in its folder under `python\Lib\site-packages`) |
| [NumPy](https://numpy.org), [SciPy](https://scipy.org) | audio buffers; converting uploaded riffs | BSD-3-Clause (with the bundled libraries their licence files list) |
| Microsoft Visual C++ runtime (`msvcp140.dll`, `vcruntime140*.dll`) | runs the C++ programs | Microsoft's redistributable licence |
| [Inno Setup](https://jrsoftware.org/isinfo.php) by Jordan Russell and Martijn Laan | makes the installer (not part of the installed app) | free for any use |

Windows' own Media Foundation decodes uploaded MP3, M4A, FLAC and WMA riffs; it is part of
Windows, not shipped with Xupedal.

## Fonts (included)

| Font | Licence | Files |
|---|---|---|
| [Space Grotesk](https://github.com/floriankarsten/space-grotesk), Florian Karsten | SIL Open Font License 1.1 | `web/static/fonts/space-grotesk-*.woff2`, licence text `web/static/fonts/OFL-SpaceGrotesk.txt` |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), JetBrains | SIL Open Font License 1.1 | `web/static/fonts/jetbrains-mono-*.woff2`, licence text `web/static/fonts/OFL-JetBrainsMono.txt` |

The woff2 files come from the @fontsource packages (latin subset).

## Sounds (not included)

These are never in this repository; each user downloads them (see the README):

- **God's Cab 1.4** by SignalsAudio: free cabinet impulse responses of a Mesa
  Oversized cabinet.
- **Neural captures** from [TONE3000](https://www.tone3000.com), by their
  creators. Their licence allows playing and recording only: never upload or
  share `.nam` files.
