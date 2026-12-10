// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// God's Cab pedal view: IR selectors (mic, position, distance, presence,
// TS/NO-TS), frequency response, first 10 ms of the IR, "under the hood".
// The catalogue of every IR in irs/ comes from the Pi as [mic, ts, dist, pos, pres].

let irCatalog = [];
const CAB_MICS = [
  ['SM57', 'classic close mic, mid-forward'],
  ['U87', 'smooth and full, also far and room'],
  ['SM7B', 'dark and thick'],
  ['NT5', 'small capsule, room pair (left/right)'],
  ['MD421', 'punchy mids'],
  ['C414', 'detailed and airy, also far'],
];
const CAB_POS = { cap: 'Cap', cone_near: 'Cone near', cone_far: 'Cone far', edge: 'Edge', left: 'Left', right: 'Right' };
const CAB_POS_X = { cap: 56, cone_near: 70, cone_far: 86, edge: 100 };   // marker on the speaker drawing
const CAB_DIST = { '1_inch': '1 inch', '2_inch': '2 inch', grill: 'Grill', '1_foot': '1 foot', '2_foot': '2 foot',
  '4_foot': '4 foot', room_1: 'Room 1', room_2: 'Room 2', dead_room: 'Dead room', live_room: 'Live room' };
const CAB_KEYS = ['mic', 'ts', 'dist', 'pos', 'pres'];
const ent = e => ({ mic: e[0], ts: e[1], dist: e[2], pos: e[3], pres: e[4] });

// Change one field and keep as much of the rest as the pack allows:
// among the IRs with the new value, take the one matching the most of the
// current choice (folder first, then distance, position, nearest presence).
function cabPick(sel, key, value) {
  let best = null, bestScore = -1;
  for (const raw of irCatalog) {
    const e = ent(raw);
    if (e[key] !== value) continue;
    const score = (e.mic === sel.mic) * 1000 + (e.ts === sel.ts) * 100 + (e.dist === sel.dist) * 20 +
      (e.pos === sel.pos) * 10 + (5 - Math.abs(e.pres - sel.pres));
    if (score > bestScore) { best = e; bestScore = score; }
  }
  return best;
}

function cabOptions(sel) {
  const has = f => irCatalog.some(r => f(ent(r)));
  const order = (keys, list) => keys.filter(k => list.includes(k));
  const of = (key, f) => [...new Set(irCatalog.map(ent).filter(f).map(e => e[key]))];
  return {
    dists: order(Object.keys(CAB_DIST), of('dist', e => e.mic === sel.mic && e.ts === sel.ts)),
    poss: order(Object.keys(CAB_POS), of('pos', e => e.mic === sel.mic && e.ts === sel.ts && e.dist === sel.dist)),
    pres: [1, 2, 3, 4, 5].filter(p => has(e => e.mic === sel.mic && e.ts === sel.ts && e.dist === sel.dist && e.pos === sel.pos && e.pres === p)),
  };
}

