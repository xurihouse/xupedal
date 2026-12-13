# Xupedal engine protocol (version 1)

The contract between the web server (`webapp.py`) and the audio engine, the
C++ program `cpp/build/xupedal-engine` (the Python engine, engine.py, was
removed on 2026-11-30). Whatever implements this document can be the engine
without changes to the web server.

Two channels:

- **Control and status:** one Unix domain stream socket. Messages are UTF-8
  JSON objects, one per line (`\n`), each with a `"type"`. No other framing,
  no binary data, no pickling.
- **Audio-rate data:** POSIX shared memory (`shm_open("/<name>")`, which on
  Linux is the file `/dev/shm/<name>`). Little-endian, fixed layouts below.

Rate and block size are fixed: **48000 Hz, 64-sample blocks** (1.33 ms).

## 1. Process life

- The web server starts the engine as a child process:
  `cpp/build/xupedal-engine --child --sock /tmp/xupedal-engine.sock --root <repo>`
  (socket path: `XUPEDAL_ENGINE_SOCK`, default `/tmp/xupedal-engine.sock`;
  `--root`: the folder that holds `irs/`, default: two levels above the binary).
- The engine creates the shared-memory rings, then listens on the socket
  (removing a stale socket file first, permissions 0600) and accepts **one**
  connection: the web server, which retries connecting every 0.1 s for up
  to 15 s.
- With `--child`: the engine ignores SIGINT (Ctrl-C in the terminal goes to
  the web server, which sends `quit`) and exits when the web server
  disconnects. SIGTERM always makes it exit cleanly.
- On exit it closes the audio device, removes its shared-memory rings and the
  socket file, and prints a session line (blocks, dropouts, worst callback,
  blocks over budget, stream reopens).
- If the engine dies, the web server shows "engine stopped" on the page,
  waits 1 s, starts it again and sends the whole state again (section 3,
  "after hello").
