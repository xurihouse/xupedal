// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Settings: theme, pedal size on the Board, cable colour and thickness, plus
// the Library filters (shown/hidden) and the Stage mode and layout. Kept on the Pi
// (~/.local/state/xupedal/settings.json), so every browser and the home-screen
// app open the way they were left. A copy in this browser (localStorage) puts
// the theme on before the page first draws; the Pi's copy wins on connect.

// which computer serves this page: "pi" (the Raspberry Pi) or "desktop" (the Windows
// app, set by webapp.py). Texts that name the Pi say "this computer" on the desktop.
const HOST = document.documentElement.dataset.host || 'pi';
const THE_PI = HOST === 'desktop' ? 'this computer' : 'the Pi';
document.addEventListener('DOMContentLoaded', () => {
  if (HOST === 'desktop') document.querySelectorAll('.the-pi').forEach(e => { e.textContent = THE_PI; });
});

const SETTINGS_KEY = 'xupedal.settings';
const SETTINGS_DEFAULT = { theme: 'dark', size: 'compact', cable: '#FF8A3D', cableW: 2, jack: 'auto', boardBg: 'auto',
  libFilters: false, stageMode: 'pedals', stageLayout: 'grid', boardMode: 'hand', cpuMeter: 'off',
  updateCheck: 'on' };
// (zoom: the Board's zoom, 0.5-2, set with the wheel or a pinch; not in the defaults so an old
// "size: large" still opens at 135 %)
// cable colours to pick from; 'auto' = the theme's grey (lighter on dark, darker on light)
const CABLE_COLOURS = [
  ['auto', 'Grey (follows the theme)'], ['#FF8A3D', 'Orange'], ['#F5D547', 'Yellow'], ['#3DDC84', 'Green'],
  ['#67E8F9', 'Cyan'], ['#A78BFA', 'Violet'], ['#FF5FB0', 'Pink'],
];
// jack colours: 'auto' = the same as the arrows
const JACK_COLOURS = [['auto', 'Same as the arrows'], ['#E6EAF0', 'White'], ['#FF8A3D', 'Orange'], ['#F5D547', 'Yellow'],
  ['#3DDC84', 'Green'], ['#67E8F9', 'Cyan'], ['#A78BFA', 'Violet'], ['#FF5FB0', 'Pink']];
// board background: 'auto' = the theme's own; the dots follow the colour
const BOARD_COLOURS = [['auto', 'Theme default'], ['#3A0D12', 'Dark red'], ['#2A1B12', 'Walnut'], ['#0E2619', 'Forest'],
  ['#0E1C33', 'Navy'], ['#22153A', 'Plum'], ['#050607', 'Black']];
const SETTINGS = Object.assign({}, SETTINGS_DEFAULT, (() => {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) { return {}; }
})());
const cacheSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(SETTINGS)); } catch (e) { /* private window */ } };

