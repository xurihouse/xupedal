// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// EQ pedal: vertical sliders on its Board card (with a small curve above), and
// in the pedal view a big curve with one draggable point per band. Both only
// change the pedal's values; the curve itself comes from the Pi
// (the old Python effects/eq.py (in git history) response_db), so the page shows exactly what the DSP does.

const EQ_LO = -18, EQ_HI = 18;          // dB shown (the bands go ±15)
const EQ_LEVEL = 'level_db';

// ------------------------------------------------------------- card sliders
function eqSlidersHTML(p) {
  const col = (k, cls = '') => {
    const prm = p.params[k], name = label(k, prm);
    return `<div class="vs ${cls}" data-knob="${esc(k)}" data-id="${esc(p.id)}" aria-label="${esc(name)}">
      <div class="vs-track"><i class="vs-zero"></i><i class="vs-fill"></i><i class="vs-thumb"></i></div><span>${esc(name)}</span></div>`;
  };
  // the curve is a canvas behind the sliders (drawEqMini)
  return `<div class="eq-sliders"><canvas class="eq-mini" data-eqcv="${esc(p.id)}" aria-hidden="true"></canvas>`
    + `${p.eq.bands.map(([k]) => col(k)).join('')}<i class="vs-sep"></i>${col(EQ_LEVEL, 'lvl')}</div>`;
}
// a slider at position t (0 = bottom, 1 = top); the fill runs from 0 dB to the thumb
function setSlider(el, t, zero = 0.5) {
  t = Math.max(0, Math.min(1, t));
  el.querySelector('.vs-thumb').style.top = ((1 - t) * 100).toFixed(2) + '%';
  const f = el.querySelector('.vs-fill');
  f.style.top = ((1 - Math.max(t, zero)) * 100).toFixed(2) + '%';
  f.style.height = (Math.abs(t - zero) * 100).toFixed(2) + '%';
  el.querySelector('.vs-zero').style.top = ((1 - zero) * 100).toFixed(2) + '%';
}
// knob or slider, whichever this control is
function setCtl(el, prm, t) {
  if (el.classList.contains('vs')) setSlider(el, t, toPos(prm, Math.max(prm.min, Math.min(prm.max, 0))));
  else setKnob(el.querySelector('svg'), t);
}
const ctlBox = el => (el.querySelector('svg') || el.querySelector('.vs-thumb')).getBoundingClientRect();

// The curve on the card, drawn behind the sliders so it lines up with them:
// each band's frequency sits right behind its slider (in between: octaves,
// interpolated), and the height uses the sliders' own scale (±15 dB over the
// track). It shows the bands without Level (Level has its own slider), so the
// curve passes through the band thumbs. Redrawn when the Pi sends the new
// response (while you drag, ~30 times a second).
function drawEqMini(cv, p, colour) {     // colour: the curve's (default: the type colour)
  if (!cv || !p.theory || !p.theory.resp) return;
  const [ctx, w, h] = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const box = cv.getBoundingClientRect(), wrap = cv.parentElement;
  const k = box.width / (cv.clientWidth || box.width || 1);   // the board's zoom (Large pedals: Settings)
  const cols = p.eq.bands.map(([key, f]) => {
    const t = wrap.querySelector(`.vs[data-knob="${key}"] .vs-track`);
    const r = t ? t.getBoundingClientRect() : { left: 0, width: 0, top: 0, bottom: 0 };
    return { lf: Math.log2(f), x: (r.left + r.width / 2 - box.left) / k, top: (r.top - box.top) / k, bot: (r.bottom - box.top) / k };
  });
  if (cols.length < 2 || cols[0].bot <= cols[0].top) return;    // not laid out (Board hidden)
  const sep = wrap.querySelector('.vs-sep');
  const right = sep ? (sep.getBoundingClientRect().left - box.left) / k - 2 : w;
  const prm = p.params[p.eq.bands[0][0]], lo = prm.min, hi = prm.max;
  const top = cols[0].top, bot = cols[0].bot;
  const y = d => bot - (Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo) * (bot - top);
  const n = cols.length;
  const xOf = f => {                                  // octaves between the columns, extrapolated past the ends
    const lf = Math.log2(f);
    let i = 0;
    while (i < n - 2 && lf > cols[i + 1].lf) i++;
    const a = cols[i], b = cols[i + 1];
    return a.x + (lf - a.lf) / (b.lf - a.lf) * (b.x - a.x);
  };
  const level = p.values[EQ_LEVEL] || 0, c = colour || typeOf(p.kind)[0];
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, right, h); ctx.clip();
  ctx.strokeStyle = C.border2; ctx.lineWidth = 1;   // 0 dB
  ctx.beginPath(); ctx.moveTo(0, y(0)); ctx.lineTo(right, y(0)); ctx.stroke();
  const fr = S.hello.resp_freqs, db = p.theory.resp;
  const path = () => { ctx.beginPath(); fr.forEach((f, i) => i ? ctx.lineTo(xOf(f), y(db[i] - level)) : ctx.moveTo(xOf(f), y(db[i] - level))); };
  path();
  ctx.lineTo(xOf(fr[fr.length - 1]), y(0)); ctx.lineTo(xOf(fr[0]), y(0)); ctx.closePath();
  ctx.globalAlpha = 0.16; ctx.fillStyle = c; ctx.fill();
  ctx.globalAlpha = 0.85; path(); ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

// ----------------------------------------------------- big curve (pedal view)
let eqDrag = null, eqHover = null, eqMap = null, eqLastTap = { k: null, t: 0 };

