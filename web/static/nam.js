// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Capture pedals (NAM: TS9, Centaur, JCM800, RAT, and the USER pedals) in the pedal view: the
// Setting selector (one button per capture file of this pedal in nam/ on the
// Pi; not for the RAT, whose knobs choose the capture, nor for one capture)
// and an info line about the capture that is playing. Knobs are the usual
// ones, drawn by pedal.js.

// "Drive 5 · Tone 6 · Level 5" -> big "Drive 5", small "Tone 6 · Level 5";
// "Mid gain" + detail -> big "Mid gain", small "Gain 5 · Treble 5 · Output 10"
function namLabel(c) {
  const parts = (c.setting || c.file).split(' · ');
  return [parts[0], [parts.slice(1).join(' · '), c.detail].filter(Boolean).join(' · ')];
}

// The Lite/Full switch (2026-12-07): every A2 capture file holds two
// networks; Lite (3 channels) costs about a quarter of Full (8 channels) and
// sounds very close. Per pedal, saved in the preset; new pedals start Lite. A
// file without a Lite network (an older format) plays Full: the switch is off.
function namModelHTML(n) {
  const dis = n.has_lite ? '' : ' disabled';
  const seg = [['full', 'Full'], ['lite', 'Lite']].map(([v, t]) =>
    `<button data-nam-model="${v}" aria-pressed="${(v === 'lite') === !!n.lite}"${dis}>${t}</button>`).join('');
  const note = n.has_lite
    ? (n.lite ? 'Lite network: about a quarter of the CPU, very close in sound' : 'Full network: the most exact, about 11 % of the CPU per capture')
    : 'This capture has no Lite network: it always runs Full';
  return `<div class="cab-group nam-model"><div class="cab-title"><span>Model</span>
      <div class="seg seg-sm" role="group" aria-label="Lite or Full network">${seg}</div></div>
    <div class="nam-model-note">${note}</div></div>`;
}
function namModelWire(fx, box) {
  box.querySelectorAll('[data-nam-model]').forEach(b => {
    b.onclick = () => {
      const lite = b.dataset.namModel === 'lite';
      if (lite === !!fx.nam.lite_on && lite === !!fx.nam.lite) return;
      fx.nam.lite_on = lite; fx.nam.lite = lite && fx.nam.has_lite;   // show it now; the Pi confirms
      renderNam(fx);
      send({ type: 'nam_lite', id: fx.id, on: lite });
    };
  });
}
const namSize = () => 'NAM';   // Lite or Full: only the Model switch says it (2026-12-07)

function renderNam(fx) {
  if (fx.nam.user) { renderUserNam(fx); return; }
  const box = $('nam-select'), n = fx.nam;
  const db = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' dB';
  const level = n.loudness != null ? 'loudness ' + db(n.loudness) + ' (matched with ' + db(n.gain_db) + ')' : 'no loudness in the file';
  if (n.grid || n.choices.length < 2) {
    // the RAT: the Distortion and Filter knobs choose the capture (knobs.js);
    // the JCM800: one capture. No Setting list: what plays, and its credits.
    const head = n.grid ? `<span>Playing</span><span class="mono">${n.grid.length} captures</span>`
      : `<span>Capture</span><span class="mono">1 capture</span>`;
    const what = n.grid ? `<b>${esc(n.setting || n.file)}</b><small>Distortion and Filter step between the captured settings; Volume is smooth (5 = matched level, ±12 dB)</small>`
      : `<b>${esc(n.setting || n.file)}</b>`;
    box.innerHTML = `<div class="cab-group"><div class="cab-title">${head}</div>
        <div class="nam-now">${what}</div></div>
      ${namModelHTML(n)}
      ${n.with_cab ? '<div class="nam-cab"><b>Includes cabinet.</b> The capture is the amp and its speaker cabinet together: no cab sim or God\'s Cab needed after it.</div>' : ''}
      <div class="nam-info"></div>`;
    box.querySelector('.nam-info').textContent = [n.name || n.gear, n.by ? 'captured by ' + n.by : '',
      namSize(n), level].filter(Boolean).join(' · ');
    namModelWire(fx, box);
    return;
  }
  box.innerHTML = `<div class="cab-group"><div class="cab-title"><span>Setting</span>
      <span class="mono">${n.choices.length} captures</span></div><div class="cab-row nam-row"></div></div>
    ${namModelHTML(n)}
    <div class="nam-info"></div>`;
  const row = box.querySelector('.nam-row');
  for (const c of n.choices) {
    const [big, small] = namLabel(c);
    const b = document.createElement('button');
    b.className = 'opt mic';
    b.innerHTML = `<b>${esc(big)}</b>${small ? `<small>${esc(small)}</small>` : ''}`;
    b.setAttribute('aria-pressed', c.file === n.file ? 'true' : 'false');
    b.title = 'nam/' + c.file;
    b.onclick = () => {
      if (c.file === n.file) return;
      n.file = c.file;                 // show the choice now; the Pi confirms with the capture's info
      renderNam(fx);
      send({ type: 'nam', id: fx.id, file: c.file });
    };
    row.append(b);
  }
  const bits = [n.name || n.gear, n.by ? 'captured by ' + n.by : '', namSize(n), level];
  box.querySelector('.nam-info').textContent = bits.filter(Boolean).join(' · ');
  namModelWire(fx, box);
}

