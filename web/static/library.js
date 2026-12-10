// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Library: one card per effect in the engine's library (cpp/src/effects/registry.cpp) (built, can be added to the
// board), plus greyed cards for effects still in the plan (design/Library.dc.html).

// [name, kind, status, you'll learn, origin, real pedal for Xu-models, note]
const C_ENGINE = 'Waits for the C engine: it needs per-sample processing.';
const PLANNED = [
  ['Distortion', 'distortion', 'planned', 'hard clipping, tone filters before and after', 'theory'],
  ['Fuzz', 'fuzz', 'planned', 'extreme clipping, asymmetry, gating', 'theory'],
  ['Flanger', 'modulation', 'planned', 'very short delays with feedback', 'theory', '', C_ENGINE],
  ['Phaser', 'modulation', 'planned', 'all-pass filters and phase', 'theory', '', C_ENGINE],
  ['Tremolo', 'modulation', 'planned', 'amplitude modulation, LFO shapes', 'theory'],
  ['Vibrato', 'modulation', 'planned', 'pitch change through delay', 'theory'],
  ['Rotary', 'modulation', 'planned', 'Doppler shift plus amplitude modulation', 'theory'],
  ['Delay', 'delay', 'planned', 'circular buffers, feedback, tempo sync', 'theory'],
  ['Looper', 'delay', 'planned', 'long buffers, overdub, sync', 'theory'],
  ['Reverb', 'reverb', 'planned', 'comb and all-pass networks', 'theory'],
  ['Wah', 'filter', 'planned', 'resonant band-pass filters', 'theory'],
  ['Envelope filter', 'filter', 'planned', 'envelope followers driving a filter', 'theory'],
  ['EQ', 'filter', 'planned', 'biquads, peaking and shelving bands', 'theory'],
  ['Octave', 'pitch', 'planned', 'rectification, sub-octave dividers', 'theory'],
  ['Whammy', 'pitch', 'planned', 'FFT and granular pitch shifting', 'theory'],
  ['Compressor', 'dynamics', 'planned', 'envelope detection, gain computer', 'theory', '', C_ENGINE],
  ['Noise gate', 'dynamics', 'planned', 'threshold, hysteresis, hold time', 'theory'],
  ['Amp sim', 'amp', 'planned', 'preamp stages, tone stack, power amp sag', 'theory'],
  ['Xu-TS9', 'overdrive', 'capture', 'modelling a real pedal from bench captures', 'xubench', 'Ibanez TS9'],
  ['Xu-Tumnus', 'overdrive', 'capture', 'clean blend plus clipping', 'xubench', 'Wampler Tumnus'],
  ['Xu-RAT', 'distortion', 'capture', 'hard-clipping op-amp circuits', 'xubench', 'ProCo RAT'],
  ['Xu-DS-1X', 'distortion', 'capture', 'black-box neural modelling', 'xubench', 'Boss DS-1X'],
  ['Xu-EtherFuzz', 'fuzz', 'capture', 'modelling extreme clipping and how it gates', 'xubench', 'Squarewave EtherFuzz'],
  ['Xu-Phase 95', 'modulation', 'capture', 'modelling a time-varying effect', 'xubench', 'MXR Phase 95'],
  ['Xu-Anadime Chorus', 'modulation', 'capture', 'comparing your chorus to the real one', 'xubench', 'Anadime Chorus'],
];
// Origin: where a model comes from, a separate idea from its type. Its tag
// has its own colour (2026-12-04): XuBench orange, Capture beige, Theory white.
// [name, long tooltip on card tags, short tooltip on the Origin filter chips]
const ORIGINS = {
  theory: ['Theory', 'Built from textbook formulas', 'Built from textbook formulas'],
  capture: ['Capture', 'A real unit, captured: an impulse response (God\'s Cab) or a neural network (NAM) learned from recordings', 'A real unit, captured'],
  xubench: ['XuBench', 'Modelled from Xupedal\'s measurements on the XuBench', 'From Xupedal\'s measurements'],
  // USER (2026-12-05): a pedal added in the app from an uploaded .nam (userpedals.js), green
  user: ['User', 'Added by you in the app: a neural capture (.nam) uploaded from a device', 'Added by you'],
};
const originTag = o => ORIGINS[o] ? `<span class="origin-tag o-${o}" title="${esc(ORIGINS[o][1])}">${esc(ORIGINS[o][0])}</span>` : '';
let libFilter = 'All', libOrigin = 'All', libQuery = '';

