// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Turning knobs with the pointer: one piece of code for the Board cards (knobs
// and the EQ's sliders) and the pedal view. Drag up to turn right, down to turn
// left; Shift for fine steps; double-click (or double-tap) to reset to the
// default. The value shows in a tooltip only while dragging.

const KNOB_RANGE = 150;       // drag this many px up to turn a knob from min to max
const FINE = 10;              // Shift: ten times finer
let lastKnobTap = { key: null, t: 0 };

// Stepped capture pedals (the RAT): Distortion and Filter choose which capture
// plays (p.nam.grid: each file with the knob values it was captured at). The
// capture with the smallest (turned knob's miss)^2 + 0.1 x (other knob's
// move)^2 wins, the move counted from where the other knob was when the turn
// started (hold); ties: the other knob nearest to where it is now, then the
// lower. The same rule as nearest_capture() in board.py, which decides on the Pi.
const steppedKeys = p => (p.nam && p.nam.grid && p.nam.grid.length) ? Object.keys(p.nam.grid[0].knobs) : [];
function nearestCapture(p, key, value, hold) {
  const others = steppedKeys(p).filter(k => k !== key);
  const sq = x => x * x;
  const cost = g => [sq(g.knobs[key] - value)
      + 0.1 * others.reduce((s, k) => s + sq(g.knobs[k] - (hold === undefined ? p.values[k] : hold)), 0),
    others.reduce((s, k) => s + Math.abs(g.knobs[k] - p.values[k]), 0),
    ...others.map(k => g.knobs[k])];
  const less = (a, b) => { const i = a.findIndex((x, j) => x !== b[j]); return i >= 0 && a[i] < b[i]; };
  let best = null, bc = null;
  for (const g of p.nam.grid) {
    const c = cost(g);
    if (!bc || less(c, bc)) { best = g; bc = c; }
  }
  return best;
}

// el: the control ([data-knob][data-id]); host: a positioned element the tooltip
// is placed in; onChange(id, key): called after every change (e.g. a readout).
// Returns the drag state, or null when the press was a double-click (reset).
function knobStart(e, el, host, onChange) {
  const id = el.dataset.id, key = el.dataset.knob, p = S.pedals[id], prm = p.params[key];
  e.preventDefault();
  const now = performance.now();
  // own double-click detection: works the same for mouse and touch
  if (lastKnobTap.key === id + ':' + key && now - lastKnobTap.t < 350) {
    lastKnobTap = { key: null, t: 0 };
    p.values[key] = prm.default;
    setCtl(el, prm, toPos(prm, prm.default));
    if (onChange) onChange(id, key);
    send({ type: 'set', id, key, value: prm.default });
    return null;
  }
  lastKnobTap = { key: id + ':' + key, t: now };
  const tip = document.createElement('div');
  tip.className = 'ktip';
  host.append(tip);
  const d = { id, key, el, tip, host, onChange, lastY: e.clientY, t: toPos(prm, p.values[key]), pointer: e.pointerId };
  const sk = steppedKeys(p);
  if (sk.includes(key)) {                          // a stepped knob: remember where the other one was
    d.stepped = true;
    const other = sk.find(k => k !== key);
    if (other !== undefined) d.hold = p.values[other];
  }
  knobShow(d);
  return d;
}
function knobTurn(d, e) {
  const p = S.pedals[d.id], prm = p.params[d.key];
  const dy = d.lastY - e.clientY;                  // up = positive
  d.lastY = e.clientY;
  if (!dy) return;
  lastKnobTap = { key: null, t: 0 };               // a drag is not half a double-click
  d.t = Math.max(0, Math.min(1, d.t + dy / (KNOB_RANGE * (e.shiftKey ? FINE : 1))));
  let v = fromPos(prm, d.t);
  if (d.stepped) {                                 // snap to a capture; the other knob follows if it must
    const g = nearestCapture(p, d.key, v, d.hold);
    sendThrottled(d.id, d.key, v, d.hold);         // the pointer's own value: the Pi applies the same rule to it
    v = g.knobs[d.key];
    for (const k in g.knobs) {
      if (k === d.key || p.values[k] === g.knobs[k]) continue;
      p.values[k] = g.knobs[k];
      const o = d.host.querySelector(`[data-knob="${k}"][data-id="${d.id}"]`);
      if (o) setCtl(o, p.params[k], toPos(p.params[k], g.knobs[k]));
      if (d.onChange) d.onChange(d.id, k);
    }
    p.values[d.key] = v;
    knobShow(d);
    if (d.onChange) d.onChange(d.id, d.key);
    return;
  }
  p.values[d.key] = v;
  knobShow(d);
  if (d.onChange) d.onChange(d.id, d.key);
  sendThrottled(d.id, d.key, v);
}
function knobEnd(d) { if (d && d.tip) d.tip.remove(); }
function knobShow(d) {
  const p = S.pedals[d.id], prm = p.params[d.key];
  setCtl(d.el, prm, d.stepped ? toPos(prm, p.values[d.key]) : d.t);
  d.tip.textContent = label(d.key, prm) + (d.el.classList.contains('vs') && d.key !== 'level_db' ? ' Hz ' : ' ') + readout(prm, p.values[d.key]);
  // above the knob (or the slider's thumb), in the host's pixels
  // (the Board may be zoomed: Large pedals in Settings; k turns screen px into the host's px)
  const b = d.host.getBoundingClientRect(), r = ctlBox(d.el), k = b.width / (d.host.offsetWidth || b.width || 1);
  d.tip.style.left = (r.left + r.width / 2 - b.left) / k + 'px';
  d.tip.style.top = (r.top - b.top) / k - 6 + 'px';
}
