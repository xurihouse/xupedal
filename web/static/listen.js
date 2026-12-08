// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Header transport: source picker (guitar or a riff), the riff player (play /
// pause, stop, a position bar to click or drag, loop; Space plays / pauses),
// Hear dry; and where you hear it: the interface on/off, and This browser (a
// speaker button that opens mute + volume, like a desktop volume flyout). The Pi does all the DSP; it streams its
// output over /ws/audio as 16-bit PCM at 48 kHz, in 40 ms chunks. The page
// runs on plain http, where AudioWorklet isn't allowed, so each chunk becomes
// an AudioBuffer scheduled to start exactly where the previous one ends,
// LEAD seconds in the future (a jitter buffer against network hiccups).

const LEAD = 0.3;                 // seconds between arriving and playing
// This browser's sound: on/off and a volume (a Web Audio gain after the
// stream; the Pi's output doesn't change). Both remembered in this browser.
// A new browser starts off (no surprise sound on a phone); turned on, at
// -12 dB, because the sweep or a loud board can be loud. On = the Pi streams
// to this browser; off = it doesn't (no Wi-Fi traffic).
const VOL_DEFAULT = -12, VOL_MIN = -48;
let volDb = VOL_DEFAULT, browserOn = false;
try {
  const v = parseFloat(localStorage.getItem('xupedal.browserVolDb'));
  if (isFinite(v)) volDb = Math.max(VOL_MIN + 1, Math.min(0, v));
  browserOn = localStorage.getItem('xupedal.browserOn') === '1';
} catch (e) {}
let actx = null, lgain = null, lws = null, listenOn = false, nextT = 0, lateCount = 0, dropCount = 0;
let lastT = null;                 // last transport state from the Pi
let noteTimer = null;

// ------------------------------------------------------------ source picker
let sourcesKey = '';
function fillSources(list) {
  const sel = $('src'), cur = sel.value || (lastT && lastT.src);
  const key = JSON.stringify(list || []);
  sel.disabled = false;
  riffList = list || [];
  if (riffPanelOpen()) renderRiffList();
  if (key === sourcesKey) return;      // unchanged: don't rebuild an open dropdown
  sourcesKey = key;
  sel.innerHTML = '';
  for (const s of list || []) {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = s.name + (s.why ? ' (' + s.why + ')' : '');
    o.disabled = !!s.why;
    sel.append(o);
  }
  if (cur) sel.value = cur;
}

const mmss = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

function showTransport(m) {
  lastT = m;
  const sel = $('src');
  if (document.activeElement !== sel && sel.value !== m.src && m.src) sel.value = m.src;
  const riff = m.src !== 'guitar';
  showPlayer(m, riff);
  // the interface's output: on/off, only when an interface is there
  const live = m.audio === 'live', ib = $('iface');
  ib.hidden = !live;
  if (live) {
    const name = devShort(), on = m.dest !== 'browser';
    if (ib.querySelector('span').textContent !== name) ib.querySelector('span').textContent = name;
    if (ib.getAttribute('aria-pressed') !== String(on)) {
      ib.setAttribute('aria-pressed', String(on));
      ib.title = `${(m.dev && m.dev.device_name) || name}: output ${on ? 'on' : 'off'} (its own knob sets the level)`;
    }
  }
  riffsFrame(m);
  // one hint at a time, unless a note from the Pi is showing
  if (noteTimer) return;
  let hint = '';
  if (!live && !riff) hint = 'No audio interface: pick a riff as the source, and turn up This browser (the speaker) to hear it here.';
  if ($('tpmsg').textContent !== hint) $('tpmsg').textContent = hint;
}
// the riff player: only while a riff is the source
let seeking = null;               // while dragging the bar: the position shown (s)
function showPlayer(m, riff) {
  const pl = $('player');
  if (pl.hidden !== !riff) pl.hidden = !riff;
  if (!riff) return;
  const playing = !!m.playing, len = m.src_len || 0;
  if (pl.classList.contains('playing') !== playing) {
    pl.classList.toggle('playing', playing);
    const t = playing ? 'Pause (Space)' : 'Play (Space)';
    $('pl-play').title = t; $('pl-play').setAttribute('aria-label', t);
  }
  $('loop').setAttribute('aria-pressed', String(!!m.loop));
  showPos(seeking != null ? seeking : Math.min(m.src_pos || 0, len), len);
}
function showPos(t, len) {
  const f = len ? Math.max(0, Math.min(1, t / len)) * 100 + '%' : '0%';
  $('pl-fill').style.width = f;
  $('pl-knob').style.left = f;
  const bar = $('pl-bar');
  bar.setAttribute('aria-valuemax', String(len));
  bar.setAttribute('aria-valuenow', String(Math.round(t * 10) / 10));
  const pos = len ? mmss(t) + ' / ' + mmss(len) : '';
  if ($('srcpos').textContent !== pos) $('srcpos').textContent = pos;
}
function playPause() { if (lastT && lastT.src !== 'guitar') send({ type: 'play', on: !lastT.playing }); }

