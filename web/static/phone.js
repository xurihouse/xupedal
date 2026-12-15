// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Phone layout (design canvas "Xupedal – Phone view mockups", prompt doc
// "Xupedal – Prompt: phone view"). Only when <html class="phone"> is set (the
// head script in index.html: a narrow window, or a short one with touch, or
// the choice in More > Layout on this device). Without that class this file
// only watches for the layout to switch: the laptop layout is untouched.
// It builds its own header, bottom tab bar, More page and Board list, sends
// the same messages as the laptop page and reads the same state (S, lastT).
// app.js / presets.js call phoneRender() when the state changes.

const PH = (() => {
  const KEY = 'xupedal.layout';
  const choice = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } };
  const autoPhone = () => innerWidth < 700 || (innerHeight < 500 && matchMedia('(pointer: coarse)').matches);
  const want = () => choice() === 'phone' || (choice() !== 'desktop' && autoPhone());
  return { KEY, choice, autoPhone, want, on: document.documentElement.classList.contains('phone') };
})();

// iPhone Home Screen app still installed with the see-through status bar (the
// page runs under it: a top inset): the full-height workaround (phone.css,
// ph-sa). iOS reports the inset only after the first layout, so look again on
// load and on every resize. Installs with the default status bar have no inset.
if (navigator.standalone === true) {
  const saCheck = () => {
    const t = document.createElement('div');
    t.style.cssText = 'position:absolute;visibility:hidden;height:env(safe-area-inset-top)';
    document.body.append(t);
    const under = t.getBoundingClientRect().height > 20;
    t.remove();
    if (under && innerHeight > innerWidth) document.documentElement.classList.add('ph-sa');
  };
  saCheck();
  window.addEventListener('load', () => { saCheck(); setTimeout(saCheck, 300); });
  window.addEventListener('resize', saCheck);
}

// switching layouts reloads the page, so the two never share half-built state
(() => {
  let t = null;
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(() => { if (PH.want() !== PH.on) location.reload(); }, 300);
  });
})();
function setLayoutChoice(c) {
  try { localStorage.setItem(PH.KEY, c); } catch (e) { /* private window */ }
  if (PH.want() !== PH.on) location.reload();
}

// Desktop forced on a small screen: a small way back (nothing else changes)
if (!PH.on && PH.choice() === 'desktop' && PH.autoPhone()) {
  window.addEventListener('DOMContentLoaded', () => {
    const b = document.createElement('button');
    b.textContent = 'Phone layout';
    b.style.cssText = 'position:fixed;z-index:80;left:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));min-height:44px;' +
      'padding:0 16px;border-radius:22px;border:1px solid #FF8A3D;background:#07090D;color:#FF8A3D;font:600 14px "Space Grotesk",sans-serif';
    b.onclick = () => setLayoutChoice('auto');
    document.body.append(b);
  });
}

// the Home Screen app starts at /stage; the phone opens on the Board
if (PH.on && location.pathname === '/stage' && !location.hash) history.replaceState(null, '', '/#board');

// ------------------------------------------------------------------ icons
const PH_I = {
  tuner: '<path d="M4 16a8 8 0 0 1 16 0"/><path d="M12 16l4-5"/>',
  stage: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  presets: '<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M6.5 6h11M9 3h6"/>',
  board: '<rect x="2" y="2.5" width="6" height="6" rx="1.5"/><rect x="16" y="9" width="6" height="6" rx="1.5"/><rect x="2" y="15.5" width="6" height="6" rx="1.5"/><path d="M8 5.5c5 0 3 6.5 8 6.5"/><path d="M16 12c-5 0-3 6.5-8 6.5"/>',
  library: '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="7" r="1.6"/><circle cx="12" cy="16.5" r="2.6"/>',
  more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  unplug: '<path d="M7 7l10 10M9 4v4M15 4v4M6 8h12v3a6 6 0 0 1-3 5"/><path d="M12 17v4"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  theme: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>',
  engine: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  controls: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h2M11 10h2M15 10h2M7 14h10"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  note: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  source: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  riffs: '<path d="M8 5v14l11-7z"/>',
  iface: '<rect x="3" y="7" width="18" height="10" rx="2"/><circle cx="8" cy="12" r="2"/>',
  phone: '<path d="M11 5L6 9H2v6h4l5 4zM16 9a4 4 0 0 1 0 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  open: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>',
  knob: '<circle cx="12" cy="13" r="7"/><path d="M12 13l3-4"/><path d="M5 5l1.5 1.5M19 5l-1.5 1.5M12 3v1.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  paste: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  saveas: '<path d="M14 20H5V4h11l3 3v6"/><path d="M8 4v5h7V4M18 15v6M15 18h6"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  new: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>',
  revert: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  branch: '<path d="M6 3v18M6 9c6 0 12 1 12 6v6"/>',
  unlocked: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  locked: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  board2: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h4M7 13h10"/>',
  icon: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  offstage: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><path d="M14 14l6 6M20 14l-6 6"/>',
};
const phIco = (n, size = 20, cls = '') =>
  `<svg class="ph-ico ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PH_I[n]}</svg>`;

// ------------------------------------------------------------- the frame
let phTab = 'board';                 // highlighted tab
let phMore = false;                  // the More page is open (#more)
function phBuild() {
  const head = document.createElement('div');
  head.id = 'ph-head';
  head.innerHTML = `<span class="ph-logo">XUPEDAL</span><span class="ph-sp"></span>
    <span class="ph-stat"><button class="ph-hcpu" id="ph-hcpu" hidden aria-label="Estimated CPU load">cpu <span>…</span></button><span class="ph-live" id="ph-live"><i></i><span>connecting</span></span></span>
    <button class="ph-hbtn ph-lock" id="ph-lock" hidden aria-label="Lock Stage">${phIco('unlocked')}</button>
    <button class="ph-hbtn" id="ph-tuner" aria-label="Tuner" title="Tuner (mutes the output while open)">${phIco('tuner')}</button>`;
  const warn = document.createElement('div');
  warn.id = 'ph-warn'; warn.setAttribute('role', 'status'); warn.hidden = true;
  const tabs = document.createElement('nav');
  tabs.id = 'ph-tabs'; tabs.setAttribute('aria-label', 'Views');
  const tab = (k, label) => `<a href="#${k}" data-tab="${k}">${phIco(k, 24)}<span>${label}</span></a>`;
  tabs.innerHTML = tab('stage', 'Stage') + tab('presets', 'Presets') +
    `<a href="#board" data-tab="board" class="ph-tab-board"><span class="ph-boardbtn">${phIco('board', 27)}</span><span>Board</span></a>` +
    tab('library', 'Library') + tab('more', 'More');
  const more = document.createElement('section');
  more.id = 'ph-more'; more.className = 'ph-page'; more.hidden = true; more.setAttribute('aria-label', 'More');
  const sheet = document.createElement('div');
  sheet.id = 'ph-sheet'; sheet.hidden = true;
  const board = document.createElement('div');
  board.id = 'ph-board'; board.className = 'ph-page';
  board.innerHTML = `<div class="ph-preset" id="ph-preset"></div>
    <div class="ph-list" id="ph-list" aria-label="Pedals in signal order"></div>`;
  const app = document.querySelector('.app');
  app.before(head, warn);
  app.after(tabs, sheet);
  app.append(more);
  $('view-board').prepend(board);
  const st = document.createElement('div');
  st.id = 'ph-stage'; st.className = 'ph-page';
  st.innerHTML = `<div class="ph-st-preset" id="ph-st-preset">
      <button class="ph-st-arrow" id="ph-st-prev" aria-label="Previous preset">‹</button>
      <div class="ph-st-pname"><div class="ph-eye" id="ph-st-num"></div><div class="ph-st-name" id="ph-st-name"></div></div>
      <button class="ph-st-arrow" id="ph-st-next" aria-label="Next preset">›</button></div>
    <div class="ph-st-mode" id="ph-st-mode" role="group" aria-label="Stage mode">
      <button data-mode="pedals">Pedals</button><button data-mode="presets">Presets</button></div>
    <div class="ph-st-tiles" id="ph-st-tiles"></div>`;
  $('view-stage').prepend(st);
  document.body.append($('st-tuner'));                 // the tuner: full screen from any tab
  document.body.append($('setpanel'));                 // out of the (hidden) laptop header

  $('ph-tuner').onclick = () => openTuner(true);
  phStageEvents();
  if (window.ResizeObserver) new ResizeObserver(() => phFitStage()).observe($('ph-st-tiles'));
  phPedalBuild();
  phPresetsBuild();
  phLibraryBuild();
  phMiniBuild();
  const showT = showTransport;                         // every frame: the riff player and the Riffs page follow
  showTransport = m => { showT(m); phTransport(m); phRiffsRender(); };
  const dc = devicesChanged, ga = gotAbout;
  devicesChanged = () => { dc(); if (phSetKind === 'devices') { if (devState() !== devKey) phSetRender(); else devMeter(); } };
  gotAbout = m => { ga(m); if (phSetKind === 'about') phSetRender(); };
  editUserPedal = phEditPedal;
  leaveBoard = phLeaveBoard;                            // unsaved changes: a bottom sheet                          // Edit pedal: the phone page (artboard 33)
  tabs.addEventListener('click', e => {
    const a = e.target.closest('a[data-tab]');
    if (a && a.dataset.tab === 'more' && phMore) { e.preventDefault(); phCloseMore(); }
  });
  window.addEventListener('hashchange', phRoute);
  phBoardEvents();
  setInterval(phStatus, 250);
  // a rotation: iOS reports sizes in steps, so measure again once it has settled
  const fitAll = () => { if (scrollY || scrollX) scrollTo(0, 0); phFit(); phStageLand(); phFitStage(); };
  window.addEventListener('resize', () => { fitAll(); setTimeout(fitAll, 300); setTimeout(fitAll, 900); });
  if (window.visualViewport) visualViewport.addEventListener('resize', fitAll);
  window.addEventListener('scroll', () => { if (scrollY || scrollX) scrollTo(0, 0); });   // the page never scrolls (see phone.css)
}
function phRoute(e) {
  if (e && e.oldURL && location.hash === '#more') {
    const from = e.oldURL.split('#')[1] || 'board';
    if (from !== 'more') phBeforeMore = from;
  }
  if (e && e.oldURL && location.hash.startsWith('#pedal')) {
    const from = (e.oldURL.split('#')[1] || 'board').split('/')[0];
    if (from === 'stage' || from === 'board') phPvFrom = from;
  }
  phLayerClose = null;                                 // a tab tap: no history step back
  if ($('ph-edit') && !$('ph-edit').hidden) phEditClose();
  if (phSetKind && location.hash !== '#more') phSetClose();
  if (phRiffsOpenNow() && !(lastT && lastT.rec && lastT.rec.on)) phRiffsClose();
  phMore = location.hash === '#more';
  $('ph-more').hidden = !phMore;
  document.documentElement.classList.toggle('ph-more-on', phMore);
  if (phMore) renderMore();
  phCloseSheet();
  phRender();
  phLockShow();
}
function phTabs() {
  phTab = phMore ? 'more' : view === 'pedal' ? 'board' : ['stage', 'presets', 'library', 'board'].includes(view) ? view : '';
  for (const a of document.querySelectorAll('#ph-tabs a')) {
    if (a.dataset.tab === phTab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    if (a.dataset.tab === 'more') a.classList.toggle('has-dot', updateNewer());   // a new version (settings.js)
  }
}
let phBeforeMore = 'board';
function phCloseMore() { location.hash = phBeforeMore || 'board'; }

// header, warning strip and the More page's numbers: from the last frame
function phStatus() {
  const m = S.frame, up = ws && ws.readyState === 1;
  const audio = up && m ? m.audio : null;
  const live = audio === 'live';
  const TXT = { live: 'live', none: 'no interface', stopped: 'engine stopped', starting: 'starting' };
  const lv = $('ph-live');
  lv.classList.toggle('on', live);
  lv.classList.toggle('warn', !live);
  const txt = !up ? 'offline' : TXT[audio] || audio || 'connecting';
  if (lv.lastChild.textContent !== txt) lv.lastChild.textContent = txt;
  phCpu();
  // the strip under the header, only while true
  let w = '', cls = 'red';
  if (!up) w = 'CONNECTION LOST · RECONNECTING';
  else if (audio === 'none') w = 'NO AUDIO INTERFACE · LOOKING EVERY 3 S';
  else if (m && m.tuner && m.tuner.on) { w = 'TUNER ON · MUTED'; cls = 'amber'; }
  const st = $('ph-warn');
  if (st.textContent !== w) st.textContent = w;
  st.hidden = !w; st.className = cls;
  if (phMore) moreStatus();
  phInOutLabels();
}

// ------------------------------------------------------------ the sheet
// Hold menus and short choices: a bottom sheet with 52 px rows and Cancel.
// items: [{label, ico, act, danger, disabled, cur}] or a DOM node as body
let phSheetClose = null;
function phOpenSheet({ title = '', eyebrow = '', colour = '', items = [], body = null, onClose = null }) {
  phCloseSheet();
  const s = $('ph-sheet');
  s.innerHTML = `<div class="ph-scrim"></div><div class="ph-sheet-box">
    <div class="ph-sheet-card" role="menu" aria-label="${esc(title)}">
      ${title ? `<div class="ph-sheet-head">${colour ? `<i style="background:${colour}"></i>` : ''}<div>
        ${eyebrow ? `<div class="ph-sheet-eye" style="${colour ? 'color:' + colour : ''}">${esc(eyebrow)}</div>` : ''}
        <div class="ph-sheet-title">${esc(title)}</div></div></div>` : ''}
      <div class="ph-sheet-body"></div></div>
    <button class="ph-sheet-cancel">Cancel</button></div>`;
  const b = s.querySelector('.ph-sheet-body');
  for (const it of items) {
    const r = document.createElement('button');
    r.className = 'ph-sheet-row' + (it.danger ? ' danger' : '') + (it.cur ? ' cur' : '');
    r.setAttribute('role', 'menuitem');
    r.disabled = !!it.disabled;
    r.innerHTML = (it.ico ? phIco(it.ico) : '') + `<span>${esc(it.label)}</span>` + (it.sub ? `<span class="ph-sheet-sub">${esc(it.sub)}</span>` : '');
    r.onclick = () => { phCloseSheet(); it.act(); };
    b.append(r);
  }
  if (body) b.append(body);
  // the tap that opened the sheet ends with a click right where the scrim now is: not a close
  const opened = performance.now();
  s.querySelector('.ph-scrim').onclick = () => { if (performance.now() - opened > 350) phCloseSheet(); };
  s.querySelector('.ph-sheet-cancel').onclick = phCloseSheet;
  s.hidden = false;
  phSheetClose = onClose;
}
function phCloseSheet() {
  const s = $('ph-sheet');
  if (!s || s.hidden) return;
  s.hidden = true; s.innerHTML = '';
  if (phSheetClose) { const f = phSheetClose; phSheetClose = null; f(); }
}

// short vibration where the phone allows it (not on iPhone Safari)
const phBuzz = () => { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* no */ } };

