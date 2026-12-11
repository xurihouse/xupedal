// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Xupedal Web lab: connection, shared state, tabs, status bar.
// The Pi sends data; everything is drawn here. Views: board.js, library.js, pedal.js.

// effect type colours from design/DESIGN.md: [main, light, dark/border, label]
const TYPES = {
  boost:      ['#F5D547', '#FBE89A', '#4A4214', 'BOOST', 'Boost'],
  overdrive:  ['#3DDC84', '#9CF0C0', '#145234', 'OVERDRIVE', 'Overdrive'],
  distortion: ['#F0365F', '#FFA3B8', '#5C1426', 'DISTORTION', 'Distortion'],
  fuzz:       ['#FF5FB0', '#FFB0D8', '#5C1F40', 'FUZZ', 'Fuzz'],
  modulation: ['#A78BFA', '#D4C6FF', '#3D2F6B', 'MODULATION', 'Modulation'],
  delay:      ['#4DA3FF', '#A9D1FF', '#1E3D5C', 'DELAY', 'Delay'],
  reverb:     ['#67E8F9', '#C5F6FD', '#164E57', 'REVERB', 'Reverb'],
  filter:     ['#2DD4BF', '#99EDE2', '#145049', 'FILTER', 'Filter'],
  pitch:      ['#B8E04A', '#DDF29E', '#3F5218', 'PITCH', 'Pitch'],
  dynamics:   ['#CBD5E1', '#E6EDF5', '#3A4656', 'DYNAMICS', 'Dynamics'],
  amp:        ['#C8956B', '#E6C7AC', '#4D3624', 'AMP & CAB', 'Amp and cab'],
};
// mix two #RRGGBB colours: t = 0 gives a, 1 gives b
function mixHex(a, b, t) {
  const n = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const A = n(a), B = n(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
// contrast ratio of two #RRGGBB colours (WCAG: 4.5 is readable small text)
function contrast(a, b) {
  const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// light theme: each bright type colour is made just dark enough to read on the
// grey light panels (contrast 4 or more); the "light" (text) and "dark"
// (border) roles swap shades, and borders are only a little lighter than the colour
const LIGHT_PANEL = '#EEE6D9';
const darkEnough = c => { let t = 0; while (t < 0.8 && contrast(mixHex(c, '#000000', t), LIGHT_PANEL) < 4) t += 0.02; return mixHex(c, '#000000', t); };
const TYPES_LIGHT = Object.fromEntries(Object.entries(TYPES).map(([k, [c, cl, cd, ...rest]]) => {
  const d = k === 'dynamics' ? '#56657A' : darkEnough(c);
  return [k, [d, mixHex(cd, '#000000', 0.1), mixHex(d, LIGHT_PANEL, 0.35), ...rest]];
}));
const isLight = () => document.documentElement.dataset.theme === 'light';
const typeOf = kind => (isLight() ? TYPES_LIGHT : TYPES)[kind] || (isLight() ? TYPES_LIGHT : TYPES).dynamics;

// theme colours for the canvas plots (canvas can't use CSS variables), read
// again whenever the theme changes (settings.js)
const C = {};
var GRID, LABEL, GUIDE, FULLSCALE, ZERO;
function readColours() {
  const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
  Object.assign(C, { panel: v('--panel'), panel2: v('--panel-2'), border: v('--border'), border2: v('--border-2'),
    text: v('--text'), muted: v('--muted'), dim: v('--dim'), orangeLine: v('--orange-line') });
  GRID = C.border; LABEL = C.muted; GUIDE = v('--guide'); FULLSCALE = v('--fullscale'); ZERO = v('--zero');
}
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// shared state, filled from the Pi's messages
const S = {
  hello: null,          // rate, block, library, ...
  pedals: {},           // id -> {id, type, name, kind, params, values, bypass, xy, cab?}
  order: [],            // pedal ids in board order (order added)
  nodes: { in: [30, 250], out: [1270, 250] },
  cables: [],           // [[src, dst], ...]
  path: [], complete: false,
  sel: null,            // selected pedal id
  frame: null,
};
let ws;
var frameHook = null;   // set by pedal.js: meters on each frame

// ---------------------------------------------------------------- websocket
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { $('livetext').textContent = 'connected'; lastFrameT = performance.now(); if (window.stageLink) stageLink(true); };
  ws.onclose = e => {
    $('live').classList.remove('on', 'warn'); $('livetext').textContent = 'offline';
    if (window.stageLink) stageLink(false);
    if (window.transportOffline) transportOffline();
    if (e.code === 4401) location.href = '/login';
    else setTimeout(connect, 1500);
  };
  ws.onmessage = e => {
    if (e.data instanceof ArrayBuffer) { gotCurves(new Float32Array(e.data)); return; }
    const m = JSON.parse(e.data);
    if (m.type === 'hello') {
      S.hello = m; irCatalog = m.ir_catalog;
      scopeAsked = null;                                   // (re)connected: tell the Pi again what the scope shows
      bandEdges = m.band_edges; scopePts = m.scope_points;
      $('logout').hidden = !m.login;                      // only when the login is switched on
      $('fmt').textContent = (m.rate / 1000) + ' kHz';
      $('blk').textContent = 'block ' + m.block;
      fillSources(m.sources);
      S.devices = m.devices || []; S.dev = m.dev || {}; S.audio = m.audio;
      if (window.gotSettings) gotSettings(m.settings);
      gotPresets({ list: m.presets, state: m.preset });
      showAudio(m);
      if (window.stageStatus) stageStatus(m);
    } else if (m.type === 'board') {
      S.pedals = {}; S.order = [];
      for (const p of m.pedals) { S.pedals[p.id] = p; S.order.push(p.id); }
      S.nodes = m.nodes; S.cables = m.cables; S.path = m.path; S.complete = m.complete;
      if (m.added && window.onAdded) onAdded(m.added);
      if (m.added && window.onPasted) onPasted(m.added);    // Paste <pedal> on the Board: select it
      if (m.preset) S.preset = m.preset;
      S.cpu = m.cpu || null;                             // the CPU meter's estimate (Raspberry Pi only)
      const fromHash = location.hash.split('/')[1];      // e.g. #pedal/p3 opened directly
      if (!S.sel && S.pedals[fromHash]) S.sel = fromHash;
      if (!S.pedals[S.sel]) S.sel = S.path[0] || S.order[0] || null;
      renderAll();
    } else if (m.type === 'fx') {
      const p = S.pedals[m.id];
      if (!p) return;
      p.bypass = m.bypass; Object.assign(p.values, m.values);
      if (m.theory) p.theory = m.theory;
      renderAll(m.id);
      if (m.theory && window.onTheory) onTheory(m.id);
    } else if (m.type === 'cab') {
      const p = S.pedals[m.id];
      if (!p) return;
      p.cab = m.cab;
      if (m.id === S.sel && view === 'pedal') renderCab(p, cabSend);
    } else if (m.type === 'nam') {               // a capture pedal got another .nam file
      const p = S.pedals[m.id];
      if (!p) return;
      p.nam = m.nam;
      renderAll(m.id);
      if (m.id === S.sel && view === 'pedal') renderNam(p);
    } else if (m.type === 'ir_catalog') {      // "Look for new files": irs/ read again
      irCatalog = m.ir_catalog;
    } else if (m.type === 'files_found') {
      if (window.lffDone) lffDone(m.text);
    } else if (m.type === 'library') {         // a USER pedal was added, changed or deleted
      S.hello.library = m.library;
      S.hello.missing_files = m.missing_files || [];
      S.hello.missing_meta = m.missing_meta || {};
      renderAll();
    } else if (m.type === 'upedal_done' || m.type === 'upedal_error' || m.type === 'upedal_usage') {
      gotUserPedalReply(m);                      // userpedals.js
    } else if (m.type === 'about') {
      if (window.gotAbout) gotAbout(m);
    } else if (m.type === 'devices') {           // a sound card came or went
      S.devices = m.devices;
      if (window.devicesChanged) devicesChanged();
      renderUpdateDot();
    } else if (m.type === 'update') {          // the daily version check (settings.js)
      gotUpdate(m.update);
    } else if (m.type === 'settings') {
      gotSettings(m.settings);
    } else if (m.type === 'presets') {
      gotPresets(m);
    } else if (m.type === 'sources') {
      fillSources(m.sources);
    } else if (m.type === 'note') {
      transportNote(m.text);
    } else if (m.type === 'frame') {
      S.frame = m; lastFrameT = performance.now();
      updateStatus(m);
    }
  };
}
// a connection can die without a close (Wi-Fi gone, a phone waking up): the Pi
// sends ~25 frames a second, so 4 s without one means it's gone: reconnect
let lastFrameT = 0;
setInterval(() => {
  if (ws && ws.readyState === 1 && performance.now() - lastFrameT > 4000) ws.close();
}, 1000);
const send = msg => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const setBypass = (id, on) => send({ type: 'bypass', id, on });
const cabSend = sel => send({ type: 'cab', id: S.sel, sel });

// "Overdrive", or "Overdrive 1" / "Overdrive 2" when the same effect is on the board twice;
// card = true: the shorter name for Board cards if the effect has one ("Centaur")
function pedalLabel(id, card = false) {
  const p = S.pedals[id];
  if (!p) return '?';
  const name = card && p.short_name ? p.short_name : p.name;
  const same = S.order.filter(k => S.pedals[k].type === p.type);
  return same.length > 1 ? name + ' ' + (same.indexOf(id) + 1) : name;
}

// short summary of a pedal's knobs, for cards and chips
function pedalSummary(p) {
  if (p.cab) {
    const s = p.cab.sel;
    return s.mic + (s.pos ? ' · ' + (CAB_POS[s.pos] || s.pos) : '') + ' · ' + (CAB_DIST[s.dist] || s.dist);
  }
  if (p.nam) return [p.nam.setting, p.nam.detail].filter(Boolean).join(' · ');
  if (p.eq) {                     // only the bands that aren't at 0 dB
    const parts = [...p.eq.bands.map(b => b[0]), 'level_db'].filter(k => Math.abs(p.values[k]) >= 0.05)
      .map(k => label(k, p.params[k]).toLowerCase() + ' ' + readout(p.params[k], p.values[k]));
    return parts.length ? parts.join(' · ') : 'flat';
  }
  return Object.keys(p.params).map(k => label(k, p.params[k]).toLowerCase() + ' ' + readout(p.params[k], p.values[k])).join(' · ');
}

// ---------------------------------------------------------------------- tabs
let view = 'board';
const VIEWS = ['board', 'library', 'presets', 'pedal', 'stage'];
function route() {
  const h = location.hash.replace('#', '');
  let [v, id] = h.split('/');
  if (!v && location.pathname === '/stage') v = 'stage';     // the Home Screen app's address
  // Stage locked: nothing navigates away from it
  if (v !== 'stage' && typeof stage !== 'undefined' && stage.locked && view === 'stage') { history.replaceState(null, '', '#stage'); v = 'stage'; }
  const have = VIEWS.filter(k => $('view-' + k));
  view = have.includes(v) ? v : have[0];
  if (window.stageViewport) stageViewport(view === 'stage');
  if (view === 'pedal' && id && S.pedals[id]) S.sel = id;
  for (const k of VIEWS) {
    const el = $('view-' + k);
    if (el) el.hidden = k !== view;
    const tab = document.querySelector(`nav.tabs a[data-view=${k}]`);
    if (tab) { if (k === view) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current'); }
  }
  renderAll();
}
function openPedal(id) { S.sel = id; location.hash = 'pedal/' + id; }
window.addEventListener('hashchange', route);

function renderAll(changedId) {
  if (!S.hello) return;
  if (view === 'board' && window.renderBoard) renderBoard(changedId);
  if (view === 'library' && window.renderLibrary) renderLibrary();
  if (view === 'presets' && window.renderPresets) renderPresets();
  if (view === 'pedal') renderPedal(changedId);
  if (view === 'stage') renderStage();
  if (window.renderCpuMeter) renderCpuMeter();       // cpumeter.js
  if (window.phoneRender) phoneRender(changedId);     // phone layout only (phone.js)
}

// ------------------------------------------------------------------- status
// the open audio interface's name, short enough for a button: "Scarlett Solo
// USB" -> "Scarlett Solo", "Scarlett 16i16 4th Gen" -> "Scarlett 16i16"
function devShort() {
  const n = (S.dev && S.dev.device_name) || '';
  let s = n.replace(/\b(USB|Audio|Device|Interface)\b/gi, ' ').replace(/\b\d+(st|nd|rd|th)\s+Gen(eration)?\b/gi, ' ')
    .replace(/[\s:,-]+$/, '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Interface';
  if (s.length > 16 && s.includes(' ')) s = s.slice(s.indexOf(' ') + 1);   // too long: drop the brand
  return s.length > 16 ? s.slice(0, 15).trim() + '…' : s;
}

// header: engine and interface state, source, listening
function showAudio(m) {
  const live = m.audio === 'live';
  $('live').classList.toggle('on', live);
  $('live').classList.toggle('warn', !live);
  // the audio engine runs in its own process: it can also be starting or stopped
  const TXT = { live: 'engine live', none: 'no audio interface', stopped: 'engine stopped', starting: 'engine starting' };
  const d = m.dev || S.dev || {};
  const TIP = { none: (d.audio_note || 'No audio interface') + ': looking again every few seconds',
                live: d.device_name ? `${d.device_name}, guitar on input ${d.input + 1}` : '',
                stopped: 'The audio engine stopped: the Web lab starts it again',
                starting: 'The audio engine is starting' };
  $('livetext').textContent = TXT[m.audio] || m.audio;
  $('live').title = TIP[m.audio] || '';
  showTransport(m);
}

function updateStatus(m) {
  showAudio(m);
  S.dev = m.dev; S.audio = m.audio; S.peakIn = m.peak_in; S.src = m.src;
  if (window.devicesChanged) devicesChanged();
  $('load').textContent = m.load.toFixed(0) + '%';
  $('cbmax').textContent = m.cb_max_ms.toFixed(2) + ' ms';
  $('cbmax').className = m.cb_max_ms > 1.33 ? 'bad' : '';
  $('drops').textContent = m.dropouts;
  $('drops').className = m.dropouts ? 'bad' : '';
  $('tunertag').hidden = !(m.tuner && m.tuner.on);
  // bypass may have changed from another tab
  let changed = false;
  for (const id in m.bypass) {
    const p = S.pedals[id];
    if (p && p.bypass !== m.bypass[id]) { p.bypass = m.bypass[id]; changed = true; }
  }
  if (changed) renderAll();
  if (window.frameHook) frameHook(m);
  if (window.stageStatus) stageStatus(m);
}
function meter(el, db) {
  const clip = db >= -0.01;
  el.classList.toggle('clip', clip);
  el.querySelector('.bar div').style.width = Math.max(0, Math.min(100, (db + 48) / 48 * 100)) + '%';
  el.querySelector('.val').textContent = clip ? 'CLIP ' + db.toFixed(1) : db.toFixed(1) + ' dBFS';
}

function fitCanvas(cv) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [ctx, cv.clientWidth, cv.clientHeight];
}

window.addEventListener('DOMContentLoaded', () => { readColours(); route(); connect(); requestAnimationFrame(loop); setupFullscreen(); });

// ------------------------------------------------------------- full screen
// The whole page; Esc (or the button) leaves. Safari on Mac still uses the
// webkit names; iPhone Safari can't put a page in full screen: no button there.
// The desktop app has none either: its window is maximised instead.
function setupFullscreen() {
  const d = document, root = d.documentElement, b = $('fullscreen');
  const can = (d.fullscreenEnabled || d.webkitFullscreenEnabled) && root.dataset.host !== 'desktop';
  const current = () => d.fullscreenElement || d.webkitFullscreenElement;
  if (!can) return;                                     // stays hidden
  b.hidden = false;
  const show = () => {
    const on = !!current();
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    b.title = on ? 'Leave full screen (Esc)' : 'Full screen (Esc leaves)';
  };
  b.onclick = () => {
    if (current()) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else {
      const p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      if (p && p.catch) p.catch(() => {});              // refused (e.g. not from a click): nothing to do
    }
  };
  d.addEventListener('fullscreenchange', show);
  d.addEventListener('webkitfullscreenchange', show);
  show();
}
function loop() {
  if (view === 'pedal') drawPedal();
  requestAnimationFrame(loop);
}

// the pinned header's height, for scroll-margin-top (style.css): jumps stop below it
(() => {
  const hd = document.querySelector('.app > header');
  if (!hd || !window.ResizeObserver) return;
  new ResizeObserver(() => document.documentElement.style.setProperty('--hdr-h', hd.offsetHeight + 'px')).observe(hd);
})();