- Environment the engine reads: `XUPEDAL_ENGINE_SOCK`, `XUPEDAL_RT` (`0` = no
  real-time priority), `XUPEDAL_ENGINE_CPU` (CPU core to pin the engine to,
  default `3`; empty = don't pin).

## 2. Engine -> web server

### hello (once, first message after connecting)

```json
{"type":"hello","protocol":1,"rate":48000,"block":64,"pid":1234,"impl":"cpp",
 "shm":{"taps":"xupedal-taps","listen":"xupedal-listen","rec":"xupedal-rec"}}
```

`impl`: `"cpp"`. The web
server opens the three rings named in `shm` (section 4). At the first start
it then asks for the library, the IR catalogue and the NAM catalogue (section 3, requests),
loads the board, and sends the whole state; after a restart it sends the
whole state at once.

### reply

The answer to a request (section 3): the request's `req` number and the
fields listed there, or `"error"` with a reason.

```json
{"type":"reply","req":7,"resp":[...],"transfer":null}
{"type":"reply","req":8,"error":"not a known IR: x.wav"}
```

### status (about 25 per second)

```json
{"type":"status",
 "audio":"live",            // "live": an audio interface is open; "none": no interface
 "latency":[8.0,8.0],       // in/out ms of the open stream, or null
 "device":"Scarlett Solo USB",   // id of the open device (null: none), see devices
 "device_name":"Scarlett Solo USB", // its name to show (null: none)
 "want_device":"",          // the chosen device ("" = automatic)
 "input":1,                 // the guitar's input, 0-based (input 2 here)
 "inputs":2, "outputs":2,   // channels opened (0 when none is open)
 "audio_note":"",           // why nothing is open, e.g. "Scarlett 16i16 4th Gen opened, but no audio comes through it"
 "rt":"fifo 70",            // the audio thread's scheduling, for information
 "buffer":64,               // desktop only: the open stream's driver buffer in samples (64, 128 or 256)
 "load":31.2,               // mean callback time since the last status, % of 1.33 ms
 "cb_max_ms":0.71,          // worst callback since the last status
 "worst_ms":1.08,           // worst callback since the engine started
 "dropouts":0,              // input overflows + output underflows, since start
 "blocks":17862, "over":0,  // blocks processed / over 1.33 ms, since start
 "reopens":0,               // stream reopened after dropout storms
 "peak_in":-46.7,           // dBFS, guitar (or riff) in, since the last status
 "peak_out":-28.6,          // dBFS, the board's output, since the last status
 "scope_peak":0.0123,       // linear, louder of the tapped pedal's in/out since the last status
 "scope_id":"p2",           // pedal tapped into the taps ring, null if none
 "src":"guitar",            // the source playing: "guitar", "rec:take" or the riff's id
 "loop":true, "src_pos":1.2, "src_len":5.0,     // riff position and length, seconds
 "playing":true,            // a riff is playing (false: paused, stopped, or played once with loop off)
 "ab":false,                // Hear dry on
 "dest":"phones",           // phones | browser | both
 "rec":{"on":false,"secs":0.0,"max":30,"peak":0.0,"take":null},
                            // recording: running, length so far, limit, peak,
                            // length of the unsaved take (null: none)
 "tuner":{"on":false}}      // the tuner, see below
```

`tuner` while the tuner is on (`tuner` message, section 3): the pitch of the
input before the chain (the guitar, or the riff playing), one estimate per
status message (YIN over the latest 2848 samples, 59 ms; cpp/src/tuner.cpp):

```json
"tuner":{"on":true,"note":"A","octave":2,"cents":-3.4,"hz":109.78,"confidence":0.97,"level_db":-31.2}
"tuner":{"on":true,"note":null,"level_db":-70.5}      // too quiet, or no clear pitch
```

`note`: C, C#, D, D#, E, F, F#, G, G#, A, A#, B (sharps only); `octave`:
scientific pitch (A4 = 440 Hz, the low E string is E2); `cents`: -50..+50
from that note (A4 = 440 Hz); `confidence`: 0..1 (1 minus YIN's normalised
difference at the period; above ~0.9 is a clean note); `level_db`: RMS of
the window in dBFS (under about -63 dBFS counts as silence). Range 60 Hz to
2.4 kHz.

The web server never waits for status; it uses the latest one.

### rec_done

```json
{"type":"rec_done","frames":99328}
{"type":"rec_done","frames":0,"why":"too short (under 0.5 s): not kept"}
```

A recording ended (`rec_stop`, a source change, 30 s full, or the Scarlett
went away). With `frames` > 0 the take is in the rec ring (samples 0 to
`frames`-1, 3 ms fades at both ends) and is now the source (`"rec:take"`,
looped).

### devices

```json
{"type":"devices","devices":[
  {"id":"vc4-hdmi-0","name":"Pi HDMI 1","in":0,"out":2,"default_input":0},
  {"id":"Scarlett Solo USB","name":"Scarlett Solo USB","in":2,"out":2,"default_input":1}]}
```

Every sound card the Pi has (read from `/proc/asound`, checked once a
second), sent when the list changes and after each `audio_device`. `id`: the
card's name, the same after a replug; `in` / `out`: channels at 48 kHz (0:
that direction is missing; only a device with both can be opened);
`default_input`: the guitar's input (0-based) when none was chosen: 1 on a
Scarlett Solo (input 1 is its mic input), else 0. The desktop engine adds
`asio`: true for an ASIO driver (the page labels it "low latency", the others
"slower").

### note

```json
{"type":"note","text":"Recording needs an audio interface and the live guitar as the source."}
```

Something the person should read; the web server shows it on the page.

## 3. Web server -> engine

Unknown types are ignored. Ids are the board's pedal ids (`"p1"`, ...).