// ------------------------------------------------------------ the Board
// The chain in signal order (S.path: Guitar -> ... -> Output). Pedals on the
// board but not in the chain (unplugged on a bigger screen) follow, dimmed.
function phChain() {
  const chain = S.path.filter(id => S.pedals[id]);
  const loose = S.order.filter(id => !chain.includes(id));
  return { chain, loose };
}
function phPresetCard() {
  const cur = presetById(S.preset.id);
  const edited = !cur || S.preset.edited;
  const num = cur ? 'PRESET ' + two(cur.n) : S.presets.length ? 'NOT A PRESET' : 'NO PRESETS YET';
  const list = S.presets, i = cur ? list.indexOf(cur) : -1;
  $('ph-preset').innerHTML = `<button class="ph-parrow" id="ph-pprev" aria-label="Previous preset" ${!list.length || i === 0 ? 'disabled' : ''}>‹</button>
    <span class="ph-picon">${cur && cur.icon ? iconSVG(cur.icon, 24, '', cur.icon_color) : ''}</span>
    <div class="ph-pname"><div class="ph-eye">${num}${cur && S.preset.edited ? '<span class="ph-edited">edited</span>' : ''}</div>
      <div class="ph-ptitle"><span>${esc(cur ? cur.name : 'Unsaved board')}</span></div></div>
    <button class="ph-parrow" id="ph-pnext" aria-label="Next preset" ${!list.length || i === list.length - 1 ? 'disabled' : ''}>›</button>
    <button class="ph-save" id="ph-save" ${edited ? '' : 'disabled'}>Save</button>`;
  $('ph-save').onclick = savePreset;
  $('ph-preset').querySelector('.ph-pname').onclick = phPresetSheet;
  $('ph-pprev').onclick = () => stepPreset(-1);     // all presets in order, as on the laptop Board
  $('ph-pnext').onclick = () => stepPreset(1);
}
function phRowHTML(id, loose) {
  const p = S.pedals[id];
  const [c, cl, cd, tl] = typeOf(p.kind);
  const on = !p.bypass && !p.missing;
  // files missing (pedal.js renderMissing): a red line instead of the switch; a tap opens the pedal view
  return `<div class="ph-row${on ? ' on' : ''}${p.missing ? ' missing' : ''}${loose ? ' loose' : ' linked'}" data-id="${id}" style="--c:${c};--cl:${cl};--cd:${cd}">
    <i class="ph-strip"></i>
    <div class="ph-rtext"><span class="ph-rtype">${esc(tl)}</span><span class="ph-rname">${esc(pedalLabel(id))}</span>
      <span class="ph-rsum">${esc(pedalSummary(p))}</span></div>
    ${p.missing ? `<span class="ph-miss">${missingLabel(p)}</span>`
      : `<button class="ph-sw" role="switch" aria-checked="${on}" aria-label="${esc(pedalLabel(id))} ${on ? 'on' : 'off'}"><i></i></button>`}
    <span class="ph-chev">${phIco('chev', 18)}</span></div>`;
}
// the CPU meter: "cpu x%" in the header, green/amber/red by zone (cpumeter.js;
// Raspberry Pi only, More > CPU meter; 2026-12-08: it took the dropouts'
// place, which are in More), and the Pi's "too heavy" answer when a pedal can't be plugged
// in: a red line over the IN row for 8 s (a tap on the bar shows the meter's
// explanation there, not red)
let phCpuRefusal = null;
if (window.transportNote) {
  const laptopNote = transportNote;
  transportNote = text => {
    laptopNote(text);
    if (!PH.on || !String(text).startsWith('Too heavy for the Pi')) return;
    phBoardNote(text, true);
  };
}
function phBoardNote(text, warn) {
  clearTimeout(phCpuRefusal && phCpuRefusal.timer);
  phCpuRefusal = { text, warn, preset: S.preset && S.preset.id, timer: setTimeout(() => { phCpuRefusal = null; if (view === 'board' && !phMore) renderPhoneBoard(); }, 8000) };
  if (view === 'board' && !phMore) renderPhoneBoard();
}
let phCpuKey = '';
function phCpu() {
  const el = $('ph-hcpu');
  if (!el) return;
  const on = cpuMeterOn(), c = S.cpu, est = c && c.est != null ? c.est : null;
  const key = JSON.stringify([on, est, cpuZoneOf(c)]);
  if (key === phCpuKey) return;
  phCpuKey = key;
  el.hidden = !on;
  if (!on) return;
  el.lastChild.textContent = est != null ? `${est.toFixed(0)}%` : '…';
  el.dataset.zone = cpuZoneOf(c) || '';
  el.onclick = () => { if (view !== 'board' || phMore) location.hash = 'board'; phBoardNote(cpuTip(S.cpu), false); };
}
function renderPhoneBoard() {
  phPresetCard();
  phCpu();
  const { chain, loose } = phChain();
  if (phCpuRefusal && phCpuRefusal.preset !== (S.preset && S.preset.id)) { clearTimeout(phCpuRefusal.timer); phCpuRefusal = null; }   // another preset: old news
  let h = phCpuRefusal ? `<div class="ph-note${phCpuRefusal.warn ? ' warn' : ''} ph-cpu-refused" role="${phCpuRefusal.warn ? 'alert' : 'status'}">${esc(phCpuRefusal.text)}</div>` : '';
  h += phIsRiff() ? phRpPlayerHTML()
    : `<div class="ph-io" data-io="in"><span class="ph-io-k">IN</span><span class="ph-io-v" id="ph-in"></span>${phIco('down', 16)}</div>`;
  for (const id of chain) h += phRowHTML(id, false);
  h += `<div class="ph-io linked${S.complete ? '' : ' broken'}" data-io="out"><span class="ph-io-k">OUT</span><span class="ph-io-v" id="ph-out"></span>${phIco('down', 16)}</div>`;
  h += '<a class="ph-add" href="#library">+ Add pedal</a>';   // after the output
  if (!S.complete) h += '<div class="ph-note warn">No complete cable path from Guitar to Output: the output is silent.</div>';
  if (loose.length) {
    h += `<div class="ph-eye ph-loose-head">NOT PLUGGED IN</div>`;
    for (const id of loose) h += phRowHTML(id, true);
  }
  h += '<div class="ph-list-end"></div>';
  $('ph-list').innerHTML = h;
  phInOutLabels(true);
  phFit();
}
function phInOutLabels(force) {
  const a = $('ph-in'), b = $('ph-out');           // (no #ph-in while a riff plays: the IN row is the player)
  const src = sourceLabel(), dst = destLabel();
  if (a && (force || a.textContent !== src)) a.textContent = src;
  if (b && (force || b.textContent !== dst)) b.textContent = dst;
}
// rows fill the space: few pedals = big rows (up to 104 px), many = one
// 44 px line each; past that the list scrolls
function phFit() {
  const list = $('ph-list');
  if (!list || !PH.on || list.offsetParent === null) return;
  const rows = list.querySelectorAll('.ph-row');          // plugged and unplugged: all of them should fit
  const n = rows.length || 1;
  // the room under the preset card (the list is only as tall as its rows)
  const page = $('ph-board');
  // measured on the view around the page: the page itself grows when squeezed
  const room = $('view-board').clientHeight - 4 - $('ph-preset').offsetHeight - 12 - 26;
  const head = list.querySelector('.ph-loose-head');
  const inRow = list.querySelector('[data-io=in]');
  const avail = room - 44 * 3 - 2 - (head ? head.offsetHeight + 16 : 0) - (inRow ? Math.max(0, inRow.offsetHeight - 44) : 0);   // IN, + Add pedal, OUT (and NOT PLUGGED IN)
  // too short for every row at its smallest (a phone held sideways): the whole page scrolls instead
  page.classList.toggle('squeezed', avail < n * 44 + (n + 1) * 6);
  let gap = 10, h = (avail - (n + 1) * gap) / n;
  if (h < 60) { gap = 6; h = (avail - (n + 1) * gap) / n; }
  h = Math.max(44, Math.min(104, Math.floor(h)));
  const size = h >= 68 ? 'l' : h >= 54 ? 'm' : 's';
  list.style.setProperty('--rh', h + 'px');
  list.style.setProperty('--gap', gap + 'px');
  const t = (h - 44) / 60;                               // 0 at 44 px .. 1 at 104 px
  list.style.setProperty('--name', (15 + t * 9).toFixed(1) + 'px');
  list.style.setProperty('--sum', (11 + t * 2).toFixed(1) + 'px');
  list.style.setProperty('--type', (9.5 + t * 1.5).toFixed(1) + 'px');
  list.style.setProperty('--sw', (0.78 + t * 0.4).toFixed(2));
  list.dataset.size = size;
}

let phAddPending = null;             // a pedal the phone added: plug it in at the end of the chain
function phPlugNew() {
  if (!phAddPending) return;
  const fresh = S.order.filter(id => !phAddPending.before.includes(id));
  if (!fresh.length) return;
  const id = fresh[0];
  phAddPending = null;
  const { chain } = phChain();
  send({ type: 'chain', ids: [...chain, id] });      // all cables at once: the Pi may refuse it whole (CPU limit)
}
function phExpectNew() { phAddPending = { before: S.order.slice() }; }

// the order changed by a drag (or plug in / unplug): the cables in the new order,
// in one message, so a refusal (too heavy for the Pi) leaves the old chain whole
function phSetChain(ids) {
  send({ type: 'chain', ids });
}

// hold menus: the same items as the laptop's right-click menus
function phPedalMenu(id) {
  const p = S.pedals[id];
  if (!p) return;
  const [c, , , tl] = typeOf(p.kind);
  const clip = pedalClip(), canPaste = !!clip && clip.type === p.type;
  phOpenSheet({
    eyebrow: tl, title: pedalLabel(id), colour: c, items: [
      { label: 'Open pedal view', ico: 'open', act: () => openPedal(id) },
      { label: p.bypass ? 'Engage' : 'Bypass', ico: 'power', act: () => setBypass(id, !p.bypass) },
      ...(p.nam && p.nam.has_lite ? [{ label: p.nam.lite_on ? 'Run Full' : 'Run Lite (saves CPU)', ico: 'engine',
        act: () => send({ type: 'nam_lite', id, on: !p.nam.lite_on }) }] : []),
      S.path.includes(id)
        ? { label: 'Unplug', ico: 'unplug', act: () => phSetChain(phChain().chain.filter(x => x !== id)) }
        : { label: 'Plug in at the end', ico: 'plug', act: () => phSetChain([...phChain().chain, id]) },
      { label: 'Copy pedal', ico: 'copy', act: () => copyPedal(id) },
      { label: canPaste ? `Paste settings of ${clip.label}` : 'Paste settings', ico: 'paste', disabled: !canPaste, act: () => pastePedal(id) },
      { label: 'Remove from board', ico: 'trash', danger: true, act: () => send({ type: 'remove', id }) },
    ] });
}
function phBoardMenu() {
  const cur = presetById(S.preset.id), clip = pedalClip();
  phOpenSheet({
    eyebrow: cur ? 'PRESET ' + two(cur.n) : 'BOARD', title: cur ? cur.name : 'Unsaved board', items: [
      { label: 'Add effect…', ico: 'add', act: () => { location.hash = 'library'; } },
      ...(clip ? [{ label: `Paste ${clip.label}`, ico: 'paste', act: () => { phExpectNew(); pastePedalOnBoard(null); } }] : []),
      { label: 'Save', ico: 'save', disabled: !!cur && !S.preset.edited, act: savePreset },
      { label: 'Save as…', ico: 'saveas', act: saveAs },
      { label: 'New preset…', ico: 'new', act: newPreset },
      ...(cur ? [{ label: 'Rename…', ico: 'rename', act: () => renamePreset(cur.id) }] : []),
      ...(cur && S.preset.edited ? [{ label: 'Revert', ico: 'revert', danger: true, act: revertPreset }] : []),
    ] });
}
// tap the preset's name on the Board: every preset, the one on the board marked
function phPresetSheet() {
  if (!S.presets.length) return;
  const body = document.createElement('div');
  body.innerHTML = S.presets.map(p => `<button class="ph-sheet-row ph-prow${p.id === S.preset.id ? ' cur' : ''}" data-id="${esc(p.id)}">
      <span class="ph-prow-ic">${iconSVG(p.icon, 20, '', p.icon_color)}</span><span class="ph-prow-n">${two(p.n)}</span>
      <span>${esc(p.name)}</span>${p.stage ? '<span class="ph-sheet-sub">on stage</span>' : ''}</button>`).join('');
  for (const b of body.querySelectorAll('.ph-prow')) b.onclick = () => {
    phCloseSheet();
    if (b.dataset.id !== S.preset.id) loadPreset(b.dataset.id);     // asks about unsaved changes, as on the laptop
  };
  phOpenSheet({ eyebrow: 'PRESETS', title: 'Load on the board', body });
  const cur = body.querySelector('.cur');
  if (cur) cur.scrollIntoView({ block: 'center' });
}
function phSourceSheet() {
  send({ type: 'sources' });
  const cur = (lastT && lastT.src) || 'guitar';
  phOpenSheet({
    eyebrow: 'SOURCE', title: 'What plays into the board',
    items: (riffList || []).map(s => ({
      label: phRiffName(s.name), sub: s.why || (s.id === cur ? 'playing' : ''), cur: s.id === cur, disabled: !!s.why,
      act: () => send({ type: 'source', id: s.id }) })) });
}
// riff names on the phone: no riffs/ or .wav, underscores as spaces
const phRiffName = n => n.replace(/^Study: /, '').replace(/^riffs\//, '').replace(/\.wav$/i, '').replace(/_/g, ' ');
function phOutSheet() {
  const live = !!lastT && lastT.audio === 'live';
  const on = live && lastT.dest !== 'browser';
  const body = document.createElement('div');
  body.className = 'ph-out-body';
  body.innerHTML = `<button class="ph-sheet-row ph-iface" ${live ? '' : 'disabled'}>${phIco('iface')}<span>${live ? esc(devShort()) : 'No audio interface'}</span>
      <span class="ph-sw2${on ? ' on' : ''}" role="switch" aria-checked="${on}"><i></i></span></button>
    <div class="ph-vol"><div class="ph-vol-head">${phIco('phone')}<span>This phone</span><span class="bv-txt"></span></div>
      <div class="bv-row">${$('spk-pop').querySelector('.bv-row').innerHTML}</div>
      <p class="ph-hint">About 0.3 s behind: for listening to riffs and presets, not for playing live.</p></div>`;
  phOpenSheet({ eyebrow: 'OUT', title: 'Where you hear it', body });
  const ib = body.querySelector('.ph-iface');
  ib.onclick = () => {
    const now = ib.querySelector('.ph-sw2').getAttribute('aria-checked') !== 'true';
    send({ type: 'iface', on: now });
    ib.querySelector('.ph-sw2').setAttribute('aria-checked', String(now));
    ib.querySelector('.ph-sw2').classList.toggle('on', now);
  };
  syncBrowserUI();
}

// tap, hold (500 ms, under 8 px) = the menu; keep holding and move over
// 10 px = the menu closes and the pedal follows the finger
const PH_HOLD_MS = 500, PH_SLOP = 8, PH_DRAG = 10;
let phPress = null, phDrag = null;
function phBoardEvents() {
  const list = $('ph-list');
  list.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const row = e.target.closest('.ph-row, .ph-io');
    phPress = { x: e.clientX, y: e.clientY, row, held: false, id: e.pointerId, t: null, target: e.target };
    try { list.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    phPress.t = setTimeout(() => {
      if (!phPress) return;
      phPress.held = true; phBuzz();
      if (row && row.classList.contains('ph-row')) {
        row.classList.add('lifted');
        phPedalMenu(row.dataset.id);
        phSheetClose = () => row.classList.remove('lifted');
      } else phBoardMenu();
    }, PH_HOLD_MS);
  });
  list.addEventListener('pointermove', e => {
    if (phDrag) { phDragMove(e); return; }
    if (!phPress || e.pointerId !== phPress.id) return;
    const d = Math.hypot(e.clientX - phPress.x, e.clientY - phPress.y);
    if (!phPress.held && d > PH_SLOP) { clearTimeout(phPress.t); phPress = null; return; }   // a scroll
    if (phPress.held && d > PH_DRAG && phPress.row && phPress.row.classList.contains('ph-row')) {
      phSheetClose = null; phCloseSheet();
      phDragStart(phPress.row, e);
    }
  });
  const up = e => {
    if (phDrag) { phDragEnd(e.type === 'pointercancel'); phPress = null; return; }
    if (!phPress) return;
    clearTimeout(phPress.t);
    const p = phPress; phPress = null;
    if (p.held || e.type === 'pointercancel') return;   // the menu stays open
    // a tap
    const sw = p.target.closest('.ph-sw');
    if (sw) { const id = sw.closest('.ph-row').dataset.id; setBypass(id, !S.pedals[id].bypass); return; }
    if (p.row && p.row.dataset.io === 'in') phSourceSheet();
    else if (p.row && p.row.dataset.io === 'out') phOutSheet();
    else if (p.row && p.row.dataset.id) openPedal(p.row.dataset.id);
  };
  list.addEventListener('pointerup', up);
  list.addEventListener('pointercancel', up);
  list.addEventListener('contextmenu', e => e.preventDefault());   // a long press is ours
  // while dragging, the list must not scroll under the finger
  list.addEventListener('touchmove', e => { if (phDrag || (phPress && phPress.held)) e.preventDefault(); }, { passive: false });
}
function phDragStart(row, e) {
  const list = $('ph-list'), r = row.getBoundingClientRect();
  const slot = document.createElement('div');
  slot.className = 'ph-slot linked';
  slot.style.height = r.height + 'px';
  row.before(slot);
  row.classList.add('dragging');
  row.style.width = r.width + 'px';
  row.style.left = r.left + 'px';
  row.style.top = r.top + 'px';                         // fixed, but still in the list (its sizes)
  phDrag = { row, slot, dy: e.clientY - r.top, id: row.dataset.id, scroll: 0, raf: 0, y: e.clientY };
  phDragMove(e);
  phDrag.raf = requestAnimationFrame(phAutoScroll);
}
function phDragMove(e) {
  const d = phDrag, list = $('ph-list');
  d.y = e.clientY;
  d.row.style.top = (e.clientY - d.dy) + 'px';
  // the slot goes before the first chain row whose middle is below the finger
  let before = list.querySelector('.ph-io[data-io=out]');
  for (const r of list.querySelectorAll('.ph-row:not(.loose):not(.dragging)')) {
    const b = r.getBoundingClientRect();
    if (e.clientY < b.top + b.height / 2) { before = r; break; }
  }
  let prev = before.previousElementSibling;
  if (prev === d.row) prev = prev.previousElementSibling;
  if (prev !== d.slot) before.before(d.slot);
}
function phAutoScroll() {
  const d = phDrag;
  if (!d) return;
  const list = $('ph-list'), b = list.getBoundingClientRect(), edge = 56;
  if (d.y < b.top + edge) list.scrollTop -= Math.ceil((b.top + edge - d.y) / 6);
  else if (d.y > b.bottom - edge) list.scrollTop += Math.ceil((d.y - b.bottom + edge) / 6);
  d.raf = requestAnimationFrame(phAutoScroll);
}
function phDragEnd(cancel) {
  const d = phDrag;
  phDrag = null;
  cancelAnimationFrame(d.raf);
  const list = $('ph-list');
  // the new chain: rows in DOM order, the lifted one where the slot is
  const ids = [];
  for (const el of list.children) {
    if (el === d.slot) ids.push(d.id);
    else if (el.classList.contains('ph-row') && !el.classList.contains('loose') && el !== d.row) ids.push(el.dataset.id);
    else if (el.dataset.io === 'out') break;
  }
  const { chain } = phChain();
  d.row.remove(); d.slot.remove();
  if (!cancel && ids.includes(d.id) && ids.join() !== chain.join()) phSetChain(ids);
  else renderPhoneBoard();
}

