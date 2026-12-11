// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Presets: the preset bar on the Board (prev/next, name with a list, "edited",
// Save, Save as…) and the Presets tab (list, notes, rename, duplicate,
// delete, export, import, New preset, which presets are on Stage, and a
// right-click menu that Stage's preset tiles share). The Pi keeps the files (presets/); this page only
// shows them and sends requests.

S.presets = [];                      // [{id, n, name, notes, updated, chain: [[type, bypass]], complete, stage: n or null}]
S.preset = { id: null, edited: true };
let presetSel = null;                // preset selected in the Presets tab
let notesTimer = null;

const presetById = id => S.presets.find(p => p.id === id);
const two = n => String(n).padStart(2, '0');

function gotPresets(m) {
  if (m.list) S.presets = m.list;
  if (m.state) S.preset = m.state;
  renderPresetBar();
  if (view === 'presets') renderPresets();
  if (view === 'stage') renderStage();
  if (view === 'board' && window.renderAside && S.hello) renderAside();   // the preset panel when nothing is selected
  if (window.phoneRender) phoneRender();               // phone layout only (phone.js)
}

// ---------------------------------------------------------------- dialog
// A small in-page dialog instead of confirm()/prompt(): same look, works the
// same on every browser. Resolves to true / the typed text, or null.
function askDialog({ title, text = '', input = null, ok = 'OK', danger = false }) {
  return new Promise(resolve => {
    const d = $('dialog');
    d.innerHTML = `<div class="dlg panel" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}
        ${input !== null ? `<input id="dlg-input" maxlength="60" autocomplete="off" value="${esc(input)}">` : ''}
        <div class="dlg-row"><button class="btn-line" id="dlg-cancel">Cancel</button>
        <button class="${danger ? 'btn-line danger' : 'btn-save'}" id="dlg-ok">${esc(ok)}</button></div></div>`;
    d.hidden = false;
    const inp = $('dlg-input');
    const done = v => { d.hidden = true; d.innerHTML = ''; document.removeEventListener('keydown', key); resolve(v); };
    const okv = () => inp ? (inp.value.trim() ? inp.value.trim() : null) : true;
    const key = e => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') { e.preventDefault(); const v = okv(); if (v !== null) done(v); } };
    document.addEventListener('keydown', key);
    $('dlg-cancel').onclick = () => done(null);
    $('dlg-ok').onclick = () => { const v = okv(); if (v !== null) done(v); else if (inp) inp.focus(); };
    d.onclick = e => { if (e.target === d) done(null); };
    (inp || $('dlg-ok')).focus();
    if (inp) inp.select();
  });
}

// A dialog with several choices. title/text are HTML (escape names first);
// buttons: [{label, value, cls}], the last one gets the focus. Resolves to the
// chosen value, or null (Cancel, Esc, a click outside).
function askChoice({ title, text = '', buttons }) {
  return new Promise(resolve => {
    const d = $('dialog');
    d.innerHTML = `<div class="dlg panel" role="dialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-text">
        <h2 id="dlg-title">${title}</h2>${text ? `<p class="dlg-text" id="dlg-text">${text}</p>` : ''}
        <div class="dlg-row">${buttons.map((b, i) => `<button class="${b.cls || 'btn-line'}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    d.hidden = false;
    const done = v => { d.hidden = true; d.innerHTML = ''; document.removeEventListener('keydown', key); resolve(v); };
    const key = e => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', key);
    d.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => done(buttons[+b.dataset.i].value); });
    d.onclick = e => { if (e.target === d) done(null); };
    const bs = d.querySelectorAll('[data-i]');
    bs[bs.length - 1].focus();
  });
}
// preset names inside a dialog: the one on the board in orange, the other in bold
// (a short name stays on one line; a long one may wrap)
const nameRef = (cls, n) => `<b class="${cls}${n.length <= 24 ? ' nowrap' : ''}">${esc(n)}</b>`;
const onBoardName = n => nameRef('ref-board', n);
const otherName = n => nameRef('ref-other', n);

