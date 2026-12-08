// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// USER pedals (2026-12-05): capture pedals made in the app from .nam
// files uploaded from this device. The Pi keeps them in nam/user/<slug>/
// (userpedals.py; never in git, never downloadable). Here: the New pedal and
// Edit pedal windows, Add setting, and the requests to the Pi. The Setting
// buttons of a USER pedal are drawn by nam.js; the Library card's Edit and
// menu by library.js; "New pedal…" on the Board's menu by board.js.
//
// Where they open: Library ("New pedal…" button, a USER card's Edit… and its
// right-click menu), the Board's right-click menu ("New pedal…"), the pedal
// view of a USER pedal (Edit pedal…, Add setting…). Edit pedal holds the
// settings list (Rename, Make default, Delete): changes there apply to the
// pedal in every preset; the pedal view only picks what a preset plays.

const UP_LIMIT_MB = 20;
const upLibEntry = type => (S.hello && S.hello.library.find(e => e.type === type)) || null;

// ------------------------------------------------------------ requests
// one request to the Pi at a time; resolves with the "upedal_done" reply,
// rejects with the "upedal_error" text
let upWaiting = null;
function upRequest(msg) {
  return new Promise((resolve, reject) => {
    if (upWaiting) upWaiting.reject(new Error('another change was still running'));
    upWaiting = { op: msg.type, resolve, reject };
    send(msg);
  });
}
function gotUserPedalReply(m) {
  if (m.type === 'upedal_usage') { if (upUsageWait) { upUsageWait(m); upUsageWait = null; } return; }
  const w = upWaiting;
  if (!w || w.op !== m.op) { if (m.type === 'upedal_error') transportNote(m.text); return; }
  upWaiting = null;
  if (m.type === 'upedal_error') w.reject(new Error(m.text)); else w.resolve(m);
}
let upUsageWait = null;
function upUsage(type) {
  return new Promise(resolve => { upUsageWait = resolve; send({ type: 'upedal_usage', fx: type }); });
}

