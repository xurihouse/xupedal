// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Board: pedals anywhere on a 2D board, joined by cables you plug by dragging
// from a jack to another jack. Sound follows the cables from Guitar in to Output.
// Pointer events everywhere, so mouse, pen and touch all work.

const CARD_W = 180, BOARD_H = 640;      // (the Guitar and Output nodes: NODE_W x NODE_H, nodes.js)
const BOARD_W = 3200;         // widest the board gets (Tidy up uses the visible width up to this)
const EQ_W = 248, EQ_H = 213;  // the EQ card: 8 vertical sliders with the curve behind them (213: same 13 px under the button as the other cards)
const KNOB_PX = 46;           // knob size on a card
const SK_ROW = 81;            // a USER pedal's setting knob (selknob.js): its row, labels and name included
let boardSel = null;          // selected cable: its source id
let drag = null;              // what the pointer is dragging right now
let renderLater = false;      // a board update arrived mid-drag: redraw after
// pedals selected on the board (can be none, one or many): a tap selects one,
// Shift/Ctrl-tap adds or removes, dragging on empty board draws a box around
// several; a tap on empty board selects none. Separate from S.sel, the pedal
// the Pedal view shows (set when exactly one is picked).
const picked = new Set();
function pickOnly(id) { clearPicked(); if (id) { picked.add(id); S.sel = id; } }
// the Guitar and Output nodes a selection box caught: they move with the
// selected pedals (kept apart from picked, which holds only pedals)
const pickedNodes = new Set();
function clearPicked() { picked.clear(); pickedNodes.clear(); }
const isNode = k => k === 'in' || k === 'out';
const isPicked = k => isNode(k) ? pickedNodes.has(k) : picked.has(k);
const xyOf = k => isNode(k) ? S.nodes[k] : S.pedals[k].xy;
// Settings -> Pedals on the board: Compact (1) or Large. Large draws the whole
// board bigger (pedals, knobs, cables, gaps); positions stay in the same board
// pixels, so both sizes share one layout.
const LARGE_SCALE = 1.35;
// the board's zoom: mouse wheel or a trackpad pinch, 50-200 %, remembered with
// the settings (an old "Large" pedal size opens at 135 %)
const ZOOM_MIN = 0.5, ZOOM_MAX = 2;
const clampZoom = z => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
// Every start (each page load) opens the board centred and, when it's bigger than the window,
// zoomed out to fit it (fitZoom, set by centerBoard); a zoom chosen
// since this load (zoomedNow) wins. The saved zoom no longer comes back on its own.
let fitZoom = 0, zoomedNow = false;
const boardScale = () => clampZoom((zoomedNow && +SETTINGS.zoom) || fitZoom || (SETTINGS.size === 'large' ? LARGE_SCALE : 1));   // (settings.js)

// knobs shown on a card: all of them, except the God's Cab, which shows only its
// trim (its IR selectors stay in the pedal view)
const cardKnobs = p => p.eq ? [] : Object.keys(p.params).filter(k => !p.cab || k === 'trim_db');
const cardW = p => p.eq ? EQ_W : CARD_W;
// card height grows with its rows of knobs (3 per row)
function cardH(p) {
  if (p.eq) return EQ_H;
  const rows = Math.ceil(cardKnobs(p).length / 3);
  return Math.max(150, 114 + rows * 64 + (p.cab || p.nam ? 20 : 0) + (selKnobOf(p) ? SK_ROW : 0));
}
// the cab's IR on a card, short enough for one line: "SM57 · Cone near · 1\"" (the
// full name is in the tooltip, the selected-pedal panel and the pedal view)
const DIST_SHORT = { '1_inch': '1"', '2_inch': '2"', '1_foot': "1'", '2_foot': "2'", '4_foot': "4'" };
function cabShort(p) {
  const s = p.cab.sel;
  return s.mic + (s.pos ? ' · ' + (CAB_POS[s.pos] || s.pos) : '') + ' · ' + (DIST_SHORT[s.dist] || CAB_DIST[s.dist] || s.dist);
}
// a capture's setting on a card, on one line: "Dist 6 · Filter 3" as it is,
// longer ones squeezed: "Drive 5·Tone 6·Lvl 5"
const namShort = p => {
  const s = p.nam.setting || p.nam.file;
  return s.length <= 20 ? s : s.replace(/ · /g, '·').replace('Level ', 'Lvl ');
};
const sizeOf = key => key === 'in' || key === 'out' ? [NODE_W, NODE_H] : [cardW(S.pedals[key]), cardH(S.pedals[key])];

// where a jack sits on the board (board pixels)
function jackXY(id, side) {
  // (+ 1: a jack is placed inside its card's 1 px border, so its ball sits 1 px right and down)
  if (id === 'in') { const [x, y] = S.nodes.in; return [x + NODE_W + 1, y + NODE_H / 2 + 1]; }
  if (id === 'out') { const [x, y] = S.nodes.out; return [x + 1, y + NODE_H / 2 + 1]; }
  const p = S.pedals[id], [x, y] = p.xy, h = cardH(p);
  return side === 'in' ? [x + 1, y + h / 2 + 1] : [x + cardW(p) + 1, y + h / 2 + 1];
}
// a cable from a jack to a jack further left on a lower row (Tidy up wraps rows):
// out to the right, down into the gap between the rows, along the gap, down to
// the next row and into the jack, with rounded corners. Returns null when there
// is no clear gap (e.g. while a pedal is dragged over it): then the plain curve.
// x2: where the line stops (the arrow's base); xIn: the input jack itself.
function routedCable(x1, y1, x2, y2, xIn = x2) {
  if (x2 >= x1 - 40) return null;
  const boxes = ['in', 'out', ...S.order].map(k => {
    const xy = k === 'in' || k === 'out' ? S.nodes[k] : S.pedals[k].xy, [w, h] = sizeOf(k);
    return [xy[1], xy[1] + h];
  });
  // bottom of the source's row, top of the destination's row
  const bottom = Math.max(...boxes.filter(([t, b]) => t <= y1 && y1 <= b).map(([, b]) => b));
  const top = Math.min(...boxes.filter(([t, b]) => t <= y2 && y2 <= b).map(([t]) => t));
  if (!(top - bottom >= 24)) return null;
  const gy = Math.round((bottom + top) / 2), E = 22, r = 12;
  // the drop into the next row runs left of its first jack, never past the
  // board's left edge; its last corner shrinks to fit before the arrow
  const ex = x1 + E, sx = Math.max(6, xIn - 26), re = Math.max(2, Math.min(r, x2 - sx));
  const d = `M${x1} ${y1} H${ex - r} Q${ex} ${y1} ${ex} ${y1 + r} V${gy - r} Q${ex} ${gy} ${ex - r} ${gy}` +
    ` H${sx + r} Q${sx} ${gy} ${sx} ${gy + r} V${y2 - re} Q${sx} ${y2} ${sx + re} ${y2} H${x2}`;
  return { d, mid: [(ex + sx) / 2, gy] };
}

function cablePath(x1, y1, x2, y2) {
  // forward cables: a gentle S; backward ones (to a jack further left) loop wider
  // (short forward ones bend only half their length, so they don't overshoot into a squiggle)
  const dx = x2 - x1;
  const c = dx >= 0 ? (dx < 100 ? dx / 2 : Math.max(50, dx / 2)) : 90 + (x1 - x2) / 3 + Math.abs(y2 - y1) / 4;
  return `M${x1} ${y1} C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}`;
}
// cables the signal flows through: from the guitar along the path
function liveCables() {
  const live = new Set(), chain = ['in', ...S.path];
  for (let i = 0; i < S.path.length; i++) live.add(chain[i]);
  if (S.complete) live.add(chain[chain.length - 1]);
  return live;
}

