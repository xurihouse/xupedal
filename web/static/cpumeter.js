// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// CPU meter: how much of the Pi's audio time the board needs (Raspberry Pi
// only; decided on 2026-12-07). The Pi times every effect and capture
// once (cpuload.py) and sends an estimate with every board message (S.cpu),
// counting every plugged-in pedal as if it were on. Shown when the setting is
// on (Settings > Appearance > CPU meter, off at first): a percentage bar on the
// Board (laptop: a row in the MASTER panel; phone: "cpu x%" in the header); on the Stage only
// when it is red. Zones: green up to 65 %, amber to 75 %, red to 85 %; past
// 85 % the Pi refuses to plug in another pedal.

// the Pi runs the meter and the setting is on
function cpuMeterOn() { return !!(S.hello && S.hello.cpu_meter) && SETTINGS.cpuMeter === 'on'; }

function cpuZoneOf(c) { return c && c.est != null ? c.zone : null; }

function cpuTip(c) {
  if (!c || c.est == null) return 'CPU meter: the Pi is timing its effects (a few seconds)';
  const z = c.zones;
  return `Estimated CPU load with every plugged-in pedal switched on: ${c.est.toFixed(0)} % of the time the Pi has per block.` +
    ` Green up to ${z.amber} %, amber to ${z.red} %, red to ${z.limit} %; past ${z.limit} % no more pedals can be plugged in.`;
}

// the bar: label, track with the three zone marks, value
function cpuMeterHTML(c) {
  if (!c || c.est == null) {
    return `<span class="cpu-k">CPU</span><span class="cpu-track"><i class="cpu-fill" style="width:0"></i></span><span class="cpu-v">…</span>`;
  }
  const z = c.zones, w = Math.max(0, Math.min(100, c.est));
  const ticks = [['amber', z.amber], ['red', z.red], ['limit', z.limit]]
    .map(([k, v]) => `<b class="cpu-tick cpu-t-${k}" style="left:${v}%"></b>`).join('');
  return `<span class="cpu-k">CPU</span><span class="cpu-track"><i class="cpu-fill" style="width:${w}%"></i>${ticks}</span>` +
    `<span class="cpu-v">${c.est.toFixed(0)} %</span>` +
    (c.zone === 'over' ? `<span class="cpu-note">Over the limit: no more pedals can be plugged in</span>` : '');
}

let cpuKey = '';
// laptop Board and Stage (the phone draws its own: phone.js)
function renderCpuMeter() {
  const on = cpuMeterOn(), c = S.cpu, zone = cpuZoneOf(c);
  const key = JSON.stringify([on, c && c.est, zone]);
  const el = document.getElementById('pb-cpu'), st = document.getElementById('st-cpu');
  if (el) {
    if (key !== cpuKey) {
      el.hidden = !on;
      if (on) { el.innerHTML = cpuMeterHTML(c); el.dataset.zone = zone || ''; }
    }
    if (on) el.title = cpuTip(c);
  }
  if (st) {                                        // Stage: only when red (or over)
    const red = on && (zone === 'red' || zone === 'over');
    st.hidden = !red;
    if (red) { st.textContent = `CPU ${c.est.toFixed(0)} %${zone === 'over' ? ' · over the limit' : ''}`; st.title = cpuTip(c); }
  }
  cpuKey = key;
}
