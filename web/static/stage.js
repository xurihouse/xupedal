// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Stage: a big, simple screen for playing live (Mac and iPhone, touch first).
// Two modes: Pedals (one tile per pedal on the cable path, tap = on/off; on a
// laptop or desktop the tile also holds all the pedal's knobs, the EQ its sliders,
// turned like on the Board) and Presets (one tile per preset chosen for Stage,
// tap = load; drag a tile to change the order, right-click for the preset menu).
// Changes made here: a pedal that differs from the preset shows Revert (red
// arrow) and Save (floppy) for itself; the bar has Revert all / Save all; switching
// preset asks to save first, like the Board (2026-12-15). Lock: only the tiles,
// the mode toggle, the layout, the knobs toggle, the preset arrows and the tuner work (no knobs,
// no dragging, no menu, no Save/Revert; a preset switch never asks); unlocking
// needs a ~1 s press-and-hold.
// Layout: Grid or Row (one row of tiles). Mode and layout are settings (kept
// on the Pi); the lock stays with this browser.
// Reached as the Stage tab (#stage) or /stage (the address for "Add to Home Screen").

const STAGE_KEY = 'xupedal.stage';
const HOLD_MS = 1000;                       // press-and-hold to unlock
const stage = { locked: (() => {
  try { return !!(JSON.parse(localStorage.getItem(STAGE_KEY)) || {}).locked; } catch (e) { return false; }
})() };
Object.defineProperty(stage, 'mode', { get: () => SETTINGS.stageMode === 'presets' ? 'presets' : 'pedals' });
// Layout of the tiles (a setting, both modes): Grid = as big as the screen
// allows, in rows and columns; Row = all in one row (sideways scroll if they
// don't fit). The button shows the current one; a tap goes to the next.
const STAGE_LAYOUTS = [
  ['grid', 'Grid', '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/></svg>'],
  ['row', 'Row', '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="1.5" y="7" width="6" height="10" rx="1.5"/><rect x="9" y="7" width="6" height="10" rx="1.5"/><rect x="16.5" y="7" width="6" height="10" rx="1.5"/></svg>'],
];
// knobs on the pedal tiles shown or not (a setting; laptop and desktop Stage only)
Object.defineProperty(stage, 'knobs', { get: () => SETTINGS.stageKnobs !== 'off' });
Object.defineProperty(stage, 'layout', { get: () => STAGE_LAYOUTS.some(l => l[0] === SETTINGS.stageLayout) ? SETTINGS.stageLayout : 'grid' });
const saveStage = () => { try { localStorage.setItem(STAGE_KEY, JSON.stringify({ locked: stage.locked })); } catch (e) { /* ok */ } };
// the presets on Stage, in their Stage order (presets/stage.txt on the Pi)
const stageList = () => S.presets.filter(p => p.stage).sort((a, b) => a.stage - b.stage);
let holdTimer = null, holdStart = 0, holdRaf = 0;