function transportNote(text) {
  $('tpmsg').textContent = text;
  $('tpmsg').classList.toggle('bad', String(text).startsWith('Too heavy for the Pi'));   // the CPU refusal: red
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { noteTimer = null; $('tpmsg').textContent = ''; if (lastT) showTransport(lastT); }, 5000);
}
function transportOffline() { $('src').disabled = true; }

// ------------------------------------------------------------- listen here
function openAudioSocket() {
  lws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/audio');
  lws.binaryType = 'arraybuffer';
  lws.onmessage = e => playChunk(new Int16Array(e.data));
  lws.onclose = e => {
    lws = null;
    if (e.code === 4401) { location.href = '/login'; return; }
    if (listenOn) setTimeout(() => { if (listenOn && !lws) openAudioSocket(); }, 1500);
  };
}

function listenStart() {
  // The AudioContext is made inside the click (browsers only allow sound
  // after a user gesture). Ask for 48 kHz so no resampling is needed.
  if (!actx) {
    try { actx = new AudioContext({ sampleRate: 48000 }); } catch (e) { actx = new AudioContext(); }
    lgain = actx.createGain();
    lgain.gain.value = volGain();
    lgain.connect(actx.destination);
  }
  actx.resume();
  listenOn = true; nextT = 0;
  if (!lws) openAudioSocket();
  syncBrowserUI();
}
function listenStop() {
  listenOn = false;
  if (lws) { lws.onclose = null; lws.close(); lws = null; }
  if (actx) actx.suspend();
  syncBrowserUI();
}

function playChunk(i16) {
  if (!listenOn || !actx) return;
  const n = i16.length;
  const buf = actx.createBuffer(1, n, 48000);      // played at 48 kHz whatever the device rate
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = i16[i] / 32768;
  const now = actx.currentTime;
  // ran dry (network hiccup): start again LEAD from now (a short gap)
  if (nextT < now + 0.01) { nextT = now + LEAD; lateCount++; }
  // too far ahead (a burst arrived, or the Pi's clock runs a hair faster than
  // this device's): drop this chunk, so the delay shrinks back. Restarting
  // the schedule instead would play over chunks already queued.
  else if (nextT > now + LEAD + 0.2) { dropCount++; return; }
  const src = actx.createBufferSource();
  src.buffer = buf;
  src.connect(lgain);
  src.start(nextT);
  nextT += n / 48000;
}

const volGain = () => browserOn ? Math.pow(10, volDb / 20) : 0;
// inside a tap or click: make or wake the AudioContext (browsers only make
// sound after a user gesture)
function ensureAudio() {
  if (!actx) {
    try { actx = new AudioContext({ sampleRate: 48000 }); } catch (e) { actx = new AudioContext(); }
    lgain = actx.createGain();
    lgain.gain.value = volGain();
    lgain.connect(actx.destination);
  }
  if (actx.state !== 'running' && browserOn) actx.resume();
}
// on/off and volume: stream or not, glide the gain, remember, redraw
function setBrowser(on, db) {
  if (db !== undefined) volDb = Math.max(VOL_MIN, Math.min(0, db));
  if (volDb <= VOL_MIN) { on = false; volDb = VOL_DEFAULT; }   // slid to the bottom = off
  browserOn = on;
  try { localStorage.setItem('xupedal.browserVolDb', String(volDb)); localStorage.setItem('xupedal.browserOn', on ? '1' : '0'); } catch (e) {}
  if (on && !listenOn) listenStart();
  else if (!on && listenOn) listenStop();
  if (lgain) lgain.gain.setTargetAtTime(volGain(), actx.currentTime, 0.02);   // glide: no zipper noise
  syncBrowserUI();
}
// every copy of the controls (the header flyout, the output node's menu)
function syncBrowserUI() {
  const pending = browserOn && !listenOn;               // on, but the page needs a tap first (after a reload)
  const txt = browserOn ? volDb + ' dB' : 'off';
  const say = !browserOn ? 'This browser: sound off' : pending ? `This browser: ${txt} (tap anywhere to resume)` : `This browser: ${txt}`;
  for (const b of document.querySelectorAll('.bv-btn, .bv-mute')) {
    b.dataset.on = String(browserOn);
    b.classList.toggle('pending', pending);
  }
  $('spk').title = say; $('spk').setAttribute('aria-label', say);
  for (const b of document.querySelectorAll('.bv-mute')) { b.title = browserOn ? 'Sound off' : 'Sound on'; b.setAttribute('aria-label', b.title); }
  for (const r of document.querySelectorAll('.bv-range')) { if (document.activeElement !== r || !browserOn) r.value = browserOn ? volDb : VOL_MIN; r.title = 'This browser only: ' + txt; }
  for (const t of document.querySelectorAll('.bv-txt')) t.textContent = txt;
  if (window.updateNodeLabels) updateNodeLabels();
}
function showSpk(on) {
  const pop = $('spk-pop');
  pop.hidden = !on;
  $('spk').setAttribute('aria-expanded', String(on));
  if (!on) return;
  pop.style.right = '0px';                              // under the button, right edges lined up...
  const r = pop.getBoundingClientRect();
  if (r.left < 8) pop.style.right = (r.left - 8) + 'px'; // ...unless that runs off the left of the screen
}