// upload a .nam file; the Pi checks it at once. Resolves {token, check} or throws with the reason.
async function uploadNam(file) {
  if (!/\.nam$/i.test(file.name)) throw new Error('choose a .nam file (a NAM capture)');
  if (file.size > UP_LIMIT_MB * 1048576) throw new Error(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB: the limit is ${UP_LIMIT_MB} MB`);
  let r;
  try {
    r = await fetch('/pedals/upload?name=' + encodeURIComponent(file.name),
      { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
  } catch (e) { throw new Error('the upload was cut off (the Pi is offline?)'); }
  const j = await r.json().catch(() => ({ error: 'the Pi gave no answer (' + r.status + ')' }));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

// what the check found, in one line: "48 kHz · LSTM · 113 µs per block (8 % of the audio budget) · loudness −20.0 dB"
function checkLine(c) {
  const bits = [Math.round((c.rate || 48000) / 1000) + ' kHz'];
  if (c.arch) bits.push(c.arch === 'SlimmableContainer' ? 'A2 WaveNet' : c.arch);
  bits.push(`${Math.round(c.us_mean)} µs per block (${Math.round(c.cost_pct)} % of the audio budget)`);
  bits.push(c.loudness != null ? `loudness ${c.loudness > 0 ? '+' : c.loudness < 0 ? '−' : ''}${Math.abs(c.loudness).toFixed(1)} dB`
    : 'no loudness in the file: not level-matched, set it with the Level knob');
  if (c.gear_type === 'amp_cab') bits.push('amp and cabinet in one');
  return bits.join(' · ');
}

// -------------------------------------------------------------- the form
// the type chips: one per type colour, like the Library's filter chips
function kindChipsHTML(sel) {
  return Object.keys(TYPES).map(k => {
    const col = typeOf(k)[0];
    return `<button type="button" class="fchip up-kind" data-kind="${k}" role="radio" aria-checked="${k === sel}"
      aria-pressed="${k === sel}" style="--c:${col}"><i style="background:${col}"></i>${esc(TYPES[k][4])}</button>`;
  }).join('');
}
const upField = (id, label, value, { max = 40, hint = '', area = false, req = false } = {}) =>
  `<label class="up-field" for="${id}"><span class="up-label">${esc(label)}${req ? ' <b class="up-req">required</b>' : ''}${hint ? ` <i>${esc(hint)}</i>` : ''}</span>
    ${area ? `<textarea id="${id}" maxlength="${max}" rows="3">${esc(value || '')}</textarea>`
           : `<input id="${id}" maxlength="${max}" autocomplete="off" value="${esc(value || '')}">`}</label>`;

// The pedal fields (name, card name, type, description, credit, you'll learn).
function pedalFieldsHTML(v) {
  return `${upField('up-name', 'Name', v.name, { req: true })}
    ${upField('up-short', 'Name on the Board card', v.short_name, { max: 14, hint: 'optional, up to 14 letters' })}
    <div class="up-field"><span class="up-label">Type <b class="up-req">required</b> <i>sets the colour, as for every pedal</i></span>
      <div class="up-kinds" role="radiogroup" aria-label="Type">${kindChipsHTML(v.kind)}</div></div>
    ${upField('up-desc', 'Description', v.description, { max: 400, area: true, hint: 'optional' })}
    ${upField('up-source', 'Credit', v.source, { max: 80, hint: 'optional: who made the capture, where it comes from' })}
    ${upField('up-learn', "You'll learn", v.learn, { max: 120, hint: 'optional' })}`;
}
function readPedalFields(d, kind) {
  return { name: d.querySelector('#up-name').value.trim(), short_name: d.querySelector('#up-short').value.trim(), kind,
           description: d.querySelector('#up-desc').value.trim(), source: d.querySelector('#up-source').value.trim(),
           learn: d.querySelector('#up-learn').value.trim() };
}

// a window in #dialog; returns {d, close, msg(text, cls)}
function upDialog(html, cls = '') {
  const d = $('dialog');
  d.innerHTML = `<div class="dlg dlg-up ${cls} panel" role="dialog" aria-modal="true" aria-labelledby="dlg-title">${html}</div>`;
  d.hidden = false;
  const close = () => { d.hidden = true; d.innerHTML = ''; document.removeEventListener('keydown', key); };
  const key = e => { if (e.key === 'Escape' && !d.querySelector('.up-busy')) close(); };
  document.addEventListener('keydown', key);
  d.onclick = e => { if (e.target === d && !d.querySelector('.up-busy')) close(); };
  const msg = (text, c = '') => { const el = d.querySelector('.up-msg'); el.textContent = text; el.className = 'up-msg ' + c; };
  return { d, close, msg };
}
// the file part: a button, the chosen file's name, and what the check said
const fileRowHTML = (label = 'Choose a .nam file…') => `<div class="up-file">
    <button type="button" class="btn-line" id="up-pick">${esc(label)}</button>
    <input type="file" id="up-fileinput" accept=".nam" hidden>
    <span class="up-fname" id="up-fname">No file chosen</span></div>
  <p class="up-check" id="up-check" role="status"></p>`;
// wires the file part: on a chosen file, uploads and checks it; then onOk(result, file)
function wireFile(d, onOk, onBad) {
  const inp = d.querySelector('#up-fileinput'), chk = d.querySelector('#up-check');
  d.querySelector('#up-pick').onclick = () => inp.click();
  inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    d.querySelector('#up-fname').textContent = f.name;
    chk.className = 'up-check up-busy'; chk.textContent = 'Uploading and checking on the Pi…';
    d.querySelector('#up-pick').disabled = true;
    try {
      const r = await uploadNam(f);
      chk.className = 'up-check ok'; chk.textContent = '✓ ' + checkLine(r.check);
      onOk(r, f);
    } catch (e) {
      chk.className = 'up-check bad'; chk.textContent = 'Can\'t be used: ' + e.message;
      onBad();
    } finally {
      d.querySelector('#up-pick').disabled = false;
      inp.value = '';
    }
  };
}

// ------------------------------------------------------------- New pedal
// from: 'library' or 'board' (from the Board's menu the new pedal is also
// put on the board, not connected yet)
function newUserPedal(from = 'library') {
  let kind = '', token = null;
  const { d, close, msg } = upDialog(`<h2 id="dlg-title">New pedal</h2>
    <p class="muted">A pedal made from a neural capture (.nam file, made at 48 kHz) on this device. It gets the
      <span class="origin-tag o-user">User</span> tag, Input and Level knobs, and can be edited or deleted later.</p>
    ${fileRowHTML()}
    <fieldset class="up-fields" id="up-fields" disabled>
      ${pedalFieldsHTML({})}
      ${upField('up-setting', 'Name of this setting', '', { hint: 'e.g. "Mid gain" or "Drive 5"' })}
      <p class="up-note">This file becomes the pedal's first <b>setting</b> and its default. You can add more settings
        (other captures of the same pedal) later in its pedal view, with <b>Add setting…</b>, and pick which one is the default.</p>
    </fieldset>
    <p class="up-small">Only upload captures you're allowed to use. USER pedals stay on the Pi: they are never put in git
      and can't be downloaded from the app.</p>
    <p class="up-msg" role="alert"></p>
    <div class="dlg-row"><button class="btn-line" id="dlg-cancel">Cancel</button>
      <button class="btn-save" id="dlg-ok" disabled>Create pedal</button></div>`);
  const fs = d.querySelector('#up-fields'), ok = d.querySelector('#dlg-ok');
  const pickKind = k => { kind = k; d.querySelectorAll('.up-kind').forEach(b => { b.setAttribute('aria-checked', String(b.dataset.kind === k)); b.setAttribute('aria-pressed', String(b.dataset.kind === k)); }); };
  d.querySelectorAll('.up-kind').forEach(b => { b.onclick = () => pickKind(b.dataset.kind); });
  wireFile(d, (r, f) => {
    token = r.token;
    const c = r.check, stem = f.name.replace(/\.nam$/i, '');
    fs.disabled = false; ok.disabled = false;
    const name = d.querySelector('#up-name');
    if (!name.value) name.value = (c.gear || c.name || stem).slice(0, 40);
    const st = d.querySelector('#up-setting');
    if (!st.value) st.value = stem.slice(0, 40);
    const src = d.querySelector('#up-source');
    if (!src.value && c.by) src.value = ('Captured by ' + c.by).slice(0, 80);
    if (!kind && /amp/.test(c.gear_type || '')) pickKind('amp');
    name.focus();
  }, () => { token = null; fs.disabled = true; ok.disabled = true; });
  d.querySelector('#dlg-cancel').onclick = close;
  ok.onclick = async () => {
    const f = readPedalFields(d, kind);
    if (!f.name) { msg('A pedal needs a name.', 'bad'); d.querySelector('#up-name').focus(); return; }
    if (!kind) { msg('Choose the pedal\'s type: it sets the colour.', 'bad'); return; }
    ok.disabled = true; msg('Creating…', 'up-busy');
    try {
      const r = await upRequest({ type: 'upedal_create', token, ...f, setting: d.querySelector('#up-setting').value.trim() });
      close();
      if (from === 'board') {
        pastePending = true;                         // board.js selects it once the Pi has added it
        send({ type: 'add', fx: r.fx });
        transportNote(`Created ${r.name}: it's on the board (not connected yet) and in the Library`);
      } else {
        libOrigin = 'All'; libFilter = 'All'; libQuery = ''; $('lib-search').value = '';
        showToast(`Created <b>${esc(r.name)}</b> (USER). Add it to the board from its card; more settings in its pedal view.`);
        if (view === 'library') {
          renderLibrary();
          const card = [...document.querySelectorAll('.lcard')].find(el => el.dataset.type === r.fx);
          if (card) { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); card.classList.add('lc-new'); }
        }
      }
    } catch (e) { msg(e.message, 'bad'); ok.disabled = false; }
  };
  d.querySelector('#up-pick').focus();
}