// Load a preset; if the board has changes that aren't saved, ask first:
// save them (then switch), drop them, or stay.
async function loadPreset(id) {
  const p = presetById(id);
  if (!p) return false;
  if (id === S.preset.id) { if (S.preset.edited) revertPreset(); return true; }   // same preset: that's a Revert
  if (!await leaveBoard(`You're switching to ${otherName(p.name)}.`)) return false;
  send({ type: 'preset_load', id });           // the Pi handles messages in order: saved first, then loaded
  return true;
}
// The board is about to be replaced (load, New preset): unsaved changes? Ask:
// save them, drop them, or stay. Resolves to true when it may go ahead.
async function leaveBoard(why, go = 'Save and switch') {
  if (!S.preset.edited) return true;
  const cur = presetById(S.preset.id);
  const drop = go === 'Save and switch' ? 'Switch without saving' : 'Continue without saving';
  const changes = (S.preset.changes || []).map(c =>
    `<li><b>${esc(c.pedal)}</b><span>${esc(c.what)}</span></li>`).join('');
  const choice = await askChoice(cur ? {
    title: `Save changes to ${onBoardName(cur.name)}?`,
    text: `${why} Your changes to ${onBoardName(cur.name)} will be lost if you don't save them.` +
      (changes ? `</p><ul class="dlg-changes" aria-label="What changed">${changes}</ul><p class="dlg-text">` : ''),
    buttons: [{ label: 'Cancel', value: null }, { label: drop, value: 'drop', cls: 'btn-line danger' },
              { label: go, value: 'save', cls: 'btn-save' }],
  } : {
    title: 'Save this board as a preset?',
    text: `${why} This board isn't saved as a preset: it will be lost if you don't save it.`,
    buttons: [{ label: 'Cancel', value: null }, { label: drop, value: 'drop', cls: 'btn-line danger' },
              { label: go, value: 'save', cls: 'btn-save' }],
  });
  if (!choice) return false;
  if (choice === 'save') {
    if (cur) send({ type: 'preset_save', id: cur.id });
    else {
      const name = await askSaveAsName();
      if (!name) return false;                 // Save as… cancelled: stay on this board
      send({ type: 'preset_save_as', name });
    }
  }
  return true;
}
// New preset: a name, then an empty board (Guitar and Output) saved under it,
// and the Board opens to add pedals
async function newPreset() {
  if (!await leaveBoard("You're starting a new preset on an empty board.", 'Save and continue')) return;
  const np = await newPresetDialog();
  if (!np) return;
  send({ type: 'preset_new', ...np });
  location.hash = 'board';
}
// The New preset window: a name, an icon (with its colour, as in the icon
// picker) and whether it goes on Stage. Resolves to {name, icon, icon_color,
// stage}, or null (Cancel, Esc, a click outside).
function newPresetDialog() {
  return new Promise(resolve => {
    const d = $('dialog');
    let icon = '', color = '';
    d.innerHTML = `<div class="dlg dlg-new panel" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">New preset</h2>
        <p class="muted">It starts as an empty board: add pedals and cables on the Board, then Save.</p>
        <input id="dlg-input" maxlength="60" autocomplete="off" value="New preset" aria-label="Name">
        <span class="eyebrow">ICON</span>
        <div class="pr-icolors" role="radiogroup" aria-label="Icon colour">
          ${ICON_COLORS.map(([c, l]) => `<button class="pr-icolor${c ? '' : ' plain'}" data-color="${c}" role="radio" aria-checked="${c === ''}"
            title="${esc(l)}" aria-label="${esc(l)}" style="--sw:${c || 'var(--text)'}"></button>`).join('')}
        </div>
        <div class="pr-icons" role="radiogroup" aria-label="Preset icon">
          <button class="pr-icon none" data-icon="" role="radio" aria-checked="true" title="No icon" aria-label="No icon">×</button>
          ${PRESET_ICONS.map(([n, l]) => `<button class="pr-icon" data-icon="${n}" role="radio" aria-checked="false" title="${esc(l)}" aria-label="${esc(l)}">${iconSVG(n, 22)}</button>`).join('')}
        </div>
        <label class="dlg-check"><input type="checkbox" id="dlg-stage"> Show on Stage</label>
        <div class="dlg-row"><button class="btn-line" id="dlg-cancel">Cancel</button>
        <button class="btn-save" id="dlg-ok">Create</button></div></div>`;
    d.hidden = false;
    const inp = $('dlg-input');
    const done = v => { d.hidden = true; d.innerHTML = ''; document.removeEventListener('keydown', key); resolve(v); };
    const ok = () => {
      const name = inp.value.trim();
      if (!name) { inp.focus(); return; }
      done({ name, icon, icon_color: color, stage: $('dlg-stage').checked });
    };
    const key = e => {
      if (e.key === 'Escape') done(null);
      if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); ok(); }
    };
    document.addEventListener('keydown', key);
    d.querySelectorAll('.pr-icon').forEach(b => {
      b.onclick = () => { icon = b.dataset.icon; d.querySelectorAll('.pr-icon').forEach(x => x.setAttribute('aria-checked', String(x === b))); };
    });
    d.querySelectorAll('.pr-icolor').forEach(b => {
      b.onclick = () => {
        color = b.dataset.color;
        d.querySelectorAll('.pr-icolor').forEach(x => x.setAttribute('aria-checked', String(x === b)));
        d.querySelectorAll('.pr-icon .picon').forEach(svg => { svg.style.color = color; });
      };
    });
    $('dlg-cancel').onclick = () => done(null);
    $('dlg-ok').onclick = ok;
    d.onclick = e => { if (e.target === d) done(null); };
    inp.focus(); inp.select();
  });
}
async function askSaveAsName() {
  const cur = presetById(S.preset.id);
  return askDialog({ title: 'Save the board as a new preset', input: cur ? cur.name + ' 2' : '', ok: 'Save' });
}
async function saveAs() {
  const name = await askSaveAsName();
  if (name) send({ type: 'preset_save_as', name });
}
// Revert: reload the loaded preset as it was last saved, dropping the changes
async function revertPreset() {
  const cur = presetById(S.preset.id);
  if (!cur || !S.preset.edited) return;
  const ok = await askDialog({ title: `Revert ${cur.name}?`, text: 'The changes since the last Save are lost.', ok: 'Revert', danger: true });
  if (ok) send({ type: 'preset_load', id: cur.id });
}
async function renamePreset(id) {
  const p = presetById(id);
  if (!p) return;
  const name = await askDialog({ title: 'Rename preset', input: p.name, ok: 'Rename' });
  if (name && name !== p.name) send({ type: 'preset_rename', id: p.id, name });
}
async function deletePreset(id) {
  const p = presetById(id);
  if (!p) return;
  const ok = await askDialog({ title: `Delete ${p.name}?`, text: 'The preset file is deleted. The board itself stays as it is.' + (p.id === S.preset.id ? ' (It is the one loaded now.)' : ''), ok: 'Delete', danger: true });
  if (ok) send({ type: 'preset_delete', id: p.id });
}
const exportPreset = id => { location.href = '/presets/export?id=' + encodeURIComponent(id); };
const setOnStage = (id, on) => send({ type: 'preset_stage', id, on });
// icon colours: "" = each place's own default (as before: text colour in lists, orange on Stage)
const ICON_COLORS = [['', 'Default (as before)'], ['#FF8A3D', 'Orange'], ['#F5D547', 'Yellow'], ['#3DDC84', 'Green'],
  ['#67E8F9', 'Cyan'], ['#60A5FA', 'Blue'], ['#A78BFA', 'Violet'], ['#FF5FB0', 'Pink'], ['#FF5C5C', 'Red']];