function libCards() {
  const built = S.hello.library.map(e => ({ name: e.name, kind: e.kind, status: 'built', learn: e.learn, desc: e.description,
                                             type: e.type, origin: e.origin || 'theory', source: e.source || '', user: e.user }));
  const names = new Set(built.map(b => b.name.toLowerCase()));
  const planned = PLANNED.filter(d => !names.has(d[0].toLowerCase()))
    .map(d => ({ name: d[0], kind: d[1], status: d[2], learn: d[3], origin: d[4], real: d[5] || '', note: d[6] || '' }));
  return built.concat(planned);
}
// the two filters combine: a card shows when it matches the type AND the origin
const typeMatch = (c, f) => f === 'All' || c.kind === f;
const originMatch = (c, f) => f === 'All' || c.origin === f;

function renderLibrary() {
  const all = libCards();
  showLibFilters();
  // "Look for new files" only while a built-in pedal's files (God's Cab IRs, a capture) are missing
  $('lib-lff').hidden = !(S.hello.missing_files || []).length;

  // row 1, type chips: All, one per type colour (counts within the chosen origin)
  const chips = $('lib-chips');
  chips.innerHTML = '';
  for (const k of ['All', ...Object.keys(TYPES)]) {
    const n = all.filter(c => typeMatch(c, k) && originMatch(c, libOrigin)).length;
    const colour = k === 'All' ? 'var(--text)' : TYPES[k][0];
    const b = document.createElement('button');
    b.className = 'fchip'; b.style.setProperty('--c', colour);
    b.setAttribute('aria-pressed', libFilter === k ? 'true' : 'false');
    b.innerHTML = `<i style="background:${colour}"></i>${k === 'All' ? 'All' : TYPES[k][4]} <small>${n}</small>`;
    b.onclick = () => { libFilter = k; renderLibrary(); };
    chips.append(b);
  }
  // row 2, origin: chips drawn like the origin tags, each in its origin colour; All in grey (counts within the chosen type)
  const og = $('lib-origins');
  og.innerHTML = '';
  for (const k of ['All', ...Object.keys(ORIGINS)]) {
    const n = all.filter(c => originMatch(c, k) && typeMatch(c, libFilter)).length;
    const b = document.createElement('button');
    b.className = k === 'All' ? 'ochip' : `ochip o-${k}`;
    b.title = k === 'All' ? 'Every origin' : ORIGINS[k][2];
    b.setAttribute('aria-pressed', libOrigin === k ? 'true' : 'false');
    b.innerHTML = `${k === 'All' ? 'All' : ORIGINS[k][0]} <small>${n}</small>`;
    b.onclick = () => { libOrigin = k; renderLibrary(); };
    og.append(b);
  }

  const q = libQuery.trim().toLowerCase();
  const cards = all.filter(c => typeMatch(c, libFilter) && originMatch(c, libOrigin)).filter(c => !q ||
    [c.name, c.learn, c.desc || '', c.real || '', typeOf(c.kind)[4], (ORIGINS[c.origin] || [''])[0], c.source || ''].join(' ').toLowerCase().includes(q));
  const grid = $('lib-grid');
  grid.innerHTML = '';
  if (!cards.length) grid.innerHTML = '<div class="empty">No effect matches.</div>';
  for (const c of cards) {
    const [col, light, dark, , fam] = typeOf(c.kind);
    const onBoard = c.type ? S.order.filter(id => S.pedals[id].type === c.type).length : 0;
    const a = document.createElement('article');
    a.className = 'lcard ' + c.status;
    if (c.type) a.dataset.type = c.type;
    a.style.setProperty('--c', col); a.style.setProperty('--cl', light); a.style.setProperty('--cd', dark);
    a.innerHTML = `<span class="strip" aria-hidden="true"></span>
      <div class="lc-top"><span class="fam"><i></i>${esc(fam.toUpperCase())}</span>${originTag(c.origin)}</div>
      <h2>${esc(c.name)}</h2>
      ${c.real ? `<span class="model">XU-MODEL · ${esc(c.real)}</span>` : ''}
      ${c.desc ? `<p class="desc">${esc(c.desc)}</p>` : ''}
      <p class="learn"><span>You'll learn:</span> ${esc(c.learn)}</p>
      ${c.note ? `<p class="note-c">${esc(c.note)}</p>` : ''}
      <div class="lc-origin">${c.source ? `<span class="lc-source">${esc(c.source)}</span>` : ''}</div>
      ${c.user ? `<div class="lc-user"><span>${c.user.settings.length} setting${c.user.settings.length === 1 ? '' : 's'}</span>
        <button class="btn-line small lc-edit" title="Name, type and settings of this pedal; delete it (also: right-click the card)">Edit pedal…</button></div>` : ''}
      ${c.status === 'built' ? `<div class="lc-actions"><button class="add">Add to board</button>
        ${onBoard ? `<span class="onboard">${onBoard} on the board</span>` : ''}</div>` : ''}`;
    if (c.status === 'built') a.querySelector('.add').onclick = () => { pendingAdd = c.name; send({ type: 'add', fx: c.type }); };
    if (c.user) {                                     // USER pedals: Edit… and a right-click menu
      a.querySelector('.lc-edit').onclick = () => editUserPedal(c.type);
      a.oncontextmenu = ev => { ev.preventDefault(); openUserCardMenu(c, ev.clientX, ev.clientY); };
    }
    grid.append(a);
  }
}