// ------------------------------------------------------------ Edit pedal
// The pedal itself, the same in every preset (2026-12-06): its texts
// and type (saved with Save) and its settings (each change saved at once).
// Opens from the Library (no board needed) and from the pedal view, which
// only picks the setting a preset plays. draft: the texts typed before the
// window was left for Add setting…, so they aren't lost.
function editUserPedal(type, draft = null) {
  const e = upLibEntry(type);
  if (!e || !e.user) return;
  const v = draft || { name: e.name, short_name: e.user.short_name, kind: e.kind, description: e.description,
                       source: e.source, learn: e.user.learn || e.learn };
  let kind = v.kind, usage = null, open = null;   // open: {file, mode: 'rename' | 'delete'}
  const { d, close, msg } = upDialog(`<h2 id="dlg-title">Edit pedal</h2>
    <p class="muted"><span class="origin-tag o-user">User</span> Changes here apply to this pedal in <b>every preset</b>.
      Which setting a preset plays is picked in its pedal view.</p>
    <div class="up-fields">${pedalFieldsHTML(v)}</div>
    <section class="up-sets" aria-labelledby="up-sets-h">
      <div class="up-sets-head"><h3 id="up-sets-h">Settings</h3><span>changes to settings are saved at once</span></div>
      <ul class="up-setlist" id="up-setlist"></ul>
      <div class="up-setrow"><button type="button" class="btn-line" id="up-add">Add setting…</button>
        <button type="button" class="btn-line" id="up-knob" title="A knob on the Board card that steps through the settings">Setting knob…</button></div>
    </section>
    <p class="up-msg" role="alert"></p>
    <div class="dlg-row up-row"><button class="btn-line danger" id="up-delete">Delete pedal…</button><span class="up-gap"></span>
      <button class="btn-line" id="dlg-cancel">Cancel</button><button class="btn-save" id="dlg-ok">Save</button></div>`);
  d.querySelectorAll('.up-kind').forEach(b => {
    b.onclick = () => { kind = b.dataset.kind; d.querySelectorAll('.up-kind').forEach(x => { x.setAttribute('aria-checked', String(x === b)); x.setAttribute('aria-pressed', String(x === b)); }); };
  });
  const list = d.querySelector('#up-setlist');
  const useOf = file => {
    const ps = (usage && usage.settings[file]) || [], nb = (usage && usage.board_settings[file]) || 0;
    return { ps, nb };
  };
  const useText = file => {
    if (!usage) return '';
    const { ps, nb } = useOf(file);
    const bits = [];
    if (ps.length) bits.push(`used in ${ps.length} preset${ps.length === 1 ? '' : 's'}`);
    if (nb) bits.push('on the board now');
    return bits.length ? bits.join(' · ') : 'not used in any preset';
  };
  // the settings list, drawn again after every change
  const render = () => {
    const cur = upLibEntry(type);
    if (!cur || !cur.user) { close(); return; }
    const def = cur.user.default, sets = cur.user.settings;
    d.querySelector('#up-sets-h').textContent = `Settings (${sets.length})`;
    list.innerHTML = '';
    for (const st of sets) {
      const isDef = st.file === def, li = document.createElement('li');
      li.className = 'up-set' + (isDef ? ' is-def' : '');
      const cost = st.us != null ? `${Math.round(st.us)} µs` : '';
      if (open && open.file === st.file && open.mode === 'rename') {
        li.innerHTML = `<input class="up-renin" maxlength="40" aria-label="New name for ${esc(st.name)}" value="${esc(st.name)}">
          <span class="up-gap"></span><button class="btn-line small" data-a="cancel">Cancel</button>
          <button class="btn-save small" data-a="ok">Rename</button>`;
        const inp = li.querySelector('input');
        const ok = async () => {
          const name = inp.value.trim();
          if (!name || name === st.name) { open = null; render(); return; }
          await act({ type: 'upedal_setting_rename', fx: type, file: st.file, name });
        };
        inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); ok(); }
                                if (ev.key === 'Escape') { ev.stopPropagation(); open = null; render(); } };
        li.querySelector('[data-a=ok]').onclick = ok;
        li.querySelector('[data-a=cancel]').onclick = () => { open = null; render(); };
        list.append(li);
        setTimeout(() => { inp.focus(); inp.select(); });
        continue;
      }
      li.innerHTML = `<div class="up-setname"><b>${esc(st.name)}</b>${isDef ? '<small class="up-deftag">DEFAULT</small>' : ''}
          <span class="up-setuse">${esc([useText(st.file), cost].filter(Boolean).join(' · '))}</span></div>
        <div class="up-setbtns"><button class="btn-line small" data-a="ren">Rename</button>
          ${isDef ? '' : '<button class="btn-line small" data-a="def">Make default</button>'}
          ${isDef ? '<span class="up-nodel" title="Make another setting the default first">default: can\'t be deleted</span>'
                  : '<button class="btn-line small danger" data-a="del">Delete…</button>'}</div>`;
      li.querySelector('[data-a=ren]').onclick = () => { open = { file: st.file, mode: 'rename' }; render(); };
      const db = li.querySelector('[data-a=def]');
      if (db) db.onclick = () => act({ type: 'upedal_setting_default', fx: type, file: st.file });
      const dl = li.querySelector('[data-a=del]');
      if (dl) dl.onclick = () => { open = { file: st.file, mode: 'delete' }; render(); };
      list.append(li);
      if (open && open.file === st.file && open.mode === 'delete') {      // the warning, under the setting
        const { ps, nb } = useOf(st.file), defName = (sets.find(x => x.file === def) || {}).name || 'the default';
        const box = document.createElement('li');
        box.className = 'up-delbox'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-label', `Delete ${st.name}?`);
        const who = ps.length
          ? `<p>${ps.length === 1 ? 'This preset plays it; it will switch' : `These ${ps.length} presets play it; they will switch`} to
              <b>${esc(defName)}</b> (the default) now:</p><ul class="dlg-changes">${ps.map(n => `<li><b>${esc(n)}</b></li>`).join('')}</ul>`
          : '<p>No preset plays it.</p>';
        box.innerHTML = `<p><b>Delete the setting ${esc(st.name)}?</b> Its capture file is deleted from the Pi; this can't be undone.</p>
          ${who}${nb ? `<p>The pedal on the board plays it now: it switches to <b>${esc(defName)}</b> too.</p>` : ''}
          <div class="dlg-row"><button class="btn-line" data-a="cancel">Cancel</button>
            <button class="btn-line danger" data-a="go">Delete setting</button></div>`;
        box.querySelector('[data-a=cancel]').onclick = () => { open = null; render(); };
        box.querySelector('[data-a=go]').onclick = async () => {
          const r = await act({ type: 'upedal_setting_delete', fx: type, file: st.file });
          if (r) transportNote(`Deleted the setting ${st.name}` + (r.presets && r.presets.length
            ? `; ${r.presets.length} preset${r.presets.length === 1 ? '' : 's'} now play${r.presets.length === 1 ? 's' : ''} ${defName}` : ''));
        };
        list.append(box);
        setTimeout(() => box.querySelector('[data-a=go]').focus());
      }
    }
  };
  const refreshUsage = async () => { usage = await upUsage(type); render(); };
  // one settings change: buttons off while it runs, then the list again
  const act = async m => {
    d.querySelectorAll('.up-sets button').forEach(b => { b.disabled = true; });
    msg('Saving…', 'up-busy');
    try { const r = await upRequest(m); open = null; msg(''); await refreshUsage(); return r; }
    catch (err) { msg(err.message, 'bad'); render(); return null; }
    finally { d.querySelector('#up-add').disabled = false; d.querySelector('#up-knob').disabled = false; }
  };
  render();
  refreshUsage();
  d.querySelector('#up-add').onclick = () => {
    const keep = { ...readPedalFields(d, kind) };
    close();
    addUserSetting({ type, name: e.name }, () => editUserPedal(type, keep));
  };
  d.querySelector('#up-knob').onclick = () => {
    const keep = { ...readPedalFields(d, kind) };
    close();
    editSettingKnob(type, () => editUserPedal(type, keep));
  };
  d.querySelector('#dlg-cancel').onclick = close;
  d.querySelector('#up-delete').onclick = () => { close(); deleteUserPedal(type); };
  d.querySelector('#dlg-ok').onclick = async () => {
    const f = readPedalFields(d, kind);
    if (!f.name) { msg('A pedal needs a name.', 'bad'); return; }
    msg('Saving…', 'up-busy');
    try { await upRequest({ type: 'upedal_update', fx: type, ...f }); close(); transportNote(`Saved ${f.name}`); }
    catch (err) { msg(err.message, 'bad'); }
  };
  if (!draft) d.querySelector('#up-name').focus(); else d.querySelector('#up-add').focus();
}

