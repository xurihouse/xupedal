// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The setting knob of a USER pedal (2026-12-06): an optional knob
// with discrete positions, one per chosen setting, its short labels written
// around it. It is only another way to pick the setting a preset plays (the
// same "nam" message as the Setting buttons), so it never disagrees with
// them. A setting that isn't on the knob: the pointer is dimmed and points
// down, no label lit. Drawn on the Board card (board.js) and in the pedal
// view (pedal.js); set up in its own window (userpedals.js, Setting knob…).
//
// Turning: drag up or down (one step every SK_STEP px), click a label to jump
// there, double-click the knob for the default setting.

const SK_SPREAD = 60, SK_MAX_ANGLE = 120;   // degrees between positions, at most ±120° from the top
const SK_STEP = 26;                         // px of drag per position
const SK_SEND_MS = 90;                      // a fast turn sends only its last position in each 90 ms

// the knob's setup when it is shown on this pedal, else null
function selKnobOf(p) {
  if (!p || !p.nam || !p.nam.user || typeof upLibEntry !== 'function') return null;
  const e = upLibEntry(p.type), k = e && e.user && e.user.knob;
  return k && k.show && k.positions.length >= 2 ? k : null;
}
// each position's angle, 0 = straight up, clockwise positive
function skAngles(n) {
  const step = n > 1 ? Math.min(SK_SPREAD, 2 * SK_MAX_ANGLE / (n - 1)) : 0;
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * step);
}

// k: the setup ({name, positions: [{file, label}]}); size: the knob in px;
// id: the pedal's id (null for the preview in the setup window)
function selKnobHTML(k, size, id, big = false) {
  const n = k.positions.length, ang = skAngles(n), rad = a => a * Math.PI / 180;
  const R = size / 2 + (big ? 7 : 4);                     // labels just outside the ticks
  const top = big ? 26 : 16;                              // room above the knob for the top labels
  const ticks = ang.map((a, i) => `<line class="sk-tick" data-pos="${i}" x1="42" y1="4" x2="42" y2="11"
      transform="rotate(${a.toFixed(1)} 42 42)"></line>`).join('');
  const labels = k.positions.map((q, i) => {
    // a label grows away from the top (all of it outward once 20° off centre), so the two top ones never meet
    const s = Math.sin(rad(ang[i])), c = Math.cos(rad(ang[i]));
    return `<button type="button" class="sk-lab" data-pos="${i}" tabindex="-1" title="${esc(q.label)}"
      style="left:calc(50% + ${(R * s).toFixed(1)}px);top:${(top + size / 2 - R * c).toFixed(1)}px;
      transform:translate(${(-50 + 50 * Math.max(-1, Math.min(1, 3 * s))).toFixed(1)}%,${(-50 - 50 * c).toFixed(1)}%)">${esc(q.label)}</button>`;
  }).join('');
  return `<div class="sk${big ? ' sk-big' : ''}" ${id ? `data-selknob data-id="${esc(id)}"` : ''} role="group"
      aria-label="${esc(k.name)}" title="${id ? 'Drag up or down, or click a setting (double-click = default)' : ''}">
    <div class="sk-dial" style="height:${top + size}px">
      <svg class="sk-svg" width="${size}" height="${size}" viewBox="0 0 84 84" style="top:${top}px" aria-hidden="true">
        ${ticks}
        <circle cx="42" cy="42" r="28" fill="var(--panel-2)" stroke="var(--border-2)" stroke-width="1"></circle>
        <line class="sk-ptr" x1="42" y1="42" x2="42" y2="19" stroke-width="3.5" stroke-linecap="round"></line>
      </svg>${labels}
    </div>
    <span class="sk-name">${esc(k.name)}</span></div>`;
}

// show which position plays: file = the setting playing now
function skShow(el, k, file) {
  const i = k.positions.findIndex(q => q.file === file), ang = skAngles(k.positions.length);
  const ptr = el.querySelector('.sk-ptr');
  ptr.setAttribute('transform', `rotate(${i >= 0 ? ang[i].toFixed(1) : 180} 42 42)`);
  el.classList.toggle('sk-off', i < 0);
  el.querySelectorAll('[data-pos]').forEach(x => x.classList.toggle('on', +x.dataset.pos === i));
}
function skSync(el, p) {
  const k = selKnobOf(p);
  if (k && el) skShow(el, k, p.nam.file);
}

// pick a setting from the knob: shown at once, sent to the Pi (throttled)
const skPending = {};
function skPick(p, file, onPick) {
  if (!file || file === p.nam.file) return;
  const c = (p.nam.choices || []).find(x => x.file === file);
  p.nam.file = file;
  if (c) p.nam.setting = c.setting;
  if (onPick) onPick(p);
  const k = p.id;
  if (skPending[k]) { skPending[k].file = file; return; }
  send({ type: 'nam', id: p.id, file });
  skPending[k] = { file: null };
  setTimeout(() => {
    const f = skPending[k].file; delete skPending[k];
    if (f && f === S.pedals[p.id]?.nam.file) send({ type: 'nam', id: p.id, file: f });
  }, SK_SEND_MS);
}

// a press on a setting knob: a label jumps, the dial starts a drag. onPick(p)
// redraws what shows the setting. Returns the drag state or null.
let skLastTap = { id: null, t: 0 };
function skStart(e, el, onPick) {
  const p = S.pedals[el.dataset.id], k = selKnobOf(p);
  if (!k) return null;
  e.preventDefault();
  const lab = e.target.closest('.sk-lab');
  if (lab) { skPick(p, k.positions[+lab.dataset.pos].file, onPick); skShow(el, k, p.nam.file); return null; }
  const now = performance.now();
  if (skLastTap.id === p.id && now - skLastTap.t < 350) {      // double-click: the default setting
    skLastTap = { id: null, t: 0 };
    skPick(p, p.nam.default, onPick);
    skShow(el, k, p.nam.file);
    return null;
  }
  skLastTap = { id: p.id, t: now };
  const i = k.positions.findIndex(q => q.file === p.nam.file);
  return { kind: 'selknob', el, id: p.id, pointer: e.pointerId, y0: e.clientY, i0: i >= 0 ? i : null, onPick };
}
function skTurn(d, e) {
  const p = S.pedals[d.id], k = selKnobOf(p);
  if (!k) return;
  const steps = Math.round((d.y0 - e.clientY) / SK_STEP), n = k.positions.length;
  if (!steps) return;
  skLastTap = { id: null, t: 0 };                         // a drag is not half a double-click
  // not on the knob yet: up starts at the first position, down at the last
  const base = d.i0 !== null ? d.i0 : (steps > 0 ? -1 : n);
  const i = Math.max(0, Math.min(n - 1, base + steps));
  skPick(p, k.positions[i].file, d.onPick);
  skShow(d.el, k, p.nam.file);
}