// the Board's window reaches down to the bottom of the browser window (28 px
// margin), never shorter than 642 px (laptops keep the old size; the page
// scrolls there as before). Full screen ("Only the board") sizes it by CSS.
const BOARD_MIN_H = 642, BOARD_BOTTOM = 28;
function fitBoardHeight() {
  const w = $('board-wrap');
  if (document.body.classList.contains('board-only')) { w.style.height = ''; return; }
  if (!w.offsetParent) return;                       // Board tab not shown: measured when it is
  const top = w.getBoundingClientRect().top + window.scrollY;
  w.style.height = Math.max(BOARD_MIN_H, Math.floor(window.innerHeight - top - BOARD_BOTTOM)) + 'px';
}
function renderBoard() {
  if (drag) { renderLater = true; return; }
  const board = $('board');
  board.querySelectorAll('.pcard, .node, .cable-x, .ktip').forEach(e => e.remove());
  for (const id of [...picked]) if (!S.pedals[id]) picked.delete(id);
  $('board-warn').hidden = S.complete;
  fitBoardHeight();
  $('board-ok').hidden = !S.complete;
  $('board-ok').textContent = S.path.length ? `Signal path: ${S.path.length} pedal${S.path.length > 1 ? 's' : ''}` : 'Signal path: guitar straight to output';

  // guitar and output nodes: drawings (nodes.js), a label under each
  const node = (key, art, label, title) => {
    const n = document.createElement('div');
    n.className = 'node ' + key + (pickedNodes.has(key) ? ' sel' : ''); n.dataset.drag = key;
    n.style.left = S.nodes[key][0] + 'px'; n.style.top = S.nodes[key][1] + 'px';
    n.title = title;
    n.innerHTML = `${art}<span class="node-label">${esc(label)}</span>`;
    const j = jack(key, key === 'in' ? 'out' : 'in');
    j.style.left = key === 'in' ? NODE_W + 'px' : '0px'; j.style.top = NODE_H / 2 + 'px';
    n.append(j);
    board.append(n);
  };
  node('in', GUITAR_SVG, nodeLabels.in = sourceLabel(), 'Your guitar (or a riff): tap to choose the source, drag to move');
  node('out', OUTPUT_SVG, nodeLabels.out = destLabel(), 'Output: tap to choose where the sound goes, drag to move');

  for (const id of S.order) {
    const p = S.pedals[id], [c, cl, cd, fam] = typeOf(p.kind);
    const card = document.createElement('div');
    const n = S.path.indexOf(id);
    card.className = 'pcard' + (p.missing ? ' missing' : p.bypass ? ' off' : '') + (picked.has(id) ? ' sel' : '') + (n < 0 ? ' loose' : '');
    card.dataset.drag = id;
    const h = cardH(p), keys = cardKnobs(p);
    card.style.left = p.xy[0] + 'px'; card.style.top = p.xy[1] + 'px'; card.style.height = h + 'px';
    card.style.width = cardW(p) + 'px';
    card.style.setProperty('--c', c); card.style.setProperty('--cl', cl); card.style.setProperty('--cd', cd);
    // the cab's summary names its IR (no dB values on cards: the knobs show them)
    const knobs = keys.map(k => `<div class="pk" data-knob="${esc(k)}" data-id="${esc(id)}"
        aria-label="${esc(label(k, p.params[k]))}">${knobSVG(KNOB_PX, 'var(--c)')}<span>${esc(label(k, p.params[k]))}</span></div>`).join('');
    // where the model comes from (THEORY, CAPTURE, XUBENCH), next to the type
    const og = ORIGINS[p.origin] ? ` <b class="pc-origin o-${p.origin}" title="${esc(ORIGINS[p.origin][1])}">${esc(ORIGINS[p.origin][0])}</b>` : '';
    card.innerHTML = `<div class="pc-top"><span>${esc(fam)}${og}</span><i class="led"></i></div>
      <div class="pc-name" title="${esc(pedalLabel(id))}">${esc(pedalLabel(id, true))}</div>
      ${p.cab ? `<div class="pc-sum" title="${esc(pedalSummary(p))}">${esc(cabShort(p))}</div>` : ''}
      ${p.nam ? `<div class="pc-sum" title="${esc(pedalSummary(p) + ' · nam/' + p.nam.file)}">${esc(namShort(p))}</div>` : ''}
      ${selKnobOf(p) ? `<div class="pc-sk">${selKnobHTML(selKnobOf(p), KNOB_PX, id)}</div>` : ''}
      ${keys.length ? `<div class="pc-knobs">${knobs}</div>` : ''}
      ${p.eq ? eqSlidersHTML(p) : ''}
      ${p.missing ? `<button class="pc-sw pc-miss" title="Open the pedal view: what is missing and where to get it">${missingLabel(p)} ›</button>`
        : `<button class="pc-sw" aria-label="${p.bypass ? 'Engage' : 'Bypass'} ${esc(pedalLabel(id))}">${p.bypass ? 'Bypassed' : 'On'}</button>`}`;
    // a cab after an amp capture that already has its cabinet (JCM800): a hint above the card
    const amp = secondCab(id);
    if (amp) {
      const w = document.createElement('div');
      w.className = 'pc-2cab';
      w.textContent = '2nd cabinet';
      w.title = `The ${pedalLabel(amp)} before it already includes its cabinet: this adds a second one.`;
      card.append(w);
    }
    card.querySelector('.pc-sw').onclick = p.missing ? () => { location.hash = '#pedal/' + id; } : () => setBypass(id, !p.bypass);
    skSync(card.querySelector('[data-selknob]'), p);
    card.querySelectorAll('[data-knob]').forEach(el => { const prm = p.params[el.dataset.knob]; setCtl(el, prm, toPos(prm, p.values[el.dataset.knob])); });
    const ji = jack(id, 'in'); ji.style.left = '0px'; ji.style.top = h / 2 + 'px';
    const jo = jack(id, 'out'); jo.style.left = cardW(p) + 'px'; jo.style.top = h / 2 + 'px';
    card.append(ji, jo);
    board.append(card);
    if (p.eq) drawEqMini(card.querySelector('canvas'), p);
  }
  sizeBoard();
  // centre the view when the Board opens or another preset comes (not after Save as: same board, new id)
  const sig = ['in', 'out', ...S.order].map(k => k + (S.pedals[k] ? S.pedals[k].type : '') + xyOf(k).join()).join('|');
  if (centeredFor === null || (centeredFor !== (S.preset.id || '') && sig !== centeredSig)) centerBoard();
  centeredFor = S.preset.id || ''; centeredSig = sig;
  drawCables();
  renderAside();
}

let lastJackTap = { key: null, t: 0 };
function unplugJack(id, side) {
  const c = S.cables.find(c => side === 'out' ? c[0] === id : c[1] === id);
  if (c) { send({ type: 'disconnect', src: c[0] }); boardSel = null; }
}

function jack(id, side) {
  const j = document.createElement('span');
  j.className = 'jack ' + side;
  j.dataset.jack = side; j.dataset.id = id;
  // a plugged jack is a small ball in its cable's colour (bright when the sound flows through)
  const cable = S.cables.find(c => side === 'out' ? c[0] === id : c[1] === id);
  if (cable) {
    j.classList.add('used');
    if (liveCables().has(cable[0])) j.classList.add('live');
  }
  j.title = side === 'out' ? 'Output jack: drag to an input jack to plug a cable' + (cable ? ' · double-click to unplug' : '')
    : 'Input jack' + (cable ? ' · double-click to unplug' : '');
  j.innerHTML = '<i></i>';
  return j;
}

// the arrowhead at the end of a cable, its tip at (x, y), pointing right (every
// cable enters its input jack from the left); sized with the cable thickness
const JACK_R = 5;                                 // radius of a jack's ball
const tipLen = () => 5 + 1.6 * SETTINGS.cableW;
function cableTipPath(x, y) {
  const L = tipLen(), H = 2.5 + SETTINGS.cableW;
  return `M${x - L} ${y - H} L${x} ${y} L${x - L} ${y + H} Z`;
}

function drawCables() {
  const svg = $('cables'), live = liveCables();
  const board = $('board');
  board.querySelectorAll('.cable-x').forEach(e => e.remove());
  let html = '';
  for (const [src, dst] of S.cables) {
    const [x1, y1] = jackXY(src, 'out'), [xj, y2] = jackXY(dst, 'in');
    // the arrow's tip tucks 1 px under the ball's edge (the ball is drawn on top); the line stops at its base
    const tip = xj - JACK_R + 1, x2 = tip - tipLen() + 1;
    const routed = routedCable(x1, y1, x2, y2, xj);
    const d = routed ? routed.d : cablePath(x1, y1, x2, y2);
    const st = (live.has(src) ? ' live' : '') + (boardSel === src ? ' sel' : '');
    html += `<path class="cable${st}" d="${d}"></path><path class="cable-tip${st}" d="${cableTipPath(tip, y2)}"></path>` +
      `<path class="cable-hit" data-src="${esc(src)}" d="${d}"></path>`;
    if (boardSel === src) {
      // × button at the middle of the cable (the Bézier at t = 0.5, or the gap run)
      const [x, y] = routed ? routed.mid : [(x1 + x2) / 2, (y1 + y2) / 2];
      const b = document.createElement('button');
      b.className = 'cable-x'; b.textContent = '×'; b.setAttribute('aria-label', 'Unplug this cable');
      b.style.left = x + 'px'; b.style.top = y + 'px';
      b.onclick = () => { send({ type: 'disconnect', src }); boardSel = null; };
      board.append(b);
    }
  }
  if (drag && drag.kind === 'cable') {
    const [x1, y1] = drag.fromXY, [x2, y2] = drag.to;
    html += `<path class="cable temp" d="${drag.side === 'out' ? cablePath(x1, y1, x2, y2) : cablePath(x2, y2, x1, y1)}"></path>`;
  }
  svg.innerHTML = html;
}