| type | fields | what the engine does |
|---|---|---|
| `board` | `chain`, `complete`, `fade` | New chain, see below. |
| `set` | `id`, `key`, `value` | Set one knob (value already clamped to the knob's range). Ignored if the pedal isn't in the chain. |
| `bypass` | `id`, `on` | Bypass (`true`) or engage a pedal in the chain. |
| `cab` | `id`, `ir_file` | Load another impulse response for a God's Cab in the chain: `ir_file` is relative to `irs/` (48 kHz WAV, normalised to unit energy). Load it off the audio thread, swap IR and filter memory together. |
| `nam` | `id`, `nam_file` | Load another capture for a capture pedal (`NamTS9`, `NamCentaur`, `NamJCM800`, `NamRAT`) in the chain: `nam_file` is relative to `nam/` and must be one of that pedal's files (`nam_catalog`, `pedal`). Load, reset (48 kHz, 64-sample blocks) and prewarm it off the audio thread; while audio runs, the new model first runs on the playing input for 40 ms, then crossfades in over 31 ms (both networks run meanwhile); a bypassed pedal swaps at once. A second `nam` for the same pedal waits for the running crossfade to end. Of several `nam` messages for one pedal that arrive together, only the last is loaded. Not loaded: a `note`, the old capture keeps playing. |
| `scope` | `id` (or null) | Tap this pedal's input and output into the taps ring (channels 2, 3). |
| `source` | `id`, `loop`, and for a riff `shm`, `frames` | Play a source instead of the guitar: `"guitar"`, `"rec:take"` (the last recording), or a riff whose samples are in the shared-memory file `shm` (section 4.4). |
| `restart` | | Play the riff from the start. |
| `play` | `on` | Play (`true`) or pause the riff: paused = silence into the board (tails ring out), position kept. Play after it played once (loop off) starts again from the start. |
| `stop` | | Pause the riff and go back to the start. |
| `seek` | `t` | Jump to `t` seconds (rounded down to a block; clamped to the riff), playing or paused as before; after it played once it stays paused. |
| `loop` | `on` | Loop the riff, or play it once, then silence and `playing` false. Only changes what happens at the end: it never starts or stops the sound. |
| `ab` | `dry` | Hear dry: crossfade (11 ms) to the dry input at the board's loudness (mean square over ~3 s, tracked all the time). |
| `dest` | `to` | `"phones"` (Scarlett only), `"browser"` (Scarlett silent), `"both"`. Only the Scarlett output changes; the listen ring always gets the sound. |
| `tuner` | `on` | Tuner on: pitch readings in every `status` (see there) and the output muted, like a stage tuner (Scarlett and listen ring, 10 ms ramp). Off: readings stop, sound back (10 ms ramp). The web server keeps it on while at least one page has its tuner open, and turns it off when the last such page goes away. |
| `audio_device` | `device`, `inputs` | The audio interface (input and output are the same device): `device` = a `devices` id, or `""` = automatic (keep the open one while it's there, else the first with an input and an output). `inputs`: `{device id: guitar input, 0-based}` chosen so far; a device not in it uses its `default_input`. A new input on the open device switches at the next block; another device closes the stream and opens that one. The engine opens all of the device's inputs (up to 64) and up to 2 outputs (the same signal on both). A device that opens but never delivers a block (seen: a Scarlett 16i16 4th Gen in Easy Start mode) is retried every 3 s, with `audio_note` saying so. Desktop only: `buffer` = the driver buffer in samples (64, 128 or 256; default 64): the callback runs the core once per 64 samples of it, so the effects still see 64-sample blocks; a new size reopens the stream. The Pi's engine ignores it. |
| `rec_start` | | Record the dry guitar into the rec ring, up to 30 s. Only with the Scarlett live, the guitar as source and no recording running; otherwise send a `note`. |
| `rec_stop` | | Finish the recording (answer: `rec_done`). |
| `take_saved` | `id` | The web server saved the take as a riff with this id: forget the take; if it is playing, it keeps playing under the new id. |
| `take_discard` | | Forget the take; if it is playing, go back to the guitar. |
| `quit` | | Close everything and exit. |
| `library`, `ir_catalog`, `ir_rescan`, `nam_catalog`, `nam_rescan`, `theory`, `cab_view` | `req`, ... | Requests: see below. |

### Requests (answered with a `reply`)

Each carries a number `req` chosen by the web server; the engine answers
with `{"type":"reply","req":<same>, ...}`. They run in the control thread on
throw-away effect objects, never on the ones that process audio.

| type | fields | reply fields |
|---|---|---|
| `library` | | `effects`: every effect, in the Library's order (below), then the USER pedals (`nam/user/`, in the order they were created); a built-in capture pedal with no file in `nam/` carries `"missing": true` (no theory curves; since 2026-12-10, before that it was left out) |
| `ir_rescan` | | Read `irs/` again (the page's "Look for new files", 2026-12-10). Reply: `irs` (how many usable IR files there are now); ask `ir_catalog` again afterwards. In the control thread. |
| `nam_rescan` | | Read `nam/` again (the web server added, changed or deleted a USER pedal; 2026-12-05): the catalogue and the USER pedals. The running chain keeps its loaded captures; ask `library` and `nam_catalog` again afterwards. Reply: `pedals` (how many USER pedals there are). Takes ~0.5 s (every `.nam` file's metadata is read), in the control thread. |
| `nam_catalog` | | `entries`: every `.nam` file under `nam/`, `{"path","pedal","name","gear","by","gear_type","setting","detail","arch","loudness","gain_db"}` (+ `"knobs"` for a stepped pedal) (`path` relative to `nam/`; `pedal`: the effect type that plays it, from its folder (`TS9/` -> `NamTS9`, `Centaur/` -> `NamCentaur`, `JCM800/` -> `NamJCM800`, `RAT/` -> `NamRAT`), `""` for none (also the older of two RAT files captured at the same knobs); `gear_type`: metadata, `"amp_cab"` = amp and cabinet in one capture; `knobs`: RAT only, the Distortion / Filter values the file was captured at, e.g. `{"distortion": 6, "filter": 6}`; `name`, `gear`, `by`, `loudness` (dB or null): the file's metadata; `setting`/`detail`: the Setting selector's text, e.g. `"Drive 5 · Tone 6 · Level 5"` / `"Mid gain"` + `"Gain 5 · Treble 5 · Output 10"`; `gain_db`: the level-match gain, target - loudness; a USER pedal's file without loudness: 0, no level match), in the selector's order; `default`: each capture pedal's default file (`""`: no files). USER pedals' files: `path` `user/<slug>/<file>.nam`, `pedal` `User:<slug>` when its `pedal.json` lists the file (else `""`), `setting` the name given in the app, ordered as in `pedal.json`; `nam/user/.incoming/` (uploads being checked) is skipped |
| `ir_catalog` | | `entries`: every IR file, `{"mic","ts","dist","pos","pres","path"}` (`pos` null for far/room mics; `path` relative to `irs/`) |
| `theory` | `fx` (type), `values` (knob values), `freqs` (Hz), `transfer_n` | `resp`: dB at each of `freqs`, or null; `transfer`: `{"in","label","y"}` (`y` at `transfer_n` evenly spaced inputs from `-in` to `+in`), or null |
| `cab_view` | `ir_file` | `file`, `sel` (the IR's mic/ts/dist/pos/pres), `taps`, `ms`, `ms999` (ms until 99.9 % of the energy), `macs` (multiply-adds per second, direct), `resp_f`/`resp_db` (160 points, 1/12-octave smoothed, 0 dB = loudest), `ir10` (first 10 ms, peak = 1) |

A library entry:

```json
{"type":"Overdrive","name":"Overdrive","kind":"overdrive","origin":"theory","source":"",
 "description":"...","learn":"...",
 "params":{"drive_db":{"default":42.0,"min":0.0,"max":48.0,"unit":"dB"},
           "tone_hz":{"default":3000.0,"min":1000.0,"max":8000.0,"unit":"Hz"}, ...},
 "transfer_in":0.1,"transfer_label":"out = level · tanh(drive · in)",
 "eq_bands":null,"curves":{"resp":true,"transfer":true}}
```

USER pedals (made in the app from uploaded `.nam` files, 2026-12-05): type
`User:<slug>`, `origin` `"user"`, knobs `input_db` and `level_db` (like the TS9),
`name`, `short_name`, `kind`, `description`, `source`, `learn` from
`nam/user/<slug>/pedal.json` (written by the web server's `userpedals.py`; the
engine only reads it). In `board` they are capture pedals like the others
(`nam_file` = `user/<slug>/<file>.nam`).

`params` keeps the knobs' order (the order the page shows them); a knob has
`label` only if it has a pedal-style name. `short_name` (only if the name is
too long for a Board card, e.g. `"Centaur"`): the name on the card. `eq_bands` (the EQ only):
`[["b100_db",100], ...]`. `curves`: which theory curves the effect has, so the
web server only asks `theory` for those. `resp_label` / `resp_note` (only if set; 2026-12-12): the
frequency response's caption and note in the pedal view, when the drive pedals'
default ("small-signal, before clipping") would be wrong.

### board

```json
{"type":"board","complete":true,"fade":false,
 "chain":[
   {"id":"p1","type":"Boost","bypass":true,"values":{"gain_db":6.0}},
   {"id":"p2","type":"Overdrive","bypass":false,"values":{"drive_db":42.8,"tone_hz":3000.0,"level_db":-21.6}},
   {"id":"p3","type":"IRCab","bypass":false,"values":{"trim_db":-7.5},
    "ir_file":"SM57/NO-TS/57_1_inch_cone_near_pres_3.wav"},
   {"id":"p4","type":"NamTS9","bypass":false,"values":{"input_db":0.0,"level_db":0.0},
    "nam_file":"TS9/Ibanez-TS9-D5-T6-L5.nam"}]}
```

- `chain`: only the pedals on the cable path, in signal order. A capture
  pedal carries `nam_file` (missing or not loadable: its default capture). Types and knob
  names are the effects in `cpp/src/effects/registry.cpp` (`Boost`, `Overdrive`,
  `Chorus`, `EQ`, `CabSim`, `IRCab`, ...) and their `params`.
- `complete`: false = the cables don't reach the output: output silence.
- Build new effects **off the audio thread**, then swap the whole chain in
  one step (the audio thread sees either the old chain or the new one).
- `fade: false` (cables changed, a pedal added or removed): a pedal that is
  already running with the same id and type (and the same `ir_file` or
  `nam_file`) is kept,
  with its filter and delay memory, and only gets the new values.
- `fade: true` (a preset was loaded): build everything new, fade the output
  to silence over 20 ms, swap, fade back in over 20 ms.

### After hello

The web server sends, in this order: `audio_device`, `board` (fade false), `scope`, `dest`,
`ab`, `tuner`, `source` (with the current `loop`; a recording that was playing is
lost with the old engine, so the guitar instead).

## 4. Shared memory

All rings are created (and truncated) by the engine at startup, permissions
0600, and removed when it exits. Only the engine writes them; the web server
maps them read-only.

### 4.1 Ring header (64 bytes, all rings)

| offset | type | field |
|---|---|---|
| 0 | u32 | magic `0x4C445058` ("XPDL" as little-endian bytes) |
| 4 | u32 | protocol version, 1 |
| 8 | u32 | sample rate, 48000 |
| 12 | u32 | channels |
| 16 | u32 | length: samples per channel |
| 20 | u32 | reserved, 0 |
| 24 | u64 | write index (see each ring) |
| 32 | 32 bytes | reserved, 0 |

Then the samples: `channels` blocks of `length` float32 each, channel after
channel (channel c starts at byte `64 + c * length * 4`). File size =
`64 + channels * length * 4`.

The engine writes a block's samples first and the write index after (an
aligned 8-byte store). Readers take the write index, then read; samples
near the write position may be overwritten while being read, which only
matters for display (the web server never relies on them for audio it
plays back, except the listen ring, which it reads behind the write index).

### 4.2 `xupedal-taps`: what the page draws

- channels 4, length 8192 (170 ms), write index = frames written since the
  engine started (all four channels together).
- Sample n of a channel is at index `n % 8192`.
- ch 0: the board's input (guitar or riff); ch 1: the board's output (before
  Hear dry and the fade); ch 2: the input of the pedal named in `scope`;
  ch 3: its output. Channels 2 and 3 are zeros when no pedal is tapped.
- The web server reads the newest 4096 samples about 25 times a second for
  the waveform and the spectrum.

### 4.3 `xupedal-listen`: "Play on this device"

- channels 1, length 65536 (1.37 s), write index = frames written since the
  engine started.
- The final output (after Hear dry and the fade), whatever `dest` says.
- The web server sends each listening page the samples between its last
  position and the write index every 40 ms, as 16-bit PCM.

### 4.4 Riff samples (`xupedal-src-*`, web server -> engine)

- Written by the web server for each `source` message with a riff: a file
  `/dev/shm/xupedal-src-<pid>-<n>` holding `frames` float32 samples (48 kHz
  mono, whole 64-sample blocks), **no header**.
- The engine maps it and unlinks it at once (it then owns the memory; the
  file disappears when the engine lets go of it or dies). Names must start
  with `xupedal-src-` and contain no `/`.
- The web server removes leftover `xupedal-src-*` files when it starts and
  stops.

### 4.5 `xupedal-rec`: the recording

- channels 1, length 1 440 000 (30 s).
- Write index = frames recorded in the current take (not modulo: recording
  stops at the end of the buffer).
- After `rec_done` with `frames` = n, samples 0 to n-1 are the take (with
  3 ms fades); the web server copies them out to save the take as a WAV file
  in `riffs/`. A new `rec_start` overwrites it.

## 5. Real-time rules for the engine

- The audio thread never allocates, never takes locks the control thread
  can hold for long, never does file or socket I/O.
- Everything slow (building effects, reading IR files, mapping riff samples)
  happens in the control thread, which then swaps a pointer.
- Knob changes: `set` stores the new value where the audio thread finds it at
  the start of its next block (an atomic plus a version number in the C++
  engine); the audio thread then recomputes that effect's coefficients itself,
  without allocating. Swapped-out chains, sources and IR kernels are freed
  by the control thread after the audio thread has finished two more blocks.
- Both engines give their audio thread SCHED_FIFO priority 70 (allowed without
  sudo for the `audio` group, `ulimit -r` 95 on the Pi) and pins the whole
  engine process to CPU core 3; `XUPEDAL_RT=0` and `XUPEDAL_ENGINE_CPU=`
  turn these off.
