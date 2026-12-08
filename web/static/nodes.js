// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// The Board's two end points, drawn instead of plain circles: the guitar (tap
// it to pick the source) and the output (a speaker cab with headphones; its
// label says where the sound goes). Both share one style: dark shapes, cream
// lines, orange details.

const NODE_W = 116, NODE_H = 78;    // size of both nodes on the board

// A generic electric guitar lying flat (drawn body-right, shown turned half a
// turn: headstock right, knobs on top). Line-drawn like the output's cab:
// dark body, cream outline, orange details.
const GUITAR_SVG = `<svg class="node-art" viewBox="0 0 200 80" width="108" height="43" aria-hidden="true">
  <g stroke="#E7C98C" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" transform="rotate(180 100 40)">
    <!-- headstock, three tuners a side -->
    <path d="M24 34 C18 32 10 30 5 31.5 C2.5 32.5 2.5 47.5 5 48.5 C10 50 18 48 24 46 Z" fill="#1B1E24"/>
    <g fill="#1B1E24" stroke-width="1.2">
      <circle cx="9" cy="27.5" r="2"/><circle cx="15.5" cy="27" r="2"/><circle cx="22" cy="27.5" r="2"/>
      <circle cx="9" cy="52.5" r="2"/><circle cx="15.5" cy="53" r="2"/><circle cx="22" cy="52.5" r="2"/>
    </g>
    <!-- body: a plain double cutaway -->
    <path d="M112 35 C108 28 100 20 104 14 C108 9 118 12 126 16 C134 20 142 12 160 10 C186 8 196 24 196 40
             C196 58 184 72 160 70 C142 68 136 62 128 64 C120 67 112 72 108 66 C104 60 108 50 112 45 Z" fill="#1B1E24"/>
    <!-- neck with frets -->
    <rect x="24" y="35" width="90" height="10" rx="1.5" fill="#1B1E24"/>
    <g stroke="#5A4C3D" stroke-width="1">
      <line x1="34" y1="35.8" x2="34" y2="44.2"/><line x1="43.5" y1="35.8" x2="43.5" y2="44.2"/><line x1="52.5" y1="35.8" x2="52.5" y2="44.2"/>
      <line x1="61" y1="35.8" x2="61" y2="44.2"/><line x1="69" y1="35.8" x2="69" y2="44.2"/><line x1="76.5" y1="35.8" x2="76.5" y2="44.2"/>
      <line x1="83.5" y1="35.8" x2="83.5" y2="44.2"/><line x1="90" y1="35.8" x2="90" y2="44.2"/><line x1="96" y1="35.8" x2="96" y2="44.2"/>
      <line x1="101.5" y1="35.8" x2="101.5" y2="44.2"/><line x1="106.5" y1="35.8" x2="106.5" y2="44.2"/>
    </g>
    <line x1="24" y1="34.5" x2="24" y2="45.5" stroke-width="2"/>
    <!-- two pickups and the bridge -->
    <rect x="131" y="33" width="8" height="14" rx="2" fill="#FF8A3D" stroke="none"/>
    <rect x="151" y="33" width="8" height="14" rx="2" fill="#FF8A3D" stroke="none"/>
    <line x1="172" y1="33.5" x2="172" y2="46.5" stroke-width="2.4"/>
    <!-- strings -->
    <g stroke="#8A97A8" stroke-width="0.5">
      <line x1="24" y1="36.5" x2="172" y2="36.2"/><line x1="24" y1="38" x2="172" y2="37.9"/><line x1="24" y1="39.4" x2="172" y2="39.4"/>
      <line x1="24" y1="40.6" x2="172" y2="40.8"/><line x1="24" y1="42" x2="172" y2="42.3"/><line x1="24" y1="43.5" x2="172" y2="43.8"/>
    </g>
    <!-- volume and tone knobs -->
    <circle cx="176" cy="58" r="3" fill="#1B1E24" stroke="#FF8A3D" stroke-width="1.4"/>
    <circle cx="185" cy="51" r="3" fill="#1B1E24" stroke="#FF8A3D" stroke-width="1.4"/>
  </g>
</svg>`;