// ------------------------------------------------------------ the Stage
// Preset ‹ name ›, Pedals / Presets, tiles 2 per row (4 sideways). Up to 16
// tiles fit on the screen and shrink; past 16 they keep the 16 size and the
// grid scrolls. Locked: only the presets (up to 20 fit), no tab bar.
// Tap a pedal = on/off, a preset = load (never asks to save: Stage changes
// are temporary); hold = its menu; hold and drag = move it.
const phLand = () => innerWidth > innerHeight;
function phStageLand() {
  // sideways Stage: one header row (logo, preset, mode, status, lock, tuner), no tab bar
  const on = PH.on && view === 'stage' && !phMore && phLand();
  const html = document.documentElement;
  if (html.classList.contains('ph-st-land') === on) return;
  html.classList.toggle('ph-st-land', on);
  const head = $('ph-head'), sp = head.querySelector('.ph-sp');
  if (on) { sp.before($('ph-st-preset')); sp.after($('ph-st-mode')); }
  else { $('ph-stage').prepend($('ph-st-preset')); $('ph-st-preset').after($('ph-st-mode')); }
}
function phStageItems() {
  const locked = stage.locked;
  const mode = locked ? 'presets' : stage.mode;
  if (mode === 'pedals') return { mode, items: S.path.filter(id => S.pedals[id]) };
  return { mode, items: stageList().map(p => p.id) };
}
function renderPhoneStage() {
  if (phStDrag) return;
  const html = document.documentElement;
  html.classList.toggle('ph-locked', stage.locked);
  const cur = presetById(S.preset.id), list = stageList(), i = cur ? list.indexOf(cur) : -1;
  $('ph-st-num').innerHTML = (cur ? 'PRESET ' + two(cur.n) + '<span class="ph-st-count"> · ' + (i >= 0 ? `${i + 1} OF ${list.length}` : 'NOT ON STAGE') + '</span>'
    : S.presets.length ? 'NOT A PRESET' : 'NO PRESETS') + (cur && S.preset.edited ? ' · <b>CHANGED</b>' : '') +
    (cpuMeterOn() && ['red', 'over'].includes(cpuZoneOf(S.cpu)) ? ` · <b class="ph-st-cpu">CPU ${S.cpu.est.toFixed(0)} %</b>` : '');   // only when red
  $('ph-st-name').innerHTML = (cur && cur.icon ? iconSVG(cur.icon, 26, '', cur.icon_color) : '') +
    `<span>${esc(cur ? cur.name : 'Unsaved board')}</span>`;
  $('ph-st-prev').disabled = !list.length || i === 0;
  $('ph-st-next').disabled = !list.length || (i >= 0 && i === list.length - 1);
  for (const b of $('ph-st-mode').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === stage.mode));
  const { mode, items } = phStageItems();
  let h = '';
  if (mode === 'pedals') {
    for (const id of items) {
      const p = S.pedals[id], [c, cl, cd, fam] = typeOf(p.kind), on = !p.bypass;   // the Stage follows the theme
      h += `<button class="ph-tile pedal${on ? ' on' : ''}" data-id="${esc(id)}" aria-pressed="${on}" style="--c:${c};--cl:${cl};--cd:${cd}">
        <span class="ph-t-top"><i class="ph-t-dot"></i><span class="ph-t-fam">${esc(fam)}</span></span>
        <span class="ph-t-name">${esc(pedalLabel(id))}</span>
        <span class="ph-t-state"><i class="ph-t-dot"></i>${on ? 'ON' : 'OFF'}</span></button>`;
    }
    if (!h) h = '<p class="ph-st-empty">No pedals on the cable path.</p>';
  } else {
    for (const id of items) {
      const p = presetById(id), playing = id === S.preset.id;
      h += `<button class="ph-tile preset${playing ? ' cur' : ''}" data-preset="${esc(id)}" aria-pressed="${playing}">
        <span class="ph-t-icon">${iconSVG(p.icon, 24, '', p.icon_color) || '<i class="ph-t-noicon"></i>'}</span>
        <span class="ph-t-text"><span class="ph-t-num">${two(p.n)}${playing ? '<b><i class="ph-t-sep"> · </i>PLAYING</b>' : ''}</span>
        <span class="ph-t-name">${esc(p.name)}</span></span></button>`;
    }
    if (!h) h = S.presets.length
      ? '<p class="ph-st-empty">No presets on Stage yet. In Presets, hold a preset and choose Add to stage.</p>'
      : '<p class="ph-st-empty">No presets yet: save one on the Board first.</p>';
  }
  const box = $('ph-st-tiles');
  box.innerHTML = h;
  box.dataset.mode = mode;
  phFitStage();
}
function phFitStage() {
  const box = $('ph-st-tiles');
  if (!box || view !== 'stage' || box.offsetParent === null) return;
  const n = box.querySelectorAll('.ph-tile').length;
  if (!n) return;
  const land = phLand(), cols = land ? 4 : 2, gap = 8;
  const maxRows = stage.locked ? (land ? 5 : 10) : (land ? 4 : 8);    // 16 fit (20 locked), then scroll
  const rows = Math.ceil(n / cols), fit = Math.min(rows, maxRows);
  const scrolls = rows > maxRows;
  const cs = getComputedStyle(box);
  // the height that really shows: after a rotation iOS can report the page taller
  // than the screen, so with the tab bar on screen, stop at its top edge
  const tabs = $('ph-tabs'), bt = box.getBoundingClientRect();
  let vis = box.clientHeight;
  if (tabs && getComputedStyle(tabs).display !== 'none') vis = Math.min(vis, tabs.getBoundingClientRect().top - bt.top);
  vis = Math.min(vis, innerHeight - bt.top, (window.visualViewport ? visualViewport.height : innerHeight) - bt.top);
  const W = box.clientWidth, H = vis - parseFloat(cs.paddingBottom) - (scrolls && !stage.locked && !land ? 14 : 0);
  const w = (W - gap * (cols - 1)) / cols;
  let h = Math.floor((H - gap * (fit - 1)) / fit);
  h = Math.max(40, Math.min(h, Math.round(w * 1.35)));
  box.style.setProperty('--th', h + 'px');
  box.style.setProperty('--cols', cols);
  box.style.setProperty('--gap', gap + 'px');
  // everything inside a tile follows its height
  const pedals = box.dataset.mode === 'pedals';             // pedal names big (26 px), preset names smaller
  box.style.setProperty('--tname', Math.max(13, Math.min(pedals ? 26 : 20, 10 + h * (pedals ? 0.07 : 0.05))).toFixed(1) + 'px');
  box.style.setProperty('--tsmall', Math.max(9.5, Math.min(12, 8 + h * 0.025)).toFixed(1) + 'px');
  box.style.setProperty('--tpad', Math.round(Math.max(8, Math.min(14, h * 0.09))) + 'px');
  box.style.setProperty('--ticon', Math.round(Math.max(18, Math.min(28, h * 0.22))) + 'px');
  box.dataset.size = h >= 110 ? 'l' : h > 62 ? 'm' : 's';             // s: one row (icon left)
  box.classList.toggle('scrolls', scrolls);
}

// the lock: a tap locks; unlocking needs a ~1 s hold (the button fills)
let phLockT = null, phLockRaf = 0;
function phLockDown(e) {
  if (!stage.locked) return;
  e.preventDefault();
  const b = $('ph-lock'), t0 = performance.now();
  const step = () => {
    const u = Math.min(1, (performance.now() - t0) / HOLD_MS);
    b.style.setProperty('--hold', (u * 100).toFixed(1) + '%');
    if (u < 1) phLockRaf = requestAnimationFrame(step);
  };
  phLockRaf = requestAnimationFrame(step);
  phLockT = setTimeout(() => { phLockT = null; phLockUp(); setLock(false); phLockShow(); phBuzz(); }, HOLD_MS);
}
function phLockUp() {
  clearTimeout(phLockT); phLockT = null;
  cancelAnimationFrame(phLockRaf);
  $('ph-lock').style.setProperty('--hold', '0%');
}
function phLockShow() {
  const b = $('ph-lock');
  b.hidden = view !== 'stage' || phMore;
  b.classList.toggle('on', stage.locked);
  b.innerHTML = phIco(stage.locked ? 'locked' : 'unlocked');
  b.setAttribute('aria-label', stage.locked ? 'Locked: hold to unlock' : 'Lock Stage');
  b.title = stage.locked ? 'Locked: press and hold about 1 s to unlock' : 'Lock: only the presets keep working';
  if (view === 'stage') renderPhoneStage();
}

