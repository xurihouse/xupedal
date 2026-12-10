# SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
# SPDX-License-Identifier: GPL-3.0-or-later
cmake_minimum_required(VERSION 3.16)
project(xupedal CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# No -ffast-math and no fused multiply-adds: the C++ effects are checked
# sample by sample against the Python ones (cpp/tools/compare.py).
# On Windows (MSVC, desktop version) the libraries come from vcpkg (cpp/vcpkg.json)
# and /fp:precise does the same job; the Linux engine isn't built there.
if(MSVC)
  add_compile_options(/W3 /fp:precise /utf-8 /permissive- /Zc:__cplusplus)
  add_compile_definitions(_USE_MATH_DEFINES NOMINMAX _CRT_SECURE_NO_WARNINGS)
  find_package(FFTW3 CONFIG REQUIRED)
  add_library(xupedal_fftw INTERFACE)
  target_link_libraries(xupedal_fftw INTERFACE FFTW3::fftw3)
else()
add_compile_options(-Wall -Wextra -Wno-missing-field-initializers -ffp-contract=off)

find_package(PkgConfig REQUIRED)
pkg_check_modules(PORTAUDIO REQUIRED IMPORTED_TARGET portaudio-2.0)
pkg_check_modules(FFTW REQUIRED IMPORTED_TARGET fftw3)
add_library(xupedal_fftw INTERFACE)
target_link_libraries(xupedal_fftw INTERFACE PkgConfig::FFTW)
endif()
find_package(nlohmann_json 3 REQUIRED)
find_package(Threads REQUIRED)

file(GLOB EFFECT_SOURCES CONFIGURE_DEPENDS src/effects/*.cpp)
add_library(xupedal_dsp STATIC ${EFFECT_SOURCES} src/wav.cpp src/ircatalog.cpp src/tuner.cpp)
target_include_directories(xupedal_dsp PUBLIC src)
target_link_libraries(xupedal_dsp PUBLIC xupedal_fftw Threads::Threads)

add_executable(xupedal-render src/render/main.cpp)
target_link_libraries(xupedal-render PRIVATE xupedal_dsp)

add_executable(xupedal-tunertest src/tunertest/main.cpp)
target_link_libraries(xupedal-tunertest PRIVATE xupedal_dsp)

# the engine core (cpp/src/engine): portable, shared by every host
add_library(xupedal_engine_core STATIC src/engine/core.cpp)
target_link_libraries(xupedal_engine_core PUBLIC xupedal_dsp nlohmann_json::nlohmann_json)

# the engine process: on the Pi cpp/src/platform/pi, on Windows cpp/src/platform/desktop
if(NOT WIN32)
  add_executable(xupedal-engine src/platform/pi/main.cpp)
  target_link_libraries(xupedal-engine PRIVATE xupedal_engine_core PkgConfig::PORTAUDIO)
else()
  find_package(portaudio CONFIG REQUIRED)
  add_executable(xupedal-engine src/platform/desktop/engine.cpp)
  target_link_libraries(xupedal-engine PRIVATE xupedal_engine_core portaudio ws2_32 winmm)
  # Xupedal.exe: the desktop window (WebView2) that starts webapp.py and shows the page
  find_package(unofficial-webview2 CONFIG REQUIRED)
  add_executable(Xupedal WIN32 src/platform/desktop/app.cpp src/platform/desktop/app.rc)
  target_link_libraries(Xupedal PRIVATE unofficial::webview2::webview2 ws2_32 shell32 ole32 dwmapi)
  # xupedal-decode.exe: riff uploads (MP3, M4A, FLAC, ...) with Windows' own decoders; Media
  # Foundation is loaded at run time (mfuuid only holds the GUIDs)
  add_executable(xupedal-decode src/platform/desktop/decode.cpp)
  target_link_libraries(xupedal-decode PRIVATE ole32 mfuuid)
endif()

# NeuralAmpModelerCore (MIT): runs the neural captures in nam/ (NAM files).
# Pinned to v0.6.0, the first release that loads format 0.7.0 and the A2
# "SlimmableContainer". Only its NAM/ sources are built here, as a static
# library; Eigen comes from apt (libeigen3-dev) and json.hpp is our system
# nlohmann_json. Its submodules (Eigen, AudioDSPTools) are not fetched.
include(FetchContent)
FetchContent_Declare(nam_core
  GIT_REPOSITORY https://github.com/sdatkinson/NeuralAmpModelerCore.git
  GIT_TAG v0.6.0
  GIT_SHALLOW TRUE
  GIT_SUBMODULES ""
  SOURCE_SUBDIR do-not-add)                       # fetch only; we build the sources ourselves
FetchContent_MakeAvailable(nam_core)
find_package(Eigen3 3.4 REQUIRED NO_MODULE)
file(GLOB NAM_SOURCES ${nam_core_SOURCE_DIR}/NAM/*.cpp ${nam_core_SOURCE_DIR}/NAM/*/*.cpp)
add_library(nam STATIC ${NAM_SOURCES})
target_include_directories(nam SYSTEM PUBLIC ${nam_core_SOURCE_DIR} $<TARGET_PROPERTY:nlohmann_json::nlohmann_json,INTERFACE_INCLUDE_DIRECTORIES>/nlohmann)
target_link_libraries(nam PUBLIC Eigen3::Eigen nlohmann_json::nlohmann_json)
target_compile_definitions(nam PUBLIC NAM_ENABLE_A2_FAST)
# the network is float maths that isn't compared sample by sample: let it fuse
# multiply-adds, and tune for the Pi 5's Cortex-A76 (NEON is always on for arm64)
if(MSVC)
  target_compile_options(nam PRIVATE /O2 /fp:contract /W0)
else()
  target_compile_options(nam PRIVATE -O3 -ffp-contract=fast -mcpu=native -w)
endif()
# whole archive: the library registers its model types in static initialisers,
# which the linker would otherwise drop ("No config parser registered")
target_link_libraries(xupedal_dsp PUBLIC "$<LINK_LIBRARY:WHOLE_ARCHIVE,nam>")

add_executable(xupedal-namtest src/namtest/main.cpp)
target_link_libraries(xupedal-namtest PRIVATE xupedal_dsp)

# checks an uploaded .nam (USER pedals) in its own process: run by webapp.py
add_executable(xupedal-namcheck src/namcheck/main.cpp)
target_link_libraries(xupedal-namcheck PRIVATE xupedal_dsp nlohmann_json::nlohmann_json)