// A small 1x12 speaker cab with headphones resting on it.
const OUTPUT_SVG = `<svg class="node-art" viewBox="0 0 200 80" width="108" height="43" aria-hidden="true">
  <g stroke="#0A0B0D" stroke-width="1.2" stroke-linejoin="round">
    <!-- cab: black tolex, cream piping, dark grille cloth with the cone behind it -->
    <rect x="24" y="8" width="84" height="68" rx="6" fill="#1B1E24"/>
    <rect x="30" y="15" width="72" height="54" rx="3" fill="#3A3127" stroke="#E7C98C" stroke-width="1.4"/>
    <g stroke="#4A3F33" stroke-width="0.7">
      <line x1="30" y1="24" x2="102" y2="24"/><line x1="30" y1="33" x2="102" y2="33"/><line x1="30" y1="42" x2="102" y2="42"/>
      <line x1="30" y1="51" x2="102" y2="51"/><line x1="30" y1="60" x2="102" y2="60"/>
    </g>
    <circle cx="66" cy="42" r="20" fill="none" stroke="#5A4C3D" stroke-width="1.2"/>
    <circle cx="66" cy="42" r="6.5" fill="none" stroke="#5A4C3D" stroke-width="1.2"/>
    <rect x="60" y="10.5" width="12" height="3.2" rx="1" fill="#FF8A3D" stroke="none"/>
    <!-- handle -->
    <rect x="54" y="4" width="24" height="4" rx="2" fill="#14161A"/>
    <!-- headphones, standing beside the cab: chrome band, two cups -->
    <path d="M136 50 C136 22 180 22 180 50" fill="none" stroke="#C9D3DF" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M136 50 C136 22 180 22 180 50" fill="none" stroke="#0A0B0D" stroke-width="0.8" stroke-linecap="round"/>
    <rect x="128" y="46" width="14" height="24" rx="6" fill="#14161A"/><rect x="132.5" y="50" width="5" height="16" rx="2.5" fill="#FF8A3D" stroke="none"/>
    <rect x="174" y="46" width="14" height="24" rx="6" fill="#14161A"/><rect x="178.5" y="50" width="5" height="16" rx="2.5" fill="#FF8A3D" stroke="none"/>
  </g>
</svg>`;

