// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Pedal view: chain strip, knobs for the selected pedal, live scope and spectrum.

let bandEdges = [], scopePts = 512;
let scopeIn = null, scopeOut = null, specIn = null, specOut = null;

// Scope zoom: the waveform is scaled to the louder of the pedal's input and
// output over the last second, and the scale glides (fast out when it gets
// louder, slowly back in when it gets quieter) so it never jumps.
const SCOPE_FS = 1.25;          // fixed "Full scale" view: ±1.25
const SCOPE_MIN = 0.01;         // most zoom: ±0.01 (×125), so silence doesn't zoom into hiss forever
let scopePeaks = [];            // peak of each frame of the last second (25 frames)
let scopeRange = SCOPE_FS;      // half-height of the view right now, in signal units
let scopeT = 0, scopeZoomTxt = '', scopeFsVisible = null;
let scopeFull = false;          // "Full scale" toggle
try { scopeFull = localStorage.getItem('xupedal.scopeFull') === '1'; } catch (e) {}
let scopeAsked = null;          // pedal id the Pi was last asked to show on the scope
let scopeLive = null;           // pedal id the Pi says it is tapping (null: not in the path)
function askScope(id) {
  if (scopeAsked === id) return;
  scopeAsked = id; scopePeaks = [];
  specIn = specOut = null;      // a new pedal: don't glide from the last one's spectrum
  scopeLive = id;               // assume it's tapped until the next frame says otherwise (no flash)
  send({ type: 'scope', id });
}

// --------------------------------------------------------------- chain strip
function renderStrip() {
  const nav = $('chain');
  nav.innerHTML = '';
  const wire = broken => { const s = document.createElement('span'); s.className = 'wire' + (broken ? ' broken' : ''); s.textContent = broken ? '─╳─' : '──'; s.ariaHidden = 'true'; return s; };
  const end = t => { const s = document.createElement('span'); s.className = 'endpoint'; s.textContent = t; return s; };
  const chip = id => {
    const p = S.pedals[id];
    const [c, cl, cd] = typeOf(p.kind);
    const el = document.createElement('div');
    el.className = 'chip ' + (p.bypass ? 'off' : 'on') + (id === S.sel ? ' sel' : '');
    el.style.setProperty('--c', c); el.style.setProperty('--cl', cl); el.style.setProperty('--cd', cd);
    const pick = document.createElement('button');
    pick.className = 'pick'; pick.textContent = pedalLabel(id);
    if (id === S.sel) pick.setAttribute('aria-current', 'true');
    pick.onclick = () => openPedal(id);
    const sw = document.createElement('button');
    sw.className = 'sw'; sw.innerHTML = '<i></i>';
    sw.title = p.bypass ? 'Bypassed: click to engage' : 'Engaged: click to bypass';
    sw.setAttribute('aria-label', (p.bypass ? 'Engage ' : 'Bypass ') + pedalLabel(id));
    sw.onclick = () => setBypass(id, !p.bypass);
    el.append(pick, sw);
    return el;
  };
  nav.append(end('Guitar in'));
  for (const id of S.path) nav.append(wire(false), chip(id));
  nav.append(wire(!S.complete), end('Output'));
  if (!S.complete) {
    const w = document.createElement('a'); w.className = 'nopath'; w.href = '#board';
    w.textContent = 'No complete cable path: output is silent. Fix it on the Board.';
    nav.append(w);
  }
  const loose = S.order.filter(id => !S.path.includes(id));
  if (loose.length) {
    const l = document.createElement('span'); l.className = 'loose-label'; l.textContent = 'Not connected:';
    nav.append(l);
    for (const id of loose) { const c = chip(id); c.classList.add('loose'); nav.append(c); }
  }
}