// ---------------------------------------------------------- Delete pedal
async function deleteUserPedal(type) {
  const e = upLibEntry(type);
  if (!e) return;
  const u = await upUsage(type);
  const n = e.user ? e.user.settings.length : 1;
  const list = u.presets.length ? `</p><ul class="dlg-changes" aria-label="Presets that use it">${u.presets.map(p => `<li><b>${esc(p)}</b></li>`).join('')}</ul><p class="dlg-text">` : '';
  const text = `Its ${n} capture file${n === 1 ? ' is' : 's are'} deleted from the Pi; this can't be undone.` +
    (u.board ? ` It is taken off the board now (${u.board} on it).` : '') +
    (u.presets.length ? ` Used in ${u.presets.length} preset${u.presets.length === 1 ? '' : 's'}: they will load without it, with a warning.` + list
                      : ' No preset uses it.');
  const go = await askChoice({ title: `Delete ${esc(e.name)}?`, text,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Delete pedal', value: 'del', cls: 'btn-line danger' }] });
  if (!go) return;
  try { await upRequest({ type: 'upedal_delete', fx: type }); transportNote(`Deleted ${e.name}`); }
  catch (err) { transportNote('Not deleted: ' + err.message); }
}

// --------------------------------------------------------- Setting knob
// Setting knob… (2026-12-06): an optional knob on the Board card and in
// the pedal view, one position per chosen setting (2-6), its labels around it.
// Belongs to the pedal (every preset); which position plays is the preset's
// setting. Opens from Edit pedal (back() reopens it), the pedal view and the
// card's right-click menu.
const SK_NAME_MAX = 12, SK_LABEL_MAX = 10, SK_MIN = 2, SK_MAX = 6;
function editSettingKnob(type, back = null) {
  const e = upLibEntry(type);
  if (!e || !e.user) return;
  const k = e.user.knob || { show: false, name: 'Setting', positions: [] };
  const sets = e.user.settings, nameOf = f => (sets.find(x => x.file === f) || {}).name || '';
  // rows: the knob's positions first (in order), then the other settings
  const rows = k.positions.map(q => ({ file: q.file, label: q.label, on: true }));
  for (const st of sets) if (!rows.some(r => r.file === st.file)) rows.push({ file: st.file, label: st.name.slice(0, SK_LABEL_MAX), on: false });
  let show = sets.length >= SK_MIN && (k.show || !k.positions.length);
  if (!k.positions.length) rows.slice(0, SK_MAX).forEach(r => { r.on = true; });   // first time: all of them (up to 6 positions)
  const { d, close: shut, msg } = upDialog(`<h2 id="dlg-title">Setting knob · ${esc(e.name)}</h2>
    <p class="muted">A knob on the Board card and in the pedal view that steps through the settings you put on it.
      It picks the setting a preset plays, like the Setting buttons. Applies in every preset.</p>
    <label class="dlg-check up-sk-show"><input type="checkbox" id="up-sk-show"${show ? ' checked' : ''}${sets.length < SK_MIN ? ' disabled' : ''}>
      Show a setting knob${sets.length < SK_MIN ? ' <span class="up-skhint">(needs at least 2 settings: add one first)</span>' : ''}</label>
    <fieldset class="up-skset" id="up-skset">
      <div class="up-sk-top">
        <div>${upField('up-sk-name', 'Name of the knob', k.name || 'Setting', { max: SK_NAME_MAX, hint: `up to ${SK_NAME_MAX} letters, e.g. Drive, Mode, Voice` })}
          <p class="up-skhint">Tick ${SK_MIN} to ${SK_MAX} settings; the order is the knob's, left to right. Labels: up to ${SK_LABEL_MAX} letters.</p></div>
        <div class="up-skprev" id="up-skprev" style="--c:${typeOf(e.kind)[0]}" aria-label="Preview"></div>
      </div>
      <ul class="up-sklist" id="up-sklist"></ul>
    </fieldset>
    <p class="up-msg" role="alert"></p>
    <div class="dlg-row"><button class="btn-line" id="dlg-cancel">${back ? 'Back' : 'Cancel'}</button>
      <button class="btn-save" id="dlg-ok">Save</button></div>`);
  let esc2 = null;
  const close = (again = true) => { if (esc2) document.removeEventListener('keydown', esc2, true); shut(); if (back && again) back(); };
  if (back) {                                     // Esc / a click outside go back to Edit pedal
    d.onclick = ev => { if (ev.target === d && !d.querySelector('.up-busy')) close(); };
    esc2 = ev => { if (ev.key === 'Escape' && !d.querySelector('.up-busy')) { ev.stopPropagation(); close(); } };
    document.addEventListener('keydown', esc2, true);
  }
  const list = d.querySelector('#up-sklist'), fs = d.querySelector('#up-skset'), nameIn = d.querySelector('#up-sk-name');
  const preview = () => {
    const pos = rows.filter(r => r.on).map(r => ({ file: r.file, label: r.label.trim() || nameOf(r.file).slice(0, SK_LABEL_MAX) }));
    const box = d.querySelector('#up-skprev');
    if (pos.length < SK_MIN) { box.innerHTML = `<p class="up-skhint" style="text-align:center;margin:30px 8px">Tick at least ${SK_MIN} settings</p>`; return; }
    box.innerHTML = selKnobHTML({ name: nameIn.value.trim() || 'Setting', positions: pos }, 84, null, true);
    skShow(box.querySelector('.sk'), { positions: pos }, pos[0].file);
  };
  const render = () => {
    fs.disabled = !show;
    const n = rows.filter(r => r.on).length;
    list.innerHTML = '';
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = 'up-skrow' + (r.on ? '' : ' off');
      li.innerHTML = `<label class="up-skname"><input type="checkbox"${r.on ? ' checked' : ''}${!r.on && n >= SK_MAX ? ' disabled title="At most 6 positions"' : ''}>
          <span>${esc(nameOf(r.file))}</span></label>
        <input class="up-sklab" maxlength="${SK_LABEL_MAX}" aria-label="Label on the knob for ${esc(nameOf(r.file))}" value="${esc(r.label)}">
        <button type="button" class="btn-line small" data-a="up" aria-label="Move up"${i ? '' : ' disabled'}>↑</button>
        <button type="button" class="btn-line small" data-a="down" aria-label="Move down"${i < rows.length - 1 ? '' : ' disabled'}>↓</button>`;
      li.querySelector('input[type=checkbox]').onchange = ev => { r.on = ev.target.checked; render(); };
      const lab = li.querySelector('.up-sklab');
      lab.oninput = () => { r.label = lab.value; preview(); };
      li.querySelector('[data-a=up]').onclick = () => { rows.splice(i - 1, 0, rows.splice(i, 1)[0]); render(); };
      li.querySelector('[data-a=down]').onclick = () => { rows.splice(i + 1, 0, rows.splice(i, 1)[0]); render(); };
      list.append(li);
    });
    preview();
  };
  d.querySelector('#up-sk-show').onchange = ev => { show = ev.target.checked; render(); };
  nameIn.oninput = preview;
  render();
  d.querySelector('#dlg-cancel').onclick = () => close();
  d.querySelector('#dlg-ok').onclick = async () => {
    const pos = rows.filter(r => r.on).map(r => ({ file: r.file, label: r.label.trim() }));
    if (show && pos.length < SK_MIN) { msg(`Tick at least ${SK_MIN} settings for the knob.`, 'bad'); return; }
    msg('Saving…', 'up-busy');
    try {
      await upRequest({ type: 'upedal_knob', fx: type, show, name: nameIn.value.trim(), positions: pos });
      transportNote(show ? `Setting knob saved: ${pos.length} positions on ${e.name}` : `Setting knob hidden on ${e.name}`);
      close();
    } catch (err) { msg(err.message, 'bad'); }
  };
  d.querySelector('#up-sk-show').focus();
}