function setIconColor(p, color) {                 // shown at once; the Pi saves it and tells every page
  p.icon_color = color;
  send({ type: 'preset_icon_color', id: p.id, color });
  if ($('pr-detail')) $('pr-detail').dataset.id = '';
  renderAll(); renderPresetBar();
  if (window.renderStage && view === 'stage') renderStage();
}
function setIcon(p, icon) {                       // shown at once; the Pi saves it and tells every page
  p.icon = icon;
  send({ type: 'preset_icon', id: p.id, icon });
  if ($('pr-detail')) $('pr-detail').dataset.id = '';   // (rebuild the panel even if the notes box has focus)
  renderAll(); renderPresetBar();
}
function movePreset(id, where) {                  // Move to top / bottom of the list
  const ids = S.presets.map(p => p.id).filter(i => i !== id);
  if (where === 'top') ids.unshift(id); else ids.push(id);
  S.presets.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  S.presets.forEach((p, i) => { p.n = i + 1; });
  send({ type: 'preset_order', ids });
  renderAll();
}
function savePreset() {
  if (S.preset.id) send({ type: 'preset_save', id: S.preset.id });
  else saveAs();
}

// -------------------------------------------------------------- preset bar
function renderPresetBar() {
  const cur = presetById(S.preset.id), list = S.presets;
  $('pb-num').textContent = cur ? 'PRESET ' + two(cur.n) : list.length ? 'NOT A PRESET' : 'NO PRESETS YET';
  $('pb-title').innerHTML = (cur ? iconSVG(cur.icon, 22, '', cur.icon_color) : '') + esc(cur ? cur.name : 'Unsaved board');
  $('pb-edited').hidden = $('pb-revert').hidden = !(cur && S.preset.edited);
  $('pb-edited').title = (S.preset.changes || []).length
    ? 'Not saved yet: ' + S.preset.changes.map(c => `${c.pedal} (${c.what})`).join(' · ')
    : 'The board differs from the saved preset';
  const i = cur ? list.indexOf(cur) : -1;
  $('pb-prev').disabled = !list.length || i === 0;
  $('pb-next').disabled = !list.length || i === list.length - 1;
  $('pb-save').disabled = !!cur && !S.preset.edited;
  $('pb-rename').hidden = !cur;
  // the small switcher in the pedal view: same preset, same arrows
  $('pv-num').textContent = $('pb-num').textContent;
  $('pv-title').innerHTML = $('pb-title').innerHTML;
  $('pv-title').title = $('pb-title').textContent;
  $('pv-edited').hidden = $('pb-edited').hidden;
  $('pv-prev').disabled = $('pb-prev').disabled;
  $('pv-next').disabled = $('pb-next').disabled;
  $('pb-save').title = cur ? (S.preset.edited ? `Save the board into ${cur.name}` : 'No changes to save') : 'Save the board as a new preset';
  if (!$('pb-list').hidden) renderPresetList();
  renderPedalPreset();
}
// the pedal view, under the pedal's name: which preset this pedal belongs to,
// and what of this pedal isn't saved in it yet
function renderPedalPreset() {
  const el = $('pv-inpreset');
  if (!el) return;
  const cur = presetById(S.preset.id);
  const mine = (S.preset.changes || []).find(c => c.id === S.sel);
  const unsaved = !cur ? '' : mine ? `<span class="pb-edited" title="Save the preset to keep it">not saved: ${esc(mine.what)}</span>` : '';
  el.innerHTML = cur
    ? `<span class="pv-in">In preset ${two(cur.n)}</span><b class="ref-board pv-pn">${iconSVG(cur.icon, 18, '', cur.icon_color)}${esc(cur.name)}</b>${unsaved}`
    : `<span class="pv-in">On a board that isn't saved as a preset</span>`;
}
function renderPresetList() {
  const box = $('pb-list');
  if (!S.presets.length) { box.innerHTML = '<p class="muted">No presets yet: Save as… keeps the board as one.</p>'; return; }
  box.innerHTML = '';
  for (const p of S.presets) {
    const b = document.createElement('button');
    b.className = 'pb-item' + (p.id === S.preset.id ? ' cur' : '');
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(p.id === S.preset.id));
    b.innerHTML = `<span class="mono">${two(p.n)}</span><span class="pb-ic">${iconSVG(p.icon, 18, '', p.icon_color)}</span><span>${esc(p.name)}</span>`;
    b.onclick = () => { toggleList(false); if (p.id !== S.preset.id) loadPreset(p.id); };
    box.append(b);
  }
}
function toggleList(open) {
  const l = $('pb-list');
  l.hidden = open === undefined ? !l.hidden : !open;
  $('pb-pick').setAttribute('aria-expanded', String(!l.hidden));
  if (!l.hidden) renderPresetList();
}
function stepPreset(d) {
  const list = S.presets, i = list.findIndex(p => p.id === S.preset.id);
  const j = i < 0 ? (d > 0 ? 0 : list.length - 1) : i + d;
  if (list[j]) loadPreset(list[j].id);
}