window.addEventListener('DOMContentLoaded', () => {
  syncBrowserUI();
  $('spk').onclick = () => {
    ensureAudio();
    if (browserOn && !listenOn) listenStart();
    showSpk($('spk-pop').hidden);
  };
  $('iface').onclick = () => send({ type: 'iface', on: $('iface').getAttribute('aria-pressed') !== 'true' });
  // the controls, wherever they are (header flyout, output node menu)
  document.addEventListener('click', e => {
    const b = e.target.closest('.bv-mute');
    if (!b) return;
    ensureAudio();
    setBrowser(!browserOn);
  });
  document.addEventListener('input', e => {
    if (!e.target.classList.contains('bv-range')) return;
    ensureAudio();
    const v = parseFloat(e.target.value);
    setBrowser(v > VOL_MIN, v);
  });
  document.addEventListener('dblclick', e => { if (e.target.classList.contains('bv-range')) setBrowser(true, VOL_DEFAULT); });
  // after a reload: on, but browsers wait for a gesture: the first tap anywhere resumes it
  document.addEventListener('pointerdown', () => { if (browserOn && !listenOn) { ensureAudio(); listenStart(); } }, true);
  document.addEventListener('pointerdown', e => {
    if (!$('spk-pop').hidden && !e.target.closest('.tp-spk')) showSpk(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('spk-pop').hidden) showSpk(false); });
  $('src').onchange = () => send({ type: 'source', id: $('src').value });
  $('src').onfocus = () => send({ type: 'sources' });          // rescan riffs/ when the picker is opened
  $('loop').onclick = () => send({ type: 'loop', on: !(lastT && lastT.loop) });
  $('pl-play').onclick = playPause;
  $('pl-stop').onclick = () => send({ type: 'stop' });
  // the bar: press to jump there, drag to move, the jump is sent on release
  const bar = $('pl-bar');
  const at = e => { const r = bar.getBoundingClientRect(), len = (lastT && lastT.src_len) || 0;
                    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len; };
  bar.onpointerdown = e => {
    if (!lastT || !lastT.src_len) return;
    bar.setPointerCapture(e.pointerId);
    seeking = at(e); showPos(seeking, lastT.src_len);
  };
  bar.onpointermove = e => { if (seeking != null) { seeking = at(e); showPos(seeking, lastT.src_len); } };
  const release = e => {
    if (seeking == null) return;
    send({ type: 'seek', t: at(e) });
    setTimeout(() => { seeking = null; }, 120);       // until the Pi's position catches up
  };
  bar.onpointerup = release;
  bar.onpointercancel = () => { seeking = null; };
  bar.onkeydown = e => {                              // ← / → : 1 s back / ahead
    if (!lastT || !lastT.src_len || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault(); e.stopPropagation();
    send({ type: 'seek', t: Math.max(0, (lastT.src_pos || 0) + (e.key === 'ArrowRight' ? 1 : -1)) });
  };
  // Space: play / pause the riff, anywhere except while typing
  window.addEventListener('keydown', e => {
    if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (!lastT || lastT.src === 'guitar') return;
    e.preventDefault();                               // no page scroll, no click on a focused button
    if (!e.repeat) playPause();
  });
  window.addEventListener('keyup', e => {             // a focused button would still click on keyup
    if (e.key === ' ' && lastT && lastT.src !== 'guitar' && e.target.closest('button')) e.preventDefault();
  });
});