function renderCab(fx, send) {
  const box = $('cab-select');
  const sel = fx.cab.sel, opt = cabOptions(sel);
  const preview = !!fx.cab.missing;      // no IR files yet: the controls as they will be, dimmed (pedal.js renderMissing)
  const choose = (key, value) => {
    const e = cabPick(sel, key, value);
    if (!e) return;
    Object.assign(fx.cab.sel, e);          // show the choice now; plots follow when the Pi has loaded it
    renderCab(fx, send);
    send(e);
  };
  const btn = (label, pressed, disabled, onclick, cls = 'opt') => {
    const b = document.createElement('button');
    b.className = cls; b.innerHTML = label;
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.disabled = !!disabled; b.onclick = onclick;
    return b;
  };
  const group = (title, note, label) => {
    const g = document.createElement('div'); g.className = 'cab-group';
    g.innerHTML = `<div class="cab-title"><span>${title}</span>${note ? `<span class="mono">${note}</span>` : ''}</div>`;
    const row = document.createElement('div'); row.className = 'cab-row'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
    g.append(row); box.append(g);
    return row;
  };
  box.innerHTML = '';

  const mics = group('Microphone', CAB_MICS.length + ' mics in the pack', 'Microphone');
  mics.classList.add('mics');
  for (const [m, desc] of CAB_MICS) {
    if (!preview && !irCatalog.some(r => r[0] === m)) continue;
    mics.append(btn(`<b>${m}</b><small>${desc}</small>`, sel.mic === m, false, () => choose('mic', m), 'opt mic'));
  }

  const posRow = group('Mic position on the speaker', '', 'Mic position');
  const posWrap = posRow.parentElement;
  const speaker = document.createElement('div'); speaker.className = 'speaker-row';
  const x = CAB_POS_X[sel.pos];
  speaker.innerHTML = `<svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label="Speaker with the mic position marked">
    <circle cx="56" cy="56" r="52" fill="var(--panel-2)" stroke="var(--border-2)"></circle>
    <circle cx="56" cy="56" r="40" fill="none" stroke="var(--border)"></circle>
    <circle cx="56" cy="56" r="26" fill="none" stroke="var(--border)"></circle>
    <circle cx="56" cy="56" r="13" fill="#1F1711" stroke="#4D3624"></circle>
    ${x ? `<circle cx="${x}" cy="56" r="6" fill="var(--bg)" stroke="var(--fx-light)" stroke-width="2.5"></circle>` : ''}
  </svg>`;
  posRow.remove(); speaker.append(posRow); posWrap.append(speaker);
  posRow.classList.add('two');
  const allPos = sel.mic === 'NT5' ? ['left', 'right'] : ['cap', 'cone_near', 'cone_far', 'edge'];
  for (const p of allPos) posRow.append(btn(CAB_POS[p], sel.pos === p, !opt.poss.includes(p), () => choose('pos', p)));
  const note = document.createElement('span'); note.className = 'cab-note';
  note.textContent = sel.pos === null ? 'This distance has no position: the mic hears the whole speaker.'
    : sel.mic === 'NT5' ? 'NT5: one of a stereo room pair, left or right mic.'
    : 'Position mostly changes the treble; the bass barely moves.';
  posWrap.append(note);

  const dist = group('Distance', '', 'Mic distance');
  for (const d of (preview ? [sel.dist] : opt.dists)) dist.append(btn(CAB_DIST[d], sel.dist === d, false, () => choose('dist', d)));

  const pres = group('Amp presence during the capture', '', 'Presence');
  for (const p of [1, 2, 3, 4, 5]) pres.append(btn(String(p), sel.pres === p, !opt.pres.includes(p), () => choose('pres', p), 'opt sq'));

  const folder = group('Folder', '', 'Folder');
  for (const [ts, name] of [[false, 'NO-TS'], [true, 'TS']]) folder.append(btn(name, sel.ts === ts, false, () => choose('ts', ts)));
  const tsNote = document.createElement('span'); tsNote.className = 'cab-note';
  tsNote.textContent = "TS = captured with a Tube Screamer in the chain: its tone (mid hump around 700 Hz), not its distortion. Use NO-TS with Xupedal's own overdrive.";
  folder.parentElement.append(tsNote);

  // under the hood
  const c = fx.cab;
  $('cab-hood').innerHTML = preview ? '<div class="muted">Shows once the IR files are in.</div>' : [
    ['file', c.file], ['IR length', c.taps + ' samples'], ['tail', c.ms + ' ms'],
    ['99.9 % energy', 'in ' + c.ms999 + ' ms'], ['work, direct', (c.macs / 1e6).toFixed(1) + ' M mult-adds/s'],
  ].map(([k, v]) => `<div><span>${k}</span><span>${v}</span></div>`).join('');
  $('cab-curve').textContent = preview ? 'shows once the IR files are in' : '── ' + sel.mic + (sel.pos ? ' · ' + CAB_POS[sel.pos] : '') + ' · ' + CAB_DIST[sel.dist] +
    ' · pres ' + sel.pres + (sel.ts ? ' · TS' : '');
}

// static plots of the loaded IR, redrawn every animation frame (cheap)
function drawCabPlots(fx) {
  if (!fx || !fx.cab || fx.cab.missing) return;
  const c = fx.cab, col = getComputedStyle(document.documentElement).getPropertyValue('--fx-light').trim();
  {
    const [ctx, w, h] = fitCanvas($('cab-resp'));
    ctx.clearRect(0, 0, w, h);
    const L = 36, B = 20, T = 6, R = 6, pw = w - L - R, ph = h - T - B;
    const dbMax = 6, dbMin = -42;
    const x = f => L + Math.log(f / 20) / Math.log(1000) * pw;
    const y = d => T + (dbMax - Math.max(dbMin, Math.min(dbMax, d))) / (dbMax - dbMin) * ph;
    ctx.font = '10px "JetBrains Mono", monospace'; ctx.fillStyle = LABEL; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let d = 0; d >= dbMin; d -= 10) {
      ctx.strokeStyle = d === 0 ? C.dim : GRID;
      ctx.beginPath(); ctx.moveTo(L, y(d)); ctx.lineTo(w - R, y(d)); ctx.stroke();
      ctx.fillText((d > 0 ? '+' : '') + d, L - 6, y(d));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.strokeStyle = GRID;
    for (const [f, t] of [[20, '20'], [50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'], [20000, '20k']]) {
      ctx.beginPath(); ctx.moveTo(x(f), T); ctx.lineTo(x(f), T + ph); ctx.stroke();
      ctx.fillText(t, Math.min(Math.max(x(f), L + 8), w - R - 10), T + ph + 5);
    }
    ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath();
    c.resp_f.forEach((f, i) => i ? ctx.lineTo(x(f), y(c.resp_db[i])) : ctx.moveTo(x(f), y(c.resp_db[i])));
    ctx.stroke();
  }
  {
    const [ctx, w, h] = fitCanvas($('cab-ir'));
    ctx.clearRect(0, 0, w, h);
    const mid = h / 2;
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath();
    const dx = w / (c.ir10.length - 1);
    c.ir10.forEach((v, i) => i ? ctx.lineTo(i * dx, mid - v * (mid - 6)) : ctx.moveTo(0, mid - v * (mid - 6)));
    ctx.stroke();
  }
}