// ------------------------------------------------------------- settings
// Add setting…: another capture of the same pedal. From the pedal view (fx has
// an id) it plays there at once; from Edit pedal it's only added, and back()
// reopens that window (also on Cancel).
function addUserSetting(fx, back = null) {
  let token = null;
  const { d, close: shut, msg } = upDialog(`<h2 id="dlg-title">Add a setting to ${esc(fx.name)}</h2>
    <p class="muted">Another capture of the same pedal (a .nam file made at 48 kHz), e.g. the same pedal at another gain.
      It becomes available on this pedal in every preset; presets keep the setting they play.</p>
    ${fileRowHTML()}
    <fieldset class="up-fields" id="up-fields" disabled>
      ${upField('up-setting', 'Name of this setting', '', { hint: 'e.g. "High gain"' })}
      <label class="dlg-check"><input type="checkbox" id="up-default"> Make it the default setting</label>
    </fieldset>
    <p class="up-small">Only upload captures you're allowed to use.</p>
    <p class="up-msg" role="alert"></p>
    <div class="dlg-row"><button class="btn-line" id="dlg-cancel">${back ? 'Back' : 'Cancel'}</button>
      <button class="btn-save" id="dlg-ok" disabled>Add setting</button></div>`);
  let esc2 = null;
  const close = () => { if (esc2) document.removeEventListener('keydown', esc2, true); shut(); if (back) back(); };
  const fs = d.querySelector('#up-fields'), ok = d.querySelector('#dlg-ok');
  wireFile(d, (r, f) => {
    token = r.token; fs.disabled = false; ok.disabled = false;
    const st = d.querySelector('#up-setting');
    if (!st.value) st.value = f.name.replace(/\.nam$/i, '').slice(0, 40);
    st.focus(); st.select();
  }, () => { token = null; fs.disabled = true; ok.disabled = true; });
  d.querySelector('#dlg-cancel').onclick = close;
  if (back) {                                     // Esc / a click outside also go back to Edit pedal
    d.onclick = ev => { if (ev.target === d && !d.querySelector('.up-busy')) close(); };
    esc2 = ev => { if (ev.key === 'Escape' && !d.querySelector('.up-busy')) { ev.stopPropagation(); close(); } };
    document.addEventListener('keydown', esc2, true);
  }
  ok.onclick = async () => {
    ok.disabled = true; msg('Adding…', 'up-busy');
    try {
      await upRequest({ type: 'upedal_setting_add', fx: fx.type, id: fx.id || null, token,
                        name: d.querySelector('#up-setting').value.trim(), default: d.querySelector('#up-default').checked });
      transportNote(fx.id ? `Added a setting to ${fx.name}: playing it now` : `Added a setting to ${fx.name}`);
      close();
    } catch (e) { msg(e.message, 'bad'); ok.disabled = false; }
  };
  d.querySelector('#up-pick').focus();
}

// a toast in the Library (the one "Add to board" uses)
function showToast(html) {
  const t = $('toast');
  t.innerHTML = html; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 8000);
}
