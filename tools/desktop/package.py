# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes the Windows app as one folder and a zip: dist/Xupedal/ and
dist/Xupedal-<VERSION>-windows.zip. Nothing needs to be installed on the PC
that runs it (no Python, no Visual Studio). Run after tools\\desktop\\build.cmd:

    .venv-win\\Scripts\\python tools\\desktop\\package.py

The folder:
    Xupedal.exe, WebView2Loader.dll      the window (app.cpp finds webapp.py next to it)
    webapp.py, *.py, web/, presets/ ...  what tools/release.py publishes, from the
                                         lab's HEAD, with the same cleaned presets
    cpp/build-win/                       the engine, xupedal-namcheck and their DLLs
    python/                              Python's official embeddable package, with
                                         the pinned packages below in Lib/site-packages
    msvcp140.dll, vcruntime140*.dll      Microsoft's C++ runtime (redistributable),
                                         also copied next to the engine
The user's data goes to %APPDATA%\\Xupedal (paths.py: no .git here).
Then the installer, dist/Xupedal-Setup-<VERSION>.exe (Inno Setup, tools/desktop/xupedal.iss)."""

import hashlib
import io
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

LAB = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(LAB / "tools"))
try:
    import release  # noqa: E402  (the release copy and its checks)
except ImportError:
    release = None  # a public checkout: it is the release copy already

PY_VERSION = "3.13.17"   # the same as the lab's .venv-win
PACKAGES = ["fastapi==0.165.0", "uvicorn[standard]==0.54.0", "numpy==2.5.5", "scipy==1.18.1", "websockets==17.4"]
BUILD = LAB / "cpp" / "build-win"
ENGINE_FILES = ["xupedal-engine.exe", "xupedal-namcheck.exe", "xupedal-decode.exe", "fftw3.dll", "portaudio.dll"]
APP_FILES = ["Xupedal.exe", "WebView2Loader.dll"]
DROP = ["cpp/src", "cpp/CMakeLists.txt", "cpp/vcpkg.json", "deploy", "docs", "tools", "requirements.txt"]   # sources and Pi files: not run here
DIST = LAB / "dist"


def vc_runtime():
    vs = subprocess.run([r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe", "-latest",
                         "-property", "installationPath"], capture_output=True, text=True, check=True).stdout.strip()
    crt = sorted((Path(vs) / "VC" / "Redist" / "MSVC").glob("*/x64/Microsoft.VC*.CRT"))
    if not crt:
        sys.exit("No Microsoft C++ runtime found in Visual Studio's Redist folder")
    return [f for f in crt[-1].iterdir() if f.name.lower() in ("msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll")]


def embeddable_python(dest):
    name = f"python-{PY_VERSION}-embed-amd64.zip"
    cache = DIST / "cache" / name
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        print("download", name)
        urllib.request.urlretrieve(f"https://www.python.org/ftp/python/{PY_VERSION}/{name}", cache)
    print("python", name, hashlib.sha256(cache.read_bytes()).hexdigest()[:16])
    with zipfile.ZipFile(cache) as z:
        z.extractall(dest)
    # the ._pth file sets the embeddable Python's whole search path: add the
    # packages and the app folder (webapp.py imports board.py, paths.py, ...)
    pth = next(dest.glob("python3*._pth"))
    pth.write_text("\n".join([f"python{PY_VERSION.replace('.', '')[:3]}.zip", ".", "Lib\\site-packages", "..",
                              "import site", ""]))
    subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
                    "--target", str(dest / "Lib" / "site-packages"), "--only-binary=:all:",
                    "--platform", "win_amd64", "--python-version", PY_VERSION[:4], "--implementation", "cp",
                    *PACKAGES], check=True)


def main():
    out = DIST / "Xupedal"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    if release:
        release.export(out)
        release.presets(out)
        problems = release.check(out) + release.complete(out)
        if problems:
            sys.exit("Refused:\n" + "\n".join("  " + p for p in problems))
    else:
        data = subprocess.run(["git", "archive", "--format=tar", "HEAD"], cwd=LAB,
                              check=True, stdout=subprocess.PIPE).stdout
        with tarfile.open(fileobj=io.BytesIO(data)) as t:
            t.extractall(out, filter="data")          # this checkout's own files
    for d in DROP:
        p = out / d
        shutil.rmtree(p) if p.is_dir() else p.unlink(missing_ok=True)
    (out / "cpp" / "build-win").mkdir(parents=True)
    runtime = vc_runtime()
    for f in ENGINE_FILES:
        shutil.copy2(BUILD / f, out / "cpp" / "build-win" / f)
    for f in APP_FILES:
        shutil.copy2(BUILD / f, out / f)
    for f in runtime:
        shutil.copy2(f, out / f.name)
        shutil.copy2(f, out / "cpp" / "build-win" / f.name)
    embeddable_python(out / "python")
    version = (out / "VERSION").read_text().strip()
    zpath = DIST / f"Xupedal-{version}-windows.zip"
    zpath.unlink(missing_ok=True)
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in sorted(out.rglob("*")):
            if f.is_file():
                z.write(f, Path("Xupedal") / f.relative_to(out))
    size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"{out}: {size / 1e6:.0f} MB; {zpath.name}: {zpath.stat().st_size / 1e6:.0f} MB")
    installer(version)


def installer(version):
    """Xupedal-Setup-<version>.exe from the same folder (tools/desktop/xupedal.iss), when
    Inno Setup is installed."""
    iscc = next((p for p in (Path(os.environ.get("LOCALAPPDATA", "")) / "Programs/Inno Setup 6/ISCC.exe",
                             Path(r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe")) if p.exists()), None)
    if not iscc:
        print("Inno Setup not found: no installer made")
        return
    subprocess.run([str(iscc), "/Q", f"/DAppVersion={version}", str(LAB / "tools" / "desktop" / "xupedal.iss")], check=True)
    exe = DIST / f"Xupedal-Setup-{version}.exe"
    print(f"{exe.name}: {exe.stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
