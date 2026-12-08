// SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
// SPDX-License-Identifier: GPL-3.0-or-later
// Preset icons: 25 small line drawings, one colour (the app orange, through
// currentColor), so a preset is easy to spot on Stage and in the lists. The
// names match ICONS in presets.py (the Pi only accepts these). The labels
// only name the drawing: what it means for a preset is the player's call.

const PRESET_ICONS = [
  ['bolt', 'Lightning', '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>'],
  ['flame', 'Flame', '<path d="M12 22c4 0 7-2.7 7-7 0-3.5-2.4-6-4-8 .2 2.3-.8 3.8-2 4.5C13 8 11.5 4.6 8.5 2c.4 3.4-3.5 6.3-3.5 11 0 5 3 9 7 9z"/><path d="M12 22c-1.7 0-3-1.3-3-3.2 0-2 1.6-3.1 2.3-4.8.9 1.4 3.7 2.6 3.7 4.8 0 1.9-1.3 3.2-3 3.2z"/>'],
  ['sparkles', 'Sparkles', '<path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z"/><path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z"/><path d="M18 3v4M16 5h4"/>'],
  ['wave', 'Wave', '<path d="M2 12c1.7-5 3.3-7.5 5-7.5s3.3 2.5 5 7.5 3.3 7.5 5 7.5 3.3-2.5 5-7.5"/>'],
  ['drop', 'Drop', '<path d="M12 2.5S5 10 5 15a7 7 0 0 0 14 0c0-5-7-12.5-7-12.5z"/><path d="M9 15.5a3 3 0 0 0 3 3"/>'],
  ['echo', 'Echo', '<circle cx="5" cy="12" r="2" fill="currentColor"/><path d="M10 7a7 7 0 0 1 0 10M14 4.5a10.5 10.5 0 0 1 0 15M18 2a14 14 0 0 1 0 20"/>'],
  ['mountain', 'Mountain', '<path d="M2 20 9 7l4 7 2-3 7 9z"/><path d="M6.6 11.4 9 13l2-1.6"/>'],
  ['moon', 'Moon', '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/><path d="M17 3v3M15.5 4.5h3"/>'],
  ['sun', 'Sun', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>'],
  ['star', 'Star', '<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/>'],
  ['heart', 'Heart', '<path d="M12 20.5S3 15 3 8.8A4.8 4.8 0 0 1 12 6.4a4.8 4.8 0 0 1 9 2.4C21 15 12 20.5 12 20.5z"/>'],
  ['skull', 'Skull', '<path d="M12 2.5c-4.7 0-8 3.3-8 7.7 0 2.6 1.2 4.4 3 5.5V19a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3.3c1.8-1.1 3-2.9 3-5.5 0-4.4-3.3-7.7-8-7.7z"/><circle cx="9" cy="11" r="1.6" fill="currentColor"/><circle cx="15" cy="11" r="1.6" fill="currentColor"/><path d="M10 20v-2.5M14 20v-2.5M12 14l-1 1.8h2z"/>'],
  ['cloud', 'Cloud', '<path d="M7 18.5h10.5a4 4 0 0 0 .6-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 18.5z"/>'],
  ['snowflake', 'Snowflake', '<path d="M12 2v20M3.3 7l17.4 10M3.3 17l17.4-10"/><path d="M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5M3.6 10.4 6.8 9.5 5.9 6.3M20.4 13.6l-3.2.9.9 3.2M3.6 13.6l3.2.9-.9 3.2M20.4 10.4l-3.2-.9.9-3.2"/>'],
  ['leaf', 'Leaf', '<path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15z"/><path d="M5 19 14 10"/>'],
  ['rocket', 'Rocket', '<path d="M12 2.5c3 2 5 5.5 5 9.5l-1.5 4.5h-7L7 12c0-4 2-7.5 5-9.5z"/><circle cx="12" cy="9.5" r="1.8"/><path d="M7.3 12.5 4.5 16v2.5l4-1.6M16.7 12.5l2.8 3.5v2.5l-4-1.6M10.5 19l1.5 3 1.5-3"/>'],
  ['crown', 'Crown', '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/><path d="M5 21h14"/>'],
  ['eye', 'Eye', '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'],
  ['spiral', 'Spiral', '<path d="M10.5 12a1.5 1.5 0 0 1 3 0 3 3 0 0 1-6 0 4.5 4.5 0 0 1 9 0 6 6 0 0 1-12 0 7.5 7.5 0 0 1 15 0"/>'],
  ['diamond', 'Diamond', '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M12 21 8 9l2-6M12 21l4-12-2-6"/>'],
  ['wind', 'Wind', '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/>'],
  ['rain', 'Rain', '<path d="M7 14h10a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.7 1.4A2.9 2.9 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>'],
  ['bomb', 'Bomb', '<circle cx="10" cy="14" r="7"/><path d="M15 9l2-2c1-1 2.5-1 3-2"/><path d="M20 1.5V3M22.5 4H21M22 2l-1 1"/><path d="M7 12.5a3.2 3.2 0 0 1 2.5-2.5"/>'],
  ['note', 'Note', '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'],
  ['feather', 'Feather', '<path d="M20.2 3.8a6 6 0 0 0-8.5 0L5 10.5V19h8.5l6.7-6.7a6 6 0 0 0 0-8.5z"/><path d="M16 8 2 22M17.5 15H9"/>'],
];
const ICON_BY_NAME = Object.fromEntries(PRESET_ICONS.map(([n, l, d]) => [n, { label: l, d }]));

// <svg> for an icon name ('' when none), size in px
// color: the preset's icon colour ("#RRGGBB"), or none = the text colour
function iconSVG(name, size = 20, cls = '', color = '') {
  const ic = ICON_BY_NAME[name];
  if (!ic) return '';
  return `<svg class="picon ${cls}"${/^#[0-9A-Fa-f]{6}$/.test(color || '') ? ` style="color:${color}"` : ''} viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic.d}</svg>`;
}
// a preset's icon, by preset id
const presetIconSVG = (id, size, cls) => { const p = presetById(id); return p ? iconSVG(p.icon, size, cls, p.icon_color) : ''; };