// ------------------------------------------------------------- presets tab
// a pedal type's Library entry; a capture whose files are missing isn't in the
// Library, so its name and kind come from missing_meta (else "NamRAT" would show)
function fxMeta(t) {
  const h = S.hello || {};
  return (h.library || []).find(e => e.type === t) || (h.missing_meta || {})[t] || {};
}
function chainChips(p) {
  const kindOf = t => fxMeta(t).kind;
  const nameOf = t => fxMeta(t).name
    || (String(t).startsWith('User:') ? 'Deleted USER pedal' : t);
  if (!p.chain.length) return '<span class="muted">no pedals on the cable path</span>';
  return p.chain.map(([t, byp]) => {
    const [c, cl, cd] = typeOf(kindOf(t));
    return `<span class="pr-chip${byp ? ' off' : ''}" style="--c:${c};--cl:${cl};--cd:${cd}"><i></i>${esc(nameOf(t))}</span>`;
  }).join('<span class="pr-wire">─</span>') + (p.complete ? '' : '<span class="pr-broken">no path to Output</span>');
}
// the preset that is on the board: a filled orange badge (+ "edited" when changed since its Save)
const onBoardBadge = () => `<span class="on-board">On the board</span>${S.preset.edited ? '<span class="pr-edited">edited</span>' : ''}`;
const when = t => new Date(t * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// select a row: only the highlight and the detail panel change, the list
// isn't rebuilt (a rebuild empties it for a moment and the page jumps)
function selectPreset(id, focus = false) {
  presetSel = id;
  for (const r of $('pr-list').querySelectorAll('.pr-row')) {
    const on = r.dataset.id === id;
    r.classList.toggle('sel', on);
    r.setAttribute('aria-pressed', String(on));
    if (on && focus) { r.focus({ preventScroll: true }); r.scrollIntoView({ block: 'nearest' }); }
  }
  renderPresetDetail();
}

// Presets tab keys: ↑ / ↓ select the row above / below, Enter or Space load
// the selected preset (Alt+↑/↓ moves a row: prKeyMove). Not while typing, in
// a dialog or with a menu open; Enter/Space only when no other button has the focus.
function prKeys(e) {
  if (view !== 'presets' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
  if (!$('dialog').hidden || document.querySelector('.ctx-menu, .icon-pop')) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const ids = S.presets.map(p => p.id), i = ids.indexOf(presetSel);
    const j = i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1);
    e.preventDefault();
    if (ids[j] && ids[j] !== presetSel) selectPreset(ids[j], true);
  } else if (e.key === 'Enter' || e.key === ' ') {
    const onButton = t.closest && t.closest('button');
    if (onButton && !onButton.closest('#pr-list .pr-row')) return;   // that button's own Enter/Space
    e.preventDefault();
    if (!e.repeat && presetSel) loadPreset(presetSel);
  }
}