// ------------------------------------------------------------ knob controls
// Hz knobs move on a log scale (equal steps per octave); everything else linear
const isLog = p => p.unit === 'Hz' && p.min > 0;
const toPos = (p, v) => isLog(p) ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min);
const fromPos = (p, t) => isLog(p) ? p.min * Math.pow(p.max / p.min, t) : p.min + t * (p.max - p.min);

// a knob's name: the param's own "label" if it has one, else from its key
// ("drive_db" -> "Drive"). p: the param dict (or just its unit).
function label(key, p) {
  if (p && typeof p === 'object') { if (p.label) return p.label; p = p.unit; }
  const unit = p || '';
  const parts = key.split('_');
  if (parts.length > 1 && parts[parts.length - 1].toLowerCase() === unit.toLowerCase()) parts.pop();
  const s = parts.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function readout(p, v) {
  if (!p.unit && p.min === 0 && p.max === 10) return String(Math.round(v * 10) / 10);   // a 0-10 dial (RAT)
  if (p.unit === 'Hz') return v >= 1000 ? (v / 1000).toFixed(2) + ' kHz' : (v < 10 ? v.toFixed(2) : Math.round(v)) + ' Hz';
  if (p.unit === 'dB') return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
  if (p.unit === '%') return Math.round(v) + ' %';
  return (Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(1)) + (p.unit ? ' ' + p.unit : '');
}

const ARC = 160.2, CIRC = 213.6;   // 270° of a r=34 circle, full circle
// one arc knob; the same drawing is used on the pedal view (84 px) and on the
// Board cards (smaller, in the card's type colour)
function knobSVG(size = 84, colour = 'var(--fx)') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 84 84" aria-hidden="true">
    <circle cx="42" cy="42" r="34" fill="none" stroke="var(--border)" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="${ARC} ${CIRC}" transform="rotate(135 42 42)"></circle>
    <circle class="arc" cx="42" cy="42" r="34" fill="none" stroke="${colour}" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="0 ${CIRC}" transform="rotate(135 42 42)"></circle>
    <circle cx="42" cy="42" r="24" fill="var(--panel-2)" stroke="var(--border-2)" stroke-width="1"></circle>
    <line class="ptr" x1="42" y1="42" x2="42" y2="22" stroke="var(--text)" stroke-width="3" stroke-linecap="round"></line>
  </svg>`;
}
// turn a knob drawing to position t (0 = fully left, 1 = fully right)
function setKnob(svg, t) {
  t = Math.max(0, Math.min(1, t));
  svg.querySelector('.arc').setAttribute('stroke-dasharray', (t * ARC).toFixed(1) + ' ' + CIRC);
  svg.querySelector('.ptr').setAttribute('transform', `rotate(${(-135 + t * 270).toFixed(1)} 42 42)`);
}

let knobEls = {}, shownId = null;
function renderPedal(changedId) {
  renderStrip();
  const fx = S.pedals[S.sel];
  $('pedal-empty').hidden = !!fx;
  $('pedal-main').hidden = !fx;
  if (!fx) return;
  askScope(fx.id);
  // a knob/bypass update for the pedal on screen: just resync, keep the DOM
  if (changedId && changedId === shownId && fx.id === shownId) { syncControls(); return; }
  if (fx.id !== shownId) { setHold('scope', false); setHold('spec', false); }   // another pedal: back to live
  shownId = fx.id;
  const [c, cl, cd, typeName] = typeOf(fx.kind);
  const root = document.documentElement.style;
  root.setProperty('--fx', c); root.setProperty('--fx-light', cl); root.setProperty('--fx-dark', cd);
  const n = S.path.indexOf(fx.id);
  $('eyebrow').textContent = (n >= 0 ? 'BLOCK ' + String(n + 1).padStart(2, '0') : 'NOT CONNECTED') + ' · ' + typeName + (fx.cab ? ' · IR LOADER' : '');
  $('fxname').textContent = pedalLabel(fx.id);
  // where the model comes from (neutral grey, not the type colour), and its credits
  $('pv-origin').innerHTML = originTag(fx.origin) + (fx.source ? `<span class="pv-source">${esc(fx.source)}</span>` : '');
  renderMissing(fx);
  if (window.renderPedalPreset) renderPedalPreset();
  // the scope shows this pedal's own input and output
  $('scope-title').textContent = 'Waveform · ' + pedalLabel(fx.id) + ' in vs out';
  $('scope-lin').textContent = '- - into ' + pedalLabel(fx.id);
  $('scope-lout').textContent = '── out of ' + pedalLabel(fx.id);
  // ...and so does the spectrum (the IN/OUT meters stay on the whole chain)
  $('spec-title').textContent = 'Spectrum · ' + pedalLabel(fx.id) + ' in vs out';
  $('spec-lin').textContent = $('scope-lin').textContent;
  $('spec-lout').textContent = $('scope-lout').textContent;
  $('pill').onclick = () => setBypass(fx.id, !S.pedals[fx.id].bypass);
  $('eq-panel').hidden = !fx.eq;
  const isCab = !!fx.cab;
  $('cab-select').hidden = $('cab-resp-panel').hidden = $('cab-pair').hidden = !isCab;
  $('nam-select').hidden = !fx.nam;
  document.querySelector('.controls').classList.toggle('wide', isCab || !!fx.nam);
  if (isCab) renderCab(fx, cabSend);
  if (fx.nam) renderNam(fx);

  const box = $('knobs');
  if (pdrag) { knobEnd(pdrag); pdrag = null; }     // the knobs are rebuilt: drop a drag in progress
  box.innerHTML = ''; knobEls = {};
  // the EQ's bands are the points on its big curve; only Level is a knob
  const bandKeys = fx.eq ? fx.eq.bands.map(b => b[0]) : [];
  const keys = Object.keys(fx.params).filter(k => !bandKeys.includes(k));
  if (!keys.length) box.innerHTML = '<div class="empty">No knobs on this effect.</div>';
  const sk = selKnobOf(fx);              // a USER pedal's setting knob (selknob.js): first, a row of its own
  if (sk) {
    const el = document.createElement('div');
    el.className = 'knob sk-wrap';
    el.innerHTML = selKnobHTML(sk, 84, fx.id, true);
    box.append(el);
  }
  for (const key of keys) {
    const p = fx.params[key];
    const el = document.createElement('div');
    el.className = 'knob';
    el.dataset.knob = key; el.dataset.id = fx.id;
    el.setAttribute('aria-label', label(key, p));
    el.title = 'Drag up or down to turn (Shift = fine, double-click = default)';
    el.innerHTML = knobSVG() + `<span class="name">${esc(label(key, p))}</span><span class="readout"></span>`;
    box.append(el);
    knobEls[key] = el;
  }
  syncControls();
}

// A pedal whose files are missing (God's Cab without irs/, a capture without
// its .nam; the sound passes it): a red "Files missing" in place of the
// Engaged pill, a red line under the name, a box saying what to get and where
// to put it, and the pedal's own controls dimmed (html.pv-missing). The
// board card says it too (board.js, phone.js).
const pvExt = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)} ↗</a>`;
function missingLabel(p) { return p.missing.what === 'ir' ? 'IR files missing' : 'Capture file missing'; }
function missingBoxHTML(fx) {
  const m = fx.missing, onPi = HOST !== 'desktop';
  const where = `<code>${esc(m.folder)}</code>${onPi ? ' on the Pi' : ''}`;
  const steps = m.what === 'ir'
    ? [`Download ${pvExt(SOUNDS[0][1], "God's Cab 1.4")} by SignalsAudio.`,
       `Unzip it and copy its <b>48 kHz</b> folder's contents into ${where}.`]
    : [`Download the capture from ${pvExt('https://www.tone3000.com', 'TONE3000')} (free account).`,
       `Put it in ${where}, with the folder and file name the ${pvExt('https://github.com/xurihouse/xupedal#readme', 'README')} gives.`];
  const intro = m.what === 'ir'
    ? "God's Cab plays recordings of a real 4x12 cabinet (impulse responses) that can't come with Xupedal. Get them once, for free:"
    : `${esc(pedalLabel(fx.id))} is a neural capture (a .nam file) that can't come with Xupedal. Get it once, for free:`;
  return `${intro}<ol>${[...steps, 'Then press <b>Look for new files</b>.'].map(t => `<li>${t}</li>`).join('')}</ol>
    Until then the sound passes through this pedal unchanged.
    <div class="pv-miss-btns">${m.open ? `<button class="btn-line pv-miss-open">Open ${m.what === 'ir' ? 'IR' : 'capture'} folder</button>` : ''}
      <button class="btn-line lff-btn">Look for new files</button></div>
    <p class="lff-msg" hidden></p>`;
}
function renderMissing(fx) {
  const m = fx.missing;
  document.documentElement.classList.toggle('pv-missing', !!m);
  let tag = $('pv-miss-tag'), line = $('pv-miss-line'), box = $('pv-miss-box');
  if (!tag) {
    tag = document.createElement('span'); tag.id = 'pv-miss-tag'; tag.className = 'pv-miss-tag'; tag.textContent = 'Files missing';
    $('pill').after(tag);
    line = document.createElement('div'); line.id = 'pv-miss-line'; line.className = 'pv-miss-line';
    $('pv-origin').after(line);
    box = document.createElement('div'); box.id = 'pv-miss-box'; box.className = 'pv-miss-box';
    $('cab-select').before(box);
  }
  tag.hidden = line.hidden = box.hidden = !m;
  $('pill').hidden = !!m;
  if (!m) { box.innerHTML = ''; return; }
  line.textContent = missingLabel(fx);
  box.innerHTML = missingBoxHTML(fx);
  const open = box.querySelector('.pv-miss-open');
  if (open) open.onclick = () => send({ type: 'open_folder', what: m.what });
}

// "Look for new files" (the Library header, a "files missing" pedal's box):
// the Pi or this computer reads irs/ and nam/ again; the answer comes back as
// "files_found" and shows under every such button (lffDone, from app.js).
document.addEventListener('click', e => {
  const b = e.target.closest('.lff-btn');
  if (!b || b.disabled) return;
  document.querySelectorAll('.lff-btn').forEach(x => { x.disabled = true; x.dataset.label = x.textContent; x.textContent = 'Looking…'; });
  send({ type: 'look_for_files' });
});
function lffDone(text) {
  document.querySelectorAll('.lff-btn').forEach(x => { x.disabled = false; x.textContent = x.dataset.label || 'Look for new files'; });
  document.querySelectorAll('.lff-msg').forEach(p => { p.textContent = text; p.hidden = false; });
}

function drawKnob(key) {
  const fx = S.pedals[S.sel], el = knobEls[key];
  if (!el || !fx || !fx.params[key]) return;
  const p = fx.params[key], v = fx.values[key];
  setKnob(el.querySelector('svg'), toPos(p, v));
  el.querySelector('.readout').textContent = readout(p, v);
}

function syncControls() {
  const fx = S.pedals[S.sel];
  if (!fx) return;
  const pill = $('pill');
  pill.hidden = !!fx.missing;                    // "Files missing" stands in its place (renderMissing)
  pill.classList.toggle('off', fx.bypass);
  pill.querySelector('span').textContent = fx.bypass ? 'Bypassed' : 'Engaged';
  skSync($('knobs').querySelector('[data-selknob]'), fx);
  for (const key in knobEls) {
    // the knob being turned shows the drag's own value (an echo from the Pi may be a step behind)
    if (pdrag && pdrag.key === key) continue;
    drawKnob(key);
  }
}

// turning the knobs: the same code as on the Board cards (knobs.js)
let pdrag = null;
function pedalKnobReadout(id, key) {
  const el = knobEls[key];
  if (el && id === S.sel) el.querySelector('.readout').textContent = readout(S.pedals[id].params[key], S.pedals[id].values[key]);
}
window.addEventListener('DOMContentLoaded', () => {
  const box = $('knobs');
  box.addEventListener('pointerdown', e => {
    if ((e.button !== undefined && e.button !== 0) || pdrag) return;
    const sk = e.target.closest('[data-selknob]');
    if (sk) {                                      // the setting knob: the Setting buttons follow at once
      pdrag = skStart(e, sk, p => { if (p.id === S.sel) renderNam(p); });
      if (pdrag) box.setPointerCapture(e.pointerId);
      return;
    }
    const el = e.target.closest('[data-knob]');
    if (!el) return;
    pdrag = knobStart(e, el, box, pedalKnobReadout);
    if (pdrag) box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', e => {
    if (!pdrag || e.pointerId !== pdrag.pointer) return;
    if (pdrag.kind === 'selknob') skTurn(pdrag, e); else knobTurn(pdrag, e);
  });
  const end = e => {
    if (!pdrag || e.pointerId !== pdrag.pointer) return;
    if (pdrag.kind === 'selknob') { pdrag = null; return; }
    const key = pdrag.key;
    knobEnd(pdrag); pdrag = null;
    drawKnob(key);
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
});

// at most ~30 knob messages per second; the last value always gets through
const pending = {};
// hold: a stepped knob (RAT) tells the Pi where the other knob was when the turn started
function sendThrottled(id, key, value, hold) {
  const k = id + ':' + key;
  const msg = v => Object.assign({ type: 'set', id, key, value: v }, hold === undefined ? {} : { hold });
  if (pending[k]) { pending[k].value = value; return; }
  send(msg(value));
  pending[k] = { value: null };
  setTimeout(() => {
    const v = pending[k].value; delete pending[k];
    if (v !== null) send(msg(v));
  }, 33);
}

// meters on the pedal view
frameHook = m => {
  scopePeaks.push(m.scope_peak);
  if (scopePeaks.length > 25) scopePeaks.shift();       // 25 frames = 1 s
  scopeLive = m.scope_id;
  if (view === 'pedal') { meter($('m-in'), m.peak_in); meter($('m-out'), m.peak_out); }
  if (view === 'board' && window.boardMeters) { boardMeters(m); updateNodeLabels(); }
};

// ------------------------------------------------------------------ drawing
// binary frame: scope_in | scope_out | spec_in | spec_out, float32
function gotCurves(f) {
  const nb = bandEdges.length - 1;
  scopeIn = f.subarray(0, scopePts); scopeOut = f.subarray(scopePts, 2 * scopePts);
  // fast attack, slow release, so the spectrum doesn't flicker
  const s = (old, nw) => old ? nw.map((v, i) => v > old[i] ? v : old[i] * 0.75 + v * 0.25) : nw.slice();
  specIn = s(specIn, f.slice(2 * scopePts, 2 * scopePts + nb));
  specOut = s(specOut, f.slice(2 * scopePts + nb, 2 * scopePts + 2 * nb));
}

const fxColour = () => getComputedStyle(document.documentElement).getPropertyValue('--fx').trim();

function scopeZoom(peaks) {
  const now = performance.now();
  const dt = scopeT ? Math.min(0.1, (now - scopeT) / 1000) : 0;
  scopeT = now;
  const target = scopeFull ? SCOPE_FS : Math.min(SCOPE_FS, Math.max(SCOPE_MIN, Math.max(0, ...peaks) * 1.15));
  if (scopeFull) scopeRange = target;
  else {
    const tau = target > scopeRange ? 0.08 : 0.6;     // seconds: zoom out fast, in slowly
    scopeRange *= Math.pow(target / scopeRange, 1 - Math.exp(-dt / tau));
  }
  const z = SCOPE_FS / scopeRange;
  const txt = '×' + (z < 9.95 ? z.toFixed(1) : Math.round(z));
  if (txt !== scopeZoomTxt) { $('scope-zoom').textContent = scopeZoomTxt = txt; }
  const fsVisible = scopeRange >= 1;
  if (fsVisible !== scopeFsVisible) {
    scopeFsVisible = fsVisible;
    $('scope-note').textContent = fsVisible ? 'dashed amber = digital full scale (±1.0)'
      : 'zoomed in: digital full scale (±1.0, dashed amber) is above and below the view';
  }
}

function drawScope() {
  const [ctx, w, h] = fitCanvas($('scope'));
  ctx.clearRect(0, 0, w, h);
  // held: draw the frozen copy (the zoom stays where it was, Full scale still works)
  const H = held.scope;
  const sIn = H ? H.in : scopeIn, sOut = H ? H.out : scopeOut, onPath = H ? H.onPath : scopeLive === S.sel;
  scopeZoom(H ? H.peaks : scopePeaks);
  const FS = scopeRange, mid = h / 2, y = v => mid - Math.max(-FS, Math.min(FS, v)) / FS * (h / 2 - 4);
  ctx.lineWidth = 1;
  ctx.strokeStyle = GRID; ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
  if (FS >= 1) {                                       // full-scale lines, whenever they are in view
    ctx.strokeStyle = C.orangeLine; ctx.setLineDash([4, 4]);
    for (const v of [1, -1]) { ctx.beginPath(); ctx.moveTo(0, y(v)); ctx.lineTo(w, y(v)); ctx.stroke(); }
  }
  ctx.setLineDash([]);
  if (!onPath) {
    ctx.fillStyle = LABEL; ctx.font = '13px "Space Grotesk", sans-serif'; ctx.textAlign = 'center';
    const miss = S.pedals[S.sel] && S.pedals[S.sel].missing;     // not in the engine's chain: the sound passes it
    ctx.fillText(miss ? 'Files missing: the sound passes through this pedal unchanged'
      : 'Not on a complete signal path: no signal through this pedal', w / 2, mid - 12);
    return;
  }
  if (!sIn) return;
  const line = (data, colour, width, dash) => {
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash);
    ctx.beginPath();
    const dx = w / (data.length - 1);
    data.forEach((v, i) => i ? ctx.lineTo(i * dx, y(v)) : ctx.moveTo(0, y(v)));
    ctx.stroke();
  };
  line(sIn, GUIDE, 1.5, [5, 4]);
  line(sOut, fxColour(), 2.5, []);
  ctx.setLineDash([]);
}

function drawSpectrum() {
  const [ctx, w, h] = fitCanvas($('spec'));
  ctx.clearRect(0, 0, w, h);
  const L = 36, B = 20, T = 6, R = 6;                 // margins for labels
  const pw = w - L - R, ph = h - T - B;
  const fmin = 40, fmax = 20000, dbMin = -100, dbMax = 0;
  const x = f => L + Math.log(f / fmin) / Math.log(fmax / fmin) * pw;
  const y = d => T + (dbMax - Math.max(dbMin, Math.min(dbMax, d))) / (dbMax - dbMin) * ph;
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.fillStyle = LABEL; ctx.lineWidth = 1;
  ctx.strokeStyle = GRID;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let d = 0; d >= dbMin; d -= 20) {
    ctx.beginPath(); ctx.moveTo(L, y(d)); ctx.lineTo(w - R, y(d)); ctx.stroke();
    ctx.fillText(d, L - 6, y(d));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const [f, t] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'], [20000, '20k']]) {
    ctx.beginPath(); ctx.moveTo(x(f), T); ctx.lineTo(x(f), T + ph); ctx.stroke();
    ctx.fillText(t, Math.min(x(f), w - R - 10), T + ph + 5);
  }
  const H = held.spec, sIn = H ? H.in : specIn, sOut = H ? H.out : specOut;
  if (!sIn || bandEdges.length < 2) return;
  const centre = i => Math.sqrt(bandEdges[i] * bandEdges[i + 1]);
  const curve = (data, colour, width, dash, fill) => {
    ctx.beginPath();
    data.forEach((d, i) => i ? ctx.lineTo(x(centre(i)), y(d)) : ctx.moveTo(x(centre(0)), y(d)));
    if (fill) {
      ctx.save();
      ctx.lineTo(x(centre(data.length - 1)), T + ph); ctx.lineTo(x(centre(0)), T + ph); ctx.closePath();
      ctx.globalAlpha = 0.12; ctx.fillStyle = colour; ctx.fill(); ctx.restore();
      ctx.beginPath();
      data.forEach((d, i) => i ? ctx.lineTo(x(centre(i)), y(d)) : ctx.moveTo(x(centre(0)), y(d)));
    }
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.stroke();
  };
  curve(sIn, GUIDE, 1.5, [5, 4], false);
  curve(sOut, fxColour(), 2, [], true);
  ctx.setLineDash([]);
}

