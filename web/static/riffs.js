// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Riff management, in a panel under the Source picker: my riffs (delete),
// add a file from this device (the Pi converts it), and record the dry guitar.
// The Pi does the work; this page only shows its state (frame.rec) and sends
// requests.

let riffList = [];            // the picker's list (fillSources keeps it here too)
let delArmed = null;          // riff id whose Delete was pressed once
let countdown = null;         // {n, timer} while counting in
const UPLOAD_MAX = 20 * 1024 * 1024;

function riffPanelOpen() { return !$('riffpanel').hidden; }
function toggleRiffPanel(open) {
  const p = $('riffpanel');
  p.hidden = open === undefined ? !p.hidden : !open;
  $('riffbtn').setAttribute('aria-expanded', String(!p.hidden));
  if (!p.hidden) { send({ type: 'sources' }); renderRiffList(); if (lastT) renderRec(lastT); }
}

// --------------------------------------------------------------- riff list
// Every riff can be deleted, for good: a file in riffs/, the Telecaster take
// (od_take1.wav) and the study signals (they leave the list).
function riffRow(s) {
  const row = document.createElement('div');
  row.className = 'rp-row' + (lastT && lastT.src === s.id ? ' playing' : '');
  const secs = s.secs != null ? mmss(s.secs) : '';
  const name = s.builtin ? s.name.replace(/^Study: /, '') : s.name.replace(/^riffs\//, '');
  row.innerHTML = `<button class="rp-name" title="Play it as the source">${esc(name)}</button>
    <span class="rp-secs">${s.why ? esc(s.why) : secs}</span>
    <button class="rp-del" title="${s.id === 'take' ? 'Deletes od_take1.wav on ' + THE_PI + ', for good' : s.builtin ? 'Removes it from the app, for good' : 'Deletes the file from riffs/ on ' + THE_PI + ', for good'}">${delArmed === s.id ? 'Tap again to delete' : 'Delete'}</button>`;
  row.querySelector('.rp-name').disabled = !!s.why;
  row.querySelector('.rp-name').onclick = () => send({ type: 'source', id: s.id });
  row.querySelector('.rp-del').onclick = () => {
    if (delArmed === s.id) { delArmed = null; send({ type: 'riff_delete', id: s.id }); return; }
    delArmed = s.id; renderRiffList();
    setTimeout(() => { if (delArmed === s.id) { delArmed = null; renderRiffList(); } }, 3000);
  };
  return row;
}
function renderRiffList() {
  const box = $('rp-list'), mine = riffList.filter(s => s.mine);
  const built = riffList.filter(s => s.builtin);
  box.innerHTML = '';
  const head = (t, sub) => { const h = document.createElement('h4'); h.className = 'rp-sub'; h.innerHTML = `${t}<span>${sub}</span>`; box.append(h); };
  head('Built in', 'came with the app');
  if (built.length) for (const s of built) box.append(riffRow(s));
  else box.insertAdjacentHTML('beforeend', '<p class="rp-empty">All built-in riffs are deleted.</p>');
  head('My riffs', 'riffs/ on ' + THE_PI);
  if (mine.length) for (const s of mine) box.append(riffRow(s));
  else box.insertAdjacentHTML('beforeend', '<p class="rp-empty">No riffs of your own yet: add a file or record one above.</p>');
}

// ---------------------------------------------------------- add from device
async function uploadRiff(file) {
  const msg = $('rp-upmsg');
  if (file.size > UPLOAD_MAX) { msg.textContent = `${file.name} is ${(file.size / 1048576).toFixed(1)} MB: the limit is 20 MB.`; msg.className = 'rp-msg bad'; return; }
  msg.textContent = `Uploading and converting ${file.name}…`; msg.className = 'rp-msg';
  $('rp-upload').disabled = true;
  try {
    const r = await fetch('/riffs/upload?name=' + encodeURIComponent(file.name),
      { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
    const j = await r.json().catch(() => ({ error: THE_PI + ' gave no answer (' + r.status + ')' }));
    if (!r.ok) throw new Error(j.error || r.status);
    msg.textContent = `Added ${j.id.slice(5)}: playing it now.`; msg.className = 'rp-msg ok';
    send({ type: 'source', id: j.id });
  } catch (e) {
    const why = e instanceof TypeError ? 'the upload was cut off (file too big, or ' + THE_PI + ' is offline)' : e.message;
    msg.textContent = `Not added: ${why}`; msg.className = 'rp-msg bad';
  } finally {
    $('rp-upload').disabled = false;
    $('rp-file').value = '';
  }
}

// ------------------------------------------------------------------- record
function recBlocked(m) {
  if (m.audio !== 'live') return 'Needs an audio interface: none is connected';
  if (m.src !== 'guitar') return 'Choose "Guitar (live input)" as the source to record';
  return '';
}

function renderRec(m) {
  const r = m.rec || {}, box = $('rp-rec');
  let state = r.on ? 'recording' : countdown ? 'countdown' : r.take != null ? 'take' : 'idle';
  if (box.dataset.state !== state) {
    box.dataset.state = state;
    if (state === 'idle') box.innerHTML = `<div class="rp-recrow"><button class="rp-recbtn" id="rp-recbtn"><i></i>Record</button>
        <span class="rp-hint">The dry guitar (before the board), up to ${r.max || 30} s, after a 3 s count-in.</span></div>`;
    else if (state === 'countdown') box.innerHTML = `<div class="rp-recrow"><span class="rp-count" id="rp-count"></span>
        <span class="rp-hint">Get ready to play…</span><button class="btn-test" id="rp-cancel">Cancel</button></div>`;
    else if (state === 'recording') box.innerHTML = `<div class="rp-recrow"><span class="rp-dot"></span><b class="rp-time" id="rp-time"></b>
        <button class="rp-recbtn stop" id="rp-stop"><i></i>Stop</button></div>
        <div class="meter" id="rp-meter"><span>IN</span><div class="bar"><div></div></div><span class="val">–</span></div>
        <div class="rp-clip" id="rp-clip" hidden>CLIP: turn the guitar input's gain down on the interface and record again</div>`;
    else box.innerHTML = `<p class="rp-hint" id="rp-takeinfo"></p>
        <div class="rp-recrow"><input id="rp-name" maxlength="40" placeholder="name, e.g. slow_blues" aria-label="Name for the recording" autocomplete="off">
        <button class="btn-test save" id="rp-save">Save</button><button class="btn-test" id="rp-discard">Discard</button></div>`;
    const on = (id, f) => { const el = $(id); if (el) el.onclick = f; };
    on('rp-recbtn', startCountdown);
    on('rp-cancel', stopCountdown);
    on('rp-stop', () => send({ type: 'rec_stop' }));
    on('rp-save', () => send({ type: 'rec_save', name: $('rp-name').value }));
    on('rp-discard', () => send({ type: 'rec_discard' }));
    const nm = $('rp-name');
    if (nm) nm.onkeydown = e => { if (e.key === 'Enter') send({ type: 'rec_save', name: nm.value }); };
  }
  if (state === 'idle') {
    const why = recBlocked(m), b = $('rp-recbtn');
    b.disabled = !!why;
    b.title = why || 'Count in 3 s, then record the dry guitar';
  } else if (state === 'countdown') {
    $('rp-count').textContent = countdown.n;
  } else if (state === 'recording') {
    $('rp-time').textContent = mmss(r.secs) + ' / ' + mmss(r.max);
    meter($('rp-meter'), m.peak_in);
    $('rp-clip').hidden = !(r.peak >= 0.99);
  } else {
    const txt = `Recorded ${mmss(r.take)}${r.peak >= 0.99 ? ' (it clipped)' : ''}. It plays now as the source, looped, through the board. Name it and save it to riffs/, or discard it.`;
    if ($('rp-takeinfo').textContent !== txt) $('rp-takeinfo').textContent = txt;
  }
}

function startCountdown() {
  if (!lastT || recBlocked(lastT)) return;
  countdown = { n: 3, timer: null };
  const tick = () => {
    if (!countdown) return;
    if (countdown.n <= 1) { countdown = null; send({ type: 'rec_start' }); return; }
    countdown.n--; renderRec(lastT);
    countdown.timer = setTimeout(tick, 1000);
  };
  countdown.timer = setTimeout(tick, 1000);
  renderRec(lastT);
}
function stopCountdown() {
  if (countdown) clearTimeout(countdown.timer);
  countdown = null;
  if (lastT) renderRec(lastT);
}

// called from showTransport on every frame
function riffsFrame(m) {
  const r = m.rec || {};
  const tag = r.on ? '● REC ' + mmss(r.secs) : '';
  if ($('rectag').textContent !== tag) $('rectag').textContent = tag;
  if (r.on && !riffPanelOpen()) toggleRiffPanel(true);      // keep the meter in view
  if (riffPanelOpen()) renderRec(m);
}

window.addEventListener('DOMContentLoaded', () => {
  $('riffbtn').onclick = () => toggleRiffPanel();
  $('rp-close').onclick = () => toggleRiffPanel(false);
  $('rp-upload').onclick = () => $('rp-file').click();
  $('rp-file').onchange = () => { const f = $('rp-file').files[0]; if (f) uploadRiff(f); };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && riffPanelOpen() && !(lastT && lastT.rec && lastT.rec.on)) toggleRiffPanel(false);
  });
  document.addEventListener('pointerdown', e => {
    if (riffPanelOpen() && !e.target.closest('#riffpanel, #riffbtn') && !(lastT && lastT.rec && lastT.rec.on) && !countdown) toggleRiffPanel(false);
  });
});