function phStageEvents() {
  $('ph-st-prev').onclick = () => stagePreset(-1);
  $('ph-st-next').onclick = () => stagePreset(1);
  for (const b of $('ph-st-mode').querySelectorAll('button')) b.onclick = () => setSetting('stageMode', b.dataset.mode);
  const lock = $('ph-lock');
  lock.addEventListener('click', () => { if (!stage.locked) { setLock(true); phLockShow(); } });
  lock.addEventListener('pointerdown', phLockDown);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) lock.addEventListener(ev, phLockUp);
  lock.addEventListener('contextmenu', e => e.preventDefault());
  // the tuner's close button: a plain ×
  $('tu-close').setAttribute('aria-label', 'Close tuner');
  const box = $('ph-st-tiles');
  box.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const tile = e.target.closest('.ph-tile');
    if (!tile) return;
    phStPress = { x: e.clientX, y: e.clientY, tile, held: false, id: e.pointerId, t: null };
    try { box.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    if (stage.locked) return;                          // locked: tap only, a hold does nothing
    phStPress.t = setTimeout(() => {
      if (!phStPress) return;
      phStPress.held = true; phBuzz();
      tile.classList.add('lifted');
      if (tile.dataset.id) phPedalMenu(tile.dataset.id); else phStagePresetMenu(tile.dataset.preset);
      phSheetClose = () => tile.classList.remove('lifted');
    }, PH_HOLD_MS);
  });
  box.addEventListener('pointermove', e => {
    if (phStDrag) { phStDragMove(e); return; }
    if (!phStPress || e.pointerId !== phStPress.id) return;
    const d = Math.hypot(e.clientX - phStPress.x, e.clientY - phStPress.y);
    if (!phStPress.held && d > PH_SLOP) { clearTimeout(phStPress.t); phStPress = null; return; }
    if (phStPress.held && d > PH_DRAG) { phSheetClose = null; phCloseSheet(); phStDragStart(phStPress.tile, e); }
  });
  const up = e => {
    if (phStDrag) { phStDragEnd(e.type === 'pointercancel'); phStPress = null; return; }
    if (!phStPress) return;
    clearTimeout(phStPress.t);
    const p = phStPress; phStPress = null;
    if (p.held || e.type === 'pointercancel') return;
    const t = p.tile;
    if (t.dataset.id) {
      const pd = S.pedals[t.dataset.id];
      if (!pd) return;
      pd.bypass = !pd.bypass;                          // show it at once; the Pi confirms
      setBypass(pd.id, pd.bypass);
      renderPhoneStage();
    } else if (t.dataset.preset && t.dataset.preset !== S.preset.id) send({ type: 'preset_load', id: t.dataset.preset });
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('contextmenu', e => e.preventDefault());
  box.addEventListener('touchmove', e => { if (phStDrag || (phStPress && phStPress.held)) e.preventDefault(); }, { passive: false });
}
let phStPress = null, phStDrag = null;
// the preset menu on Stage: the laptop's Stage items, plus Reload
function phStagePresetMenu(id) {
  const p = presetById(id);
  if (!p) return;
  const loaded = id === S.preset.id;
  phOpenSheet({
    eyebrow: 'PRESET ' + two(p.n), title: p.name, items: [
      { label: 'Open on the Board', ico: 'board2', act: async () => { if (loaded || await loadPreset(p.id)) location.hash = 'board'; } },
      { label: 'Rename…', ico: 'rename', act: () => renamePreset(p.id) },
      { label: 'Change icon…', ico: 'icon', act: () => openIconPicker(p, { x: 12, y: innerHeight / 3 }) },
      { label: 'Remove from stage', ico: 'offstage', act: () => setOnStage(p.id, false) },
      ...(loaded && S.preset.edited ? [{ label: 'Reload (discard changes)', ico: 'revert', danger: true, act: () => send({ type: 'preset_load', id: p.id }) }] : []),
    ] });
}
// drag a tile: it follows the finger, a dashed slot shows where it lands
function phStDragStart(tile, e) {
  const r = tile.getBoundingClientRect();
  const slot = document.createElement('div');
  slot.className = 'ph-tslot';
  tile.before(slot);
  tile.classList.add('dragging');
  Object.assign(tile.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
  phStDrag = { tile, slot, dx: e.clientX - r.left, dy: e.clientY - r.top, y: e.clientY, raf: 0 };
  phStDragMove(e);
  phStDrag.raf = requestAnimationFrame(phStAutoScroll);
}
function phStDragMove(e) {
  const d = phStDrag, box = $('ph-st-tiles');
  d.y = e.clientY;
  d.tile.style.left = (e.clientX - d.dx) + 'px';
  d.tile.style.top = (e.clientY - d.dy) + 'px';
  // the nearest tile's centre: the slot goes before it, or after it past its middle
  let best = null, bd = Infinity;
  for (const t of box.querySelectorAll('.ph-tile:not(.dragging)')) {
    const b = t.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const dist = Math.hypot(e.clientX - cx, e.clientY - cy);
    if (dist < bd) { bd = dist; best = { t, after: e.clientX > cx && Math.abs(e.clientY - cy) < b.height / 2 || e.clientY > b.bottom } ; }
  }
  if (!best) return;
  if (best.after) { if (best.t.nextElementSibling !== d.slot) best.t.after(d.slot); }
  else if (best.t.previousElementSibling !== d.slot) best.t.before(d.slot);
}
function phStAutoScroll() {
  const d = phStDrag;
  if (!d) return;
  const box = $('ph-st-tiles'), b = box.getBoundingClientRect(), edge = 56;
  if (d.y < b.top + edge) box.scrollTop -= Math.ceil((b.top + edge - d.y) / 6);
  else if (d.y > b.bottom - edge) box.scrollTop += Math.ceil((d.y - b.bottom + edge) / 6);
  d.raf = requestAnimationFrame(phStAutoScroll);
}
function phStDragEnd(cancel) {
  const d = phStDrag;
  phStDrag = null;
  cancelAnimationFrame(d.raf);
  const box = $('ph-st-tiles'), ids = [];
  for (const el of box.children) {
    if (el === d.slot) ids.push(d.tile.dataset.id || d.tile.dataset.preset);
    else if (el.classList.contains('ph-tile') && el !== d.tile) ids.push(el.dataset.id || el.dataset.preset);
  }
  const pedals = !!d.tile.dataset.id;
  const before = pedals ? phChain().chain : stageList().map(p => p.id);
  d.tile.remove(); d.slot.remove();
  if (cancel || ids.join() === before.join()) { renderPhoneStage(); return; }
  if (pedals) phSetChain(ids);
  else {
    ids.forEach((id, i) => { const p = presetById(id); if (p) p.stage = i + 1; });   // show it now; the Pi follows
    send({ type: 'preset_stage_order', ids });
    renderPhoneStage();
  }
}

// ------------------------------------------------------------ the Pedal view
// The laptop's pedal view (pedal.js, cab.js, nam.js, eq.js, theory.js) with a
// phone frame around it (artboards 4, 23-26): ‹ Board and the Engaged pill on
// top, the knobs two per row, the live and theory panels folded under them,
// previous / next pedal at the bottom. Its own parts: the USER setting knob
// above the setting chips, the RAT's stepped knobs drawn as ticks (one per
// capture), the EQ as seven vertical sliders under its curve, God's Cab as
// rows that open a list. Hold the pedal's name = its menu.
let phPvFrom = 'board', phPvShown = null, phSkDrag = null, phEqDrag = null;
let phFolds = {};
try { phFolds = JSON.parse(localStorage.getItem('xupedal.phFolds')) || {}; } catch (e) { /* private window */ }
const PH_FOLDS = [['scope', 'Waveform · in vs out', 'live'], ['spec', 'Spectrum', 'live'],
  ['theory', 'How it works', 'theory'], ['resp', 'Frequency response', 'curve'], ['hood', 'Under the hood', 'numbers']];

function phPedalBuild() {
  const v = $('view-pedal'), main = $('pedal-main');
  const top = document.createElement('div');
  top.id = 'ph-pv-top';
  top.innerHTML = `<button class="ph-pv-back" id="ph-pv-back">${phIco('back', 18)}<span id="ph-pv-backtxt">Board</span></button>`;
  top.append($('pill'));
  v.insertBefore(top, main);
  const sk = document.createElement('div'); sk.id = 'ph-sk';
  $('nam-select').before(sk);
  const cab = document.createElement('div'); cab.id = 'ph-cab';
  $('cab-select').after(cab);
  const eq = document.createElement('div'); eq.id = 'ph-eq';
  $('knobs').before(eq);
  const note = document.createElement('p'); note.id = 'ph-pv-note';
  $('knobs').after(note);
  const folds = document.createElement('div'); folds.id = 'ph-pv-folds';
  folds.innerHTML = PH_FOLDS.map(([k, t, tag]) => `<div class="ph-fold" data-fold="${k}" hidden>
      <button class="ph-fold-h" aria-expanded="false">${phIco('chev', 18)}<span class="ph-fold-t">${t}</span><span class="ph-fold-tag">${tag}</span></button>
      <div class="ph-fold-b"></div></div>`).join('');
  const body = k => folds.querySelector(`[data-fold="${k}"] .ph-fold-b`);
  body('scope').append($('scope-panel'));
  body('spec').append($('spec-panel'));
  body('theory').append($('theory'));
  body('resp').append($('cab-resp-panel'));
  body('hood').append($('cab-hood').closest('.panel'));
  const edit = document.createElement('button'); edit.id = 'ph-pv-edit'; edit.className = 'ph-pv-wide'; edit.textContent = 'Edit pedal…';
  const nav = document.createElement('div'); nav.id = 'ph-pv-nav';
  nav.innerHTML = '<button class="ph-pv-wide" id="ph-pv-prev"></button><button class="ph-pv-wide" id="ph-pv-next"></button>';
  $('pedal-main').append(folds, edit, nav);

  $('ph-pv-back').onclick = () => { location.hash = phPvFrom || 'board'; };
  edit.onclick = () => { const p = S.pedals[S.sel]; if (p) editUserPedal(p.type); };
  for (const f of folds.querySelectorAll('.ph-fold')) {
    f.querySelector('.ph-fold-h').onclick = () => {
      phFolds[f.dataset.fold] = !phFolds[f.dataset.fold];
      try { localStorage.setItem('xupedal.phFolds', JSON.stringify(phFolds)); } catch (e) { /* fine */ }
      phFoldShow();
    };
  }
  const go = dir => {
    const t = phPvNext(S.sel)[dir];
    if (t === 'in') phSourceSheet(); else if (t === 'out') phOutSheet();
    else if (t) location.replace('#pedal/' + t);
  };
  $('ph-pv-prev').onclick = () => go(0);
  $('ph-pv-next').onclick = () => go(1);
  phHold($('fxname'), () => { if (S.pedals[S.sel]) phPedalMenu(S.sel); });
  phPedalDrags(sk, eq);
  // the EQ's curve is drawn with the scopes, every frame
  const draw = window.drawPedal;
  window.drawPedal = function () {
    draw();
    const p = S.pedals[S.sel];
    if (p && p.eq) phEqCurve($('ph-eq').querySelector('canvas'), p);
    // the theory arrives after the knobs: its fold follows drawTheory's decision
    const f = document.querySelector('[data-fold="theory"]'), th = document.documentElement.dataset.phpv === 'fx' && !$('theory').hidden;
    if (f.hidden === th) f.hidden = !th;
  };
}
// press and hold an element: act (a tap does nothing)
function phHold(el, act) {
  let t = null, x = 0, y = 0;
  el.addEventListener('pointerdown', e => {
    x = e.clientX; y = e.clientY; delete el.dataset.held;
    t = setTimeout(() => { t = null; el.dataset.held = '1'; phBuzz(); act(); }, PH_HOLD_MS);   // held: the click that follows is not a tap
  });
  el.addEventListener('pointermove', e => { if (t && Math.hypot(e.clientX - x, e.clientY - y) > PH_SLOP) { clearTimeout(t); t = null; } });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { clearTimeout(t); t = null; });
  el.addEventListener('contextmenu', e => e.preventDefault());
}
// the pedals before and after this one on the cable path ('in' / 'out' at the ends)
function phPvNext(id) {
  const i = S.path.indexOf(id);
  if (i < 0) return [null, null];
  return [i > 0 ? S.path[i - 1] : 'in', i < S.path.length - 1 ? S.path[i + 1] : 'out'];
}
function phFoldShow() {
  for (const f of document.querySelectorAll('#ph-pv-folds .ph-fold')) {
    const open = !!phFolds[f.dataset.fold];
    f.classList.toggle('open', open);
    f.querySelector('.ph-fold-h').setAttribute('aria-expanded', String(open));
  }
}

function renderPhonePedal() {
  const fx = S.pedals[S.sel];
  $('ph-pv-backtxt').textContent = phPvFrom === 'stage' ? 'Stage' : 'Board';
  if (!fx) return;
  const kind = fx.cab ? 'cab' : fx.eq ? 'eq' : fx.nam ? (fx.nam.user ? 'user' : fx.nam.grid ? 'rat' : 'nam') : 'fx';
  const html = document.documentElement;
  html.dataset.phpv = kind;
  $('fxname').title = 'Hold for the pedal menu';
  // the setting knob (USER pedals): above the setting chips
  const skBox = $('ph-sk'), sk = $('knobs').querySelector('.sk-wrap');
  if (sk) { skBox.innerHTML = ''; skBox.append(sk); }
  else if (!selKnobOf(fx)) skBox.innerHTML = '';
  skSync(skBox.querySelector('[data-selknob]'), fx);
  $('knobs').dataset.n = $('knobs').querySelectorAll('.knob').length;
  // RAT: ticks for the captured positions
  if (kind === 'rat') phRatTicks(fx);
  $('ph-pv-note').textContent = kind === 'rat'
    ? steppedKeys(fx).map(k => label(k, fx.params[k])).join(' and ') + ' step through ' + fx.nam.grid.length + ' captures' : '';
  if (kind === 'cab') phCab(fx); else $('ph-cab').innerHTML = '';
  if (kind === 'eq') phEq(fx); else $('ph-eq').innerHTML = '';
  // folds: captures get one "Waveform and spectrum", God's Cab its response, the rest their own
  const cap = kind === 'user' || kind === 'rat' || kind === 'nam';
  const show = { scope: kind !== 'cab' && kind !== 'eq', spec: !cap && kind !== 'cab' && kind !== 'eq', theory: kind === 'fx' && !$('theory').hidden, resp: kind === 'cab', hood: kind === 'cab' };
  const scopeBody = document.querySelector('[data-fold="scope"] .ph-fold-b');
  const specHome = cap ? scopeBody : document.querySelector('[data-fold="spec"] .ph-fold-b');
  if ($('spec-panel').parentElement !== specHome) specHome.append($('spec-panel'));
  document.querySelector('[data-fold="scope"] .ph-fold-t').textContent = cap ? 'Waveform and spectrum' : 'Waveform · in vs out';
  for (const f of document.querySelectorAll('#ph-pv-folds .ph-fold')) f.hidden = !show[f.dataset.fold];
  if (phPvShown !== fx.id) phFoldShow();
  // Edit pedal (USER) and the neighbours
  $('ph-pv-edit').hidden = kind !== 'user';
  const [a, b] = phPvNext(fx.id), name = t => t === 'in' ? phInName() : t === 'out' ? 'Output' : pedalLabel(t);
  $('ph-pv-nav').hidden = !a && !b;
  $('ph-pv-prev').textContent = a ? '‹ ' + name(a) : '';
  $('ph-pv-next').textContent = b ? name(b) + ' ›' : '';
  phPvShown = fx.id;
}
const phInName = () => (((lastT && lastT.src) || 'guitar') === 'guitar' ? 'Guitar' : 'Riff');

// the RAT's Distortion and Filter: a tick per captured position, lit up to the knob
function phRatTicks(fx) {
  for (const key of steppedKeys(fx)) {
    const el = $('knobs').querySelector(`[data-knob="${key}"]`);
    if (!el) continue;
    const svg = el.querySelector('svg'), prm = fx.params[key];
    el.classList.add('ph-stepped');
    let g = svg.querySelector('.ph-ticks');
    if (!g) {
      g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'ph-ticks');
      const vals = [...new Set(fx.nam.grid.map(c => c.knobs[key]))].sort((x, y) => x - y);
      g.innerHTML = vals.map(v => `<line data-v="${v}" x1="42" y1="1" x2="42" y2="7" stroke-width="3" stroke-linecap="round"
        transform="rotate(${(-135 + toPos(prm, v) * 270).toFixed(1)} 42 42)"></line>`).join('');
      svg.prepend(g);
    }
    const cur = fx.values[key];
    for (const l of g.querySelectorAll('line')) l.classList.toggle('on', +l.dataset.v <= cur + 1e-9);
  }
}

// God's Cab: the IR as four rows (mic, distance, position, variant); each opens a list
function phCab(fx) {
  const sel = fx.cab.sel, opt = cabOptions(sel);
  const pres = e => 'Presence ' + e.pres + (e.ts ? ' · TS' : '');
  const pos = sel.pos ? CAB_POS[sel.pos] : '–';
  const sum = [sel.mic, CAB_DIST[sel.dist], sel.pos ? CAB_POS[sel.pos] : '', 'pres ' + sel.pres, sel.ts ? 'TS' : ''].filter(Boolean).join(' · ');
  const row = (k, t, v, dis) => `<button class="ph-cab-row" data-row="${k}"${dis ? ' disabled' : ''}><span class="ph-cab-k">${t}</span><span class="ph-cab-v">${esc(v)}</span>${phIco('chev', 16)}</button>`;
  const box = $('ph-cab');
  box.innerHTML = `<div class="ph-cab-head"><div class="ph-cab-eye">IMPULSE RESPONSE</div><div class="ph-cab-sum">${esc(sum)}</div></div>`
    + row('mic', 'MIC', sel.mic) + row('dist', 'DISTANCE', CAB_DIST[sel.dist]) + row('pos', 'POSITION', pos, !sel.pos)
    + row('var', 'VARIANT', pres(sel));
  const choose = e => {
    if (!e) return;
    Object.assign(fx.cab.sel, e);                    // show it now; the plots follow when the Pi has loaded it
    cabSend(e);
    phCab(fx);
  };
  const list = (title, items) => phOpenSheet({ eyebrow: "GOD'S CAB", title, colour: typeOf(fx.kind)[0], items });
  box.querySelector('[data-row="mic"]').onclick = () => list('Microphone', CAB_MICS.filter(([m]) => irCatalog.some(r => r[0] === m))
    .map(([m, d]) => ({ label: m, sub: d, cur: m === sel.mic, act: () => choose(cabPick(sel, 'mic', m)) })));
  box.querySelector('[data-row="dist"]').onclick = () => list('Distance', opt.dists
    .map(d => ({ label: CAB_DIST[d], cur: d === sel.dist, act: () => choose(cabPick(sel, 'dist', d)) })));
  box.querySelector('[data-row="pos"]').onclick = () => list('Mic position', (sel.mic === 'NT5' ? ['left', 'right'] : ['cap', 'cone_near', 'cone_far', 'edge'])
    .map(q => ({ label: CAB_POS[q], cur: q === sel.pos, disabled: !opt.poss.includes(q), act: () => choose(cabPick(sel, 'pos', q)) })));
  box.querySelector('[data-row="var"]').onclick = () => {
    const vars = irCatalog.map(ent).filter(e => e.mic === sel.mic && e.dist === sel.dist && e.pos === sel.pos)
      .sort((x, y) => (x.ts - y.ts) || (x.pres - y.pres));
    list('Variant', vars.map(e => ({ label: pres(e), sub: e.ts ? 'captured with a Tube Screamer' : '',
      cur: e.pres === sel.pres && e.ts === sel.ts, act: () => choose(e) })));
  };
}