function renderPresets() {
  if (prDrag) { prDrag.later = true; return; }      // redraw when the drag ends
  const y = window.scrollY;                          // a rebuild must not move the page
  // keep the keyboard focus on the same row across a redraw (e.g. after Alt+↑/↓)
  const fr = document.activeElement && document.activeElement.closest && document.activeElement.closest('#pr-list .pr-row');
  const focusId = fr ? fr.dataset.id : null;
  if (!S.presets.find(p => p.id === presetSel)) presetSel = S.preset.id || (S.presets[0] || {}).id || null;
  $('pr-count').textContent = '· ' + S.presets.length + (S.presets.length === 1 ? ' preset' : ' presets');
  const list = $('pr-list');
  list.innerHTML = S.presets.length ? '' : '<div class="empty big">No presets yet. Build a board, then “Save the current board as a preset”.</div>';
  for (const p of S.presets) {
    const row = document.createElement('button');
    const loaded = p.id === S.preset.id;
    row.className = 'pr-row' + (p.id === presetSel ? ' sel' : '') + (loaded ? ' loaded' : '');
    row.setAttribute('aria-pressed', String(p.id === presetSel));
    row.dataset.id = p.id;
    row.title = '↑/↓ select · Enter or Space (or double-click) loads · drag ⠿ or Alt+↑/↓ to change the order · right-click for more';
    row.innerHTML = `<span class="pr-grip" aria-hidden="true">⠿</span><span class="pr-n mono">${two(p.n)}</span>
      <span class="pr-main"><span class="pr-name">${iconSVG(p.icon, 20, '', p.icon_color)}${esc(p.name)}${loaded ? onBoardBadge() : ''}</span>
      <span class="pr-chain">${chainChips(p)}</span></span>
      <span class="pr-meta">${p.stage ? '<span class="on-stage" title="Shown on the Stage screen">On stage</span>' : ''}<span class="pr-when mono">${when(p.updated)}</span></span>`;
    row.onclick = () => selectPreset(p.id);
    row.oncontextmenu = e => { e.preventDefault(); selectPreset(p.id); openPresetMenu(p.id, e.clientX, e.clientY, 'presets'); };
    row.ondblclick = () => { if (p.id !== S.preset.id || S.preset.edited) loadPreset(p.id); };
    list.append(row);
    if (p.id === focusId) row.focus({ preventScroll: true });
  }
  renderPresetDetail();
  if (window.scrollY !== y) window.scrollTo(0, y);
}