function applySettings() {
  const root = document.documentElement;
  root.dataset.theme = SETTINGS.theme === 'light' ? 'light' : 'dark';
  if (SETTINGS.cable === 'auto') root.style.removeProperty('--cable');
  else root.style.setProperty('--cable', SETTINGS.cable);
  root.style.setProperty('--cable-w', SETTINGS.cableW + 'px');
  if (SETTINGS.jack === 'auto') root.style.removeProperty('--jack');
  else root.style.setProperty('--jack', SETTINGS.jack);
  if (SETTINGS.boardBg === 'auto') { root.style.removeProperty('--board-bg'); root.style.removeProperty('--board-dot'); }
  else {
    root.style.setProperty('--board-bg', SETTINGS.boardBg);
    // the grid dots: a little lighter on a dark board, a little darker on a light one
    const h = SETTINGS.boardBg.replace('#', ''), n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
    const lum = (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255;
    root.style.setProperty('--board-dot', `color-mix(in srgb, ${SETTINGS.boardBg} 80%, ${lum < 0.5 ? '#fff' : '#000'})`);
  }
}
applySettings();

// the desktop app's title bar takes the page's colours: the theme's background and
// text, dark while Stage (always dark) is open (app.cpp gets "titlebar dark|light #bg #text")
function syncTitleBar() {
  const wv = window.chrome && window.chrome.webview;
  if (!wv) return;
  const stage = document.body && document.body.classList.contains('stage-on');
  const css = getComputedStyle(document.documentElement), v = k => css.getPropertyValue(k).trim();
  const dark = stage || SETTINGS.theme !== 'light';
  wv.postMessage(stage ? 'titlebar dark #07090D #C9D1DB' : `titlebar ${dark ? 'dark' : 'light'} ${v('--bg')} ${v('--text')}`);
}
syncTitleBar();

function settingsChanged() {
  cacheSettings();
  applySettings();
  syncTitleBar();
  if (window.readColours) readColours();         // canvas plots
  if (window.renderAll) renderAll();             // cards, chips and the board size
  renderSettings();
}
function setSetting(key, value) {
  SETTINGS[key] = value;
  send({ type: 'settings', values: { [key]: value } });   // the Pi keeps it and tells the other pages
  settingsChanged();
}
// from the Pi: on connect (hello) and when another page changed something
function gotSettings(saved) {
  Object.assign(SETTINGS, SETTINGS_DEFAULT, saved || {});
  settingsChanged();
}

// the gear opens a menu of sections; Appearance is the only one built so far,
// the others are placeholders for what's planned
const SETTINGS_SECTIONS = [
  ['appearance', 'Appearance', 'Theme, pedal size, board and cable colours'],
  ['devices', 'Devices', 'Audio interface and guitar input'],
  ['audio', 'Audio engine', 'Sample rate, block size, latency', 'soon'],
  ['controls', 'Controls', 'Keyboard shortcuts, footswitch, MIDI', 'soon'],
  ['about', 'About', 'Version, credits, engine and ' + (HOST === 'desktop' ? 'this computer' : 'this Pi')],
];
let settingsPage = 'menu';

// "A new version is available" (webapp.py checks xupedal.com once a day): an orange
// dot on the gear (phone: on More) and the About row, the note in About
function updateNewer() { const u = S.hello && S.hello.update; return !!(u && u.newer); }
function renderUpdateDot() {
  const on = updateNewer();
  const g = document.getElementById('setbtn');
  if (g) { g.classList.toggle('has-dot', on); g.title = on ? 'Settings · a new version is available' : 'Settings'; }
  const m = document.querySelector('#ph-tabs a[data-tab="more"]');
  if (m) m.classList.toggle('has-dot', on);
  if (typeof phMore !== 'undefined' && phMore) renderMore();   // phone: the About row's dot
}
function gotUpdate(u) {
  if (S.hello) S.hello.update = u;
  if (aboutData) aboutData.update = u;
  renderUpdateDot();
  const box = document.getElementById('setpanel');
  if (box && !box.hidden && (settingsPage === 'menu' || settingsPage === 'about')) renderSettings();
}

function renderSettings() {
  const box = document.getElementById('setpanel');
  if (!box) return;
  box.classList.toggle('menu', settingsPage === 'menu');
  box.classList.toggle('about', settingsPage === 'about');
  if (settingsPage === 'devices') { renderDevices(box); return; }
  if (settingsPage === 'menu') {
    box.innerHTML = `<div class="set-menu-head eyebrow">SETTINGS</div>` + SETTINGS_SECTIONS.map(([k, t, sub, soon]) =>
      `<button class="set-item" data-page="${k}" role="menuitem" ${soon ? 'aria-disabled="true" disabled' : ''}>
        <span class="set-item-txt"><b>${t}${k === 'about' && updateNewer() ? ' <i class="upd-dot" title="A new version is available"></i>' : ''}</b><small>${sub}</small></span>${soon ? '<span class="set-soon">soon</span>' : '<span class="set-chev" aria-hidden="true">›</span>'}</button>`).join('');
    box.querySelectorAll('.set-item:not(:disabled)').forEach(b => {
      b.onclick = () => { settingsPage = b.dataset.page; renderSettings(); box.querySelector('button').focus(); if (settingsPage === 'about') askAbout(); };
    });
    return;
  }
  if (settingsPage === 'about') { renderAbout(box); return; }
  renderAppearance(box);
}

// Appearance: one line per setting. Theme and pedal size switch in place;
// Board, Arrows and Jacks show their colour and open their choices (one at a
// time) when tapped.
let apOpen = null;                                   // 'board' | 'cable' | 'jack' | null
function renderAppearance(box) {
  const h = x => esc(String(x ?? ''));
  const seg = (key, opts) => `<div class="seg seg-sm" role="group">` + opts.map(([v, t, tip]) =>
    `<button data-set="${key}" data-val="${v}" aria-pressed="${SETTINGS[key] === v}"${tip ? ` title="${h(tip)}"` : ''}>${t}</button>`).join('') + '</div>';
  const nameOf = (list, v) => (list.find(([c]) => c === v) || [v, 'Custom'])[1];
  const swatchOf = (key, v) => v === 'auto'
    ? (key === 'boardBg' ? 'var(--board-bg)' : key === 'jack' ? 'var(--cable)' : 'var(--muted)') : v;
  // the swatches of one colour setting, plus "any colour"
  const swatches = (key, list) => {
    const cur = SETTINGS[key], custom = !list.some(([v]) => v === cur);
    return `<div class="set-cols" role="group">` + list.map(([v, t]) =>
      `<button class="sw-col${v === 'auto' ? ' auto' : ''}" data-set="${key}" data-val="${v}" aria-pressed="${cur === v}"
        title="${h(t)}" aria-label="${h(t)}" style="--sw:${swatchOf(key, v)}"></button>`).join('') +
      `<label class="sw-col sw-custom${custom ? ' on' : ''}" title="Any colour" style="--sw:${custom ? cur : 'transparent'}">
        <input type="color" data-any="${key}" value="${custom ? cur : '#3A0D12'}" aria-label="Any colour"><span aria-hidden="true">+</span></label></div>`;
  };
  const row = (id, key, label, list, value) => `
    <button class="ap-row ap-exp" data-open="${id}" aria-expanded="${apOpen === id}">
      <span class="ap-label">${label}</span>
      <span class="ap-val"><i class="ap-sw${SETTINGS[key] === 'auto' ? ' auto' : ''}" style="--sw:${swatchOf(key, SETTINGS[key])}"></i>${value}</span>
      <span class="ap-chev" aria-hidden="true">›</span></button>`;
  const more = {
    board: swatches('boardBg', BOARD_COLOURS),
    cable: swatches('cable', CABLE_COLOURS) + `
      <div class="ap-thick"><span>Thickness</span><input type="range" id="set-cable-w" min="1" max="6" step="0.5" value="${SETTINGS.cableW}" aria-label="Arrow thickness"><span id="set-cw-txt">${SETTINGS.cableW} px</span></div>`,
    jack: swatches('jack', JACK_COLOURS),
  };
  const preview = `<svg class="set-preview" viewBox="0 0 240 36" aria-hidden="true">
        <path class="cable" d="M14 26 C80 26 150 10 216 10"></path>
        <circle class="cable-ball" cx="12" cy="26" r="4"></circle><circle class="jack-dot" cx="228" cy="10" r="4"></circle>
        <path class="cable-tip" d="${cableTipPath(224, 10)}"></path>
        <path class="cable live" d="M14 12 C80 12 150 28 216 28"></path>
        <circle class="cable-ball live" cx="12" cy="12" r="4"></circle><circle class="jack-dot live" cx="228" cy="28" r="4"></circle>
        <path class="cable-tip live" d="${cableTipPath(224, 28)}"></path>
      </svg>`;
  const panel = id => apOpen === id ? `<div class="ap-more">${more[id]}${preview}</div>` : '';
  box.innerHTML = `
    <div class="rp-head"><button class="set-back" id="set-back" aria-label="Back to Settings">‹ <span class="eyebrow">APPEARANCE</span></button>
      <button class="btn-mini-ico" id="set-close" aria-label="Close">×</button></div>
    <div class="ap-list">
      <div class="ap-row"><span class="ap-label">Theme</span>${seg('theme', [['dark', 'Dark'], ['light', 'Light']])}</div>
      ${row('board', 'boardBg', 'Board', BOARD_COLOURS, h(nameOf(BOARD_COLOURS, SETTINGS.boardBg)))}${panel('board')}
      ${row('cable', 'cable', 'Arrows', CABLE_COLOURS, `${SETTINGS.cableW} px`)}${panel('cable')}
      ${row('jack', 'jack', 'Jacks', JACK_COLOURS, h(nameOf(JACK_COLOURS, SETTINGS.jack)))}${panel('jack')}
      ${S.hello && S.hello.cpu_meter ? `<div class="ap-row" title="An estimated CPU load bar on the Board (on the Stage only when it's red)"><span class="ap-label">CPU meter</span>${seg('cpuMeter', [['off', 'Off'], ['on', 'On']])}</div>` : ''}
    </div>
    <div class="set-foot"><span class="set-hint">Saved on ${THE_PI}</span>
      <button class="btn-line" id="set-reset">Back to defaults</button></div>`;
  box.querySelectorAll('[data-set]').forEach(b => { b.onclick = () => setSetting(b.dataset.set, b.dataset.val); });
  box.querySelectorAll('.ap-exp').forEach(b => {
    b.onclick = () => { apOpen = apOpen === b.dataset.open ? null : b.dataset.open; renderAppearance(box); box.querySelector(`[data-open="${b.dataset.open}"]`).focus(); };
  });
  box.querySelectorAll('[data-any]').forEach(inp => {
    const key = inp.dataset.any;
    inp.oninput = () => {                             // live while picking
      const prop = { cable: '--cable', jack: '--jack', boardBg: '--board-bg' }[key];
      document.documentElement.style.setProperty(prop, inp.value);
    };
    inp.onchange = () => setSetting(key, inp.value.toUpperCase());
  });
  const w = box.querySelector('#set-cable-w');
  if (w) {
    w.oninput = () => {                               // live while dragging, saved on release
      document.documentElement.style.setProperty('--cable-w', w.value + 'px');
      box.querySelector('#set-cw-txt').textContent = w.value + ' px';
      SETTINGS.cableW = +w.value;                     // (saved on release) arrowheads follow the thickness
      box.querySelectorAll('.cable-tip').forEach((t, i) => t.setAttribute('d', cableTipPath(224, i ? 28 : 10)));
      if (window.drawCables && S.nodes) drawCables();
    };
    w.onchange = () => setSetting('cableW', +w.value);
  }
  box.querySelector('#set-close').onclick = () => showSettings(false);
  box.querySelector('#set-back').onclick = () => { settingsPage = 'menu'; apOpen = null; renderSettings(); box.querySelector('button').focus(); };
  box.querySelector('#set-reset').onclick = () => {
    const keep = { libFilters: SETTINGS.libFilters, stageMode: SETTINGS.stageMode, stageLayout: SETTINGS.stageLayout };   // not on this panel
    Object.assign(SETTINGS, SETTINGS_DEFAULT, keep);
    send({ type: 'settings', values: SETTINGS });
    settingsChanged();
  };
}

// ---------------------------------------------------------------- Devices
// Which audio interface the engine opens (every sound card the Pi has is
// listed; one without an input or an output can't be picked) and which of its
// inputs carries the guitar. Input and output are always the same device.
// Kept on the Pi (settings.audio); the engine switches at once.
let devKey = '';                                   // what the page shows: re-drawn only when it changes
function devState() {
  const d = (S.dev || {}), list = S.devices || [];
  return JSON.stringify([list, d.device, d.want_device, d.input, d.inputs, d.outputs, d.audio_note, d.latency, d.buffer]);
}
// from app.js: the device list changed, or a status frame came
function devicesChanged() {
  const box = document.getElementById('setpanel');
  if (!box || box.hidden || settingsPage !== 'devices') return;
  if (devState() !== devKey) { renderDevices(box); return; }
  devMeter();
}
function devMeter() {
  const bar = document.getElementById('dev-meter-bar'), val = document.getElementById('dev-meter-db');
  if (!bar || S.peakIn == null) return;
  const db = Math.max(-60, Math.min(0, S.peakIn));
  bar.style.width = ((db + 60) / 60 * 100).toFixed(1) + '%';
  val.textContent = S.peakIn <= -119 ? '–' : S.peakIn.toFixed(0) + ' dB';
  bar.parentNode.parentNode.classList.toggle('clip', S.peakIn > -1);
}
function renderDevices(box) {
  devKey = devState();
  const h = x => esc(String(x ?? ''));
  const d = S.dev || {}, list = S.devices || [];
  const live = S.audio === 'live' && d.device;
  const want = d.want_device || '';
  const what = c => c.in && c.out ? `${c.in} in · ${c.out} out` : c.in ? 'input only' : c.out ? 'output only' : 'no audio';
  // Windows: ASIO drivers are the low-latency ones (the Pi's list has no such flag)
  const speed = c => !(c.in && c.out) ? '' : c.asio === true ? ' · low latency' : c.asio === false ? ' · slower' : '';
  let opts = `<option value="" ${want === '' ? 'selected' : ''}>Automatic (the first one found)</option>`;
  opts += list.map(c => `<option value="${h(c.id)}" ${c.id === want ? 'selected' : ''} ${c.in && c.out ? '' : 'disabled'}>${h(c.name)} (${what(c)})${speed(c)}</option>`).join('');
  if (want && !list.some(c => c.id === want)) opts += `<option value="${h(want)}" selected>${h(want)} (not connected)</option>`;
  const state = live
    ? `<span class="dev-dot on"></span>${h(d.device_name)} is on${d.latency ? ` · latency ${d.latency[0]} / ${d.latency[1]} ms` : ''}`
    : `<span class="dev-dot"></span>${h(d.audio_note || 'No audio device open')}`;
  const card = list.find(c => c.id === d.device);
  // Windows only: the driver's buffer; the effects still run in 64-sample blocks
  const buf = (SETTINGS.audio && SETTINGS.audio.buffer) || 64;
  const bufSec = HOST !== 'desktop' ? '' : `
    <section class="set-sec">
      <h3>Buffer size</h3>
      <select class="set-select" id="dev-buf" aria-label="Buffer size">${[64, 128, 256].map(n =>
        `<option value="${n}" ${n === buf ? 'selected' : ''}>${n} samples · ${(n / 48).toFixed(1)} ms${n === 64 ? ' (default)' : ''}</option>`).join('')}</select>
      <p class="set-hint">If you hear clicks, try a bigger buffer: fewer clicks, a little more delay. The sound of the pedals doesn't change. Changing it restarts the sound for about a second.</p>
    </section>`;
  const defIn = card ? card.default_input : 0;
  const ins = live ? Array.from({ length: d.inputs }, (_, i) =>
    `<option value="${i}" ${i === d.input ? 'selected' : ''}>Input ${i + 1}${i === defIn ? ' (default)' : ''}</option>`).join('') : '';
  box.innerHTML = `
    <div class="rp-head"><button class="set-back" id="set-back" aria-label="Back to Settings">‹ <span class="eyebrow">DEVICES</span></button>
      <button class="btn-mini-ico" id="set-close" aria-label="Close">×</button></div>
    <section class="set-sec">
      <h3>Audio interface</h3>
      <select class="set-select" id="dev-sel" aria-label="Audio interface">${opts}</select>
      <p class="set-hint dev-state${live ? '' : ' warn'}">${state}</p>
      <p class="set-hint">Sound comes in and goes out through the same device. Devices without an input (like ${HOST === 'desktop' ? 'a monitor' : "the Pi's HDMI"}) can't be chosen.</p>
    </section>${bufSec}
    <section class="set-sec">
      <h3>Guitar input</h3>
      ${live ? `<select class="set-select" id="dev-in" aria-label="Guitar input">${ins}</select>
      <div class="meter dev-meter"><span>IN</span><div class="bar"><div id="dev-meter-bar"></div></div><span class="val" id="dev-meter-db">–</span></div>
      <p class="set-hint">Play a few notes: the bar moves when the guitar is on this input${S.src && S.src !== 'guitar' ? ' (now it shows the riff that is playing: choose Guitar as the source)' : ''}. Remembered for each device.</p>`
      : `<p class="set-hint">Choose an input once a device is on.</p>`}
    </section>
    <section class="set-sec">
      <h3>Output</h3>
      <p class="set-hint">${live ? (d.outputs >= 2 ? 'Outputs 1 and 2 (the same sound on both)' : 'Output 1') : '–'}</p>
    </section>
    <div class="set-foot"><span class="set-hint">Saved on ${THE_PI}: the engine opens this device after a restart too.</span></div>`;
  box.querySelector('#dev-sel').onchange = e => send({ type: 'audio_device', device: e.target.value });
  const db = box.querySelector('#dev-buf');
  if (db) db.onchange = e => send({ type: 'audio_device', buffer: +e.target.value });
  const di = box.querySelector('#dev-in');
  if (di) di.onchange = e => send({ type: 'audio_device', input: +e.target.value, for: d.device });
  box.querySelector('#set-close').onclick = () => showSettings(false);
  box.querySelector('#set-back').onclick = () => { settingsPage = 'menu'; renderSettings(); box.querySelector('button').focus(); };
  devMeter();
}

// ------------------------------------------------------------------ About
// The software (version, copyright, licence, links), what runs right now
// (engine) and on what (this Pi, the network), the sounds' sources. The lab also
// shows its study log (docs/project.json: vision, phases, concepts; absent in
// the public release). Asked from the Pi when opened, then every 2 s.
const SOUNDS = [    // not included: each user downloads them (README)
  ['God\'s Cab', 'https://web.archive.org/web/20150325152659/http://www.signalsaudio.com/free/Gods_Cab_1.4.zip', 'free Mesa cabinet impulse responses, by SignalsAudio'],
  ['TONE3000', 'https://www.tone3000.com', 'the built-in neural captures, by their creators'],
];
let aboutData = null, aboutTimer = null;
function gotAbout(m) { aboutData = m; if (settingsPage === 'about' && !document.getElementById('setpanel').hidden) renderAbout(document.getElementById('setpanel')); }
function askAbout() {
  clearTimeout(aboutTimer);
  if (settingsPage !== 'about' || document.getElementById('setpanel').hidden) return;
  send({ type: 'about' });                           // (app.js; the answer comes to gotAbout)
  aboutTimer = setTimeout(askAbout, 2000);
}
function renderAbout(box) {
  const h = s => esc(String(s ?? ''));
  const d = aboutData;
  const head = `<div class="rp-head"><button class="set-back" id="set-back" aria-label="Back to Settings">‹ <span class="eyebrow">ABOUT</span></button>
      <button class="btn-mini-ico" id="set-close" aria-label="Close">×</button></div>`;
  if (!d) {
    box.innerHTML = head + '<p class="set-hint">Asking ' + THE_PI + '…</p>';
  } else {
    const u = d.update || (S.hello && S.hello.update) || {};
    const pj = d.project || {}, a = d.app || {}, e = d.engine, sy = d.system, nw = d.network, c = d.content;
    const up = s => s >= 86400 ? Math.floor(s / 86400) + ' d ' + Math.floor(s % 86400 / 3600) + ' h'
      : s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min' : Math.floor(s / 60) + ' min';
    const row = (k, v) => `<div class="ab-row"><span>${k}</span><b>${v}</b></div>`;
    const phase = p => {
      const st = /done/i.test(p.status) ? 'done' : /progress/i.test(p.status) ? 'now' : 'todo';
      return `<li class="ab-ph ${st}"><i></i><span class="ab-n">${p.n}</span><span class="ab-goal">${h(p.goal)}</span>
        <span class="ab-st">${st === 'done' ? h(p.finished || 'done') : st === 'now' ? 'in progress' : ''}</span></li>`;
    };
    const host = nw.hostname ? nw.hostname + '.local' : '';
    const ext = (url, text) => `<a href="${h(url)}" target="_blank" rel="noopener">${h(text)}</a>`;
    box.innerHTML = head + `
      <section class="ab-hero">
        <span class="ab-logo">XUPEDAL</span>
        <p>${HOST === 'desktop' ? 'A guitar pedal simulator for desktop: real-time effects, neural captures and cabinet impulse responses, played through your audio interface.' : 'A guitar pedal simulator for the Raspberry Pi 5: real-time effects, neural captures and cabinet impulse responses, played from a browser on a laptop or phone.'}</p>
        <span class="ab-ver">version ${h(a.version)} · build ${h(d.version.commit)}${d.version.date ? ' · ' + h(d.version.date) : ''}</span>
        ${u.newer ? `<span class="ab-new"><i class="upd-dot"></i>Version ${h(u.latest)} is available. ${ext(u.url, 'Get it on xupedal.com ↗')}</span>` : ''}
        <span class="ab-copy">© ${h(a.year)} ${h(a.author)}</span>
        <span class="ab-links">${a.source ? ext(a.source, 'Source code ↗') : ''}${a.website ? ext(a.website, 'Website ↗') : ''}</span>
      </section>
      ${pj.vision && pj.vision.length ? `<section class="set-sec"><h3>Where it's heading</h3>
        <ul class="ab-vision">${pj.vision.map(v => `<li><b>${h(v.title)}:</b> ${h(v.text)}</li>`).join('')}</ul></section>` : ''}
      ${pj.phases && pj.phases.length ? `<section class="set-sec"><h3>Roadmap <span>${h(pj.current)}</span></h3>
        <ol class="ab-phases">${pj.phases.map(phase).join('')}</ol>
        ${pj.started ? `<p class="set-hint">Study project since ${h(pj.started)}.</p>` : ''}
        ${pj.concepts && pj.concepts.length ? `<details class="ab-concepts"><summary>${row('Concepts studied', pj.concepts.length)}</summary>
          <ul>${pj.concepts.map(x => `<li>${h(x)}</li>`).join('')}</ul></details>` : ''}</section>` : ''}
      <section class="set-sec"><h3>Updates</h3>
        <div class="ab-row"><span>Check for new versions</span><div class="seg seg-sm" role="group">${[['on', 'On'], ['off', 'Off']].map(([v, t]) =>
          `<button data-set="updateCheck" data-val="${v}" aria-pressed="${(SETTINGS.updateCheck || 'on') === v}">${t}</button>`).join('')}</div></div>
        <p class="set-hint">${(SETTINGS.updateCheck || 'on') === 'off' ? 'Off: Xupedal doesn\'t look for new versions.'
          : u.newer ? 'A new version is out: download it from the website and install it over this one; your presets and settings stay.'
          : u.latest ? `You have the newest version (${h(u.latest)}).`
          : 'Once a day ' + THE_PI + ' asks xupedal.com for the newest version number (nothing else is sent); without internet it just waits.'}</p>
      </section>
      <section class="set-sec"><h3>Right now</h3>
        ${row('Engine', `C++ · ${e.audio === 'live' ? 'live' : h(e.audio)}`)}
        ${row('Audio', `${e.rate / 1000} kHz · ${e.block} samples (${(e.block / e.rate * 1000).toFixed(2)} ms a block)`)}
        ${e.latency ? row('Latency', `in ${e.latency[0]} ms · out ${e.latency[1]} ms`) : ''}
        ${row('Audio thread', h(e.rt || '–'))}
        ${row('Load', `${e.load} % · worst callback ${e.worst_ms} ms`)}
        ${row('Dropouts', `${e.dropouts}${e.reopens ? ` · stream reopened ${e.reopens}×` : ''}`)}
        ${row('Running for', up(d.uptime_s))}
      </section>
      <section class="set-sec"><h3>Inside</h3>
        ${row('Effects', `${c.effects} built`)}
        ${row('Impulse responses', `${c.irs} (God's Cab)`)}
        ${row('Presets', c.presets)}
        ${row('On the board', `${c.pedals} pedals`)}
      </section>
      <section class="set-sec"><h3>${HOST === 'desktop' ? 'This computer' : 'This Pi'}</h3>
        ${HOST === 'desktop' ? '' : row('Board', h(sy.model))}
        ${row('System', HOST === 'desktop' ? h(sy.os) : h(sy.os) + ' · Linux ' + h(sy.kernel))}
        ${sy.temp_c !== null ? row('CPU temperature', sy.temp_c + ' °C') : ''}
        ${sy.load_avg.length ? row('CPU load (1/5/15 min)', sy.load_avg.join(' / ')) : ''}
        ${HOST === 'desktop' ? '' : row('Network', nw.mode === 'hotspot' ? 'its own hotspot "Xupedal"' : nw.mode === 'wifi' ? 'home Wi-Fi' : 'not connected')}
        ${HOST === 'desktop' ? '' : row('Address', [host, ...nw.addresses.filter(x => !x.includes(':'))].filter(Boolean).map(a => h(a) + ':8000').join('<br>'))}
        ${HOST === 'desktop' ? '' : row('Login', nw.login ? 'on' : 'off')}
      </section>
      <section class="set-sec"><h3>Credits</h3>
        <h4 class="ab-sub">Sounds (not included: you download them)</h4>
        <ul class="ab-cred">${SOUNDS.map(([n, u, w]) => `<li>${u ? ext(u, n) : h(n)}<span>${h(w)}</span></li>`).join('')}</ul>
        <p class="set-hint">Code written with Claude Code (Anthropic).${a.source ? ` ${ext(a.source + '/blob/main/THIRD_PARTY.md', 'Libraries and their licences ↗')}` : ''}</p>
        <p class="set-hint">Product names in the pedals' descriptions are trademarks of their owners, who are not associated with Xupedal; they only say which gear was studied or captured.</p>
      </section>
      <section class="set-sec"><h3>Licence</h3>
        <p class="set-hint ab-lic">Xupedal is free software: you can share it and change it under the terms of the GNU General Public License,
        version 3 or (at your option) any later version. It comes with no warranty. ${ext('https://www.gnu.org/licenses/gpl-3.0.html', 'Read the licence ↗')}</p>
      </section>`;
  }
  box.querySelectorAll('[data-set]').forEach(b => { b.onclick = () => setSetting(b.dataset.set, b.dataset.val); });
  box.querySelector('#set-close').onclick = () => showSettings(false);
  box.querySelector('#set-back').onclick = () => { settingsPage = 'menu'; renderSettings(); box.querySelector('button').focus(); };
}

function showSettings(on) {
  const box = document.getElementById('setpanel'), btn = document.getElementById('setbtn');
  box.hidden = !on;
  btn.setAttribute('aria-expanded', String(on));
  if (on) { settingsPage = 'menu'; renderSettings(); box.querySelector('button').focus(); }
}

window.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('setbtn'), box = document.getElementById('setpanel');
  btn.onclick = () => showSettings(box.hidden);
  // Esc or a tap outside closes it
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) { showSettings(false); btn.focus(); } });
  document.addEventListener('pointerdown', e => {
    if (!box.hidden && !box.contains(e.target) && !btn.contains(e.target)) showSettings(false);
  });
});