// the EQ: seven vertical sliders (the Board card's, eq.js) under its curve, a value over each
function phEq(fx) {
  const box = $('ph-eq');
  if (box.dataset.id !== fx.id || !box.firstChild) {
    box.dataset.id = fx.id;
    box.innerHTML = eqSlidersHTML(fx);
    box.querySelectorAll('.vs.lvl, .vs-sep').forEach(el => el.remove());
    for (const el of box.querySelectorAll('.vs')) el.insertAdjacentHTML('afterbegin', '<b class="ph-eqv"></b>');
  }
  for (const el of box.querySelectorAll('.vs')) {
    const k = el.dataset.knob, prm = fx.params[k], v = fx.values[k];
    if (!(phEqDrag && phEqDrag.key === k)) setCtl(el, prm, toPos(prm, v));
    el.querySelector('.ph-eqv').textContent = (v > 0.05 ? '+' : '') + v.toFixed(0);
  }
}

// the EQ's response above its sliders (bands only, Level has its own knob), 100 Hz - 6.4 kHz
// lined up with the first and last slider, ±15 dB over the canvas
function phEqCurve(cv, p) {
  if (!cv || !p.theory || !p.theory.resp || !S.hello.resp_freqs) return;
  const [ctx, w, h] = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const vs = cv.parentElement.querySelectorAll('.vs');
  if (vs.length < 2) return;
  const box = cv.getBoundingClientRect(), cx = el => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 - box.left; };
  const f0 = Math.log2(p.eq.bands[0][1]), f1 = Math.log2(p.eq.bands[p.eq.bands.length - 1][1]);
  const x0 = cx(vs[0]), x1 = cx(vs[vs.length - 1]);
  const x = f => x0 + (Math.log2(f) - f0) / (f1 - f0) * (x1 - x0);
  const prm = p.params[p.eq.bands[0][0]], lim = Math.max(Math.abs(prm.min), Math.abs(prm.max));
  const y = d => h / 2 - Math.max(-lim, Math.min(lim, d)) / lim * (h / 2 - 6);
  const fr = S.hello.resp_freqs, db = p.theory.resp, level = p.values[EQ_LEVEL] || 0;
  ctx.strokeStyle = C.border2; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, y(0)); ctx.lineTo(w, y(0)); ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
  ctx.strokeStyle = typeOf(p.kind)[0]; ctx.lineWidth = 2;
  ctx.beginPath();
  fr.forEach((f, i) => i ? ctx.lineTo(x(f), y(db[i] - level)) : ctx.moveTo(x(f), y(db[i] - level)));
  ctx.stroke(); ctx.restore();
}

// dragging the setting knob (moved out of #knobs) and the EQ sliders
function phPedalDrags(sk, eq) {
  sk.addEventListener('pointerdown', e => {
    const el = e.target.closest('[data-selknob]');
    if (!el || phSkDrag) return;
    phSkDrag = skStart(e, el, p => { if (p.id === S.sel) renderNam(p); });
    if (phSkDrag) sk.setPointerCapture(e.pointerId);
  });
  sk.addEventListener('pointermove', e => { if (phSkDrag && e.pointerId === phSkDrag.pointer) skTurn(phSkDrag, e); });
  for (const ev of ['pointerup', 'pointercancel']) sk.addEventListener(ev, () => { phSkDrag = null; });
  const show = (id, key) => {
    const el = eq.querySelector(`.vs[data-knob="${key}"] .ph-eqv`), v = S.pedals[id].values[key];
    if (el) el.textContent = (v > 0.05 ? '+' : '') + v.toFixed(0);
  };
  eq.addEventListener('pointerdown', e => {
    const el = e.target.closest('.vs[data-knob]');
    if (!el || phEqDrag) return;
    phEqDrag = knobStart(e, el, eq, show);
    if (phEqDrag) eq.setPointerCapture(e.pointerId);
  });
  eq.addEventListener('pointermove', e => { if (phEqDrag && e.pointerId === phEqDrag.pointer) knobTurn(phEqDrag, e); });
  const end = () => { if (!phEqDrag) return; knobEnd(phEqDrag); phEqDrag = null; };
  eq.addEventListener('pointerup', end);
  eq.addEventListener('pointercancel', end);
}

// ------------------------------------------------------------- Presets
// Artboard 5: one row per preset (number, icon, name, "n pedals · names",
// STAGE), the one on the board outlined; Save as… and Save on top. Tap = load
// it (asks about unsaved changes, as on the laptop); hold = the laptop's preset
// menu as a sheet; hold and drag = a new order (presets/order.txt).
let phPrPress = null, phPrDrag = null;
function phPresetsBuild() {
  const pg = document.createElement('div');
  pg.id = 'ph-presets'; pg.className = 'ph-page';
  pg.innerHTML = `<div class="ph-pr-top"><h2>Presets</h2><button class="ph-pv-wide" id="ph-pr-saveas">Save as…</button>
      <button class="ph-save" id="ph-pr-save">Save</button></div>
    <div class="ph-pr-list" id="ph-pr-list" aria-label="Presets in order"></div>`;
  $('view-presets').prepend(pg);
  $('ph-pr-saveas').onclick = saveAs;
  $('ph-pr-save').onclick = savePreset;
  phPresetsEvents();
}
const phPrNames = p => {
  const nameOf = t => fxMeta(t).name || (String(t).startsWith('User:') ? 'Deleted USER pedal' : t);
  const n = p.chain.length;
  return n ? `${n} pedal${n === 1 ? '' : 's'} · ${p.chain.map(([t]) => nameOf(t)).join(', ')}` : 'no pedals on the cable path';
};
function renderPhonePresets() {
  if (phPrDrag) return;
  const cur = presetById(S.preset.id);
  $('ph-pr-save').disabled = !!cur && !S.preset.edited;
  const box = $('ph-pr-list');
  box.innerHTML = S.presets.length ? S.presets.map(p => {
    const on = p.id === S.preset.id;
    return `<div class="ph-pr-row${on ? ' cur' : ''}" data-id="${esc(p.id)}" role="button" tabindex="0" aria-current="${on}">
      <span class="ph-pr-n">${two(p.n)}</span><span class="ph-pr-ic">${iconSVG(p.icon, 24, '', p.icon_color)}</span>
      <span class="ph-pr-txt"><span class="ph-pr-name"><b>${esc(p.name)}</b>${on && S.preset.edited ? '<span class="ph-edited">edited</span>' : ''}</span>
        <span class="ph-pr-sub">${esc(phPrNames(p))}</span></span>
      ${p.stage ? '<span class="ph-pr-stage">STAGE</span>' : ''}</div>`;
  }).join('') : '<p class="ph-st-empty">No presets yet: save the board as one with Save as….</p>';
}
// the laptop's preset menu (Presets tab), as a sheet
function phPresetMenu(id) {
  const p = presetById(id);
  if (!p) return;
  const loaded = p.id === S.preset.id, i = S.presets.indexOf(p);
  phOpenSheet({ eyebrow: 'PRESET ' + two(p.n), title: p.name, items: [
    { label: loaded ? (S.preset.edited ? 'Reload (discard changes)' : 'Loaded on the board') : 'Load on the board', ico: 'revert',
      disabled: loaded && !S.preset.edited, danger: loaded && S.preset.edited, act: () => loaded ? send({ type: 'preset_load', id: p.id }) : loadPreset(p.id) },
    { label: 'Open on the Board', ico: 'board2', act: async () => { if (loaded || await loadPreset(p.id)) location.hash = 'board'; } },
    { label: p.stage ? 'Remove from stage' : 'Add to stage', ico: p.stage ? 'offstage' : 'add', act: () => setOnStage(p.id, !p.stage) },
    { label: 'Move to top', ico: 'up', disabled: i === 0, act: () => movePreset(p.id, 'top') },
    { label: 'Move to bottom', ico: 'down', disabled: i === S.presets.length - 1, act: () => movePreset(p.id, 'bottom') },
    { label: 'Rename…', ico: 'rename', act: () => renamePreset(p.id) },
    { label: 'Change icon…', ico: 'icon', act: () => openIconPicker(p, { x: 12, y: innerHeight / 3 }) },
    { label: 'Duplicate', ico: 'copy', act: () => send({ type: 'preset_duplicate', id: p.id }) },
    { label: 'Export', ico: 'save', act: () => exportPreset(p.id) },
    { label: 'Delete…', ico: 'trash', danger: true, act: () => deletePreset(p.id) },
  ] });
}
function phPresetsEvents() {
  const box = $('ph-pr-list');
  box.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const row = e.target.closest('.ph-pr-row');
    if (!row) return;
    phPrPress = { x: e.clientX, y: e.clientY, row, held: false, id: e.pointerId, t: null };
    try { box.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    phPrPress.t = setTimeout(() => {
      if (!phPrPress) return;
      phPrPress.held = true; phBuzz();
      row.classList.add('lifted');
      phPresetMenu(row.dataset.id);
      phSheetClose = () => row.classList.remove('lifted');
    }, PH_HOLD_MS);
  });
  box.addEventListener('pointermove', e => {
    if (phPrDrag) { phPrDragMove(e); return; }
    if (!phPrPress || e.pointerId !== phPrPress.id) return;
    const d = Math.hypot(e.clientX - phPrPress.x, e.clientY - phPrPress.y);
    if (!phPrPress.held && d > PH_SLOP) { clearTimeout(phPrPress.t); phPrPress = null; return; }   // a scroll
    if (phPrPress.held && d > PH_DRAG) { phSheetClose = null; phCloseSheet(); phPrDragStart(phPrPress.row, e); }
  });
  const up = e => {
    if (phPrDrag) { phPrDragEnd(e.type === 'pointercancel'); phPrPress = null; return; }
    if (!phPrPress) return;
    clearTimeout(phPrPress.t);
    const p = phPrPress; phPrPress = null;
    if (p.held || e.type === 'pointercancel') return;
    if (p.row.dataset.id !== S.preset.id) loadPreset(p.row.dataset.id);
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('contextmenu', e => e.preventDefault());
  box.addEventListener('touchmove', e => { if (phPrDrag || (phPrPress && phPrPress.held)) e.preventDefault(); }, { passive: false });
}
function phPrDragStart(row, e) {
  const r = row.getBoundingClientRect(), slot = document.createElement('div');
  slot.className = 'ph-pr-slot'; slot.style.height = r.height + 'px';
  row.before(slot);
  row.classList.add('dragging');
  Object.assign(row.style, { width: r.width + 'px', left: r.left + 'px', top: r.top + 'px' });
  phPrDrag = { row, slot, dy: e.clientY - r.top, y: e.clientY, raf: 0 };
  phPrDragMove(e);
  phPrDrag.raf = requestAnimationFrame(phPrAutoScroll);
}
function phPrDragMove(e) {
  const d = phPrDrag, box = $('ph-pr-list');
  d.y = e.clientY;
  d.row.style.top = (e.clientY - d.dy) + 'px';
  let before = null;
  for (const r of box.querySelectorAll('.ph-pr-row:not(.dragging)')) {
    const b = r.getBoundingClientRect();
    if (e.clientY < b.top + b.height / 2) { before = r; break; }
  }
  if (before) { if (before.previousElementSibling !== d.slot) before.before(d.slot); }
  else if (box.lastElementChild !== d.slot) box.append(d.slot);
}
function phPrAutoScroll() {
  const d = phPrDrag;
  if (!d) return;
  const v = $('view-presets'), b = v.getBoundingClientRect(), edge = 56;
  if (d.y < b.top + edge) v.scrollTop -= Math.ceil((b.top + edge - d.y) / 6);
  else if (d.y > b.bottom - edge) v.scrollTop += Math.ceil((d.y - b.bottom + edge) / 6);
  d.raf = requestAnimationFrame(phPrAutoScroll);
}
function phPrDragEnd(cancel) {
  const d = phPrDrag;
  phPrDrag = null;
  cancelAnimationFrame(d.raf);
  const ids = [];
  for (const el of $('ph-pr-list').children) {
    if (el === d.slot) ids.push(d.row.dataset.id);
    else if (el.classList.contains('ph-pr-row') && el !== d.row) ids.push(el.dataset.id);
  }
  const before = S.presets.map(p => p.id);
  d.row.remove(); d.slot.remove();
  if (!cancel && ids.join() !== before.join()) {
    S.presets.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));   // show it now; the Pi follows
    S.presets.forEach((p, i) => { p.n = i + 1; });
    send({ type: 'preset_order', ids });
  }
  renderPhonePresets();
}

// ------------------------------------------------------------- Library
// Artboard 6: search, a notice (new pedals from .nam: on a bigger screen),
// type chips, one card per pedal the engine has (planned ones: on a bigger
// screen). Tap = its details; + = add it at the end of the chain; hold = the
// laptop's card menu (USER: Edit pedal…, Add to board, Delete pedal…; built-in: Add to board).
let phLibKind = 'All', phLibQ = '', phLibPress = null;
function phLibraryBuild() {
  const pg = document.createElement('div');
  pg.id = 'ph-library'; pg.className = 'ph-page';
  pg.innerHTML = `<div class="ph-lib-top"><h2 class="ph-lib-h">Library</h2><a class="ph-lib-cur" id="ph-lib-cur" href="#board"></a></div>
    <label class="ph-lib-search">${phIco('search', 18)}<input id="ph-lib-q" type="search" placeholder="Search effects" autocomplete="off"></label>
    <div class="ph-lib-note">${phIco('laptop', 18)}<span>New pedals from your own .nam captures: on a bigger screen.</span></div>
    <div class="ph-lib-chips" id="ph-lib-chips"></div>
    <div class="ph-lib-list" id="ph-lib-list"></div>`;
  $('view-library').prepend(pg);
  $('ph-lib-q').addEventListener('input', e => { phLibQ = e.target.value.trim().toLowerCase(); renderPhoneLibrary(); });
  phLibraryEvents();
}
// the engine's pedals, then the planned ones (not built yet, dimmed; 2026-12-07), as on the laptop
function phLibCards() {
  return libCards().map((c, i) => ({ ...c, desc: c.desc || '', learn: c.learn || '', source: c.source || '',
    planned: c.status !== 'built', type: c.type || 'planned:' + i }));
}
const phLibLine = c => c.planned ? 'planned: ' + c.learn : c.user ? `${c.desc ? c.desc.split(/(?<=\.)\s/)[0] + ' · ' : ''}${c.user.settings.length} setting${c.user.settings.length === 1 ? '' : 's'}`
  : (c.desc.split(/(?<=\.)\s/)[0] || c.learn);
