// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Stage: a big, simple screen for playing live (Mac and iPhone, touch first).
// Two modes: Pedals (one tile per pedal on the cable path, tap = on/off) and
// Presets (one tile per preset chosen for Stage, tap = load; drag a tile to
// change the order, right-click for the preset menu). Pedal changes made here are
// temporary, like on a hardware multi-effect: switching presets never asks to
// save. Lock: only the tiles, the mode toggle, the layout, the preset arrows and the
// tuner work (no dragging, no menu); unlocking needs a ~1 s press-and-hold.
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
  $('st-changed').hidden = !(cur && S.preset.edited);
  $('st-prev').disabled = !list.length || i === 0;
  $('st-next').disabled = !list.length || (i >= 0 && i === list.length - 1);
  for (const b of document.querySelectorAll('#st-mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === stage.mode));
  const li = STAGE_LAYOUTS.findIndex(l => l[0] === stage.layout), nextL = STAGE_LAYOUTS[(li + 1) % STAGE_LAYOUTS.length];
  $('st-layout-ico').innerHTML = STAGE_LAYOUTS[li][2];
  $('st-layout-txt').textContent = STAGE_LAYOUTS[li][1];
  $('st-layout').title = `Layout: ${STAGE_LAYOUTS[li][1]} (tap for ${nextL[1]})`;
  $('st-layout').setAttribute('aria-label', `Layout: ${STAGE_LAYOUTS[li][1]}. Tap for ${nextL[1]}`);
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
    for (const id of S.path) {
      const p = S.pedals[id];
      if (!p) continue;
      const [c, cl, cd, fam] = typeOf(p.kind), on = !p.bypass;   // the theme's type colours (light: deeper)
      html += `<button class="st-tile pedal${on ? ' on' : ''}" data-id="${esc(id)}" aria-pressed="${on}"
        style="--c:${c};--cl:${cl};--cd:${cd}"><span class="st-fam">${esc(fam)}</span>
        <span class="st-tname">${esc(pedalLabel(id))}</span><span class="st-state"><i></i>${on ? 'ON' : 'OFF'}</span></button>`;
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
  box.innerHTML = html;
  fitStageTiles();
}

// tiles as big as the space allows: try every column count and keep the one
// with the largest tile (not too flat); scroll only if even that is too small
function fitStageTiles() {
  const box = $('st-tiles'), n = box.querySelectorAll('.st-tile').length;
  box.classList.toggle('row', stage.layout === 'row');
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
  // the name's size follows the tile (a long name like "Distortion" still fits)
  const w = best ? best.w : 150, h = best ? best.h : 72;
  box.style.setProperty('--tfs', Math.round(Math.max(16, Math.min(34, w / 6.6, h / 3))) + 'px');
}

// Row: one row, tiles as wide as fits (no narrower than 130 px: then the row
// scrolls sideways), up to about 1.3 times as high as wide, centred
function fitStageRow(box, n, gap, W, H) {
  const MIN_W = 130;
  const w = Math.max(MIN_W, Math.min(320, (W - gap * (n - 1)) / n));
  const h = Math.max(62, Math.min(H - 4, w * 1.3));
  const fits = w * n + gap * (n - 1) <= W + 1;
  box.classList.toggle('fits', fits);
  box.style.gridTemplateColumns = '';
  box.style.gridAutoFlow = 'column';
  box.style.gridAutoColumns = Math.floor(w) + 'px';
  box.style.gridAutoRows = Math.floor(h) + 'px';
  box.style.alignContent = 'center';
  box.style.justifyContent = fits ? 'center' : 'start';
  box.classList.toggle('short', h < 96);
  box.style.setProperty('--tfs', Math.round(Math.max(16, Math.min(34, w / 6.6, h / 3))) + 'px');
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

function stagePreset(d) {
  const list = stageList(), i = list.findIndex(p => p.id === S.preset.id);
  const j = i < 0 ? (d > 0 ? 0 : list.length - 1) : i + d;
  if (list[j]) send({ type: 'preset_load', id: list[j].id });     // never asks to save
}

// an arrow key: load the preset in that direction. Presets mode: ← → the
// previous / next, ↑ ↓ the tile above / below in the grid (nearest
// left-right). Pedals mode (no preset grid on screen) or the Row layout: ↑ as ←, ↓ as →.
function stageArrow(key) {
  const fwd = key === 'ArrowRight' || key === 'ArrowDown';
  const tiles = [...$('st-tiles').querySelectorAll('.st-tile.preset')];
  const cur = tiles.find(t => t.dataset.preset === S.preset.id);
  if (key === 'ArrowLeft' || key === 'ArrowRight' || stage.mode !== 'presets' || stage.layout === 'row' || !cur) {
    stagePreset(fwd ? 1 : -1);                       // (one row: ↑ ↓ as ← →)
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
  if (best) send({ type: 'preset_load', id: best.dataset.preset });
}

function onStageTile(e) {
  const t = e.target.closest('.st-tile');
  if (!t) return;
  if (stDragged) { stDragged = false; return; }    // the end of a drag, not a tap
  if (t.dataset.id) {
    const p = S.pedals[t.dataset.id];
    if (!p) return;
    p.bypass = !p.bypass;                     // show it at once; the Pi confirms
    setBypass(p.id, p.bypass);
    renderStageTiles();
  } else if (t.dataset.preset && t.dataset.preset !== S.preset.id) {
    send({ type: 'preset_load', id: t.dataset.preset });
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
function lockDown(e) {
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
  holdTimer = setTimeout(() => { holdTimer = null; lockEnd(); setLock(false); }, HOLD_MS);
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
  $('st-prev').onclick = () => stagePreset(-1);
  $('st-next').onclick = () => stagePreset(1);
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
  for (const b of document.querySelectorAll('#st-mode button')) {
    b.onclick = () => setSetting('stageMode', b.dataset.mode);      // (kept on the Pi; redraws Stage)
  }
  const lock = $('st-lock');
  lock.addEventListener('click', () => { if (!stage.locked) setLock(true); });
  lock.addEventListener('pointerdown', lockDown);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) lock.addEventListener(ev, lockEnd);
  lock.addEventListener('contextmenu', e => e.preventDefault());   // a long press is not a right-click
  $('st-exit').onclick = () => { location.hash = 'board'; };
  $('st-tunerbtn').onclick = () => openTuner(!tunerOpen);
  $('tu-close').onclick = () => openTuner(false);
  window.addEventListener('resize', () => { if (view === 'stage') fitStageTiles(); });
  // Safari's own pinch gesture
  document.addEventListener('gesturestart', e => { if (view === 'stage') e.preventDefault(); });
  // locked: leaving or reloading the page asks first (desktop browsers)
  window.addEventListener('beforeunload', e => { if (view === 'stage' && stage.locked) { e.preventDefault(); e.returnValue = ''; } });
});