function renderStage() {
  if (!$('view-stage')) return;
  const cur = presetById(S.preset.id), list = stageList(), i = cur ? list.indexOf(cur) : -1;
  $('st-num').textContent = i >= 0 ? 'PRESET ' + two(cur.n)            // its number in the Presets tab
    : cur ? 'NOT ON STAGE' : S.presets.length ? 'NOT A PRESET' : 'NO PRESETS';
  $('st-name').innerHTML = (cur ? iconSVG(cur.icon, 30, 'st-nic', cur.icon_color) : '') + `<span class="st-ntext">${esc(cur ? cur.name : 'Unsaved board')}</span>`;
  $('st-changed').classList.toggle('off', !(cur && S.preset.edited));   // (its room stays: nothing moves)
  const nch = (S.preset.changes || []).length;
  $('st-chg-txt').textContent = nch ? `${nch} change${nch === 1 ? '' : 's'}` : 'changed on stage';
  $('st-prev').disabled = !list.length || i === 0;
  $('st-next').disabled = !list.length || (i >= 0 && i === list.length - 1);
  for (const b of document.querySelectorAll('#st-mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === stage.mode));
  const li = STAGE_LAYOUTS.findIndex(l => l[0] === stage.layout), nextL = STAGE_LAYOUTS[(li + 1) % STAGE_LAYOUTS.length];
  $('st-layout-ico').innerHTML = STAGE_LAYOUTS[li][2];
  $('st-layout-txt').textContent = STAGE_LAYOUTS[li][1];
  $('st-layout').title = `Layout: ${STAGE_LAYOUTS[li][1]} (tap for ${nextL[1]})`;
  $('st-layout').setAttribute('aria-label', `Layout: ${STAGE_LAYOUTS[li][1]}. Tap for ${nextL[1]}`);
  $('st-knobs').hidden = stage.mode !== 'pedals';
  $('st-knobs').setAttribute('aria-pressed', String(stage.knobs));
  $('st-knobs').title = stage.knobs ? 'Knobs shown on the pedal tiles (tap to hide them)' : 'Knobs hidden (tap to show them on the pedal tiles)';
  const v = $('view-stage');
  v.classList.toggle('locked', stage.locked);
  $('st-lock').setAttribute('aria-pressed', String(stage.locked));
  $('st-lock-txt').textContent = stage.locked ? 'Hold to unlock' : 'Lock';
  $('st-lock').title = stage.locked ? 'Locked: press and hold about 1 s to unlock' : 'Lock the screen: only the tiles, the mode, the preset arrows and the tuner keep working';
  $('st-exit').hidden = stage.locked;
  renderStageTiles();
}

function renderStageTiles() {
  if (stDrag) { stDrag.later = true; return; }      // redraw when the drag ends
  const box = $('st-tiles');
  let html = '';
  if (stage.mode === 'pedals') {
    const changed = stageChangedIds();
    for (const id of S.path) {
      const p = S.pedals[id];
      if (!p) continue;
      const [c, cl, cd, fam] = typeOf(p.kind), on = !p.bypass;   // the theme's type colours (light: deeper)
      // (a div, not a button: the knobs and Save / Revert are buttons and controls inside it)
      html += `<div class="st-tile pedal${on ? ' on' : ''}" role="button" tabindex="0" data-id="${esc(id)}" aria-pressed="${on}"
        style="--c:${c};--cl:${cl};--cd:${cd}"><span class="st-fam">${esc(fam)}</span>
        <span class="st-tname">${esc(pedalLabel(id))}</span>${stage.knobs ? stageKnobsHTML(p) : ''}
        <span class="st-foot"><span class="st-state"><i></i>${on ? 'ON' : 'OFF'}</span>${changed.has(id) && !stage.locked ? `<span class="st-pact">
          <button class="st-pbtn st-prev-btn" data-pact="revert" title="Revert ${esc(pedalLabel(id))} to the preset" aria-label="Revert ${esc(pedalLabel(id))} to the preset">${ST_REVERT_ICO}</button><button
            class="st-pbtn st-psave-btn" data-pact="save" title="Save ${esc(pedalLabel(id))} into the preset" aria-label="Save ${esc(pedalLabel(id))} into the preset">${ST_SAVE_ICO}</button></span>` : ''}</span></div>`;
    }
    if (!html) html = `<p class="st-empty">No pedals on the cable path.</p>`;
  } else {
    stageList().forEach(p => {
      const cur = p.id === S.preset.id;
      html += `<button class="st-tile preset${cur ? ' cur' : ''}" data-preset="${esc(p.id)}" aria-pressed="${cur}">
        ${iconSVG(p.icon, 40, 'st-tic', p.icon_color)}<span class="st-fam">${two(p.n)}</span><span class="st-tname">${esc(p.name)}</span>
        <span class="st-state">${cur ? '● LOADED' : ''}</span></button>`;
    });
    if (!html) html = S.presets.length
      ? `<p class="st-empty">No presets on stage yet. In Presets, right-click a preset and choose “Add to stage”.</p>`
      : `<p class="st-empty">No presets yet: save some on the Board first.</p>`;
  }
  // the same tiles as on screen (only knob values differ): keep them, just turn the
  // knobs (a knob being turned keeps its element; rebuilt when the turn ends)
  const key = stage.layout + '|' + html;
  if (key === stLastHTML && box.childElementCount) { stageSyncKnobs(); return; }
  if (stKnob) { stKnob.later = true; stageSyncKnobs(); return; }
  stLastHTML = key;
  box.innerHTML = html;
  fitStageTiles();
}
let stLastHTML = '';

// ------------------------------------------------- knobs on the pedal tiles
// All of a pedal's knobs (the EQ: its sliders and small curve, as on its Board
// card), as big as the tile allows (fitStageKnobs). Turned with knobs.js, like
// on the Board: drag up / down, Shift = fine, double-click = default. Not while
// locked. A tap on the knobs never switches the pedal.
const ST_REVERT_ICO = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>';
const ST_SAVE_ICO = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3"/><rect x="7" y="13" width="10" height="6" rx="1"/></svg>';
// pedals whose knobs, on/off, IR or capture differ from the loaded preset (an
// added pedal isn't in the preset: only Save all keeps it)
function stageChangedIds() {
  if (!presetById(S.preset.id)) return new Set();
  return new Set((S.preset.changes || []).filter(c => c.id && c.what !== 'added').map(c => c.id));
}
function stageKnobsHTML(p) {
  if (p.eq) return `<div class="st-knobs st-eq">${eqSlidersHTML(p)}</div>`;
  const keys = Object.keys(p.params);
  if (!keys.length) return '';
  return `<div class="st-knobs">${keys.map(k => `<div class="stk" data-knob="${esc(k)}" data-id="${esc(p.id)}"
      aria-label="${esc(label(k, p.params[k]))}" title="Drag up or down to turn (Shift = fine, double-click = default)">${knobSVG(84, 'var(--ka)')}
      <span class="stk-name">${esc(label(k, p.params[k]))}</span><span class="stk-val"></span></div>`).join('')}</div>`;
}
// every control on the tiles shows its pedal's value (not the one being turned)
function stageSyncKnobs() {
  for (const el of $('st-tiles').querySelectorAll('[data-knob]')) {
    const p = S.pedals[el.dataset.id], k = el.dataset.knob;
    if (!p || !p.params[k] || (stKnob && stKnob.el === el)) continue;
    setCtl(el, p.params[k], toPos(p.params[k], p.values[k]));
    const v = el.querySelector('.stk-val');
    if (v) v.textContent = readout(p.params[k], p.values[k]);
  }
  for (const cv of $('st-tiles').querySelectorAll('canvas[data-eqcv]')) {   // a lit tile: the curve in its ink
    const t = cv.closest('.st-tile');
    drawEqMini(cv, S.pedals[cv.dataset.eqcv], t.classList.contains('on') ? getComputedStyle(t).getPropertyValue('--ink').trim() : undefined);
  }
}
// knob size and columns per tile: try every column count, keep the biggest
// knob that fits with its name and value under it; too small: no knobs (the
// tile is still the on/off switch)
function fitStageKnobs() {
  const box = $('st-tiles');
  for (const kb of box.querySelectorAll('.st-knobs')) {
    kb.classList.remove('hide');
    const W = kb.clientWidth, H = kb.clientHeight;
    if (kb.classList.contains('st-eq')) {          // sliders: as tall as the room under the name
      const th = Math.max(0, Math.min(320, H - 34));
      kb.style.setProperty('--vsh', th + 'px');
      kb.classList.toggle('hide', th < 40 || W < 120);
      continue;
    }
    const n = kb.children.length, GX = 6, GY = 8;
    const longest = Math.max(...[...kb.querySelectorAll('.stk-name')].map(e => e.textContent.length));
    let best = null;
    for (const small of [false, true]) {             // names and values, else names only
      const LH = small ? 18 : 36;
      for (let cols = n; cols >= 1; cols--) {        // (the same size: more columns, fewer rows)
        const rows = Math.ceil(n / cols);
        const cw = (W - GX * (cols - 1)) / cols;
        const s = Math.min(cw, (H - GY * (rows - 1)) / rows - LH, 130);
        if (cols > 1 && cw < longest * Math.max(11, Math.min(16, s / 5.5)) * 0.62) continue;   // the names must fit
        if (!best || s > best.s + 0.5) best = { s, cols, small };
      }
      if (best.s >= 56) break;
    }
    kb.classList.toggle('hide', !best || best.s < 30);
    if (!best) continue;
    kb.classList.toggle('noval', best.small);
    kb.style.setProperty('--kc', best.cols);
    kb.style.setProperty('--ks', Math.floor(best.s) + 'px');
    kb.style.setProperty('--kfs', Math.round(Math.max(11, Math.min(16, best.s / 5.5))) + 'px');
  }
  stageSyncKnobs();
}

// turning: the pointer is captured by the tiles box until it lets go
let stKnob = null, stKnobDragged = false;
function stKnobDown(e) {
  if (stage.mode !== 'pedals' || (e.button !== undefined && e.button !== 0) || stKnob) return;
  const el = e.target.closest('.st-knobs [data-knob]');
  if (!el || stage.locked) return;
  const d = knobStart(e, el, $('view-stage'), (id, key) => {
    const o = $('st-tiles').querySelector(`.stk[data-id="${CSS.escape(id)}"][data-knob="${CSS.escape(key)}"] .stk-val`);
    if (o) o.textContent = readout(S.pedals[id].params[key], S.pedals[id].values[key]);
  });
  if (!d) return;                                   // a double-click: back to the default
  stKnob = d;
  try { $('st-tiles').setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
}
function stKnobMove(e) {
  if (!stKnob || e.pointerId !== stKnob.pointer) return;
  stKnobDragged = true;
  knobTurn(stKnob, e);
}
function stKnobUp(e) {
  if (!stKnob || e.pointerId !== stKnob.pointer) return;
  const later = stKnob.later;
  knobEnd(stKnob); stKnob = null;
  setTimeout(() => { stKnobDragged = false; }, 0);
  if (later) renderStageTiles(); else stageSyncKnobs();
}

// Save / Revert one pedal; Save all / Revert all (the whole preset)
function stagePedalAction(id, what) {
  if (stage.locked) return;
  send({ type: what === 'save' ? 'pedal_save' : 'pedal_revert', id });
}
async function stageRevertAll() {
  const cur = presetById(S.preset.id), n = (S.preset.changes || []).length;
  if (!cur || !S.preset.edited || stage.locked) return;
  const ok = await askDialog({ title: `Throw away ${n || 'the'} change${n === 1 ? '' : 's'}?`,
    text: `${cur.name} goes back to how it was last saved.`, ok: 'Revert all', danger: true });
  if (ok) send({ type: 'preset_load', id: cur.id });
}
function stageSaveAll() {
  const cur = presetById(S.preset.id);
  if (cur && S.preset.edited && !stage.locked) send({ type: 'preset_save', id: cur.id });
}

// tiles as big as the space allows: try every column count and keep the one
// with the largest tile (not too flat); scroll only if even that is too small
function fitStageTiles() {
  const box = $('st-tiles'), n = box.querySelectorAll('.st-tile').length;
  box.classList.toggle('row', stage.layout === 'row');
  box.classList.toggle('knobbed', stage.mode === 'pedals' && stage.knobs);
  if (!n || !box.clientWidth) return;
  const gap = parseFloat(getComputedStyle(box).gap) || 12;
  const W = box.clientWidth, H = box.clientHeight, MIN_H = 62;
  if (stage.layout === 'row') { fitStageRow(box, n, gap, W, H); return; }
  box.style.gridAutoFlow = box.style.gridAutoColumns = '';
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = (W - gap * (cols - 1)) / cols, h = (H - gap * (rows - 1)) / rows;
    if (w < 100) break;
    const hh = Math.min(h, w * 0.9);                   // no taller than about square
    const score = Math.min(w / 1.5, hh);               // prefer a little wider than high
    if (h >= MIN_H && (!best || score > best.score)) best = { cols, w, h: hh, score };
  }
  box.style.justifyContent = '';
  box.classList.toggle('fits', !!best);              // (no scrolling: a touch can drag a tile)
  if (best) {
    box.style.gridTemplateColumns = `repeat(${best.cols}, 1fr)`;
    box.style.gridAutoRows = Math.floor(best.h) + 'px';
    box.style.alignContent = 'center';
  } else {                                           // too many for the screen: fixed size, scroll
    box.style.gridTemplateColumns = `repeat(auto-fill, minmax(150px, 1fr))`;
    box.style.gridAutoRows = '72px';
    box.style.alignContent = 'start';
  }
  // low tiles: name and state only (the type label goes; the colour still says it)
  box.classList.toggle('short', !best || best.h < 96);
  box.classList.toggle('tall', !!best && best.h >= 300);
  // the name's size follows the tile (a long name like "Distortion" still fits)
  const w = best ? best.w : 150, h = best ? best.h : 72;
  box.style.setProperty('--tfs', Math.round(Math.max(16, Math.min(34, w / 6.6, h / 3))) + 'px');
  fitStageKnobs();
}

// Row: one row, all tiles the same size, together as wide and high as the
// screen (2026-12-15: no size cap; narrower than 170 px: the row scrolls sideways)
function fitStageRow(box, n, gap, W, H) {
  const MIN_W = 170;
  const w = Math.max(MIN_W, (W - gap * (n - 1)) / n);
  const h = Math.max(62, H - (w * n + gap * (n - 1) > W + 1 ? 14 : 0));   // (room for the scrollbar)
  const fits = w * n + gap * (n - 1) <= W + 1;
  box.classList.toggle('fits', fits);
  box.style.gridTemplateColumns = '';
  box.style.gridAutoFlow = 'column';
  box.style.gridAutoColumns = Math.floor(w) + 'px';
  box.style.gridAutoRows = Math.floor(h) + 'px';
  box.style.alignContent = 'center';
  box.style.justifyContent = fits ? 'center' : 'start';
  box.classList.toggle('short', h < 96);
  box.classList.toggle('tall', h >= 300);
  box.style.setProperty('--tfs', Math.round(Math.max(16, Math.min(34, w / 6.6, h / 3))) + 'px');
  fitStageKnobs();
}

// ------------------------------------------------------------------ tuner
// The engine finds the pitch of the input (YIN, ~25 readings a second) while
// any page has its tuner open, and mutes the output meanwhile. The needle
// glides to each reading; green when within ±2 cents.
const IN_TUNE = 2;
let tunerOpen = false, tuneShown = 0, tuneTarget = null, tuneLastT = 0, tuneRaf = 0;
function openTuner(on) {
  tunerOpen = on;
  $('st-tuner').hidden = !on;
  $('st-tunerbtn').setAttribute('aria-pressed', String(on));
  send({ type: 'tuner', on });
  if (on) { tuneTarget = null; showTuning(null); tuneRaf = requestAnimationFrame(tunerFrame); }
  else cancelAnimationFrame(tuneRaf);
}
function gotTuner(t) {
  if (!tunerOpen || !t || !t.on) return;
  const now = performance.now();
  if (t.note && t.confidence >= 0.8) {
    tuneLastT = now;
    if (!tuneTarget || tuneTarget.note !== t.note || tuneTarget.octave !== t.octave) tuneShown = t.cents;   // new note: jump
    tuneTarget = t;
    showTuning(t);
  } else if (now - tuneLastT > 600) {                // nothing for a while: back to waiting
    tuneTarget = null;
    showTuning(null);
  }
}
function showTuning(t) {
  const box = $('st-tuner');
  $('tu-name').textContent = t ? t.note : '–';
  $('tu-oct').textContent = t ? t.octave : '';
  $('tu-hz').textContent = t ? t.hz.toFixed(1) + ' Hz' : '';
  box.classList.toggle('idle', !t);
  if (!t) { $('tu-cents').textContent = 'play a string'; box.classList.remove('ok', 'flat', 'sharp'); }
}
function tunerFrame() {
  if (!tunerOpen) return;
  const t = tuneTarget;
  if (t) {
    tuneShown += (t.cents - tuneShown) * 0.35;      // glide, ~60 fps
    const c = Math.max(-50, Math.min(50, tuneShown)), ok = Math.abs(t.cents) <= IN_TUNE;
    $('tu-needle').style.left = (50 + c) + '%';
    $('tu-cents').textContent = (t.cents > 0 ? '+' : t.cents < 0 ? '−' : '') + Math.abs(t.cents).toFixed(1) + ' cents';
    const box = $('st-tuner');
    box.classList.toggle('ok', ok);
    box.classList.toggle('flat', !ok && t.cents < 0);
    box.classList.toggle('sharp', !ok && t.cents > 0);
  } else {
    $('tu-needle').style.left = '50%';
  }
  tuneRaf = requestAnimationFrame(tunerFrame);
}

// status: engine state and dropouts (from every status frame)
function stageStatus(m) {
  if (m.tuner) gotTuner(m.tuner);
  if (view !== 'stage') return;
  const TXT = { live: 'engine live', none: 'no audio interface', stopped: 'engine stopped', starting: 'engine starting' };
  $('st-engine').textContent = TXT[m.audio] || m.audio;
  $('st-live').classList.toggle('ok', m.audio === 'live');
  if (m.dropouts !== undefined) {
    $('st-drops').textContent = m.dropouts;
    $('st-dropbox').classList.toggle('bad', m.dropouts > 0);
  }
}
// the connection to the Web lab: lost / back (app.js calls this)
function stageLink(up) {
  $('st-lost').hidden = up;
  if (up && tunerOpen) send({ type: 'tuner', on: true });   // a new connection: ask again
}

function stagePreset(d, ask = false) {
  const list = stageList(), i = list.findIndex(p => p.id === S.preset.id);
  const j = i < 0 ? (d > 0 ? 0 : list.length - 1) : i + d;
  if (list[j]) (ask ? stageLoad : id => send({ type: 'preset_load', id }))(list[j].id);   // (the phone never asks)
}
// load a preset from the laptop's Stage: unsaved changes ask first (presets.js
// loadPreset: save, switch without saving, or stay), except while locked: on
// stage a song change is never held up by a window
function stageLoad(id) {
  if (stage.locked || !S.preset.edited) send({ type: 'preset_load', id });
  else loadPreset(id);
}

// an arrow key: load the preset in that direction. Presets mode: ← → the
// previous / next, ↑ ↓ the tile above / below in the grid (nearest
// left-right). Pedals mode (no preset grid on screen) or the Row layout: ↑ as ←, ↓ as →.
function stageArrow(key) {
  const fwd = key === 'ArrowRight' || key === 'ArrowDown';
  const tiles = [...$('st-tiles').querySelectorAll('.st-tile.preset')];
  const cur = tiles.find(t => t.dataset.preset === S.preset.id);
  if (key === 'ArrowLeft' || key === 'ArrowRight' || stage.mode !== 'presets' || stage.layout === 'row' || !cur) {
    stagePreset(fwd ? 1 : -1, true);                 // (one row: ↑ ↓ as ← →)
    return;
  }
  const r0 = cur.getBoundingClientRect(), x0 = r0.left + r0.width / 2;
  let best = null, cost = Infinity;
  for (const t of tiles) {
    const r = t.getBoundingClientRect(), dy = (r.top - r0.top) * (fwd ? 1 : -1);
    if (dy < r0.height / 2) continue;                         // not in a row above / below
    const c = Math.round(dy) * 1e4 + Math.abs(r.left + r.width / 2 - x0);   // the nearest row first
    if (c < cost) { cost = c; best = t; }
  }
  if (best) stageLoad(best.dataset.preset);
}

function onStageTile(e) {
  const t = e.target.closest('.st-tile');
  if (!t) return;
  if (stDragged) { stDragged = false; return; }    // the end of a drag, not a tap
  if (stKnobDragged || e.target.closest('.stk, .st-eq .vs')) return;   // a knob or slider only turns (the space around them switches)
  const act = e.target.closest('[data-pact]');
  if (act) { stagePedalAction(t.dataset.id, act.dataset.pact); return; }
  if (t.dataset.id) {
    const p = S.pedals[t.dataset.id];
    if (!p) return;
    p.bypass = !p.bypass;                     // show it at once; the Pi confirms
    setBypass(p.id, p.bypass);
    renderStageTiles();
  } else if (t.dataset.preset && t.dataset.preset !== S.preset.id) {
    stageLoad(t.dataset.preset);
  }
}

// ------------------------------------------------- order: drag the preset tiles
// Mouse or pen: press and move. Touch: hold about 0.3 s, then move (a quick
// tap still loads). The tile moves through the grid live; on release the
// Pi keeps the new order. Not while locked.
const ST_HOLD_MS = 300, ST_MOVE_PX = 6;
let stDrag = null, stDragged = false;
function stDragDown(e) {
  const t = e.target.closest('.st-tile.preset');
  if (!t || stage.locked || stage.mode !== 'presets' || (e.button !== undefined && e.button !== 0)) return;
  stDrag = { tile: t, pointer: e.pointerId, x: e.clientX, y: e.clientY, on: false, later: false,
             touch: e.pointerType === 'touch', ready: e.pointerType !== 'touch', timer: null,
             before: [...$('st-tiles').querySelectorAll('.st-tile.preset')].map(x => x.dataset.preset).join() };
  if (stDrag.touch) {
    const d = stDrag;
    d.timer = setTimeout(() => { if (stDrag === d) { d.ready = true; stDragBegin(); } }, ST_HOLD_MS);
  }
}
function stDragBegin() {
  const d = stDrag, box = $('st-tiles');
  d.on = true;
  d.tile.classList.add('dragging');
  box.classList.add('reordering');
  try { box.setPointerCapture(d.pointer); } catch (e) { /* the pointer is gone */ }
}
function stDragMove(e) {
  const d = stDrag;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.on) {
    const far = Math.hypot(e.clientX - d.x, e.clientY - d.y) > ST_MOVE_PX;
    if (!far) return;
    if (!d.ready) { stDragStop(); return; }          // touch moved before the hold: not a drag
    stDragBegin();
  }
  e.preventDefault();
  const box = $('st-tiles'), el = document.elementFromPoint(e.clientX, e.clientY);
  const over = el && el.closest('.st-tile.preset');
  if (!over || over === d.tile || !box.contains(over)) return;
  const tiles = [...box.querySelectorAll('.st-tile.preset')];
  if (tiles.indexOf(d.tile) < tiles.indexOf(over)) over.after(d.tile); else over.before(d.tile);
}
function stDragStop() {
  const d = stDrag;
  if (!d) return;
  clearTimeout(d.timer);
  stDrag = null;
  if (d.on) {
    const box = $('st-tiles');
    d.tile.classList.remove('dragging');
    box.classList.remove('reordering');
    stDragged = true;                                // swallow the click that follows
    setTimeout(() => { stDragged = false; }, 0);
    const ids = [...box.querySelectorAll('.st-tile.preset')].map(x => x.dataset.preset);
    if (ids.join() !== d.before) {
      ids.forEach((id, i) => { const p = presetById(id); if (p) p.stage = i + 1; });   // show it now; the Pi's list follows
      send({ type: 'preset_stage_order', ids });
    }
    renderStage();
  } else if (d.later) renderStageTiles();
}
function stDragUp(e) { if (stDrag && e.pointerId === stDrag.pointer) stDragStop(); }

// lock: a tap locks; unlocking needs the button held for HOLD_MS (a ring fills)
// (the click that ends an unlocking hold must not lock it again: a mouse sends one)
let lockJustOpened = false;
function lockDown(e) {
  lockJustOpened = false;
  if (!stage.locked) return;
  e.preventDefault();
  holdStart = performance.now();
  const ring = $('st-lock');
  const step = () => {
    const u = Math.min(1, (performance.now() - holdStart) / HOLD_MS);
    ring.style.setProperty('--hold', (u * 100).toFixed(1) + '%');
    if (u < 1) holdRaf = requestAnimationFrame(step);
  };
  holdRaf = requestAnimationFrame(step);
  holdTimer = setTimeout(() => { holdTimer = null; lockEnd(); setLock(false); lockJustOpened = true; }, HOLD_MS);
}
function lockEnd() {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  cancelAnimationFrame(holdRaf);
  $('st-lock').style.setProperty('--hold', '0%');
}
function setLock(on) {
  stage.locked = on;
  saveStage();
  renderStage();
}

// iPhone: no pinch or double-tap zoom on Stage (the viewport is set back on leaving)
const VIEWPORT = 'width=device-width, initial-scale=1, viewport-fit=cover';
function stageViewport(on) {
  if (!on && tunerOpen) openTuner(false);            // leaving Stage closes the tuner (sound back)
  const m = document.querySelector('meta[name=viewport]');
  if (m) m.setAttribute('content', on ? VIEWPORT + ', maximum-scale=1, user-scalable=no' : VIEWPORT);
  document.body.classList.toggle('stage-on', on);
  if (window.syncTitleBar) syncTitleBar();               // (settings.js) the desktop title bar goes dark with Stage
  if (on) requestAnimationFrame(fitStageTiles);
}

window.addEventListener('DOMContentLoaded', () => {
  const tiles = $('st-tiles');
  tiles.addEventListener('click', onStageTile);
  tiles.addEventListener('pointerdown', stDragDown);
  tiles.addEventListener('pointermove', stDragMove);
  tiles.addEventListener('pointerup', stDragUp);
  tiles.addEventListener('pointercancel', stDragUp);
  tiles.addEventListener('pointerdown', stKnobDown);
  tiles.addEventListener('pointermove', stKnobMove);
  tiles.addEventListener('pointerup', stKnobUp);
  tiles.addEventListener('pointercancel', stKnobUp);
  // a pedal tile is a div: Enter or Space switches it, like a button
  tiles.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.st-tile.pedal')) { e.preventDefault(); e.target.click(); }
  });
  $('st-revall').onclick = stageRevertAll;
  $('st-saveall').onclick = stageSaveAll;
  // right-click a preset tile: the preset menu (presets.js); not while locked
  tiles.addEventListener('contextmenu', e => {
    const t = e.target.closest('.st-tile.preset');
    if (stDrag && stDrag.touch) { e.preventDefault(); return; }   // a long touch drags, it's not a right-click
    if (!t && !stage.locked) return;
    e.preventDefault();                              // (locked: no menu at all, a long press does nothing)
    if (!t || stage.locked) return;
    stDragStop();
    openPresetMenu(t.dataset.preset, e.clientX, e.clientY, 'stage');
  });
  $('st-prev').onclick = () => stagePreset(-1, true);
  $('st-next').onclick = () => stagePreset(1, true);
  // arrow keys: load the Stage preset in that direction (stageArrow), also
  // locked, like the arrows on screen; a held key steps once
  window.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    if (view !== 'stage' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable]') || !$('dialog').hidden) return;
    if (document.querySelector('.ctx-menu')) return;
    e.preventDefault();
    if (!e.repeat) stageArrow(e.key);
  });
  $('st-layout').onclick = () => {
    const i = STAGE_LAYOUTS.findIndex(l => l[0] === stage.layout);
    setSetting('stageLayout', STAGE_LAYOUTS[(i + 1) % STAGE_LAYOUTS.length][0]);   // (kept on the Pi; redraws Stage)
  };
  $('st-knobs').onclick = () => setSetting('stageKnobs', stage.knobs ? 'off' : 'on');   // (kept on the Pi; redraws Stage)
  for (const b of document.querySelectorAll('#st-mode button')) {
    b.onclick = () => setSetting('stageMode', b.dataset.mode);      // (kept on the Pi; redraws Stage)
  }
  const lock = $('st-lock');
  lock.addEventListener('click', () => {
    if (lockJustOpened) { lockJustOpened = false; return; }
    if (!stage.locked) setLock(true);
  });
  lock.addEventListener('pointerdown', lockDown);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) lock.addEventListener(ev, lockEnd);
  lock.addEventListener('contextmenu', e => e.preventDefault());   // a long press is not a right-click
  $('st-exit').onclick = () => { location.hash = 'board'; };
  $('st-tunerbtn').onclick = () => openTuner(!tunerOpen);
  // the tuner opens over any tab (the header's Tuner button, 2026-12-15), so it lives on
  // the page itself, not inside Stage; Esc closes it
  document.body.append($('st-tuner'));
  $('tunerbtn').onclick = () => openTuner(true);
  window.addEventListener('keydown', e => {            // (first, and only this: not also leaving the full-screen Board)
    if (e.key === 'Escape' && tunerOpen) { e.preventDefault(); e.stopPropagation(); openTuner(false); }
  }, true);
  $('tu-close').onclick = () => openTuner(false);
  window.addEventListener('resize', () => { if (view === 'stage') fitStageTiles(); });
  // Safari's own pinch gesture
  document.addEventListener('gesturestart', e => { if (view === 'stage') e.preventDefault(); });
  // locked: leaving or reloading the page asks first (desktop browsers)
  window.addEventListener('beforeunload', e => { if (view === 'stage' && stage.locked) { e.preventDefault(); e.returnValue = ''; } });
});