function renderPhoneLibrary() {
  const all = phLibCards(), cur = presetById(S.preset.id);
  $('ph-lib-cur').innerHTML = `<span class="ph-eye">${cur ? 'PRESET ' + two(cur.n) : 'ON THE BOARD'}${cur && S.preset.edited ? '<span class="ph-edited">edited</span>' : ''}</span>
    <span class="ph-lib-cn">${cur ? iconSVG(cur.icon, 16, '', cur.icon_color) : ''}<b>${esc(cur ? cur.name : 'Unsaved board')}</b></span>`;
  const kinds = Object.keys(TYPES).filter(k => all.some(c => c.kind === k));
  const chip = (k, label, col) => `<button class="ph-chip" data-k="${k}" aria-pressed="${phLibKind === k}"${col ? ` style="--c:${col}"` : ''}>${col ? `<i style="background:${col}"></i>` : ''}${esc(label)}</button>`;
  $('ph-lib-chips').innerHTML = chip('All', 'All', '') + kinds.map(k => chip(k, TYPES[k][4], typeOf(k)[0])).join('');
  for (const b of $('ph-lib-chips').querySelectorAll('[data-k]')) b.onclick = () => { phLibKind = b.dataset.k; renderPhoneLibrary(); };
  const shown = all.filter(c => (phLibKind === 'All' || c.kind === phLibKind) &&
    (!phLibQ || [c.name, c.desc, c.learn, TYPES[c.kind] ? TYPES[c.kind][4] : '', c.source].join(' ').toLowerCase().includes(phLibQ)));
  const onBoard = t => S.order.filter(id => S.pedals[id] && S.pedals[id].type === t).length;
  $('ph-lib-list').innerHTML = shown.length ? shown.map(c => {
    const [col, , , fam] = typeOf(c.kind), n = onBoard(c.type);
    return `<div class="ph-lib-card${c.planned ? ' planned' : ''}" data-type="${esc(c.type)}" style="--c:${col}">
      <div class="ph-lib-txt"><div class="ph-lib-eye"><span style="color:${col}">${esc(fam)}</span>${originTag(c.origin)}${n ? `<span class="ph-lib-on">${n} on the board</span>` : ''}</div>
        <b>${esc(c.name)}</b><span class="ph-lib-line">${esc(phLibLine(c))}</span></div>
      ${c.planned ? '<span class="ph-lib-plan">PLANNED</span>' : `<button class="ph-lib-add" data-add="${esc(c.type)}" aria-label="Add ${esc(c.name)} to the board">+</button>`}</div>`;
  }).join('') : '<p class="ph-st-empty">Nothing matches.</p>';
}
// adding asks first: "Add <pedal> to <preset>?"; yes = on the board
// unplugged, as on the laptop (plug it in on the Board: drag it into the chain)
function phLibAdd(type) {
  const e = upLibEntry(type), cur = presetById(S.preset.id), name = e ? e.name : 'this pedal';
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody';
  body.innerHTML = `<p>It goes on the board unplugged: drag it into the chain on the Board.${cur ? ' Save the preset to keep it.' : ''}</p>
    <button class="ph-save ph-ed-wide" data-a="ok">Add ${esc(name)}</button>`;
  phOpenSheet({ eyebrow: cur ? 'PRESET ' + two(cur.n) : 'BOARD', title: cur ? `Add ${name} to ${cur.name}?` : `Add ${name} to the board?`,
    colour: e ? typeOf(e.kind)[0] : '', body });
  body.querySelector('[data-a=ok]').onclick = () => {
    phCloseSheet();
    send({ type: 'add', fx: type });
    transportNote(`${name} is on the board, not plugged in yet`);
  };
}
function phLibDetails(type) {
  const c = phLibCards().find(x => x.type === type);
  if (!c) return;
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody ph-lib-det';
  body.innerHTML = c.planned ? `<p>Not built yet: it's in the plan.</p>
    ${c.learn ? `<p><b>You'll learn:</b> ${esc(c.learn)}</p>` : ''}${c.note ? `<p class="ph-lib-src">${esc(c.note)}</p>` : ''}` :
    `${c.desc ? `<p>${esc(c.desc)}</p>` : ''}${c.learn ? `<p><b>You'll learn:</b> ${esc(c.learn)}</p>` : ''}
    ${c.source ? `<p class="ph-lib-src">${esc(c.source)}</p>` : ''}${c.user ? `<p class="ph-lib-src">${c.user.settings.length} setting${c.user.settings.length === 1 ? '' : 's'}</p>` : ''}
    <button class="ph-save ph-ed-wide" data-a="add">Add to board</button>
    ${c.user ? '<button class="ph-pv-wide ph-ed-wide" data-a="edit">Edit pedal…</button>' : ''}`;
  phOpenSheet({ eyebrow: typeOf(c.kind)[3] + (c.planned ? ' · PLANNED' : ''), title: c.name, colour: typeOf(c.kind)[0], body });
  const ad = body.querySelector('[data-a=add]');
  if (ad) ad.onclick = () => { phCloseSheet(); phLibAdd(type); };
  const ed = body.querySelector('[data-a=edit]');
  if (ed) ed.onclick = () => { phCloseSheet(); editUserPedal(type); };
}
function phLibMenu(type) {
  const c = phLibCards().find(x => x.type === type);
  if (!c) return;
  if (c.planned) { phLibDetails(type); return; }
  phOpenSheet({ eyebrow: typeOf(c.kind)[3], title: c.name, colour: typeOf(c.kind)[0], items: [
    ...(c.user ? [{ label: 'Edit pedal…', ico: 'rename', act: () => editUserPedal(type) }] : []),
    { label: 'Add to board', ico: 'add', act: () => phLibAdd(type) },
    ...(c.user ? [{ label: 'Delete pedal…', ico: 'trash', danger: true, act: () => deleteUserPedal(type) }] : []),
  ] });
}
function phLibraryEvents() {
  const box = $('ph-lib-list');
  box.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const card = e.target.closest('.ph-lib-card');
    if (!card) return;
    phLibPress = { x: e.clientX, y: e.clientY, card, add: e.target.closest('[data-add]'), held: false, t: null };
    phLibPress.t = setTimeout(() => { if (!phLibPress) return; phLibPress.held = true; phBuzz(); phLibMenu(card.dataset.type); }, PH_HOLD_MS);
  });
  box.addEventListener('pointermove', e => {
    if (phLibPress && Math.hypot(e.clientX - phLibPress.x, e.clientY - phLibPress.y) > PH_SLOP) { clearTimeout(phLibPress.t); phLibPress = null; }
  });
  const up = e => {
    if (!phLibPress) return;
    clearTimeout(phLibPress.t);
    const p = phLibPress; phLibPress = null;
    if (p.held || e.type === 'pointercancel') return;
    if (p.add) phLibAdd(p.add.dataset.add); else phLibDetails(p.card.dataset.type);
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('contextmenu', e => e.preventDefault());
}

// ------------------------------------------------------- the riff player
// While a riff is the source (artboards 7, 8): the Board's IN row is the
// player (play/pause, name and time, the riff's waveform as the position bar
// (tap or drag), loop, the chevron = the source sheet); every other screen gets
// a mini player above the tab bar (play/pause, name and time, loop, a thin
// progress line; its name opens the source sheet). No stop button on the phone.
let phRpSrc = null, phRpPeaks = [], phRpSeek = null, phRpWaveFor = null;
const phIsRiff = () => !!lastT && !!lastT.src && lastT.src !== 'guitar';
function phRiffLabel(id) {
  if (id === 'rec:take') return 'Your take';
  const s = (riffList || []).find(r => r.id === id);
  return phRiffName(s ? s.name : String(id || '').replace(/^riff:/, ''));
}
// the top line is the IN row as it looks with the guitar (a tap = the source
// list, where the guitar is); the player hangs under it in the same box
function phRpPlayerHTML() {
  return `<div class="ph-io ph-riff" data-io="in">
    <div class="ph-rp-src"><span class="ph-io-k">IN</span><span class="ph-rp-kind">${phIco('note', 15)}Riff ·</span>
      <span class="ph-rp-name" id="ph-rp-name"></span>${phIco('down', 16)}</div>
    <div class="ph-rp-ctl"><button class="ph-rp-play" id="ph-rp-play" aria-label="Play or pause"></button>
      <canvas class="ph-rp-wave" id="ph-rp-wave" aria-label="Position: tap or drag"></canvas>
      <span class="ph-rp-time" id="ph-rp-time"></span>
      <button class="ph-rp-loop" id="ph-rp-loop" aria-label="Loop"></button></div></div>`;
}
function phMiniBuild() {
  const m = document.createElement('div');
  m.id = 'ph-mini'; m.hidden = true;
  m.innerHTML = `<button class="ph-rp-play" id="ph-mini-play" aria-label="Play or pause"></button>
    <button class="ph-mini-txt" id="ph-mini-txt"><b id="ph-mini-name"></b><span id="ph-mini-time"></span></button>
    <button class="ph-rp-loop" id="ph-mini-loop" aria-label="Loop"></button><i class="ph-mini-bar" id="ph-mini-bar"></i>`;
  document.body.append(m);
  const play = () => { if (phIsRiff()) send({ type: 'play', on: !lastT.playing }); };
  const loop = () => { if (lastT) send({ type: 'loop', on: !lastT.loop }); };
  $('ph-mini-play').onclick = play;
  $('ph-mini-loop').onclick = loop;
  $('ph-mini-txt').onclick = phSourceSheet;
  // the Board's player: its own buttons, not the row's tap (= the source sheet)
  const list = $('ph-list');
  list.addEventListener('pointerdown', e => {
    const t = e.target;
    if (t.closest('#ph-rp-play, #ph-rp-loop')) { e.stopPropagation(); return; }
    if (t.closest('#ph-rp-wave')) { e.stopPropagation(); phRpSeekStart(e); return; }
    if (t.closest('.ph-rp-ctl')) e.stopPropagation();          // the player's background: nothing
  }, true);
  list.addEventListener('click', e => {
    if (e.target.closest('#ph-rp-play')) play();
    else if (e.target.closest('#ph-rp-loop')) loop();
  });
}
// seeking on the waveform: the bar follows the finger, the Pi jumps on release (and ~8 times a second while dragging)
function phRpSeekStart(e) {
  const cv = $('ph-rp-wave');
  if (!cv || !lastT || !lastT.src_len) return;
  e.preventDefault();
  const at = ev => { const b = cv.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - b.left) / b.width)) * lastT.src_len; };
  let last = 0;
  const move = ev => {
    phRpSeek = at(ev); phRpDraw();
    const now = performance.now();
    if (now - last > 120) { last = now; send({ type: 'seek', t: phRpSeek }); }
  };
  const up = ev => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    send({ type: 'seek', t: at(ev) });
    setTimeout(() => { phRpSeek = null; }, 300);       // until the Pi's position has caught up
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  move(e);
}
async function phRpWave(id) {
  phRpWaveFor = id; phRpPeaks = [];
  if (!id || id === 'guitar' || id === 'rec:take') return;
  try {
    const r = await fetch('/riffs/wave?n=120&id=' + encodeURIComponent(id));
    const j = await r.json();
    if (phRpWaveFor === id) { phRpPeaks = j.peaks || []; phRpDraw(); }
  } catch (x) { /* a plain bar */ }
}
function phRpDraw() {
  const cv = $('ph-rp-wave');
  if (!cv || !cv.offsetParent || !lastT) return;
  const [ctx, w, h] = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const len = lastT.src_len || 0, pos = phRpSeek != null ? phRpSeek : Math.min(lastT.src_pos || 0, len);
  const f = len ? pos / len : 0, x = f * w;
  const played = getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim() || '#FF8A3D';
  const rest = C.border2 || '#3A4658';
  if (phRpPeaks.length) {
    const n = phRpPeaks.length, bw = w / n;
    for (let i = 0; i < n; i++) {
      const bh = Math.max(2, phRpPeaks[i] * (h - 2));
      ctx.fillStyle = (i + 0.5) * bw <= x ? played : rest;
      ctx.fillRect(i * bw + bw * 0.2, (h - bh) / 2, Math.max(1, bw * 0.6), bh);
    }
  } else {
    ctx.fillStyle = rest; ctx.fillRect(0, h / 2 - 2, w, 4);
    ctx.fillStyle = played; ctx.fillRect(0, h / 2 - 2, x, 4);
  }
  ctx.fillStyle = C.text || '#EEF3F8'; ctx.fillRect(Math.min(w - 2, Math.max(0, x - 1)), 0, 2, h);
}
const phPlayIco = on => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${on
  ? '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>'
  : '<path d="M8 5v14l11-7z" fill="currentColor"/>'}</svg>`;
const phLoopIco = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>';
// every frame (showTransport): the source changed = redraw the Board; otherwise only the player's parts
function phTransport(m) {
  const src = m.src || 'guitar';
  if (src !== phRpSrc) {
    phRpSrc = src;
    phRpWave(src);
    document.documentElement.classList.toggle('ph-riffing', src !== 'guitar');
    if (view === 'board' && !phMore) renderPhoneBoard();
  }
  const riff = src !== 'guitar';
  const showMini = riff && !(view === 'board' && !phMore) && !document.documentElement.classList.contains('ph-st-land') && !stage.locked;
  const mini = $('ph-mini');
  if (mini.hidden === showMini) { mini.hidden = !showMini; document.documentElement.classList.toggle('ph-mini-on', showMini); }
  if (!riff) return;
  const len = m.src_len || 0, pos = phRpSeek != null ? phRpSeek : Math.min(m.src_pos || 0, len);
  const time = len ? mmss(pos) + ' / ' + mmss(len) : '', name = phRiffLabel(src);
  const set = (id, prop, v) => { const el = $(id); if (el && el[prop] !== v) el[prop] = v; };
  for (const id of ['ph-rp-play', 'ph-mini-play']) {
    const el = $(id);
    if (el && el.dataset.on !== String(!!m.playing)) { el.dataset.on = String(!!m.playing); el.innerHTML = phPlayIco(!!m.playing); el.setAttribute('aria-label', m.playing ? 'Pause' : 'Play'); }
  }
  for (const id of ['ph-rp-loop', 'ph-mini-loop']) {
    const el = $(id);
    if (el) { if (!el.innerHTML) el.innerHTML = phLoopIco; el.setAttribute('aria-pressed', String(!!m.loop)); }
  }
  set('ph-rp-name', 'textContent', name); set('ph-rp-time', 'textContent', time);
  set('ph-mini-name', 'textContent', name); set('ph-mini-time', 'textContent', time + (time ? ' · riff' : 'riff'));
  const bar = $('ph-mini-bar');
  if (bar) bar.style.width = (len ? pos / len * 100 : 0).toFixed(2) + '%';
  phRpDraw();
}

// ------------------------------------------------------------ the Riffs page
// Artboards 14, 28, 29, from More > Riffs and recording: record the dry
// guitar (3 s count-in, up to 30 s; then name it and save it, or discard it),
// add a file from this phone, my riffs and the built-in ones (tap = play it
// as the source; hold = delete it).
let phRfMsg = '', phRfState = '';
function phRiffsOpen() {
  let pg = $('ph-riffs');
  if (!pg) { pg = document.createElement('div'); pg.id = 'ph-riffs'; pg.className = 'ph-page'; document.body.append(pg); }
  pg.innerHTML = `<div class="ph-ed-top"><button class="ph-hbtn" id="ph-rf-back" aria-label="Back">${phIco('back', 20)}</button><h2>Riffs</h2></div>
    <div id="ph-rf-rec"></div>
    <div class="ph-eye ph-ed-eye">ADD FROM THIS PHONE</div>
    <button class="ph-pv-wide ph-ed-wide" id="ph-rf-pick">Choose a file…</button><input type="file" id="ph-rf-file" accept="audio/*,.wav,.mp3,.flac,.m4a,.aac,.ogg" hidden>
    <p class="ph-ed-hint" id="ph-rf-msg">WAV, MP3, FLAC… up to 20 MB, at most 3 min.</p>
    <div id="ph-rf-lists"></div>`;
  pg.hidden = false;
  document.documentElement.classList.add('ph-riffs-on');
  phRfState = '';
  phLayerOpen(phRiffsClose);
  $('ph-rf-back').onclick = () => { phLayerDone(); phRiffsClose(); };
  $('ph-rf-pick').onclick = () => $('ph-rf-file').click();
  $('ph-rf-file').onchange = () => { const f = $('ph-rf-file').files[0]; if (f) phRfUpload(f); };
  send({ type: 'sources' });
  phRiffsRender();
}
function phRiffsClose() {
  const pg = $('ph-riffs');
  if (pg) { pg.hidden = true; pg.innerHTML = ''; }
  document.documentElement.classList.remove('ph-riffs-on');
}
const phRiffsOpenNow = () => { const pg = $('ph-riffs'); return !!pg && !pg.hidden; };
function phRiffsRender() {
  if (!phRiffsOpenNow()) return;
  phRfRec(lastT || {});
  const cur = lastT && lastT.src;
  const row = s => `<button class="ph-rf-row${s.id === cur ? ' cur' : ''}" data-id="${esc(s.id)}"${s.why ? ' disabled' : ''}>
      <i class="ph-rf-dot"></i><span class="ph-rf-txt"><b>${esc(phRiffName(s.name))}</b>
      <small>${esc(s.why || [s.secs != null ? mmss(s.secs) : '', s.mine ? 'my riff' : 'built in'].filter(Boolean).join(' · '))}</small></span>
      ${s.id === cur ? '<span class="ph-rf-src">SOURCE</span>' : ''}</button>`;
  const mine = (riffList || []).filter(s => s.mine), built = (riffList || []).filter(s => s.builtin);
  const html = `<div class="ph-eye ph-ed-eye">MY RIFFS</div>
    ${mine.length ? `<div class="ph-group">${mine.map(row).join('')}</div>` : '<p class="ph-ed-hint">No riffs of your own yet: record one or add a file.</p>'}
    <div class="ph-eye ph-ed-eye">BUILT IN</div>
    ${built.length ? `<div class="ph-group">${built.map(row).join('')}</div>` : '<p class="ph-ed-hint">All built-in riffs are deleted.</p>'}`;
  const box = $('ph-rf-lists');
  if (box.dataset.html !== html) {
    box.dataset.html = html; box.innerHTML = html;
    for (const b of box.querySelectorAll('.ph-rf-row')) {
      phHold(b, () => phRfDelete(b.dataset.id));
      b.onclick = () => { if (!b.dataset.held) send({ type: 'source', id: b.dataset.id }); };
    }
  }
}
function phRfDelete(id) {
  const s = (riffList || []).find(r => r.id === id);
  if (!s) return;
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody';
  body.innerHTML = `<p>${s.mine ? 'Deletes the file from riffs/ on ' + THE_PI + ', for good.' : id === 'take' ? 'Deletes od_take1.wav on ' + THE_PI + ', for good.' : 'Removes it from the app, for good.'}</p>
    <button class="ph-pv-wide ph-ed-wide ph-ed-del" data-a="go">Delete ${esc(phRiffName(s.name))}</button>`;
  phOpenSheet({ eyebrow: 'RIFF', title: phRiffName(s.name), body });
  body.querySelector('[data-a=go]').onclick = () => { phCloseSheet(); send({ type: 'riff_delete', id }); };
}
async function phRfUpload(file) {
  const msg = $('ph-rf-msg'), say = (t, c = '') => { if (msg) { msg.textContent = t; msg.className = 'ph-ed-hint ' + c; } };
  if (file.size > UPLOAD_MAX) { say(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB: the limit is 20 MB.`, 'bad'); return; }
  say(`Uploading and converting ${file.name}…`);
  $('ph-rf-pick').disabled = true;
  try {
    const r = await fetch('/riffs/upload?name=' + encodeURIComponent(file.name),
      { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
    const j = await r.json().catch(() => ({ error: THE_PI + ' gave no answer (' + r.status + ')' }));
    if (!r.ok) throw new Error(j.error || r.status);
    say(`Added ${j.id.slice(5)}: playing it now.`, 'ok');
    send({ type: 'source', id: j.id });
  } catch (e) {
    say('Not added: ' + (e instanceof TypeError ? 'the upload was cut off (file too big, or ' + THE_PI + ' is offline)' : e.message), 'bad');
  } finally {
    if ($('ph-rf-pick')) $('ph-rf-pick').disabled = false;
    if ($('ph-rf-file')) $('ph-rf-file').value = '';
  }
}
// the recording card: idle / count-in / recording / the take (name, Save, Discard)
function phRfRec(m) {
  const box = $('ph-rf-rec');
  if (!box) return;
  const r = m.rec || {};
  const state = r.on ? 'recording' : countdown ? 'countdown' : r.take != null ? 'take' : 'idle';
  if (state !== phRfState) {
    phRfState = state;
    if (state === 'idle') box.innerHTML = `<div class="ph-eye ph-ed-eye">RECORD THE GUITAR</div>
      <div class="ph-rf-card"><button class="ph-rf-recbtn" id="ph-rf-recbtn" aria-label="Record"><i></i></button>
        <p>The dry guitar (before the board), up to ${r.max || 30} s, after a 3 s count-in. Then name it and save it, or discard it.</p></div>
      <p class="ph-ed-hint bad" id="ph-rf-why"></p>`;
    else if (state === 'countdown') box.innerHTML = `<div class="ph-eye ph-ed-eye">GET READY</div>
      <div class="ph-rf-card ph-rf-live"><b class="ph-rf-count" id="ph-rf-count"></b><p>Get ready to play…</p>
        <button class="ph-pv-wide" id="ph-rf-cancel">Cancel</button></div>`;
    else if (state === 'recording') box.innerHTML = `<div class="ph-eye ph-ed-eye">RECORDING THE GUITAR</div>
      <div class="ph-rf-card ph-rf-live ph-rf-col"><div class="ph-rf-clock"><i class="ph-rf-reddot"></i><b id="ph-rf-secs"></b><span id="ph-rf-max"></span></div>
        <div class="ph-rf-prog"><i id="ph-rf-prog"></i></div>
        <p>The dry guitar, before the board. (A 3 s count-in ran first: 3, 2, 1.)</p>
        <p class="ph-ed-hint bad" id="ph-rf-clip" hidden>CLIP: turn the guitar input's gain down on the interface and record again</p>
        <button class="ph-rf-stop" id="ph-rf-stop"><i></i>Stop</button></div>`;
    else box.innerHTML = `<div class="ph-eye ph-ed-eye" id="ph-rf-takeh">YOUR TAKE</div>
      <div class="ph-rf-card ph-rf-col"><p>It plays now as the source, looped, through the board. Name it and save it, or discard it.</p>
        <label class="ph-ed-f"><span class="ph-eye">NAME</span><input id="ph-rf-name" maxlength="40" placeholder="e.g. slow blues" autocomplete="off"></label>
        <div class="ph-ed-btns"><button class="ph-pv-wide ph-ed-del" id="ph-rf-discard">Discard</button><button class="ph-save" id="ph-rf-save">Save</button></div></div>`;
    const on = (id, f) => { const el = $(id); if (el) el.onclick = f; };
    on('ph-rf-recbtn', () => { startCountdown(); phRfRec(lastT || {}); });
    on('ph-rf-cancel', () => { stopCountdown(); phRfRec(lastT || {}); });
    on('ph-rf-stop', () => send({ type: 'rec_stop' }));
    on('ph-rf-save', () => send({ type: 'rec_save', name: $('ph-rf-name').value.trim().replace(/\s+/g, '_') }));
    on('ph-rf-discard', () => send({ type: 'rec_discard' }));
  }
  if (state === 'idle') {
    const why = m.audio ? recBlocked(m) : 'connecting…';
    $('ph-rf-recbtn').disabled = !!why;
    if ($('ph-rf-why').textContent !== why) $('ph-rf-why').textContent = why;
  } else if (state === 'countdown') {
    $('ph-rf-count').textContent = countdown.n;
  } else if (state === 'recording') {
    $('ph-rf-secs').textContent = mmss(r.secs || 0);
    $('ph-rf-max').textContent = ' / ' + mmss(r.max || 30);
    $('ph-rf-prog').style.width = Math.min(100, (r.secs || 0) / (r.max || 30) * 100).toFixed(1) + '%';
    $('ph-rf-clip').hidden = !(r.peak >= 0.99);
  } else {
    const t = 'YOUR TAKE · ' + mmss(r.take || 0) + (r.peak >= 0.99 ? ' · IT CLIPPED' : '');
    if ($('ph-rf-takeh').textContent !== t) $('ph-rf-takeh').textContent = t;
  }
}

// ------------------------------------------------------- unsaved changes
// Switching presets (or New preset) with unsaved changes: the laptop's
// question as a bottom sheet (2026-12-07): what happens, the question,
// one row per changed pedal in its type colour, then Save and switch (orange),
// Switch without saving (red), and the sheet's own Cancel. Resolves true when
// the board may be replaced (saved first if asked), false to stay.
function phLeaveBoard(why, go = 'Save and switch') {
  if (!S.preset.edited) return Promise.resolve(true);
  const cur = presetById(S.preset.id);
  const plain = String(why).replace(/<[^>]*>/g, '');
  const m = plain.match(/switching to (.+)\.$/);
  const eyebrow = m ? 'SWITCHING TO ' + m[1].toUpperCase() : 'NEW PRESET';
  const drop = go === 'Save and switch' ? 'Switch without saving' : 'Continue without saving';
  const kindOf = c => { const p = c.id && S.pedals[c.id]; return p ? typeOf(p.kind)[0] : 'var(--dim)'; };
  const changes = S.preset.changes || [];
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (done) return; done = true; resolve(v); };
    const body = document.createElement('div');
    body.className = 'ph-lv';
    body.innerHTML = (cur && changes.length ? `<div class="ph-lv-rows">${changes.map(c => `<div class="ph-sv-row" style="--c:${kindOf(c)}"><i></i>
        <b>${esc(c.pedal)}</b><small>${esc(c.what)}</small></div>`).join('')}</div>`
      : cur ? '' : '<p class="ph-lv-note">This board isn\'t saved as a preset.</p>')
      + `<div class="ph-lv-btns"><button class="ph-save ph-ed-wide" data-a="save">${esc(go)}</button>
        <button class="ph-pv-wide ph-ed-wide ph-ed-del" data-a="drop">${esc(drop)}</button></div>`;
    phOpenSheet({ eyebrow, title: cur ? `Save changes to ${cur.name}?` : 'Save this board as a preset?', body, onClose: () => finish(false) });
    body.querySelector('[data-a=drop]').onclick = () => { finish(true); phCloseSheet(); };
    body.querySelector('[data-a=save]').onclick = async () => {
      done = true; phCloseSheet();
      if (cur) { send({ type: 'preset_save', id: cur.id }); resolve(true); return; }
      const name = await askSaveAsName();
      if (!name) { resolve(false); return; }           // Save as… cancelled: stay on this board
      send({ type: 'preset_save_as', name });
      resolve(true);
    };
  });
}

// ------------------------------------------------- Devices / About pages
// From More (2026-12-07: the Settings items live in More): the laptop's
// Devices and About drawn into a phone page (‹ back, title), kept up to date.
let phSetKind = null;
function phSetPage(kind) {
  let pg = $('ph-setp');
  if (!pg) { pg = document.createElement('div'); pg.id = 'ph-setp'; pg.className = 'ph-page'; document.body.append(pg); }
  phSetKind = kind;
  pg.innerHTML = `<div class="ph-ed-top"><button class="ph-hbtn" id="ph-sp-back" aria-label="Back">${phIco('back', 20)}</button>
    <h2>${kind === 'devices' ? 'Devices' : 'About'}</h2></div><div class="ph-sp-body setpanel-like" id="ph-sp-body"></div>`;
  pg.hidden = false;
  phLayerOpen(phSetClose);
  $('ph-sp-back').onclick = () => { phLayerDone(); phSetClose(); };
  phSetRender();
  if (kind === 'about') phAboutPoll();
}
function phSetClose() {
  const pg = $('ph-setp');
  if (pg) { pg.hidden = true; pg.innerHTML = ''; }
  phSetKind = null;
  clearTimeout(phAboutT);
  if (phMore) renderMore();
}
function phSetRender() {
  const box = $('ph-sp-body');
  if (!box) return;
  if (phSetKind === 'devices') renderDevices(box); else renderAbout(box);
  const fix = (id, f) => { const b = box.querySelector(id); if (b) b.onclick = f; };
  fix('#set-close', phSetClose); fix('#set-back', phSetClose);
  if (phSetKind === 'devices') devMeter();
}
let phAboutT = null;
function phAboutPoll() {
  clearTimeout(phAboutT);
  if (phSetKind !== 'about') return;
  send({ type: 'about' });
  phAboutT = setTimeout(phAboutPoll, 2000);
}
// Back to defaults: asks first (the same reset as the laptop's)
function phResetSheet() {
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody';
  body.innerHTML = `<p>Theme, colours and the other display settings go back to how they came. Presets, pedals and riffs stay.</p>
    <button class="ph-pv-wide ph-ed-wide ph-ed-del" data-a="go">Back to defaults</button>`;
  phOpenSheet({ eyebrow: 'SETTINGS', title: 'Back to defaults?', body });
  body.querySelector('[data-a=go]').onclick = () => {
    phCloseSheet();
    const keep = { libFilters: SETTINGS.libFilters, stageMode: SETTINGS.stageMode, stageLayout: SETTINGS.stageLayout, stageKnobs: SETTINGS.stageKnobs };
    Object.assign(SETTINGS, SETTINGS_DEFAULT, keep);
    send({ type: 'settings', values: SETTINGS });
    settingsChanged();
    renderMore();
  };
}

// ------------------------------------------------ pages over pages: back
// About, Devices, Riffs and Edit pedal open over another screen; each adds a
// history step (same address), so the iPhone's swipe back (and ‹) closes just
// that page instead of leaving to the screen before (2026-12-07).
let phLayerClose = null;
function phLayerOpen(close) { if (!phLayerClose) history.pushState({ phLayer: 1 }, ''); phLayerClose = close; }
// closed by its own ‹, Save, Delete…: take the extra history step back too
function phLayerDone() { if (phLayerClose) { phLayerClose = null; history.back(); } }
window.addEventListener('popstate', () => { if (phLayerClose) { const f = phLayerClose; phLayerClose = null; f(); } });

// ------------------------------------------------------------ Edit pedal
// A USER pedal's own page (artboard 33), in place of the laptop's Edit pedal
// window: the settings (··· = Rename, Make default, Delete; each saved at once),
// the pedal's fields (saved with Save) and Delete pedal…. The setting knob and
// new settings from .nam files stay on a bigger screen (2026-12-06).
const PH_KINDS_FIRST = ['boost', 'overdrive', 'distortion', 'fuzz', 'amp'];
let phEd = null;                     // {type, kind, usage}
function phEditPedal(type, draft = null) {
  const e = upLibEntry(type);
  if (!e || !e.user) return;
  const v = draft || { name: e.name, short_name: e.user.short_name, kind: e.kind, description: e.description,
                       source: e.source, learn: e.user.learn || e.learn };
  phCloseSheet();
  let pg = $('ph-edit');
  if (!pg) { pg = document.createElement('div'); pg.id = 'ph-edit'; pg.className = 'ph-page'; document.body.append(pg); }
  phEd = { type, kind: v.kind, usage: null };
  pg.innerHTML = `<div class="ph-ed-top"><button class="ph-hbtn" id="ph-ed-back" aria-label="Back">${phIco('back', 20)}</button>
      <h2>Edit pedal</h2><button class="ph-save" id="ph-ed-save">Save</button></div>
    <div class="ph-eye ph-ed-eye" id="ph-ed-sets-h">SETTINGS</div>
    <div class="ph-group" id="ph-ed-sets"></div>
    <p class="ph-ed-hint">Setting knob and new settings from .nam files: on a bigger screen.</p>
    ${phEdField('ph-ed-name', 'Name', v.name, { req: true })}
    <div class="ph-ed-f"><span class="ph-ed-l">Type <i>sets the colour</i></span><div class="ph-ed-kinds" id="ph-ed-kinds"></div></div>
    ${phEdField('ph-ed-short', 'Name on the Board card', v.short_name, { max: 14, hint: 'optional, up to 14 letters' })}
    ${phEdField('ph-ed-desc', 'Description', v.description, { max: 400, area: true, hint: 'optional' })}
    ${phEdField('ph-ed-source', 'Credit', v.source, { max: 80, hint: 'optional' })}
    ${phEdField('ph-ed-learn', "You'll learn", v.learn, { max: 120, hint: 'optional' })}
    <p class="ph-ed-msg" id="ph-ed-msg" role="alert"></p>
    <button class="ph-pv-wide ph-ed-wide ph-ed-del" id="ph-ed-delete">Delete pedal…</button>`;
  pg.hidden = false;
  document.documentElement.classList.add('ph-edit-on');
  pg.scrollTop = 0;
  phEdKinds();
  phEdSets();
  upUsage(type).then(u => { if (phEd && phEd.type === type) { phEd.usage = u; phEdSets(); } });
  phLayerOpen(phEditClose);
  $('ph-ed-back').onclick = () => { phLayerDone(); phEditClose(); };
  $('ph-ed-delete').onclick = () => { phLayerDone(); phEditClose(); deleteUserPedal(type); };
  $('ph-ed-save').onclick = async () => {
    const f = phEdRead();
    if (!f.name) { phEdMsg('A pedal needs a name.', 'bad'); return; }
    phEdMsg('Saving…');
    try { await upRequest({ type: 'upedal_update', fx: type, ...f }); phLayerDone(); phEditClose(); transportNote(`Saved ${f.name}`); }
    catch (err) { phEdMsg(err.message, 'bad'); }
  };
}
const phEdField = (id, label, value, { max = 40, hint = '', area = false, req = false } = {}) =>
  `<label class="ph-ed-f" for="${id}"><span class="ph-ed-l">${esc(label)}${req ? ' <b>required</b>' : ''}${hint ? ` <i>${esc(hint)}</i>` : ''}</span>
    ${area ? `<textarea id="${id}" maxlength="${max}" rows="3">${esc(value || '')}</textarea>`
           : `<input id="${id}" maxlength="${max}" autocomplete="off" value="${esc(value || '')}">`}</label>`;
function phEdRead() {
  const g = id => $(id).value.trim();
  return { name: g('ph-ed-name'), short_name: g('ph-ed-short'), kind: phEd.kind, description: g('ph-ed-desc'),
           source: g('ph-ed-source'), learn: g('ph-ed-learn') };
}
function phEdMsg(t, cls = '') { const m = $('ph-ed-msg'); if (m) { m.textContent = t; m.className = 'ph-ed-msg ' + cls; } }
function phEditClose() {
  const pg = $('ph-edit');
  if (pg) { pg.hidden = true; pg.innerHTML = ''; }
  document.documentElement.classList.remove('ph-edit-on');
  phEd = null;
}
// Type: the five common ones as chips (plus the chosen one), the rest under More…
function phEdKinds() {
  const box = $('ph-ed-kinds'), k = phEd.kind;
  const shown = PH_KINDS_FIRST.includes(k) ? PH_KINDS_FIRST : [...PH_KINDS_FIRST, k];
  const chip = kk => { const c = typeOf(kk)[0];
    return `<button type="button" class="ph-chip" data-kind="${kk}" aria-pressed="${kk === k}" style="--c:${c}"><i style="background:${c}"></i>${esc(TYPES[kk][4])}</button>`; };
  box.innerHTML = shown.map(chip).join('') + '<button type="button" class="ph-chip" data-more="1"><i></i>More…</button>';
  for (const b of box.querySelectorAll('[data-kind]')) b.onclick = () => { phEd.kind = b.dataset.kind; phEdKinds(); };
  box.querySelector('[data-more]').onclick = () => phOpenSheet({ eyebrow: 'TYPE', title: 'Sets the colour',
    items: Object.keys(TYPES).map(kk => ({ label: TYPES[kk][4], cur: kk === phEd.kind, act: () => { phEd.kind = kk; phEdKinds(); } })) });
}
// the settings, drawn again after every change
function phEdSets() {
  const cur = upLibEntry(phEd.type);
  if (!cur || !cur.user) { phEditClose(); return; }
  const u = phEd.usage, def = cur.user.default, sets = cur.user.settings;
  $('ph-ed-sets-h').textContent = 'SETTINGS' + (u ? ` · USED IN ${u.presets.length} PRESET${u.presets.length === 1 ? '' : 'S'}` : '');
  const box = $('ph-ed-sets');
  box.innerHTML = sets.map(st => {
    const ps = (u && u.settings[st.file]) || [], nb = (u && u.board_settings[st.file]) || 0;
    const sub = [st.us != null ? Math.round(st.us) + ' µs per block' : '', ps.length ? `in ${ps.length} preset${ps.length === 1 ? '' : 's'}` : '',
      nb ? 'on the board now' : ''].filter(Boolean).join(' · ');
    return `<button class="ph-ed-set" data-file="${esc(st.file)}"><span class="ph-ed-sn"><b>${esc(st.name)}</b>${st.file === def ? '<small class="ph-ed-def">DEFAULT</small>' : ''}
      <small class="ph-ed-sub">${esc(sub)}</small></span><span class="ph-ed-dots" aria-hidden="true">···</span></button>`;
  }).join('');
  for (const b of box.querySelectorAll('.ph-ed-set')) b.onclick = () => phEdSetMenu(sets.find(s => s.file === b.dataset.file), def);
}
async function phEdAct(m) {
  phEdMsg('Saving…');
  try { const r = await upRequest(m); phEdMsg(''); phEd.usage = await upUsage(phEd.type); phEdSets(); return r; }
  catch (err) { phEdMsg(err.message, 'bad'); return null; }
}
function phEdSetMenu(st, def) {
  if (!st) return;
  const isDef = st.file === def, type = phEd.type;
  phOpenSheet({ eyebrow: 'SETTING', title: st.name, items: [
    { label: 'Rename…', ico: 'rename', act: () => phEdRename(st) },
    { label: isDef ? 'Default setting' : 'Make default', ico: 'save', disabled: isDef, act: () => phEdAct({ type: 'upedal_setting_default', fx: type, file: st.file }) },
    { label: isDef ? "The default can't be deleted" : 'Delete…', ico: 'trash', danger: true, disabled: isDef, act: () => phEdDelete(st, def) },
  ] });
}
function phEdRename(st) {
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody';
  body.innerHTML = `<input class="ph-ed-in" maxlength="40" value="${esc(st.name)}" aria-label="New name">
    <button class="ph-save ph-ed-wide" data-a="ok">Rename</button>`;
  phOpenSheet({ eyebrow: 'RENAME SETTING', title: st.name, body });
  const inp = body.querySelector('input');
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
  body.querySelector('[data-a=ok]').onclick = () => {
    const name = inp.value.trim();
    phCloseSheet();
    if (name && name !== st.name) phEdAct({ type: 'upedal_setting_rename', fx: phEd.type, file: st.file, name });
  };
}
function phEdDelete(st, def) {
  const u = phEd.usage, ps = (u && u.settings[st.file]) || [], nb = (u && u.board_settings[st.file]) || 0;
  const cur = upLibEntry(phEd.type), defName = ((cur.user.settings.find(x => x.file === def)) || {}).name || 'the default';
  const body = document.createElement('div');
  body.className = 'ph-ed-sheetbody';
  body.innerHTML = `<p>Its capture file is deleted from ${THE_PI}; this can't be undone.</p>
    ${ps.length ? `<p>${ps.length === 1 ? 'This preset plays it and will switch' : `These ${ps.length} presets play it and will switch`} to <b>${esc(defName)}</b>:</p>
      <ul>${ps.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p>No preset plays it.</p>'}
    ${nb ? `<p>The pedal on the board plays it now: it switches to <b>${esc(defName)}</b> too.</p>` : ''}
    <button class="ph-pv-wide ph-ed-wide ph-ed-del" data-a="go">Delete setting</button>`;
  phOpenSheet({ eyebrow: 'DELETE SETTING', title: st.name, body });
  body.querySelector('[data-a=go]').onclick = async () => {
    phCloseSheet();
    const r = await phEdAct({ type: 'upedal_setting_delete', fx: phEd.type, file: st.file });
    if (r) transportNote(`Deleted the setting ${st.name}`);
  };
}

// --------------------------------------------------------- the More page
function renderMore() {
  phMoreKey = '';                                       // the page is drawn again: its numbers too
  const live = !!lastT && lastT.audio === 'live';
  const on = live && lastT.dest !== 'browser';
  const src = (lastT && lastT.src) || 'guitar';
  const s = (riffList || []).find(r => r.id === src);
  const srcTxt = src === 'guitar' ? 'Guitar' + (live ? ' · live' : '') : phRiffName(s ? s.name : src.replace(/^riff:/, ''));
  const c = PH.choice();
  const seg = (k, l) => `<button data-layout="${k}" aria-pressed="${c === k}">${l}</button>`;
  $('ph-more').innerHTML = `<div class="ph-more-top"><h1>More</h1>
      <button class="ph-hbtn" id="ph-more-close" aria-label="Close">${phIco('close', 18)}</button></div>
    <div class="ph-eye ph-sec">SOUND</div>
    <div class="ph-group">
      <button class="ph-mrow" id="ph-m-src">${phIco('source')}<span class="ph-ml">Source</span><span class="ph-mv">${esc(srcTxt)}</span>${phIco('chev', 16)}</button>
      <button class="ph-mrow" id="ph-m-riffs">${phIco('riffs')}<span class="ph-ml">Riffs and recording</span><span class="ph-mv">${esc(lastT && lastT.rec && lastT.rec.on ? 'recording' : String((riffList || []).length || ''))}</span>${phIco('chev', 16)}</button>
      <button class="ph-mrow" id="ph-m-iface" ${live ? '' : 'disabled'}>${phIco('iface')}<span class="ph-ml">${live ? esc(devShort()) : 'No audio interface'}</span>
        <span class="ph-sw2${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="Interface sound"><i></i></span></button>
      <button class="ph-mrow" id="ph-m-vol">${phIco('phone')}<span class="ph-ml">This phone</span><span class="ph-mv" id="ph-m-voltxt"></span>${phIco('chev', 16)}</button>
    </div>
    <div class="ph-eye ph-sec">PLAYING</div>
    <div class="ph-group">
      <div class="ph-layout"><div>Layout on this device</div>
        <div class="ph-seg" role="group" aria-label="Layout on this device">${seg('auto', 'Automatic')}${seg('phone', 'Phone')}${seg('desktop', 'Desktop')}</div></div>
    </div>
    <div class="ph-eye ph-sec">APPEARANCE</div>
    <div class="ph-group"><div class="ph-mrow ph-mrow-static">${phIco('theme')}<span class="ph-ml">Theme</span>
      <div class="ph-seg ph-seg-sm" role="group" aria-label="Theme">${['dark', 'light'].map(t =>
        `<button data-theme-set="${t}" aria-pressed="${(SETTINGS.theme || 'dark') === t}">${t === 'dark' ? 'Dark' : 'Light'}</button>`).join('')}</div></div>
      ${S.hello && S.hello.cpu_meter ? `<div class="ph-mrow ph-mrow-static">${phIco('engine')}<span class="ph-ml">CPU meter<small>Shown on the Board</small></span>
      <div class="ph-seg ph-seg-sm" role="group" aria-label="CPU meter">${['off', 'on'].map(v =>
        `<button data-cpu-set="${v}" aria-pressed="${(SETTINGS.cpuMeter || 'off') === v}">${v === 'on' ? 'On' : 'Off'}</button>`).join('')}</div></div>` : ''}</div>
    <div class="ph-eye ph-sec">SETUP</div>
    <div class="ph-group">
      <button class="ph-mrow" id="ph-m-dev">${phIco('iface')}<span class="ph-ml">Devices<small>${esc(live && S.dev ? devShort() + ' · guitar on input ' + ((S.dev.input || 0) + 1) : 'No audio interface')}</small></span>${phIco('chev', 16)}</button>
      <div class="ph-mrow ph-mrow-static ph-soon">${phIco('engine')}<span class="ph-ml">Audio engine<small>Sample rate, block size, latency</small></span><span class="ph-soon-tag">SOON</span></div>
      <div class="ph-mrow ph-mrow-static ph-soon">${phIco('controls')}<span class="ph-ml">Controls<small>Footswitch, MIDI</small></span><span class="ph-soon-tag">SOON</span></div>
    </div>
    <div class="ph-eye ph-sec">XUPEDAL</div>
    <div class="ph-group">
      <button class="ph-mrow" id="ph-m-about">${phIco('info')}<span class="ph-ml">About${updateNewer() ? '<i class="upd-dot" title="A new version is available"></i>' : ''}<small>Version, credits, engine and ${HOST === 'desktop' ? 'this computer' : 'this Pi'}</small></span>${phIco('chev', 16)}</button>
    </div>
    <div class="ph-stats" id="ph-stats"></div>
    <div class="ph-more-foot"><span>Saved on ${THE_PI}</span><button class="ph-pv-wide" id="ph-m-reset">Back to defaults</button></div>`;
  $('ph-more-close').onclick = phCloseMore;
  $('ph-m-src').onclick = phSourceSheet;
  $('ph-m-riffs').onclick = phRiffsOpen;
  $('ph-m-iface').onclick = () => send({ type: 'iface', on: !on });
  $('ph-m-vol').onclick = phOutSheet;
  for (const b of $('ph-more').querySelectorAll('[data-theme-set]')) b.onclick = () => { setSetting('theme', b.dataset.themeSet); renderMore(); };
  for (const b of $('ph-more').querySelectorAll('[data-cpu-set]')) b.onclick = () => { setSetting('cpuMeter', b.dataset.cpuSet); renderMore(); };
  $('ph-m-dev').onclick = () => phSetPage('devices');
  $('ph-m-about').onclick = () => phSetPage('about');
  $('ph-m-reset').onclick = phResetSheet;
  for (const b of $('ph-more').querySelectorAll('[data-layout]')) b.onclick = () => { setLayoutChoice(b.dataset.layout); renderMore(); };
  moreStatus();
}
let phMoreKey = '';
function moreStatus() {
  const m = S.frame, up = ws && ws.readyState === 1;
  const live = up && m && m.audio === 'live';
  const cell = (k, v) => `<div><div class="ph-sk">${k}</div><div class="ph-sv">${v}</div></div>`;
  const h = S.hello;
  const html = cell('RATE', h ? h.rate / 1000 + ' kHz' : '–') + cell('BLOCK', h ? h.block : '–') +
    cell('CPU', m ? m.load.toFixed(0) + ' %' : '–') +
    cell('WORST', m ? `<span class="${m.cb_max_ms > 1.33 ? 'bad' : ''}">${m.cb_max_ms.toFixed(2)} ms</span>` : '–') +
    cell('DROPOUTS', live ? `<span class="${m.dropouts ? 'bad' : ''}">${m.dropouts}</span>` : '–') +
    cell('ENGINE', !up ? 'offline' : m ? esc(m.audio) : '–');
  if (html !== phMoreKey) { phMoreKey = html; $('ph-stats').innerHTML = html; }
  const vt = $('ph-m-voltxt');
  if (vt) { const t = browserOn ? volDb + ' dB' : 'off'; if (vt.textContent !== t) vt.textContent = t; }
  // the interface row follows the Pi (another device may switch it)
  const ib = $('ph-m-iface');
  if (ib && lastT) {
    const lv = lastT.audio === 'live', on = lv && lastT.dest !== 'browser';
    const sw = ib.querySelector('.ph-sw2');
    if (sw.getAttribute('aria-checked') !== String(on) || ib.disabled === lv) renderMore();
  }
}

// --------------------------------------------------------------- render
let phBuilt = false;
function phRender() {
  if (!phBuilt) return;
  phTabs();
  if (!S.hello || phDrag) return;                      // mid-drag: redrawn when the drag ends
  phPlugNew();
  if (view === 'board' && !phMore) renderPhoneBoard();
  phStageLand();
  if (view === 'stage' && !phMore) renderPhoneStage();
  if (view === 'pedal' && !phMore) renderPhonePedal();
  if (view === 'presets' && !phMore) renderPhonePresets();
  if (view === 'library' && !phMore) renderPhoneLibrary();
}
if (PH.on) {
  window.phoneRender = phRender;                    // called by app.js / presets.js
  window.addEventListener('DOMContentLoaded', () => { phBuild(); phBuilt = true; phRoute(); });
}
