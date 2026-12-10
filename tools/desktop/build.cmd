@echo off
rem SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
rem SPDX-License-Identifier: GPL-3.0-or-later
rem Builds the desktop version on Windows into cpp\build-win: Xupedal.exe (the window),
rem xupedal-engine.exe and the tools (render, namtest, namcheck, tunertest).
rem Needs Visual Studio 2022 (C++), and vcpkg in %VCPKG_ROOT% or C:\Users\<you>\vcpkg.
rem The first run downloads and builds the libraries (cpp\vcpkg.json): ~10 minutes.
setlocal
for /f "usebackq delims=" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set VS=%%i
if not defined VS (echo Visual Studio with C++ not found & exit /b 1)
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
if not defined VCPKG_ROOT set VCPKG_ROOT=%USERPROFILE%\vcpkg
cd /d "%~dp0..\.."
cmake -S cpp -B cpp/build-win -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_TOOLCHAIN_FILE=%VCPKG_ROOT%/scripts/buildsystems/vcpkg.cmake || exit /b 1
cmake --build cpp/build-win || exit /b 1
echo.
echo Built. Start the app: cpp\build-win\Xupedal.exe  (Python packages: tools\desktop\README.md)