function drawPedal() {
  if (!S.pedals[S.sel]) return;
  drawScope(); drawSpectrum(); heldBadges();
  drawTheory(S.pedals[S.sel]);
  if (S.pedals[S.sel].cab) drawCabPlots(S.pedals[S.sel]);
  if (S.pedals[S.sel].eq) drawEqBig(S.pedals[S.sel]);
}

// "Full scale" toggle on the scope: fixed ±1.25 view instead of auto-zoom
window.addEventListener('DOMContentLoaded', () => {
  const b = $('scope-fs');
  const show = () => b.setAttribute('aria-pressed', String(scopeFull));
  show();
  b.onclick = () => {
    scopeFull = !scopeFull; show();
    try { localStorage.setItem('xupedal.scopeFull', scopeFull ? '1' : '0'); } catch (e) {}
  };
});

// ------------------------------------------------------------------- hold
// Hold freezes what a live panel shows (the sound keeps running); Resume goes
// back to live. H holds both panels (or resumes both when both are held).
const held = { scope: null, spec: null };     // null = live, else the frozen copy
function setHold(which, on) {
  if (on && !held[which]) {
    const t0 = performance.now(), cp = a => a ? a.slice() : null;
    held[which] = which === 'scope'
      ? { t0, in: cp(scopeIn), out: cp(scopeOut), peaks: scopePeaks.slice(), onPath: scopeLive === S.sel }
      : { t0, in: cp(specIn), out: cp(specOut) };
  } else if (!on) held[which] = null;
  const b = $(which + '-hold'), isHeld = !!held[which];
  b.textContent = isHeld ? 'Resume' : 'Hold';
  b.setAttribute('aria-pressed', String(isHeld));
  $(which + '-panel').classList.toggle('held', isHeld);
  $(which + '-held').hidden = !isHeld;
  heldBadges();
}
// "HELD 0:12": how long ago the panel was frozen
const heldText = {};
function heldBadges() {
  for (const k of ['scope', 'spec']) {
    if (!held[k]) { heldText[k] = ''; continue; }
    const s = Math.floor((performance.now() - held[k].t0) / 1000);
    const t = 'HELD ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    if (t !== heldText[k]) { $(k + '-held').textContent = heldText[k] = t; }
  }
}
window.addEventListener('DOMContentLoaded', () => {
  for (const k of ['scope', 'spec']) $(k + '-hold').onclick = () => setHold(k, !held[k]);
  window.addEventListener('keydown', e => {
    if (view !== 'pedal' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== 'h' && e.key !== 'H') return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (!$('dialog').hidden) return;
    const all = held.scope && held.spec;
    setHold('scope', !all); setHold('spec', !all);
    e.preventDefault();
  });
});