// A USER pedal (userpedals.js): always the Setting buttons, with their names
// (the default one marked): a click picks what THIS preset plays. Add
// setting… (plays the new one here at once) and Edit pedal…, where the
// settings are renamed, made default or deleted for every preset
// (2026-12-06: those apply to all presets, so they live in Edit pedal).
function renderUserNam(fx) {
  const box = $('nam-select'), n = fx.nam;
  const lib = upLibEntry(fx.type), us = {};
  for (const s of (lib && lib.user && lib.user.settings) || []) us[s.file] = s.us;
  const db = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' dB';
  box.innerHTML = `<div class="cab-group"><div class="cab-title"><span>Setting</span>
      <span class="mono">${n.choices.length} setting${n.choices.length === 1 ? '' : 's'}</span>
      <button class="btn-line up-editbtn" id="up-edit" title="Name, type and settings of this pedal: changes apply in every preset">Edit pedal…</button></div>
      <div class="cab-row nam-row"></div>
      <div class="up-setrow">
        <button class="btn-line" id="up-add">Add setting…</button>
        <button class="btn-line" id="up-knob" title="A knob on the Board card and here that steps through the settings">Setting knob…</button>
        <span class="up-sethint">Rename, default and delete: in Edit pedal (they change every preset)</span>
      </div></div>
    ${namModelHTML(n)}
    ${n.with_cab ? '<div class="nam-cab"><b>Includes cabinet.</b> The capture is the amp and its speaker cabinet together: no cab sim or God\'s Cab needed after it.</div>' : ''}
    <div class="nam-info"></div>`;
  const row = box.querySelector('.nam-row');
  for (const c of n.choices) {
    const b = document.createElement('button');
    b.className = 'opt mic';
    b.innerHTML = `<b>${esc(c.setting)}</b>${c.file === n.default ? '<small class="up-deftag">DEFAULT</small>' : ''}`;
    b.setAttribute('aria-pressed', c.file === n.file ? 'true' : 'false');
    b.title = c.file.split('/').pop();
    b.onclick = () => {
      if (c.file === n.file) return;
      n.file = c.file;
      renderNam(fx);
      send({ type: 'nam', id: fx.id, file: c.file });
    };
    row.append(b);
  }
  const level = n.loudness != null ? 'loudness ' + db(n.loudness) + ' (matched with ' + db(n.gain_db) + ')'
    : 'no loudness in the file: not level-matched, set it with Level';
  const cost = us[n.file] != null && !n.lite ? Math.round(us[n.file]) + ' µs per block' : '';   // (us: the Full network)
  box.querySelector('.nam-info').textContent = [n.name || n.gear, n.by ? 'captured by ' + n.by : '', namSize(n), cost, level]
    .filter(Boolean).join(' · ');
  namModelWire(fx, box);
  $('up-edit').onclick = () => editUserPedal(fx.type);
  $('up-add').onclick = () => addUserSetting(fx);
  $('up-knob').onclick = () => editSettingKnob(fx.type);
}