// what the guitar node says under the drawing: the source playing now
function sourceLabel() {
  const src = (lastT && lastT.src) || 'guitar';
  if (src === 'guitar') return S.dev && S.dev.device ? 'Guitar · input ' + (S.dev.input + 1) : 'Guitar';
  const s = (riffList || []).find(r => r.id === src);
  const name = s ? s.name.replace(/^Study: /, '').replace(/^riffs\//, '') : src.replace(/^riff:/, '');
  return name.length > 22 ? name.slice(0, 21) + '…' : name;
}
// what the output node says: where you hear it (the interface and/or this browser)
function destLabel() {
  const iface = !!lastT && lastT.audio === 'live' && lastT.dest !== 'browser';
  const br = typeof browserOn !== 'undefined' && browserOn;
  if (iface && br) { const both = devShort() + ' + browser'; return both.length <= 22 ? both : 'Both'; }
  return iface ? devShort() : br ? 'This browser' : 'Muted';
}

// keep the two labels current without redrawing the board (called on each frame)
let nodeLabels = { in: '', out: '' };
function updateNodeLabels() {
  const a = sourceLabel(), b = destLabel();
  if (a !== nodeLabels.in) { const el = document.querySelector('.node.in .node-label'); if (el) el.textContent = a; nodeLabels.in = a; }
  if (b !== nodeLabels.out) { const el = document.querySelector('.node.out .node-label'); if (el) el.textContent = b; nodeLabels.out = b; }
}

// ------------------------------------------------------------ source menu
// Tap the guitar: the same sources as the header's Source picker.
function openSourceMenu() {
  closeSourceMenu();
  const node = document.querySelector('.node.in');
  if (!node) return;
  const m = document.createElement('div');
  m.className = 'src-menu panel';
  m.setAttribute('role', 'listbox');
  m.setAttribute('aria-label', 'Source');
  const cur = (lastT && lastT.src) || 'guitar';
  m.innerHTML = '<div class="eyebrow">SOURCE</div>';
  for (const s of riffList || []) {
    const b = document.createElement('button');
    b.className = 'src-item' + (s.id === cur ? ' cur' : '');
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(s.id === cur));
    b.disabled = !!s.why;
    b.textContent = s.name.replace(/^Study: /, '') + (s.why ? ' (' + s.why + ')' : '');
    b.onclick = () => { send({ type: 'source', id: s.id }); closeSourceMenu(); };
    m.append(b);
  }
  // under the guitar, inside the board's coordinates
  m.style.left = node.style.left;
  m.style.top = (parseFloat(node.style.top) + NODE_H + 8) + 'px';
  $('board').append(m);
  send({ type: 'sources' });                         // rescan riffs/ (as opening the picker does)
  const first = m.querySelector('.src-item.cur') || m.querySelector('.src-item');
  if (first) first.focus();
}
function closeSourceMenu() { document.querySelectorAll('.src-menu').forEach(e => e.remove()); }

// ------------------------------------------------------------ sound-to menu
// Tap the output: the same two controls as the header: the interface's
// output on/off, and This browser's mute + volume (listen.js). The menu stays
// open while you use them; a tap outside closes it.
function openDestMenu() {
  closeSourceMenu();
  const node = document.querySelector('.node.out');
  if (!node) return;
  const live = !!lastT && lastT.audio === 'live';
  const m = document.createElement('div');
  m.className = 'src-menu dest-menu panel';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-label', 'Where you hear it');
  const on = live && lastT.dest !== 'browser';
  m.innerHTML = `<div class="eyebrow">WHERE YOU HEAR IT</div>
    <button class="src-item dm-iface${on ? ' cur' : ''}" aria-pressed="${on}" ${live ? '' : 'disabled'}>
      <span class="src-name"><i class="tp-dot" aria-hidden="true"></i>${live ? esc(devShort()) : 'Audio interface'}</span>
      <span class="src-sub">${!live ? 'no audio interface' : on ? 'on: headphones / amp out' : 'off'}</span></button>
    <div class="dm-browser"><span class="src-name">This browser</span>
      <div class="bv-row">${$('spk-pop').querySelector('.bv-row').innerHTML}</div></div>`;
  const ib = m.querySelector('.dm-iface');
  ib.onclick = () => {
    const now = ib.getAttribute('aria-pressed') !== 'true';
    send({ type: 'iface', on: now });
    ib.setAttribute('aria-pressed', String(now)); ib.classList.toggle('cur', now);
    ib.querySelector('.src-sub').textContent = now ? 'on: headphones / amp out' : 'off';
  };
  // under the output node (above it if the board ends first), its right edge
  // lined up with the node's
  const board = $('board'), top = parseFloat(node.style.top);
  board.append(m);
  syncBrowserUI();                                   // the copied controls show the current state
  m.style.left = Math.max(0, parseFloat(node.style.left) + NODE_W - m.offsetWidth) + 'px';
  const below = top + NODE_H + 8, above = top - 8 - m.offsetHeight;
  m.style.top = (below + m.offsetHeight > board.offsetHeight && above >= 0 ? above : below) + 'px';
  const first = m.querySelector('.src-item.cur:not(:disabled)') || m.querySelector('.src-item:not(:disabled)');
  if (first) first.focus();
}

window.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.src-menu, .node.in, .node.out')) closeSourceMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSourceMenu(); });
});