// ------------------------------------------------------------------- aside
function renderAside() {
  const box = $('board-sel');
  box.style.removeProperty('--c'); box.style.removeProperty('--cl'); box.style.removeProperty('--cd');
  if (picked.size === 0) { renderPresetAside(box); return; }
  if (picked.size > 1) {
    const ids = S.order.filter(id => picked.has(id)), allOff = ids.every(id => S.pedals[id].bypass);
    box.innerHTML = `<span class="eyebrow">${ids.length} PEDALS SELECTED</span>
      <ul class="sel-list">${ids.map(id => {
        const [c] = typeOf(S.pedals[id].kind);
        return `<li><i style="background:${c}"></i>${esc(pedalLabel(id))}<span>${S.pedals[id].bypass ? 'bypassed' : 'on'}</span></li>`;
      }).join('')}</ul>
      <p class="muted sel-hint">Drag one of them to move them all · Del removes them · tap empty board to clear.</p>
      <div class="sel-row">
        <button class="btn-line" id="sel-bypass">${allOff ? 'Engage all' : 'Bypass all'}</button>
        <button class="btn-line danger" id="sel-remove">Remove ${ids.length} pedals</button>
      </div>`;
    $('sel-bypass').onclick = () => ids.forEach(id => setBypass(id, !allOff));
    $('sel-remove').onclick = removePicked;
    return;
  }
  const p = S.pedals[[...picked][0]];
  const [c, cl, cd, fam] = typeOf(p.kind);
  const lib = (S.hello.library.find(e => e.type === p.type) || {});
  const n = S.path.indexOf(p.id);
  box.style.setProperty('--c', c); box.style.setProperty('--cl', cl); box.style.setProperty('--cd', cd);
  box.innerHTML = `<span class="eyebrow sel-fam">SELECTED · ${esc(fam)}</span>
    <h1>${esc(pedalLabel(p.id))}</h1>
    <p class="muted">${esc(lib.description || '')}</p>
    <div class="sel-facts"><span>${n >= 0 ? `block ${n + 1} of ${S.path.length}` : 'not connected: not playing'}</span><span>${p.bypass ? 'bypassed' : 'engaged'}</span></div>
    <div class="sel-sum">${esc(pedalSummary(p))}</div>
    <a class="btn-fx" href="#pedal/${esc(p.id)}">Open pedal view</a>
    <div class="sel-row">
      <button class="btn-line" id="sel-bypass">${p.bypass ? 'Engage' : 'Bypass'}</button>
      <button class="btn-line danger" id="sel-remove">Remove from board</button>
    </div>`;
  $('sel-bypass').onclick = () => setBypass(p.id, !p.bypass);
  $('sel-remove').onclick = removePicked;
}
// nothing selected: the preset on the board
function renderPresetAside(box) {
  const cur = presetById(S.preset.id), onPath = S.path.length, total = S.order.length;
  const facts = `<ul class="ps-facts"><li>${total} pedal${total === 1 ? '' : 's'} on the board</li>
    <li class="${S.complete ? '' : 'bad'}">${S.complete ? `${onPath} on the cable path` : 'no complete cable path'}</li></ul>`;
  if (!cur) {
    box.innerHTML = `<span class="eyebrow">NOT A PRESET</span><h1>Unsaved board</h1>${facts}
      <p class="muted">Save it as a preset to keep it. Tap a pedal to select it; drag on empty board to select several.</p>
      <div class="sel-row"><button class="btn-save" id="ps-saveas">Save as preset…</button></div>`;
    $('ps-saveas').onclick = saveAs;
    return;
  }
  const when = cur.updated ? new Date(cur.updated * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  box.innerHTML = `<span class="eyebrow">PRESET ${two(cur.n)} · ON THE BOARD</span>
    <h1 class="ps-name">${iconSVG(cur.icon, 26, '', cur.icon_color)}${esc(cur.name)}</h1>
    ${facts.replace('</ul>', `<li>${S.preset.edited ? 'changed since it was saved' : 'saved'}${when ? ' ' + esc(when) : ''}</li></ul>`)}
    ${cur.notes ? `<p class="ps-notes">${esc(cur.notes)}</p>` : '<p class="muted">No notes (add some in the Presets tab).</p>'}
    <p class="muted sel-hint">Tap a pedal to select it; drag on empty board to select several.</p>
    <div class="sel-row">
      <a class="btn-line ps-link" href="#presets">Open in Presets</a>
      <button class="btn-save" id="ps-save" ${S.preset.edited ? '' : 'disabled'}>Save</button>
    </div>`;
  $('ps-save').onclick = savePreset;
}
// The arrow keys walk the pedals by rows: cards whose centres are within
// 100 px in height share a row; rows top to bottom, left to right in a row.
// ← →: the pedal before / after `id` in that reading order; ↑ ↓: the pedal
// in the row above / below that is nearest left-right. Stops at the edges.
function pedalRows() {
  const cards = S.order.map(k => {
    const p = S.pedals[k];
    return { k, x: p.xy[0] + cardW(p) / 2, y: p.xy[1] + cardH(p) / 2 };
  }).sort((a, b) => a.y - b.y);
  const rows = [];
  for (const c of cards) {
    const row = rows[rows.length - 1];
    if (row && c.y - row[0].y < 100) row.push(c); else rows.push([c]);
  }
  return rows.map(r => r.sort((a, b) => a.x - b.x));
}
function nearestPedal(id, key) {
  const rows = pedalRows();
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const seq = rows.flat().map(c => c.k), i = seq.indexOf(id);
    return i < 0 ? null : seq[i + (key === 'ArrowRight' ? 1 : -1)] || null;
  }
  const r = rows.findIndex(row => row.some(c => c.k === id));
  const to = rows[r + (key === 'ArrowDown' ? 1 : -1)];
  if (r < 0 || !to) return null;
  const x = rows[r].find(c => c.k === id).x;
  return to.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a).k;
}
function removePicked() {
  for (const id of picked) send({ type: 'remove', id });
  clearPicked();
}
function boardMeters(m) { meter($('b-in'), m.peak_in); meter($('b-out'), m.peak_out); }

// ------------------------------------------------------------ pointer input
function boardPoint(e) {
  const r = $('board').getBoundingClientRect(), s = boardScale();
  return [(e.clientX - r.left) / s, (e.clientY - r.top) / s];
}

function onDown(e) {
  if (e.button !== undefined && e.button !== 0 && e.button !== 1) return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2 && (!drag || drag.kind === 'pan' || !drag.moved)) {   // a second finger: pinch
      if (drag && drag.box) drag.box.remove();
      $('board-wrap').classList.remove('panning');
      $('board').setPointerCapture(e.pointerId);
      startPinch();
      return;
    }
    if (touches.size > 2) return;
  }
  if (drag) return;                                     // busy (e.g. tidy-up animation)
  if (e.button === 1) { startPan(e); return; }          // middle button: move the board, anywhere
  const skEl = e.target.closest('[data-selknob]');
  if (skEl) { selKnobDown(e, skEl); return; }
  const knobEl = e.target.closest('[data-knob]');
  if (knobEl) { knobDown(e, knobEl); return; }
  const jackEl = e.target.closest('[data-jack]');
  const hit = e.target.closest('.cable-hit');
  const card = e.target.closest('[data-drag]');
  if (e.target.closest('button, .src-menu')) return;    // buttons and the node menus do their own thing
  const board = $('board');
  if (jackEl) {
    const side = jackEl.dataset.jack, id = jackEl.dataset.id, now = performance.now();
    // double-click (or double-tap) a plugged jack: unplug its cable
    if (lastJackTap.key === side + ':' + id && now - lastJackTap.t < 350) {
      lastJackTap = { key: null, t: 0 };
      e.preventDefault();
      unplugJack(id, side);
      return;
    }
    lastJackTap = { key: side + ':' + id, t: now };
    // start a cable from this jack
    drag = { kind: 'cable', side, id, fromXY: jackXY(id, side), to: boardPoint(e), pointer: e.pointerId };
    board.setPointerCapture(e.pointerId);
    board.classList.add('plugging');
    e.preventDefault();
    drawCables();
    return;
  }
  if (hit) {
    boardSel = hit.dataset.src;
    drawCables();
    return;
  }
  if (card) {
    const key = card.dataset.drag;
    const xy = key === 'in' || key === 'out' ? S.nodes[key] : S.pedals[key].xy;
    const [px, py] = boardPoint(e);
    drag = { kind: 'move', key, el: card, dx: px - xy[0], dy: py - xy[1], start: [px, py], moved: false, pointer: e.pointerId,
             maxH: boardHeight(), add: e.shiftKey || e.ctrlKey || e.metaKey };   // maxH fixed while dragging
    // a selected pedal (or Guitar/Output) among several: they all move together
    if (isPicked(key) && picked.size + pickedNodes.size > 1 && !drag.add) {
      const els = Object.fromEntries([...board.querySelectorAll('.pcard, .node')].map(el => [el.dataset.drag, el]));
      drag.group = [...picked].filter(id => S.pedals[id]).concat([...pickedNodes])
        .map(id => ({ id, el: els[id], from: [...xyOf(id)] }));
    }
    board.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  // empty board: a drag moves the board (Hand tool, or a finger) or draws a
  // selection box (Select tool, or Shift/Ctrl-drag); a plain tap selects nothing
  if (boardSel) { boardSel = null; drawCables(); }
  const extend = e.shiftKey || e.ctrlKey || e.metaKey;
  if (e.pointerType === 'touch' || (SETTINGS.boardMode !== 'select' && !extend)) { startPan(e); return; }
  const [px, py] = boardPoint(e);
  const box = document.createElement('div');
  box.className = 'marquee';
  board.append(box);
  drag = { kind: 'marquee', start: [px, py], box, pointer: e.pointerId, moved: false,
           base: e.shiftKey || e.ctrlKey || e.metaKey ? new Set([...picked, ...pickedNodes]) : new Set() };
  board.setPointerCapture(e.pointerId);
  e.preventDefault();
}