// ------------------------------------------------- the icon picker
// A small window under the Change icon button: one click on an icon sets it
// and closes the window (× = no icon). Esc or a click outside closes it.
function closeIconPicker() {
  document.querySelectorAll('.icon-pop').forEach(el => el.remove());
  const b = $('pr-icon-change');
  if (b) b.setAttribute('aria-expanded', 'false');
}
// btn: the Change icon button (the window opens under it), or {x, y} (a menu
// item's spot); box: where to put the window (Stage, to keep its dark look)
function openIconPicker(p, btn, box = document.body) {
  if (document.querySelector('.icon-pop')) { closeIconPicker(); return; }
  const pop = document.createElement('div');
  pop.className = 'icon-pop panel';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Choose an icon');
  pop.innerHTML = `<div class="icon-pop-head"><span class="eyebrow">CHOOSE AN ICON</span></div>
    <div class="pr-icolors" role="radiogroup" aria-label="Icon colour">
      ${ICON_COLORS.map(([c, l]) => `<button class="pr-icolor${c ? '' : ' plain'}" data-color="${c}" role="radio" aria-checked="${(p.icon_color || '') === c}"
        title="${esc(l)}" aria-label="${esc(l)}" style="--sw:${c || 'var(--text)'}"></button>`).join('')}
    </div>
    <div class="pr-icons" role="radiogroup" aria-label="Preset icon">
      <button class="pr-icon none" data-icon="" role="radio" aria-checked="${!p.icon}" title="No icon" aria-label="No icon">×</button>
      ${PRESET_ICONS.map(([n, l]) => `<button class="pr-icon" data-icon="${n}" role="radio" aria-checked="${p.icon === n}" title="${esc(l)}" aria-label="${esc(l)}">${iconSVG(n, 22, '', p.icon_color)}</button>`).join('')}
    </div>`;
  box.append(pop);
  const w = pop.offsetWidth, h = pop.offsetHeight;
  if (btn instanceof Element) {
    // under the button, its right edge on the button's, kept inside the window
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.bottom + 8, window.innerHeight - h - 8)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
  } else {
    pop.style.left = Math.max(8, Math.min(btn.x, window.innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(btn.y, window.innerHeight - h - 8)) + 'px';
  }
  pop.querySelectorAll('.pr-icon').forEach(b => {
    b.onclick = () => { closeIconPicker(); setIcon(p, b.dataset.icon); };
  });
  pop.querySelectorAll('.pr-icolor').forEach(b => {
    b.onclick = () => {                              // recolour the icons here; the window stays open for the icon
      setIconColor(p, b.dataset.color);
      pop.querySelectorAll('.pr-icolor').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      pop.querySelectorAll('.pr-icon .picon').forEach(svg => { svg.style.color = b.dataset.color; });
    };
  });
  (pop.querySelector('[aria-checked=true]') || pop.querySelector('.pr-icon')).focus();
}
window.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.icon-pop, #pr-icon-change')) closeIconPicker(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeIconPicker(); });
  window.addEventListener('resize', closeIconPicker);
  window.addEventListener('hashchange', closeIconPicker);
});

// ------------------------------------------------- right-click menu
// On a preset row (Presets tab) or a preset tile (Stage). The pedal menu's
// look and closing rules (board.js: a click outside, Esc, scroll, resize).
function openPresetMenu(id, cx, cy, where) {
  if (window.closePedalMenu) closePedalMenu();
  closeIconPicker();
  const p = presetById(id);
  if (!p) return;
  const loaded = p.id === S.preset.id, i = S.presets.indexOf(p);
  const box = where === 'stage' ? $('view-stage') : document.body;
  const item = (act, label, extra = '') => `<button class="src-item" role="menuitem" data-act="${act}" ${extra}>${label}</button>`;
  const m = document.createElement('div');
  m.className = 'ctx-menu panel'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', p.name);
  m.innerHTML = `<div class="eyebrow">${esc(p.name.toUpperCase())}</div>` + (where === 'stage'
    // Stage: only the quick ones (name, icon, off the stage)
    ? `${item('board', 'Open on the Board')}
    <hr>
    ${item('rename', 'Rename…')}
    ${item('icon', 'Change icon…')}
    <hr>
    ${item('stage', 'Remove from stage')}`
    : `${item('load', loaded ? (S.preset.edited ? 'Reload (discard changes)' : 'Loaded on the board') : 'Load on the board', loaded && !S.preset.edited ? 'disabled' : '')}
    ${item('board', 'Open on the Board')}
    <hr>
    ${item('stage', p.stage ? 'Remove from stage' : 'Add to stage')}
    ${item('top', 'Move to top', i === 0 ? 'disabled' : '')}
    ${item('bottom', 'Move to bottom', i === S.presets.length - 1 ? 'disabled' : '')}
    <hr>
    ${item('rename', 'Rename…')}
    ${item('icon', 'Change icon…')}
    ${item('dup', 'Duplicate')}
    ${item('export', 'Export')}
    <hr>
    <button class="src-item danger" role="menuitem" data-act="del">Delete…</button>`);
  const act = {
    load: () => loadPreset(p.id),
    board: async () => { if (loaded || await loadPreset(p.id)) location.hash = 'board'; },
    stage: () => setOnStage(p.id, !p.stage),
    top: () => movePreset(p.id, 'top'),
    bottom: () => movePreset(p.id, 'bottom'),
    rename: () => renamePreset(p.id),
    icon: () => openIconPicker(p, { x: cx, y: cy }, box),
    dup: () => send({ type: 'preset_duplicate', id: p.id }),
    export: () => exportPreset(p.id),
    del: () => deletePreset(p.id),
  };
  m.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); m.remove(); act[b.dataset.act](); };
  });
  box.append(m);
  // at the pointer, kept inside the window
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(cx + 2, window.innerWidth - w - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(cy + 2, window.innerHeight - h - 8)) + 'px';
  m.dataset.opened = performance.now();                  // (board.js: no closing on a scroll just after)
  m.querySelector('button:not(:disabled)').focus();
}