// right-click on a USER pedal's card: Edit pedal…, Add to board, Delete pedal…
function openUserCardMenu(c, cx, cy) {
  closePedalMenu();
  const m = document.createElement('div');
  const [col, cl, cd] = typeOf(c.kind);
  m.className = 'ctx-menu panel'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', c.name);
  m.style.setProperty('--c', col); m.style.setProperty('--cl', cl); m.style.setProperty('--cd', cd);
  m.innerHTML = `<div class="eyebrow">${esc(c.name.toUpperCase())}</div>
    <button class="src-item ctx-open" role="menuitem" data-act="edit">Edit pedal…</button>
    <button class="src-item" role="menuitem" data-act="add">Add to board</button>
    <button class="src-item danger" role="menuitem" data-act="del">Delete pedal…</button>`;
  m.querySelector('[data-act=edit]').onclick = () => { closePedalMenu(); editUserPedal(c.type); };
  m.querySelector('[data-act=add]').onclick = () => { closePedalMenu(); pendingAdd = c.name; send({ type: 'add', fx: c.type }); };
  m.querySelector('[data-act=del]').onclick = () => { closePedalMenu(); deleteUserPedal(c.type); };
  document.body.append(m);
  m.style.left = Math.min(cx + 2, window.innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(cy + 2, window.innerHeight - m.offsetHeight - 8) + 'px';
  m.dataset.opened = performance.now();
  m.tabIndex = -1; m.focus();
}

// the Pi answers an "add" with the new board; say where the pedal went
let pendingAdd = null, toastTimer = null;
function onAdded(id) {
  if (view !== 'library' || !pendingAdd) return;
  pendingAdd = null;
  const t = $('toast');
  t.innerHTML = `${esc(pedalLabel(id))} is on the board, not connected yet. <a href="#board">Open the Board</a> to plug it in.`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}

// filters shown or hidden (hidden at first; remembered on the Pi with the Settings); when
// hidden while one is set, the button says so, so the shorter list isn't a surprise
function showLibFilters() {
  // "Filter by type" itself is the toggle: orange triangle right = hidden, down = shown
  const on = SETTINGS.libFilters === true, b = $('lib-ftoggle');
  const active = (libFilter !== 'All') + (libOrigin !== 'All');
  $('lib-chips').hidden = !on;
  $('lib-origin-row').hidden = !on;
  b.setAttribute('aria-expanded', String(on));
  $('lib-fon').textContent = !on && active ? `· ${active} on` : '';
}

window.addEventListener('DOMContentLoaded', () => {
  $('lib-ftoggle').onclick = () => setSetting('libFilters', SETTINGS.libFilters !== true);
  $('lib-search').addEventListener('input', e => { libQuery = e.target.value; renderLibrary(); });
  $('lib-new').onclick = () => newUserPedal('library');
});