// ------------------------------------------------------------------ camera
// The view is a window onto the board: the board layer is moved (cam, px)
// and zoomed (boardScale()) inside it; nothing scrolls. The dots are drawn on
// the window itself and follow the camera, so the board looks endless. Pedals
// still live at board coordinates 0..BOARD_W x 0..BOARD_MAX_H (the Pi's limits).
// Moving the board keeps at least CAM_KEEP px of the pedals in view, so they
// can't be lost; zooming keeps the point under the pointer exactly where it is.
const BOARD_MAX_H = 2000, CAM_KEEP = 80, DOT = 22;
const cam = { x: 0, y: 0 };
let centeredFor = null, centeredSig = '';   // preset the view was centred for (null: centre at the next render)
function contentBox() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of ['in', 'out', ...S.order]) {
    const [x, y] = xyOf(k), [w, h] = sizeOf(k);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
  }
  return [x0, y0, x1, y1];
}
// a move of the board from (fx, fy) to (x, y) stops where only CAM_KEEP px of
// the pedals would remain in view (if it started further out, e.g. after
// zooming in on empty board, it can come back but not go further)
function keepInView(x, y, fx, fy) {
  const w = $('board-wrap'), s = boardScale(), [x0, y0, x1, y1] = contentBox();
  const lim = (v, from, lo, hi) => Math.min(Math.max(hi, from), Math.max(Math.min(lo, from), v));
  return [lim(x, fx, CAM_KEEP - x1 * s, w.clientWidth - CAM_KEEP - x0 * s),
          lim(y, fy, CAM_KEEP - y1 * s, w.clientHeight - CAM_KEEP - y0 * s)];
}
function applyCamera() {
  const w = $('board-wrap'), s = boardScale();
  $('board').style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${s})`;
  const r = Math.max(0.7, Math.min(1.4, s));                    // dot size follows the zoom a little
  w.style.backgroundImage = `radial-gradient(var(--board-dot) ${r}px, transparent ${r + 0.4}px)`;
  w.style.backgroundSize = `${DOT * s}px ${DOT * s}px`;
  w.style.backgroundPosition = `${cam.x - DOT * s / 2}px ${cam.y - DOT * s / 2}px`;
  $('board-zoom-pc').textContent = Math.round(s * 100) + ' %';
}
// the middle of the pedals (and Guitar, Output) in the middle of the view
function centerBoard() {
  const w = $('board-wrap');
  if (!S.nodes || !w.clientWidth) return;
  const [x0, y0, x1, y1] = contentBox();
  if (!zoomedNow) {                              // not zoomed since this start: fit the board if it's bigger than the window
    const base = SETTINGS.size === 'large' ? LARGE_SCALE : 1, pad = 48;
    const fit = Math.min((w.clientWidth - pad) / Math.max(1, x1 - x0), (w.clientHeight - pad) / Math.max(1, y1 - y0));
    fitZoom = fit < base ? clampZoom(Math.floor(fit * 100) / 100) : 0;
  }
  const s = boardScale();
  cam.x = w.clientWidth / 2 - (x0 + x1) / 2 * s;
  cam.y = w.clientHeight / 2 - (y0 + y1) / 2 * s;
  applyCamera();
}
// zoom to z, keeping the board point under (cx, cy) (client px; default: the
// middle of the view) where it is; saved on the Pi once the zooming stops
let zoomSaveTimer = null;
function setZoom(z, cx, cy) {
  const w = $('board-wrap'), old = boardScale(), r = w.getBoundingClientRect();
  z = Math.round(clampZoom(z) * 1000) / 1000;
  if (z === old) return;
  zoomedNow = true;
  const ax = cx === undefined ? w.clientWidth / 2 : cx - r.left - w.clientLeft;
  const ay = cy === undefined ? w.clientHeight / 2 : cy - r.top - w.clientTop;
  cam.x = ax - (ax - cam.x) * z / old; cam.y = ay - (ay - cam.y) * z / old;
  SETTINGS.zoom = z;
  cacheSettings();
  applyCamera();
  clearTimeout(zoomSaveTimer);
  zoomSaveTimer = setTimeout(() => send({ type: 'settings', values: { zoom: boardScale() } }), 500);
}
// move the board with the pointer (Hand tool, middle button, a finger)
function startPan(e) {
  drag = { kind: 'pan', pointer: e.pointerId, sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  $('board').setPointerCapture(e.pointerId);
  $('board-wrap').classList.add('panning');
  e.preventDefault();
}
// two fingers on a touch screen: pinch to zoom, around the point between them
const touches = new Map();
function startPinch() {
  if (!zoomedNow) { SETTINGS.zoom = boardScale(); zoomedNow = true; }   // the pinch starts from what's shown
  const [a, b] = [...touches.values()];
  drag = { kind: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s0: boardScale(), c0: { ...cam },
           m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
}
function pinchMove() {
  const [a, b] = [...touches.values()], d = drag, w = $('board-wrap'), r = w.getBoundingClientRect();
  const z = Math.round(clampZoom(d.s0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / d.d0) * 1000) / 1000;
  const m = [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top], m0 = [d.m0[0] - r.left, d.m0[1] - r.top];
  cam.x = m[0] - (m0[0] - d.c0.x) * z / d.s0; cam.y = m[1] - (m0[1] - d.c0.y) * z / d.s0;
  SETTINGS.zoom = z;
  applyCamera();
}
function setBoardMode(mode) {
  if (SETTINGS.boardMode === mode) return;
  setSetting('boardMode', mode);
}

function onMove(e) {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (drag && drag.kind === 'pinch') { if (touches.size === 2) pinchMove(); return; }
  if (!drag || e.pointerId !== drag.pointer) return;
  if (drag.kind === 'knob') { knobTurn(drag, e); return; }
  if (drag.kind === 'selknob') { skTurn(drag, e); return; }
  if (drag.kind === 'pan') {
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    [cam.x, cam.y] = keepInView(drag.cx + dx, drag.cy + dy, drag.cx, drag.cy);
    applyCamera();
    return;
  }
  const [px, py] = boardPoint(e);
  if (drag.kind === 'cable') {
    drag.to = [px, py];
    // highlight the jack under the pointer if it would accept this cable
    document.querySelectorAll('.jack.target').forEach(j => j.classList.remove('target'));
    const t = targetJack(e);
    if (t) t.classList.add('target');
    drawCables();
    return;
  }
  if (!drag.moved && Math.hypot(px - drag.start[0], py - drag.start[1]) < 5) return;
  drag.moved = true;
  if (drag.kind === 'marquee') {
    const x0 = Math.min(px, drag.start[0]), y0 = Math.min(py, drag.start[1]);
    const x1 = Math.max(px, drag.start[0]), y1 = Math.max(py, drag.start[1]);
    Object.assign(drag.box.style, { left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
    // every pedal the box touches, and the Guitar and Output too
    clearPicked();
    const add = id => (isNode(id) ? pickedNodes : picked).add(id);
    drag.base.forEach(add);
    for (const id of [...S.order, 'in', 'out']) {
      const [x, y] = xyOf(id), [w, h] = sizeOf(id);
      if (x < x1 && x + w > x0 && y < y1 && y + h > y0) add(id);
    }
    for (const el of $('board').querySelectorAll('.pcard, .node')) el.classList.toggle('sel', isPicked(el.dataset.drag));
    return;
  }
  if (drag.group) {                                   // several pedals: same offset for all, kept on the board
    let dx = px - drag.start[0], dy = py - drag.start[1];
    for (const g of drag.group) {
      const [w, h] = sizeOf(g.id);
      dx = Math.max(-g.from[0], Math.min(BOARD_W - w - g.from[0], dx));
      dy = Math.max(-g.from[1], Math.min(drag.maxH - h - g.from[1], dy));
    }
    for (const g of drag.group) {
      const xy = [g.from[0] + dx, g.from[1] + dy];
      if (isNode(g.id)) S.nodes[g.id] = xy; else S.pedals[g.id].xy = xy;
      if (g.el) { g.el.style.left = xy[0] + 'px'; g.el.style.top = xy[1] + 'px'; }
    }
    drawCables();
    return;
  }
  const [w, h] = sizeOf(drag.key);
  const x = Math.max(0, Math.min(BOARD_W - w, px - drag.dx)), y = Math.max(0, Math.min(drag.maxH - h, py - drag.dy));
  if (drag.key === 'in' || drag.key === 'out') S.nodes[drag.key] = [x, y]; else S.pedals[drag.key].xy = [x, y];
  drag.el.style.left = x + 'px'; drag.el.style.top = y + 'px';
  drawCables();
}

// God's Cab or Cab sim after an amp capture with its cabinet in the chain:
// that amp pedal's id, else null
function secondCab(id) {
  const p = S.pedals[id], n = S.path.indexOf(id);
  if (n < 0 || !['IRCab', 'CabSim'].includes(p.type)) return null;
  return S.path.slice(0, n).find(k => S.pedals[k].nam && S.pedals[k].nam.with_cab) || null;
}

// ------------------------------------------------------------- card knobs
// turning is shared with the pedal view: knobs.js
function knobDown(e, el) {
  const d = knobStart(e, el, $('board'));
  if (!d) return;                                  // double-click: reset to default
  drag = Object.assign(d, { kind: 'knob' });
  $('board').setPointerCapture(e.pointerId);
}

// a USER pedal's setting knob (selknob.js): a label picks at once, the dial is dragged
function cardSettingShown(p) {
  const card = document.querySelector(`.pcard[data-drag="${CSS.escape(p.id)}"] .pc-sum`);
  if (card) card.textContent = namShort(p);
}
function selKnobDown(e, el) {
  const id = el.dataset.id;
  if (!picked.has(id)) { pickOnly(id); boardSel = null; }
  const d = skStart(e, el, cardSettingShown);
  if (!d) { renderBoard(); return; }
  drag = d;
  $('board').setPointerCapture(e.pointerId);
}

// ---------------------------------------------------------------- tidy up
// Guitar in on the left, the pedals in signal order following the cables, Output
// on the right, all on one line (wrapping to more rows when needed); pedals that
// aren't connected go in a row below. Only positions change, never cables.
const MARGIN = 40, GAP = 40, ROW_GAP = 60;      // GAP: between cards (and nodes) in a row
// (MARGIN 40: room left of a wrapped row for the cable dropping into its first pedal)

// the part of the board you can see without scrolling (board pixels)
const wrapW = () => $('board-wrap').clientWidth / boardScale();
const visibleW = () => Math.min(BOARD_W, wrapW() || BOARD_W);

function tidyOrder() {
  const into = {};                                   // destination -> source
  for (const [src, dst] of S.cables) into[dst] = src;
  const main = [...S.path];
  if (!S.complete) {
    // the path from the guitar stops somewhere: also line up the pedals that
    // lead into the output, in their order, after it
    const tail = [];
    for (let cur = into.out; cur && cur !== 'in' && !main.includes(cur) && !tail.includes(cur); cur = into[cur]) tail.unshift(cur);
    main.push(...tail);
  }
  // the rest, chain by chain: start where no cable comes in from another loose pedal
  const rest = S.order.filter(id => !main.includes(id)), loose = [];
  const out = {};
  for (const [src, dst] of S.cables) out[src] = dst;
  const follow = start => { for (let cur = start; rest.includes(cur) && !loose.includes(cur); cur = out[cur]) loose.push(cur); };
  for (const id of rest) if (!rest.includes(into[id])) follow(id);
  for (const id of rest) follow(id);                 // whatever is left (a loop of cables)
  return [main, loose];
}

// rows of items starting at y; each row is centred on one line, so the jacks line
// up and the cables run straight. Returns the y below the last row.
function placeRows(items, x0, y, target) {
  const w = k => sizeOf(k)[0], h = k => sizeOf(k)[1];
  const right = visibleW() - MARGIN;                 // nothing goes past this edge
  // fill rows left to right with even gaps; wrap when the next one wouldn't fit
  // (and, with maxPer, after that many items)
  const fill = maxPer => {
    const rows = [[]];
    let x = x0;
    for (const k of items) {
      const row = rows[rows.length - 1];
      if (row.length && (x + w(k) > right || row.length >= maxPer)) { rows.push([k]); x = x0 + w(k) + GAP; }
      else { row.push(k); x += w(k) + GAP; }
    }
    return rows;
  };
  // balance: same number of rows, but spread evenly (no lone Output on a last row)
  let rows = fill(Infinity);
  if (rows.length > 1) {
    const even = fill(Math.ceil(items.length / rows.length));
    if (even.length === rows.length) rows = even;
  }
  for (const row of rows) {
    const rowH = Math.max(...row.map(h));
    let x = x0;
    for (const k of row) {
      target[k] = [Math.round(x), Math.round(y + (rowH - h(k)) / 2)];
      x += w(k) + GAP;
    }
    y += rowH + ROW_GAP;
  }
  return y;
}

function tidyUp() {
  if (drag) return;
  const [main, loose] = tidyOrder(), target = {};
  const y = placeRows(['in', ...main, 'out'], MARGIN, 40, target);
  if (loose.length) placeRows(loose, MARGIN + NODE_W + GAP, y, target);
  // animate from where everything is now to the new places (0.4 s, ease-out)
  const keys = Object.keys(target);
  const from = Object.fromEntries(keys.map(k => [k, [...(k === 'in' || k === 'out' ? S.nodes[k] : S.pedals[k].xy)]]));
  const els = Object.fromEntries([...$('board').querySelectorAll('[data-drag]')].map(el => [el.dataset.drag, el]));
  drag = { kind: 'tidy', pointer: null };            // hold board redraws while it moves
  const t0 = performance.now(), T = 400;
  const step = now => {
    const u = Math.min(1, (now - t0) / T), e = 1 - Math.pow(1 - u, 3);
    for (const k of keys) {
      const xy = [from[k][0] + (target[k][0] - from[k][0]) * e, from[k][1] + (target[k][1] - from[k][1]) * e];
      if (k === 'in' || k === 'out') S.nodes[k] = xy;
      else if (S.pedals[k]) S.pedals[k].xy = xy;      // (another tab may have removed it)
      else continue;
      if (els[k]) { els[k].style.left = xy[0] + 'px'; els[k].style.top = xy[1] + 'px'; }
    }
    drawCables();
    if (u < 1) { requestAnimationFrame(step); return; }
    drag = null;
    for (const k in target) if (k !== 'in' && k !== 'out' && !S.pedals[k]) delete target[k];
    send({ type: 'layout', pos: target });           // the Pi saves it to board.json
    renderBoard();
    centerBoard();
  };
  requestAnimationFrame(step);
}

// the board layer: the whole area pedals may use (the Pi's limits), under the camera
function sizeBoard() {
  const board = $('board');
  board.style.width = BOARD_W + 'px'; board.style.height = BOARD_MAX_H + 'px';
  $('cables').setAttribute('width', BOARD_W); $('cables').setAttribute('height', BOARD_MAX_H);
  applyCamera();
  const hand = SETTINGS.boardMode !== 'select';
  $('board-wrap').classList.toggle('mode-hand', hand);
  $('mode-hand').setAttribute('aria-pressed', String(hand));
  $('mode-select').setAttribute('aria-pressed', String(!hand));
}

// "only the board": the board covers the page; where the browser can (not on
// iPhone), the page also goes full screen. The button, Esc or leaving the
// Board tab ends it; leaving full screen in the browser ends it too.
let fsByBoard = false;
const fsNow = () => document.fullscreenElement || document.webkitFullscreenElement;
function setBoardOnly(on) {
  const d = document, b = $('board-only');
  if (d.body.classList.contains('board-only') === on) return;
  d.body.classList.toggle('board-only', on);
  fitBoardHeight();
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Back to the whole page (Esc)' : 'Only the board, full screen (Esc leaves)';
  b.setAttribute('aria-label', on ? 'Back to the whole page' : 'Only the board');
  if (on && !fsNow() && (d.fullscreenEnabled || d.webkitFullscreenEnabled)) {
    const r = d.documentElement, p = (r.requestFullscreen || r.webkitRequestFullscreen).call(r);
    fsByBoard = true;
    if (p && p.catch) p.catch(() => { fsByBoard = false; });
  } else if (!on && fsByBoard) {
    fsByBoard = false;
    if (fsNow()) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  }
  if (S.nodes) { renderBoard(); requestAnimationFrame(centerBoard); }
}

// lowest a pedal may go (the Pi's limit)
const boardHeight = () => BOARD_MAX_H;

// the jack under the pointer, if a cable from drag's jack may be plugged there
function targetJack(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const j = el && el.closest('[data-jack]');
  if (!j || j.dataset.id === drag.id || j.dataset.jack === drag.side) return null;
  return j;
}

function onUp(e) {
  touches.delete(e.pointerId);
  if (drag && drag.kind === 'pinch') {                 // pinch ends with the first finger lifted
    drag = null;
    clearTimeout(zoomSaveTimer);
    zoomSaveTimer = setTimeout(() => send({ type: 'settings', values: { zoom: boardScale() } }), 300);
    if (renderLater) { renderLater = false; renderBoard(); }
    return;
  }
  if (!drag || e.pointerId !== drag.pointer) return;
  const d = drag;
  if (d.kind === 'selknob') {
    boardSel = null;
  } else if (d.kind === 'knob') {
    knobEnd(d);
    if (!picked.has(d.id)) pickOnly(d.id);
    boardSel = null;
  } else if (d.kind === 'pan') {
    $('board-wrap').classList.remove('panning');
    if (!d.moved && (picked.size || pickedNodes.size)) clearPicked();   // a plain tap on empty board: nothing selected
  } else if (d.kind === 'marquee') {
    d.box.remove();
    if (!d.moved && !d.base.size) clearPicked();       // a plain tap on empty board: nothing selected
    if (picked.size === 1) S.sel = [...picked][0];
  } else if (d.group && d.moved) {
    const pos = Object.fromEntries(d.group.map(g => [g.id, xyOf(g.id).map(Math.round)]));
    send({ type: 'layout', pos });                     // all of them in one message
  } else if (d.kind === 'cable') {
    const t = targetJack(e);
    if (t) {
      lastJackTap = { key: null, t: 0 };              // a plugged cable is not half a double-click
      if (d.side === 'out') send({ type: 'connect', src: d.id, dst: t.dataset.id });
      else send({ type: 'connect', src: t.dataset.id, dst: d.id });
    }
    $('board').classList.remove('plugging');
    document.querySelectorAll('.jack.target').forEach(j => j.classList.remove('target'));
  } else if (d.moved) {
    const xy = d.key === 'in' || d.key === 'out' ? S.nodes[d.key] : S.pedals[d.key].xy;
    send({ type: 'move', id: d.key, x: Math.round(xy[0]), y: Math.round(xy[1]) });
    if (d.key !== 'in' && d.key !== 'out' && !picked.has(d.key)) pickOnly(d.key);   // moved one is the selected one
  } else if (d.key === 'in') {
    openSourceMenu();                                   // a tap on the guitar: pick the source
  } else if (d.key === 'out') {
    openDestMenu();                                     // a tap on the output: where the sound goes
  } else if (d.key !== 'in' && d.key !== 'out') {
    boardSel = null;
    if (d.add) {                                        // Shift/Ctrl-tap: add or take out of the selection
      if (picked.has(d.key)) picked.delete(d.key); else picked.add(d.key);
      if (picked.size === 1) S.sel = [...picked][0];
    } else pickOnly(d.key);                             // a tap selects just this pedal
  }
  drag = null;
  renderLater = false;
  renderBoard();
}

// ------------------------------------------------------- right-click menu
// on a pedal: open its pedal view, engage/bypass, pull its cables out, remove it
function closePedalMenu() { document.querySelectorAll('.ctx-menu').forEach(m => m.remove()); }
// a scroll closes the menus, except just after one opened: a two-finger click on
// a Mac trackpad often scrolls a pixel or two as the fingers land
function closeMenuOnScroll() {
  const m = document.querySelector('.ctx-menu');
  if (m && performance.now() - (+m.dataset.opened || 0) < 600) return;
  closePedalMenu();
}
// Copy pedal: keeps the pedal (type, knobs, IR or capture file, on/off).
// Then: Paste settings onto a pedal of the same type (knobs + IR / capture
// file), or Paste <pedal> on the board's menu (a new pedal where the click
// was). Also in another preset: kept in this browser (localStorage), so it
// survives a preset switch or a reload.
const CLIP_KEY = 'xupedal.pedalClip';
function pedalClip() { try { return JSON.parse(localStorage.getItem(CLIP_KEY)); } catch (e) { return null; } }
function copyPedal(id) {
  const p = S.pedals[id];
  const clip = { type: p.type, kind: p.kind, label: pedalLabel(id), values: { ...p.values }, bypass: !!p.bypass,
                 size: sizeOf(id) };
  if (p.cab && p.cab.sel) clip.cab_sel = { ...p.cab.sel };
  if (p.nam && p.nam.file) { clip.nam_file = p.nam.file; clip.lite = !!p.nam.lite_on; }
  localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
  transportNote(`Copied ${clip.label}: ${KEY_MOD}V or right-click the board to paste it`);
}
// Ctrl+C / Ctrl+V (Cmd on a Mac) on the Board: C copies the one selected
// pedal; V pastes the settings when one pedal of the copied type is selected,
// else a new pedal at the pointer (or a free spot when the pointer isn't on
// the board). Text fields and selected text keep the normal copy/paste.
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const KEY_MOD = IS_MAC ? '⌘' : 'Ctrl ';
let boardPointer = null;                                // last pointer spot on the board (board units), or null
function copyPasteKeys(e) {
  if (view !== 'board' || e.altKey || e.shiftKey || !(IS_MAC ? e.metaKey : e.ctrlKey)) return;
  const k = e.key.toLowerCase();
  if (k !== 'c' && k !== 'v') return;
  if (e.target.closest('input, textarea, select, [contenteditable]') || !$('dialog').hidden || drag) return;
  if (k === 'c' && String(window.getSelection() || '')) return;      // copying page text
  const one = picked.size === 1 ? [...picked][0] : null;
  if (k === 'c') {
    if (!one) return;
    copyPedal(one);
  } else {
    const clip = pedalClip();
    if (!clip) return;
    closePedalMenu();
    if (one && S.pedals[one] && S.pedals[one].type === clip.type) pastePedal(one);
    else pastePedalOnBoard(boardPointer);
  }
  e.preventDefault();
}
// Paste <pedal> from the board menu: a new pedal, its top left at the click
// (kept on the board), not plugged in; it is selected when the Pi has added it
let pastePending = false;
function pastePedalOnBoard(at) {
  const clip = pedalClip();
  if (!clip) return;
  const [w, h] = clip.size || [CARD_W, 200];
  const msg = { type: 'add', fx: clip.type, values: clip.values, bypass: clip.bypass, cab_sel: clip.cab_sel, nam_file: clip.nam_file };
  if (typeof clip.lite === 'boolean') msg.lite = clip.lite;   // (an older copy: the Pi's default, Lite)
  if (at) {                                           // no spot: the Pi picks a free one
    msg.x = Math.round(Math.max(0, Math.min(BOARD_W - w, at[0])));
    msg.y = Math.round(Math.max(0, Math.min(boardHeight() - h, at[1])));
  }
  pastePending = true;
  send(msg);
}
function onPasted(id) {
  if (!pastePending || !S.pedals[id]) return;
  pastePending = false;
  pickOnly(id); boardSel = null;
}
function pastePedal(id) {
  const clip = pedalClip(), p = S.pedals[id];
  if (!clip || !p || clip.type !== p.type) return;
  send({ type: 'paste', id, fx: clip.type, values: clip.values, cab_sel: clip.cab_sel, nam_file: clip.nam_file,
         ...(typeof clip.lite === 'boolean' ? { lite: clip.lite } : {}) });
  transportNote(`Pasted the settings of ${clip.label} onto ${pedalLabel(id)}`);
}
function openPedalMenu(id, cx, cy) {
  closePedalMenu();
  const p = S.pedals[id];
  if (!p) return;
  if (!picked.has(id)) pickOnly(id);
  boardSel = null; renderBoard();
  const m = document.createElement('div');
  m.className = 'ctx-menu panel'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', pedalLabel(id));
  const wired = S.cables.some(c => c[0] === id || c[1] === id);
  const clip = pedalClip(), canPaste = !!clip && clip.type === p.type;
  const pasteTip = clip && !canPaste ? ` title="Copied: ${esc(clip.label)}, another kind of pedal"` : '';
  const [c, cl, cd] = typeOf(p.kind);                  // the pedal's colour, like the side panel's button
  m.style.setProperty('--c', c); m.style.setProperty('--cl', cl); m.style.setProperty('--cd', cd);
  m.innerHTML = `<div class="eyebrow">${esc(pedalLabel(id).toUpperCase())}</div>
    <button class="src-item ctx-open" role="menuitem" data-act="open">Open pedal view</button>
    <button class="src-item" role="menuitem" data-act="bypass">${p.bypass ? 'Engage' : 'Bypass'}</button>
    ${p.nam && p.nam.has_lite ? `<button class="src-item" role="menuitem" data-act="lite">${p.nam.lite_on ? 'Run Full' : 'Run Lite (saves CPU)'}</button>` : ''}
    ${p.nam && p.nam.user ? '<button class="src-item" role="menuitem" data-act="knob">Setting knob…</button>' : ''}
    <button class="src-item bm-item" role="menuitem" data-act="copy"><span class="bm-label">Copy pedal</span><span class="bm-hint">${KEY_MOD}C</span></button>
    <button class="src-item bm-item" role="menuitem" data-act="paste" ${canPaste ? '' : 'disabled'}${pasteTip}><span class="bm-label">${canPaste ? `Paste settings of ${esc(clip.label)}` : 'Paste settings'}</span><span class="bm-hint">${KEY_MOD}V</span></button>
    <button class="src-item" role="menuitem" data-act="wires" ${wired ? '' : 'disabled'}>Remove wires</button>
    <button class="src-item danger" role="menuitem" data-act="remove">Remove from board</button>`;
  m.querySelector('[data-act=open]').onclick = () => { closePedalMenu(); openPedal(id); };
  const kb = m.querySelector('[data-act=knob]');
  if (kb) kb.onclick = () => { closePedalMenu(); editSettingKnob(p.type); };
  m.querySelector('[data-act=bypass]').onclick = () => { closePedalMenu(); setBypass(id, !p.bypass); };
  const lt = m.querySelector('[data-act=lite]');
  if (lt) lt.onclick = () => { closePedalMenu(); send({ type: 'nam_lite', id, on: !p.nam.lite_on }); };
  m.querySelector('[data-act=copy]').onclick = () => { closePedalMenu(); copyPedal(id); };
  m.querySelector('[data-act=paste]').onclick = () => { closePedalMenu(); pastePedal(id); };
  m.querySelector('[data-act=wires]').onclick = () => {
    closePedalMenu();
    for (const [src, dst] of S.cables) if (src === id || dst === id) send({ type: 'disconnect', src });
  };
  m.querySelector('[data-act=remove]').onclick = () => { closePedalMenu(); picked.delete(id); send({ type: 'remove', id }); };
  document.body.append(m);
  // at the pointer, kept inside the window
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.min(cx + 2, window.innerWidth - w - 8) + 'px';      // 2 px off the pointer: lifting the
  m.style.top = Math.min(cy + 2, window.innerHeight - h - 8) + 'px';       // fingers can't land on an item
  m.dataset.opened = performance.now();
  m.tabIndex = -1;                                     // focus the menu itself: no focus ring on an item
  m.focus();                                           // until Tab moves into it (Esc still closes)
}

// ---------------------------------------------------------- board menu
// Right-click on the board (not on a pedal): everything about the board and
// its preset in one place, in two columns: Board (with the board colour) and
// Preset. The preset's name and state head it.
const BM_ICONS = {
  add: '<path d="M12 5v14M5 12h14"/>',
  tidy: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  all: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M10.5 8v5M8 10.5h5"/>',
  select: '<path d="M5 3l14 7-6 2-2 6z"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>',
  only: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  leave: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  saveas: '<path d="M14 20H5V4h11l3 3v6"/><path d="M8 4v5h7V4M18 15v6M15 18h6"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  new: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>',
  revert: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  paste: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2M12 11v6M9 14h6"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.4M12 17h.01"/>',
};
const bmIcon = n => `<svg class="bm-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${BM_ICONS[n]}</svg>`;
function openBoardMenu(cx, cy, at) {
  closePedalMenu();
  const clip = pedalClip(), lib = clip && S.hello && S.hello.library.find(e => e.type === clip.type);
  const canPaste = !!clip && (!S.hello || !!lib);
  const pc = canPaste ? typeOf(clip.kind) : null;
  const cur = presetById(S.preset.id), edited = cur && S.preset.edited;
  const zoom = boardScale(), only = document.body.classList.contains('board-only'), hand = SETTINGS.boardMode !== 'select';
  const item = (act, ic, label, hint = '', { disabled = false, cls = '' } = {}) =>
    `<button class="src-item bm-item ${cls}" role="menuitem" data-act="${act}"${disabled ? ' disabled' : ''}>${bmIcon(ic)}<span class="bm-label">${label}</span>${hint ? `<span class="bm-hint">${hint}</span>` : ''}</button>`;
  const sw = BOARD_COLOURS.map(([c, l]) => `<button class="bm-sw${c === 'auto' ? ' auto' : ''}" role="menuitemradio" data-bg="${c}"
      aria-checked="${SETTINGS.boardBg === c}" title="${esc(l)}" aria-label="${esc(l)}" style="--sw:${c === 'auto' ? 'transparent' : c}"></button>`).join('');
  const custom = !BOARD_COLOURS.some(([c]) => c === SETTINGS.boardBg);
  const m = document.createElement('div');
  m.className = 'ctx-menu board-menu panel'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Board');
  m.innerHTML = `<div class="bm-head">
      <span class="eyebrow">${cur ? 'PRESET ' + two(cur.n) : 'NOT A PRESET'}</span>
      <div class="bm-name">${cur ? iconSVG(cur.icon, 18, '', cur.icon_color) : ''}<b>${esc(cur ? cur.name : 'Unsaved board')}</b>
        ${edited ? '<span class="bm-edited">edited</span>' : ''}</div>
    </div>
    ${canPaste ? `<div class="bm-paste" style="--c:${pc[0]};--cl:${pc[1]}">
      <button class="src-item ctx-open bm-item" role="menuitem" data-act="paste">${bmIcon('paste')}<span class="bm-label">Paste ${esc(clip.label)} here</span><span class="bm-hint">${KEY_MOD}V</span></button></div>` : ''}
    <div class="bm-cols">
      <div class="bm-col">
        <span class="bm-sec">BOARD</span>
        ${item('add', 'add', 'Add effect…', 'Library')}
        ${item('newpedal', 'upload', 'New pedal…', '.nam file')}
        ${item('tidy', 'tidy', 'Tidy up', 'signal order', { disabled: !S.order.length })}
        ${item('all', 'all', 'Select all')}
        ${item('mode', hand ? 'select' : 'hand', hand ? 'Select tool' : 'Hand tool', hand ? 'V' : 'H')}
        ${item('zoom', 'zoom', 'Reset zoom', Math.round(zoom * 100) + ' %', { disabled: zoom === 1 })}
        ${item('only', only ? 'leave' : 'only', only ? 'Leave full screen' : 'Only the board', only ? 'Esc' : '')}
        <span class="bm-sec">BOARD COLOUR</span>
        <div class="bm-sws" role="group" aria-label="Board colour">${sw}
          <label class="bm-sw more${custom ? ' on' : ''}" title="Any colour" style="--sw:${custom ? SETTINGS.boardBg : 'transparent'}">
            <input type="color" value="${custom ? SETTINGS.boardBg : '#3A0D12'}" aria-label="Any board colour"><span aria-hidden="true">${custom ? '' : '+'}</span></label></div>
      </div>
      <div class="bm-col">
        <span class="bm-sec">PRESET</span>
        ${item('save', 'save', 'Save', cur && !edited ? 'no changes' : '', { disabled: cur && !edited, cls: edited || !cur ? 'bm-strong' : '' })}
        ${item('saveas', 'saveas', 'Save as…')}
        ${item('rename', 'rename', 'Rename…', '', { disabled: !cur })}
        ${item('new', 'new', 'New preset…')}
        ${item('presets', 'list', 'Open in Presets')}
        ${edited ? item('revert', 'revert', 'Revert to saved', '', { cls: 'danger' }) : ''}
      </div>
    </div>
    <div class="bm-foot">${item('help', 'help', 'How the board works')}</div>`;
  const acts = {
    add: () => { location.hash = 'library'; },
    newpedal: () => newUserPedal('board'),
    paste: () => pastePedalOnBoard(at),
    tidy: tidyUp,
    all: () => { picked.clear(); S.order.forEach(id => picked.add(id)); pickedNodes.add('in'); pickedNodes.add('out');
                 if (picked.size === 1) S.sel = [...picked][0]; boardSel = null; renderBoard(); },
    mode: () => setBoardMode(hand ? 'select' : 'hand'),
    zoom: () => { setZoom(1); centerBoard(); },
    only: () => setBoardOnly(!only),
    save: savePreset, saveas: saveAs, rename: () => renamePreset(S.preset.id), new: newPreset,
    presets: () => { location.hash = 'presets'; },
    revert: revertPreset,
    help: () => $('board-help').click(),
  };
  m.querySelectorAll('[data-act]').forEach(b => { b.onclick = () => { closePedalMenu(); acts[b.dataset.act](); }; });
  m.querySelectorAll('[data-bg]').forEach(b => {
    b.onclick = () => {                               // the board recolours at once; the menu stays open to compare
      setSetting('boardBg', b.dataset.bg);
      m.querySelectorAll('[data-bg]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      const more = m.querySelector('.bm-sw.more'); more.classList.remove('on'); more.style.setProperty('--sw', 'transparent');
      more.querySelector('span').textContent = '+';
    };
  });
  // +: the browser's colour picker, right here; the board follows live, saved when picked
  const any = m.querySelector('.bm-sw.more input'), more = any.parentElement;
  any.oninput = () => {
    document.documentElement.style.setProperty('--board-bg', any.value);
    more.classList.add('on'); more.style.setProperty('--sw', any.value); more.querySelector('span').textContent = '';
    m.querySelectorAll('[data-bg]').forEach(x => x.setAttribute('aria-checked', 'false'));
  };
  any.onchange = () => setSetting('boardBg', any.value.toUpperCase());
  document.body.append(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(cx + 2, window.innerWidth - w - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(cy + 2, window.innerHeight - h - 8)) + 'px';
  m.dataset.opened = performance.now();
  m.tabIndex = -1;
  m.focus();
}

window.addEventListener('DOMContentLoaded', () => {
  const b = $('board-wrap');                          // the window: the board layer and the endless room around it
  b.addEventListener('contextmenu', e => {
    const card = e.target.closest('.pcard');
    e.preventDefault();
    if (drag && drag.kind !== 'tidy') { if (drag.tip) { drag.tip.remove(); } if (drag.box) drag.box.remove(); drag = null; }
    if (card) openPedalMenu(card.dataset.drag, e.clientX, e.clientY);
    else openBoardMenu(e.clientX, e.clientY, boardPoint(e));         // empty board, a cable, Guitar or Output: the board menu
  });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.ctx-menu')) closePedalMenu(); });
  document.addEventListener('keydown', copyPasteKeys);
  b.addEventListener('pointermove', e => { boardPointer = boardPoint(e); });
  b.addEventListener('pointerleave', () => { boardPointer = null; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePedalMenu(); });
  window.addEventListener('scroll', closeMenuOnScroll, true);
  window.addEventListener('resize', closePedalMenu);
  $('tidy').onclick = tidyUp;
  // the board's corner: pedal size (the Appearance setting) and only the board
  $('mode-hand').onclick = () => setBoardMode('hand');
  $('mode-select').onclick = () => setBoardMode('select');
  $('board-zoom-pc').onclick = () => { setZoom(1); centerBoard(); };
  // zoom: the mouse wheel, or a pinch on a laptop trackpad (Chrome, Firefox,
  // Edge send it as a wheel with Ctrl; Safari as gesture events)
  const wrap = $('board-wrap');
  wrap.addEventListener('wheel', e => {
    if (e.target.closest('.help-pop')) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    setZoom(boardScale() * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
  }, { passive: false });
  let gestureFrom = 1;
  wrap.addEventListener('gesturestart', e => { e.preventDefault(); gestureFrom = boardScale(); });
  wrap.addEventListener('gesturechange', e => {     // (on an iPad/iPhone the pointer pinch does it)
    e.preventDefault();
    if (!touches.size) setZoom(gestureFrom * e.scale, e.clientX, e.clientY);
  });
  wrap.addEventListener('gestureend', e => e.preventDefault());
  b.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });   // no autoscroll / paste on middle click
  // V: Select tool, H: Hand tool
  window.addEventListener('keydown', e => {
    if (view !== 'board' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest('input, textarea, select, [contenteditable]') || !$('dialog').hidden) return;
    const k = e.key.toLowerCase();
    if (k === 'v') setBoardMode('select'); else if (k === 'h') setBoardMode('hand');
  });
  $('board-only').onclick = () => setBoardOnly(!document.body.classList.contains('board-only'));
  const fsEnded = () => { if (fsByBoard && !fsNow()) { fsByBoard = false; setBoardOnly(false); } };
  document.addEventListener('fullscreenchange', fsEnded);
  document.addEventListener('webkitfullscreenchange', fsEnded);
  window.addEventListener('hashchange', () => { if (view !== 'board') { setBoardOnly(false); centeredFor = null; } });
  window.addEventListener('keydown', e => {             // Esc with nothing selected and no menu open
    if (e.key !== 'Escape' || !document.body.classList.contains('board-only')) return;
    if (boardSel || picked.size || pickedNodes.size || document.querySelector('.ctx-menu, .src-menu') || !$('help-pop').hidden || !$('dialog').hidden) return;
    setBoardOnly(false);
  }, true);                                             // (capture: before the menus close themselves on Esc)
  // the ? in the board's corner: how the board works
  const help = $('help-pop'), hb = $('board-help');
  const showHelp = on => { help.hidden = !on; hb.setAttribute('aria-expanded', String(on)); };
  hb.onclick = () => showHelp(help.hidden);
  $('help-close').onclick = () => showHelp(false);
  document.addEventListener('pointerdown', e => { if (!help.hidden && !help.contains(e.target) && e.target !== hb) showHelp(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !help.hidden) showHelp(false); });
  window.addEventListener('resize', () => { if (S.nodes && view === 'board') { fitBoardHeight(); applyCamera(); } });
  b.addEventListener('pointerdown', onDown);
  b.addEventListener('pointermove', onMove);
  b.addEventListener('pointerup', onUp);
  b.addEventListener('pointercancel', e => {
    touches.delete(e.pointerId);
    if (drag && (drag.pointer === e.pointerId || drag.kind === 'pinch')) {
      if (drag.tip) drag.tip.remove();
      if (drag.box) drag.box.remove();
      $('board-wrap').classList.remove('panning');
      drag = null; renderBoard();
    }
  });
  b.addEventListener('dblclick', e => {
    const card = e.target.closest('.pcard');
    if (card && !e.target.closest('button, [data-knob], [data-selknob]')) openPedal(card.dataset.drag);
  });
  // Del / Backspace: unplug the selected cable, or else remove the selected pedals; Esc: select nothing
  window.addEventListener('keydown', e => {
    if (view !== 'board' || e.target.closest('input, textarea, select') || !$('dialog').hidden) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (boardSel) { send({ type: 'disconnect', src: boardSel }); boardSel = null; }
      else if (picked.size) removePicked();
      else return;
      e.preventDefault();
    }
    if (e.key === 'Escape' && (boardSel || picked.size || pickedNodes.size)) { boardSel = null; clearPicked(); renderBoard(); }
  });
  // ← / →: no pedal selected: the previous / next preset; a pedal selected:
  // the previous / next pedal (row by row). ↑ / ↓ with a pedal selected: the
  // pedal in the row above / below (without one they scroll the page as usual)
  window.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    if (vertical && !picked.size) return;
    if (view !== 'board' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable]') || !$('dialog').hidden) return;
    if (document.querySelector('.ctx-menu') || drag) return;
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    e.preventDefault();
    if (!picked.size) {
      if (!e.repeat) stepPreset(dir);                 // held key: one step, not a burst of loads
      return;
    }
    const from = picked.has(S.sel) ? S.sel : [...picked][0];
    const next = nearestPedal(from, e.key);
    if (next) { pickOnly(next); boardSel = null; renderBoard(); }
  });
});