// ------------------------------------------------- order: drag the rows
// Drag a row by its ⠿ handle (mouse, pen or touch) or press Alt+↑/↓ on the
// focused row. The Pi keeps the order (presets/order.txt); the numbers and
// the ‹ › arrows follow it.
let prDrag = null;
function sendOrder() {
  const ids = [...$('pr-list').querySelectorAll('.pr-row')].map(r => r.dataset.id);
  // show the new order right away (the Pi's list follows)
  S.presets.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  S.presets.forEach((p, i) => { p.n = i + 1; });
  send({ type: 'preset_order', ids });
}
function prDragStart(e) {
  const grip = e.target.closest('.pr-grip');
  if (!grip || (e.button !== undefined && e.button !== 0)) return;
  const row = grip.closest('.pr-row'), list = $('pr-list');
  e.preventDefault();
  const before = [...list.querySelectorAll('.pr-row')].map(r => r.dataset.id).join();
  prDrag = { row, pointer: e.pointerId, before, later: false };
  row.classList.add('dragging');
  list.classList.add('reordering');
  list.setPointerCapture(e.pointerId);
}
function prDragMove(e) {
  if (!prDrag || e.pointerId !== prDrag.pointer) return;
  const list = $('pr-list'), row = prDrag.row;
  // put the row before the first other row whose middle is below the pointer
  const others = [...list.querySelectorAll('.pr-row')].filter(r => r !== row);
  const next = others.find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
  if (next) { if (row.nextElementSibling !== next) list.insertBefore(row, next); }
  else if (list.lastElementChild !== row) list.append(row);
}
function prDragEnd(e) {
  if (!prDrag || e.pointerId !== prDrag.pointer) return;
  const d = prDrag, list = $('pr-list');
  prDrag = null;
  d.row.classList.remove('dragging');
  list.classList.remove('reordering');
  const now = [...list.querySelectorAll('.pr-row')].map(r => r.dataset.id).join();
  if (now !== d.before) sendOrder();
  renderPresets();
}
function prKeyMove(e) {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  const row = e.target.closest('.pr-row');
  if (!row) return;
  e.preventDefault();
  const list = $('pr-list');
  if (e.key === 'ArrowUp' && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
  else if (e.key === 'ArrowDown' && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
  else return;
  sendOrder();
  renderPresets();
}

function renderPresetDetail() {
  const box = $('pr-detail'), p = presetById(presetSel);
  if (!p) { box.innerHTML = '<span class="eyebrow">NOTHING SELECTED</span>'; return; }
  const loaded = p.id === S.preset.id;
  // keep the notes box (and the cursor in it) while typing
  if (box.dataset.id === p.id && document.activeElement && box.contains(document.activeElement) && document.activeElement.id === 'pr-notes') {
    $('pr-detail-chain').innerHTML = chainChips(p);
    return;
  }
  box.dataset.id = p.id;
  box.classList.toggle('loaded', loaded);
  box.innerHTML = `<div class="pr-dhead"><span class="eyebrow">PRESET ${two(p.n)}</span>${loaded ? onBoardBadge() : ''}${p.stage ? '<span class="on-stage">On stage</span>' : ''}</div>
    <div class="pr-title">
      <h1 id="pr-name">${iconSVG(p.icon, 28, '', p.icon_color)}<span>${esc(p.name)}</span></h1>
      <div class="pr-tbtns">
        <button class="btn-line small" id="pr-rename">Rename preset</button>
        <button class="btn-line small" id="pr-icon-change" aria-haspopup="dialog" aria-expanded="false">Change icon</button>
      </div>
    </div>
    <div class="pr-field"><span class="pr-label">Signal chain</span>
      <div class="pr-chain big" id="pr-detail-chain">${chainChips(p)}</div></div>
    <label class="pr-field"><span class="pr-label">Notes</span>
      <textarea id="pr-notes" rows="6" maxlength="4000" placeholder="What is it for, what to listen for, what you changed…">${esc(p.notes || '')}</textarea></label>
    <div class="pr-stagerow"><button class="btn-line small" id="pr-stage" aria-pressed="${!!p.stage}">${p.stage ? 'Remove from stage' : 'Add to stage'}</button>
      <span class="pr-saved mono" id="pr-saved">updated ${when(p.updated)}</span></div>
    <button class="btn-save" id="pr-load">${loaded ? (S.preset.edited ? 'Reload (discard changes)' : 'Loaded on the board') : 'Load on the board'}</button>
    <div class="sel-row"><button class="btn-line" id="pr-dup">Duplicate</button><button class="btn-line" id="pr-export">Export</button>
      <button class="btn-line danger" id="pr-del">Delete</button></div>`;
  $('pr-load').disabled = loaded && !S.preset.edited;
  $('pr-load').onclick = () => loadPreset(p.id);
  $('pr-rename').onclick = () => renamePreset(p.id);
  $('pr-icon-change').onclick = e => { e.stopPropagation(); openIconPicker(p, $('pr-icon-change')); };
  $('pr-dup').onclick = () => send({ type: 'preset_duplicate', id: p.id });
  $('pr-export').onclick = () => exportPreset(p.id);
  $('pr-del').onclick = () => deletePreset(p.id);
  $('pr-stage').onclick = () => setOnStage(p.id, !p.stage);
  const notes = $('pr-notes');
  notes.oninput = () => {
    $('pr-saved').textContent = 'typing…';
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => { send({ type: 'preset_notes', id: p.id, notes: notes.value }); $('pr-saved').textContent = 'notes saved'; }, 700);
  };
}

async function importPresets(file) {
  const msg = $('pr-msg');
  if (file.size > 2 * 1024 * 1024) { msg.textContent = 'That file is over 2 MB: not a preset file?'; msg.className = 'pr-msg bad'; return; }
  msg.textContent = 'Importing…'; msg.className = 'pr-msg';
  try {
    const r = await fetch('/presets/import', { method: 'POST', body: file, headers: { 'Content-Type': 'application/json' } });
    const j = await r.json().catch(() => ({ error: 'no answer from ' + THE_PI + ' (' + r.status + ')' }));
    if (!r.ok) throw new Error(j.error);
    msg.textContent = `Imported: ${j.added.join(', ')}` + (j.problems.length ? ` · skipped: ${j.problems.join('; ')}` : '');
    msg.className = 'pr-msg ok';
  } catch (e) {
    msg.textContent = 'Not imported: ' + e.message; msg.className = 'pr-msg bad';
  } finally { $('pr-file').value = ''; }
}

window.addEventListener('DOMContentLoaded', () => {
  $('pb-prev').onclick = () => stepPreset(-1);
  $('pb-next').onclick = () => stepPreset(1);
  $('pb-pick').onclick = () => toggleList();
  $('pb-save').onclick = savePreset;
  $('pb-saveas').onclick = saveAs;
  $('pb-revert').onclick = revertPreset;
  $('pb-rename').onclick = () => renamePreset(S.preset.id);
  $('pb-new').onclick = newPreset;
  $('pv-prev').onclick = () => stepPreset(-1);
  $('pv-next').onclick = () => stepPreset(1);
  $('pr-new').onclick = newPreset;
  $('pr-saveas').onclick = saveAs;
  const prl = $('pr-list');
  prl.addEventListener('pointerdown', prDragStart);
  prl.addEventListener('pointermove', prDragMove);
  prl.addEventListener('pointerup', prDragEnd);
  prl.addEventListener('pointercancel', prDragEnd);
  prl.addEventListener('keydown', prKeyMove);
  window.addEventListener('keydown', prKeys);
  $('pr-import').onclick = () => $('pr-file').click();
  $('pr-file').onchange = () => { const f = $('pr-file').files[0]; if (f) importPresets(f); };
  $('pr-exportall').onclick = () => { location.href = '/presets/export'; };
  document.addEventListener('pointerdown', e => { if (!$('pb-list').hidden && !e.target.closest('.pb-name')) toggleList(false); });
});
