// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Theory plots: what a pedal does "on paper", computed on the Pi from its
// filters and formulas (the old Python effects/base.py (in git history) response_db and transfer), drawn here.
// - frequency response: dB vs frequency, log axis 20 Hz - 20 kHz
// - transfer curve: output vs input of the clipper (filters ignored)

const RESP_FMIN = 20, RESP_FMAX = 20000;
// plot colours (GRID, LABEL, GUIDE, FULLSCALE, ZERO) come from the theme: readColours() in app.js

// Frequency response plot. opts: {lo, hi} fixed dB range (else it follows the
// curve in 6 dB steps), step = dB between grid lines, label = every Nth line
// labelled, colour, fill, small (fewer frequency labels). Returns the mapping
// functions so a caller can draw on top (the EQ's drag points).
function drawResp(cv, freqs, db, opts = {}) {
  const [ctx, w, h] = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const bare = !!opts.bare;                       // tiny version for a Board card: no labels
  const L = bare ? 1 : opts.small ? 30 : 38, B = bare ? 1 : 18, T = bare ? 1 : 6, R = bare ? 1 : 8;
  const pw = w - L - R, ph = h - T - B;
  let lo = opts.lo, hi = opts.hi;
  const step = opts.step || 6;
  if (lo === undefined) {
    // auto: the curve's peak sits near the top, span fixed so shapes compare
    const span = opts.span || 36;
    const peak = Math.max(...db);
    hi = Math.ceil((peak + 2) / step) * step;
    lo = hi - span;
  }
  const x = f => L + Math.log(f / RESP_FMIN) / Math.log(RESP_FMAX / RESP_FMIN) * pw;
  const y = d => T + (hi - Math.max(lo, Math.min(hi, d))) / (hi - lo) * ph;
  const fOf = px => RESP_FMIN * Math.pow(RESP_FMAX / RESP_FMIN, (px - L) / pw);
  const dbOf = py => hi - (py - T) / ph * (hi - lo);
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.lineWidth = 1;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const every = (opts.label || 2) * step;      // label the lines at multiples of this (0 always)
  for (let d = Math.floor(hi / step) * step; d >= lo - 1e-6; d -= step) {
    if (bare && d !== 0) continue;
    ctx.strokeStyle = d === 0 ? ZERO : GRID;
    ctx.beginPath(); ctx.moveTo(L, y(d)); ctx.lineTo(w - R, y(d)); ctx.stroke();
    if (!bare && Math.abs(d % every) < 1e-6) { ctx.fillStyle = LABEL; ctx.fillText((d > 0 ? '+' : '') + d, L - 5, y(d)); }
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const ticks = opts.small
    ? [[20, '20'], [100, '100'], [1000, '1k'], [10000, '10k'], [20000, '']]
    : [[20, '20'], [50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'], [20000, '20k']];
  for (const [f, t] of bare ? [] : ticks) {
    ctx.strokeStyle = GRID;
    ctx.beginPath(); ctx.moveTo(x(f), T); ctx.lineTo(x(f), T + ph); ctx.stroke();
    ctx.fillStyle = LABEL;
    ctx.fillText(t, Math.max(L + 8, Math.min(x(f), w - R - 10)), T + ph + 4);
  }
  const colour = opts.colour || fxColour();
  if (freqs && db) {
    ctx.save();
    ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
    ctx.beginPath();
    freqs.forEach((f, i) => i ? ctx.lineTo(x(f), y(db[i])) : ctx.moveTo(x(f), y(db[i])));
    if (opts.fill !== false) {
      // fill towards 0 dB (EQ: boost above, cut below) or down to the bottom
      const base = opts.fill === 'bottom' ? T + ph : y(Math.max(lo, Math.min(hi, 0)));
      ctx.lineTo(x(freqs[freqs.length - 1]), base); ctx.lineTo(x(freqs[0]), base); ctx.closePath();
      ctx.globalAlpha = 0.12; ctx.fillStyle = colour; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath();
      freqs.forEach((f, i) => i ? ctx.lineTo(x(f), y(db[i])) : ctx.moveTo(x(f), y(db[i])));
    }
    ctx.strokeStyle = colour; ctx.lineWidth = opts.width || 2; ctx.stroke();
    ctx.restore();
  }
  return { x, y, fOf, dbOf, L, T, pw, ph, ctx, w, h };
}

// Transfer curve: tr = {in: input half-range, y: outputs for inputs evenly
// spread over -in..+in}. The output axis zooms to the curve (the level knob can
// make it tiny); the ±1 full-scale lines show whenever they are in view. The
// dashed grey line is the same gain without clipping (or compression), so you see the bend.
function drawTransfer(cv, tr, colour) {
  const [ctx, w, h] = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  if (!tr) return;
  const L = 44, B = 18, T = 6, R = 8;
  const pw = w - L - R, ph = h - T - B;
  const n = tr.y.length, xr = tr.in;
  const ymax = Math.max(1e-6, ...tr.y.map(Math.abs));
  const yr = ymax * 1.15;
  const X = v => L + (v + xr) / (2 * xr) * pw;
  const Y = v => T + (yr - v) / (2 * yr) * ph;    // (the clip rectangle cuts what's outside)
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.lineWidth = 1;
  // grid: axes through 0, and the quarter lines
  for (const f of [-1, -0.5, 0, 0.5, 1]) {
    ctx.strokeStyle = f === 0 ? ZERO : GRID;
    ctx.beginPath(); ctx.moveTo(X(f * xr), T); ctx.lineTo(X(f * xr), T + ph); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(L, Y(f * ymax)); ctx.lineTo(L + pw, Y(f * ymax)); ctx.stroke();
  }
  const fmt = v => Math.abs(v) >= 0.1 ? v.toFixed(2) : Math.abs(v) >= 0.01 ? v.toFixed(3) : v.toExponential(0);
  ctx.fillStyle = LABEL; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const f of [-1, 0, 1]) ctx.fillText(f ? (f > 0 ? '+' : '') + fmt(f * ymax) : '0', L - 5, Y(f * ymax));
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const f of [-1, 0, 1]) ctx.fillText(f ? (f > 0 ? '+' : '−') + fmt(xr) : '0', Math.max(L + 14, Math.min(X(f * xr), L + pw - 14)), T + ph + 4);
  ctx.save();
  ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
  // full scale ±1, if the zoom shows it
  if (yr >= 1) {
    ctx.strokeStyle = FULLSCALE; ctx.setLineDash([4, 4]);
    for (const v of [1, -1]) { ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(L + pw, Y(v)); ctx.stroke(); }
  }
  // the straight line with the same small-signal gain (slope at 0)
  const mid = (n - 1) / 2, slope = (tr.y[mid + 1] - tr.y[mid - 1]) / (2 * 2 * xr / (n - 1));
  ctx.strokeStyle = GUIDE; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
  const xe = Math.min(xr, 1.2 * yr / Math.max(slope, 1e-9));   // where it leaves the view
  ctx.beginPath(); ctx.moveTo(X(-xe), Y(-slope * xe)); ctx.lineTo(X(xe), Y(slope * xe)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = colour || fxColour(); ctx.lineWidth = 2;
  ctx.beginPath();
  tr.y.forEach((v, i) => { const xi = -xr + 2 * xr * i / (n - 1); i ? ctx.lineTo(X(xi), Y(v)) : ctx.moveTo(X(xi), Y(v)); });
  ctx.stroke();
  ctx.restore();
  return yr;
}

// the small theory plots in the pedal view's left panel
const RESP_LABEL = 'small-signal, before clipping';
const RESP_NOTE = 'Filters, with the gain knobs as plain gains: what a very quiet note gets. The clipper is not an EQ.';
let theoryNote = '';
function drawTheory(fx) {
  const th = fx.theory || {};
  const showResp = !!th.resp && !fx.eq, showTr = !!th.transfer;   // the EQ has its own big plot
  $('theory').hidden = !(showResp || showTr);
  $('th-resp-box').hidden = !showResp;
  $('th-tr-box').hidden = !showTr;
  if (showResp) {
    drawResp($('th-resp'), S.hello.resp_freqs, th.resp, { small: true, span: 36, step: 6, label: 2, fill: 'bottom' });
    // its caption: the effect's own (resp_label / resp_note in the library), else the drive pedals' one
    const lib = (S.hello.library || []).find(e => e.type === fx.type) || {};
    const label = lib.resp_label || RESP_LABEL, note = lib.resp_note || RESP_NOTE;
    if ($('th-resp-label').textContent !== label) $('th-resp-label').textContent = label;
    if ($('th-resp-note').textContent !== note) $('th-resp-note').textContent = note;
  }
  if (showTr) {
    const yr = drawTransfer($('th-tr'), th.transfer);
    const without = fx.type === 'NoiseGate' ? 'the gate' : fx.kind === 'dynamics' ? 'compression' : 'clipping';   // a compressor doesn't clip
    const note = `dashed grey = same gain without ${without} · ` +
      (yr >= 1 ? 'dashed amber = full scale ±1' : 'output zoomed in: full scale ±1 is off the view');
    if (note !== theoryNote) $('th-tr-note').textContent = theoryNote = note;
    const r = th.transfer.in;
    const axis = r < 1 ? `input axis zoomed to DI level ±${r} (guitar peaks ~0.05–0.1); filters ignored`
                       : `input ±${r} (full scale); filters ignored`;
    if ($('th-tr-label').textContent !== th.transfer.label) $('th-tr-label').textContent = th.transfer.label;
    if ($('th-tr-axis').textContent !== axis) $('th-tr-axis').textContent = axis;
  }
}