function drawEqBig(fx) {
  const cv = $('eq-big');
  const m = drawResp(cv, S.hello.resp_freqs, fx.theory && fx.theory.resp, { lo: EQ_LO, hi: EQ_HI, step: 5, label: 1 });
  eqMap = m;
  const { ctx } = m, c = fxColour(), lvl = fx.values[EQ_LEVEL];
  // Level: a dashed line where a flat EQ would sit
  if (Math.abs(lvl) > 0.05) {
    ctx.save(); ctx.strokeStyle = GUIDE; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.L, m.y(lvl)); ctx.lineTo(m.L + m.pw, m.y(lvl)); ctx.stroke();
    ctx.fillStyle = LABEL; ctx.font = '10px "JetBrains Mono", monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('level ' + readout(fx.params[EQ_LEVEL], lvl), m.L + m.pw - 4, m.y(lvl) - 3);
    ctx.restore();
  }
  // one point per band, at its slider value (+ level, so a flat EQ sits on the line)
  ctx.font = '11px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
  for (const [k, f] of fx.eq.bands) {
    const active = eqDrag && eqDrag.k === k, hot = active || eqHover === k;
    // while dragging, the drag's own value (an echo from the Pi may be a step behind)
    const g = active ? eqDrag.v : fx.values[k], px = m.x(f), py = m.y(g + lvl);
    ctx.beginPath(); ctx.arc(px, py, hot ? 9 : 7, 0, 2 * Math.PI);
    ctx.fillStyle = active ? c : C.panel; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = c; ctx.stroke();
    const txt = readout(fx.params[k], g);
    ctx.textBaseline = 'bottom';
    if (active) {                                    // value tooltip while dragging
      const t = label(k, fx.params[k]) + ' Hz  ' + txt, tw = ctx.measureText(t).width + 14;
      const bx = Math.max(m.L, Math.min(px - tw / 2, m.L + m.pw - tw)), by = Math.max(2, py - 40);
      ctx.fillStyle = C.panel2; ctx.strokeStyle = C.border2; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, by, tw, 22, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = C.text; ctx.textBaseline = 'middle'; ctx.fillText(t, bx + tw / 2, by + 11);
    } else {
      // label on the side away from the curve, so the line doesn't cross it
      const fr = S.hello.resp_freqs, resp = fx.theory && fx.theory.resp;
      let i = 0;
      while (resp && i < fr.length - 1 && fr[i] < f) i++;
      const below = resp && resp[i] > g + lvl + 0.5;
      ctx.fillStyle = Math.abs(g) < 0.05 ? GUIDE : c;
      ctx.textBaseline = below ? 'top' : 'bottom';
      ctx.fillText(txt.replace(' dB', ''), px, below ? py + 12 : py - 12);
    }
  }
}

// the band whose point is under the pointer (within 26 px), or null
function eqHit(fx, e) {
  if (!eqMap) return null;
  const r = $('eq-big').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  let best = null, bd = 26;
  for (const [k, f] of fx.eq.bands) {
    const d = Math.hypot(eqMap.x(f) - x, eqMap.y(fx.values[k] + fx.values[EQ_LEVEL]) - y);
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}

function eqSet(fx, k, v) {
  const prm = fx.params[k];
  v = Math.max(prm.min, Math.min(prm.max, v));
  eqDrag.v = fx.values[k] = v;
  sendThrottled(fx.id, k, v);
}

window.addEventListener('DOMContentLoaded', () => {
  const cv = $('eq-big');
  const cur = () => S.pedals[S.sel];
  cv.addEventListener('pointerdown', e => {
    const fx = cur(); if (!fx || !fx.eq) return;
    const k = eqHit(fx, e); if (!k) return;
    e.preventDefault();
    const now = performance.now();
    if (eqLastTap.k === k && now - eqLastTap.t < 350) {     // double-click / double-tap: back to 0 dB
      eqLastTap = { k: null, t: 0 };
      fx.values[k] = fx.params[k].default;
      send({ type: 'set', id: fx.id, key: k, value: fx.params[k].default });
      return;
    }
    eqLastTap = { k, t: now };
    eqDrag = { k, v: fx.values[k], lastY: e.clientY, pointer: e.pointerId };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    const fx = cur(); if (!fx || !fx.eq) return;
    if (!eqDrag) {                                          // hover: show it can be grabbed
      eqHover = eqHit(fx, e);
      cv.style.cursor = eqHover ? 'ns-resize' : '';
      return;
    }
    if (e.pointerId !== eqDrag.pointer) return;
    const dy = eqDrag.lastY - e.clientY;                    // up = positive: boost
    eqDrag.lastY = e.clientY;
    if (!dy) return;
    eqLastTap = { k: null, t: 0 };
    const dbPerPx = (EQ_HI - EQ_LO) / eqMap.ph / (e.shiftKey ? FINE : 1);
    eqSet(fx, eqDrag.k, eqDrag.v + dy * dbPerPx);
  });
  const end = e => {
    if (!eqDrag || e.pointerId !== eqDrag.pointer) return;
    const fx = cur(); if (fx) fx.values[eqDrag.k] = eqDrag.v;
    eqDrag = null; renderAll(S.sel);
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => { if (!eqDrag) eqHover = null; });
});

// a curve update from the Pi: redraw the card's small curve (the board isn't
// rebuilt while a slider is being dragged)
window.onTheory = id => {
  if (view !== 'board') return;
  const p = S.pedals[id];
  if (p && p.eq) drawEqMini(document.querySelector(`canvas[data-eqcv="${id}"]`), p);
};
