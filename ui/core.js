/* Tandem workspace — core: state, shell, dialogs, notifications, orb, ask bar, palette, PRD drawer.
   Data comes only from ui/brain.js: J.agents, J.lanes and J.notifs read its cache, writes go through commands. */
import './sphere.js';
import { apply, getProfile, on, read, refresh, request, setSettings, setting, watch } from './brain.js';

export const J = {};
const $ = J.$ = (s, r = document) => r.querySelector(s);
J.$$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = J.esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
J.lang = () => {
  const v = setting('ui.lang');
  return v === 'en' ? 'en' : 'de';
};
J.replyLang = () => setting('ui.replyLang') || 'auto';
J.t = (de, en) => (J.lang() === 'en' ? en : de);
J.loc = () => (J.lang() === 'en' ? 'en-GB' : 'de-DE');
J.eur = (n) => n.toLocaleString(J.loc(), { style: 'currency', currency: 'EUR' });
J.num = (n, d = 0) => n.toLocaleString(J.loc(), { minimumFractionDigits: d, maximumFractionDigits: d });
J.mins = (m) => { m = Math.round(m); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
J.hhmm = (h) => { const H = Math.floor(h + 1e-6), M = Math.round((h - H) * 60); return `${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}`; };
J.uid = () => Math.random().toString(36).slice(2, 8);

/* ---------- icons (lucide-style paths) ---------- */
const P = {
  browser: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M2.5 9.2h19"/><path d="M6 6.6h.01M9 6.6h.01"/>',
  globe: '<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  dumbbell: '<path d="M6.5 6.5 17.5 17.5"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  pleft: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  pright: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  plus: '<path d="M5 12h14M12 5v14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  chev: '<path d="m9 18 6-6-6-6"/>', chevl: '<path d="m15 18-6-6 6-6"/>', chevd: '<path d="m6 9 6 6 6-6"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  doc: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 13H8M16 17H8M16 13h-2"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2M20 14h2M15 13v2M9 13v2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  video: '<path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>', hop: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  play: '<path d="m6 3 14 9-14 9V3z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  ext: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  waves: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
  ball: '<circle cx="12" cy="12" r="10"/><path d="m12 7 4 3-1.5 5h-5L8 10z"/>',
  run: '<circle cx="15" cy="4" r="2"/><path d="m6 21 3-6 3 2v5M8 9l3-2 4 3 3 1M11 7l-1 5 3 2"/>',
  stretch: '<circle cx="12" cy="4" r="2"/><path d="M4 20l5-6 3 2 3-2 5 6M9 14V9l3-2 3 2v5"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  brain: '<path d="M12 5a3 3 0 1 0-6 .13 4 4 0 0 0-2.52 5.77 4 4 0 0 0 .55 6.59A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 6 .13 4 4 0 0 1 2.52 5.77 4 4 0 0 1-.55 6.59A4 4 0 1 1 12 18Z"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.67 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13A1.64 1.64 0 0 1 14.28 16.4H16c3.05 0 5.56-2.5 5.56-5.56C21.96 6.01 17.46 2 12 2z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  pen: '<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/>',
  cursor: '<path d="m4 4 7.07 17 2.51-7.39L21 11.07z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 16h8"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  minimize: '<path d="M5 12h14"/>',
  reply: '<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/>',
  checkSq: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m9 12 2 2 4-4"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  git: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" y1="9" x2="6" y2="21"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
};
J.icons = P;
J.APPNAME = 'Tandem';
J.ic = (n, s = 16, sw = 1.8) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${P[n] || ''}</svg>`;

/* ---------- orb drawing (Tandem sphere) ---------- */
// The shared renderer (sphere.js) draws every sphere; this is the still one for lists, avatars and swatches.
// pal: a palette other than the saved one. style: likewise, for the choice in Settings.
J.sphereOpts = (over = {}) => TandemSphere.options({ ...Object.fromEntries(SPHERE_PREFS.map((k) => [k, J.S[k]])), ...over });
J.orbSvg = (size, pal, style) => TandemSphere.svg(size, { theme: J.S.theme, opts: J.sphereOpts({ ...(pal && { orbTheme: pal }), ...(style && { orbStyle: style }) }) });

/* ---------- progress ring (shared by pages) ---------- */
J.ring = (pct, size = 86, label = '', sub = '', color = 'var(--accent)', stroke = 8) => {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(1, pct)));
  return `<div class="ring-wrap" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line2)" stroke-width="${stroke}" fill="none"/><circle class="pr" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg><div class="rv"><b>${label}</b><span>${sub}</span></div></div>`;
};

/* ---------- connected apps (provider marks and fallback tiles) ---------- */
J.APPS = {
  gmail: { name: 'Gmail', bg: '#FFFFFF', fg: '#EA4335', g: 'M', cat: 'Mail', inbox: true },
  outlook: { name: 'Outlook', bg: '#0A64D8', fg: '#fff', g: 'O', cat: 'Mail', inbox: true },
  slack: { name: 'Slack', bg: '#4A154B', fg: '#fff', g: '#', cat: 'Chat', inbox: true },
  whatsapp: { name: 'WhatsApp', bg: '#25D366', fg: '#fff', g: 'W', cat: 'Chat', inbox: true },
  telegram: { name: 'Telegram', bg: '#229ED9', fg: '#fff', g: 'T', cat: 'Chat', inbox: true },
  github: { name: 'GitHub', bg: '#1F2328', fg: '#fff', g: 'GH', cat: 'Engineering', inbox: true },
  linear: { name: 'Linear', bg: '#5E6AD2', fg: '#fff', g: 'L', cat: 'Engineering', inbox: true },
  gcal: { name: 'Google Calendar', bg: '#FFFFFF', fg: '#1A73E8', g: '31', cat: 'Calendar' },
  googlecalendar: { name: 'Google Calendar', bg: '#FFFFFF', fg: '#1A73E8', g: '31', cat: 'Calendar' },
  ocal: { name: 'Outlook Calendar', bg: '#0A64D8', fg: '#fff', g: 'O', cat: 'Calendar' },
  outlookcalendar: { name: 'Outlook Calendar', bg: '#0A64D8', fg: '#fff', g: 'O', cat: 'Calendar' },
  acal: { name: 'Apple Calendar', bg: '#FFFFFF', fg: '#FF3B30', g: '9', cat: 'Calendar' },
  health: { name: 'Apple Health', bg: '#FFFFFF', fg: '#FF2D55', g: '♥', cat: 'Health' },
  garmin: { name: 'Garmin Connect', bg: '#111', fg: '#fff', g: 'G', cat: 'Health' },
  whoop: { name: 'WHOOP', bg: '#000', fg: '#fff', g: 'W', cat: 'Health' },
  strava: { name: 'Strava', bg: '#FC4C02', fg: '#fff', g: 'S', cat: 'Health' },
  oura: { name: 'Oura', bg: '#2B2B33', fg: '#fff', g: 'O', cat: 'Health' },
  notion: { name: 'Notion', bg: '#FFFFFF', fg: '#111', g: 'N', cat: 'Docs' },
  dropbox: { name: 'Dropbox', bg: '#0061FF', fg: '#fff', g: 'D', cat: 'Files' },
  drive: { name: 'Google Drive', bg: '#FFFFFF', fg: '#188038', g: '▲', cat: 'Files' },
  linkedin: { name: 'LinkedIn', bg: '#0A66C2', fg: '#fff', g: 'in', cat: 'Social' },
  x: { name: 'X', bg: '#111111', fg: '#fff', g: 'X', cat: 'Social' },
  vercel: { name: 'Vercel', bg: '#000000', fg: '#fff', g: '▲', cat: 'Deploy' },
};
// Cards Tandem prepares itself (folders, week plan, agent access) carry the app id `tandem`, which is no connected app.
const OWN_TILES = { tandem: { bg: 'var(--accent)', fg: '#fff', g: 'T' } };
const providerMarks = new Map(Object.entries({
  gmail: 'gmail', outlook: 'outlook', slack: 'slack', whatsapp: 'whatsapp', github: 'github',
  gcal: 'google-calendar', googlecalendar: 'google-calendar', ocal: 'outlook', outlookcalendar: 'outlook', acal: 'apple', health: 'apple',
}));
J.tile = (id, s = 18) => {
  const logo = providerMarks.get(id);
  if (logo || id === 'tandem') {
    const src = logo ? `assets/logos/${logo}.svg` : 'assets/tandem.svg';
    return `<img class="tile provider-mark" src="${src}" width="${s}" height="${s}" alt="" style="border-radius:${Math.round(s * .27)}px">`;
  }
  const a = J.APPS[id] || OWN_TILES[id] || { bg: '#333', fg: '#fff', g: '?' }; return `<span class="tile" style="width:${s}px;height:${s}px;background:${a.bg};color:${a.fg};font-size:${Math.round(s * (a.g.length > 1 ? .42 : .56))}px;border-radius:${Math.round(s * .27)}px">${a.g}</span>`; };

/* ---------- presence + popover ---------- */
const PRES = { active: ['Active', 'g', 'All notifications'], focus: ['Focus', 'y', 'Only Priority banners'], away: ['Away', 'm', 'Tandem answers “back later” on WhatsApp'], dnd: ['Do not disturb', 'r', 'No banners until 07:00'] };
J.PRES = PRES;
/* ---------- state ---------- */
const SPHERE_PREFS = ['orbTheme', 'orbStyle', 'orbDensity', 'orbTempo', 'orbGlow', 'orbMotion'];
const PREFS = ['theme', 'accent', 'chat', 'mailView', ...SPHERE_PREFS, 'orbFollow', 'orbShow', 'sources', 'sideOff', 'rightOff', 'jarvisAv', 'notifPrefs', 'density', 'presence', 'calH0', 'calH1', 'workH0', 'workH1', 'evLen', 'hotkeys'];
// View state lives here; saved preferences are read-only views of the brain's settings, changed with J.set().
// A URL parameter (?theme=light) overrides a preference for this window only, until J.set changes it.
J.S = { page: 'home', paused: false, agent: '' };
const override = {};
PREFS.forEach((k) => Object.defineProperty(J.S, k, { enumerable: true, get: () => (k in override ? override[k] : setting(k)) }));
J.override = (values) => Object.assign(override, values);
J.set = async (values) => { Object.keys(values).forEach((k) => delete override[k]); await setSettings(values); J.applyPrefs(); };
J.applyPrefs = () => {
  const d = document.documentElement.dataset;
  d.theme = J.S.theme;
  d.accent = J.S.accent;
  d.density = J.S.density || 'comfortable';
  document.documentElement.lang = J.lang();
};

/* workspace_context — what the agent sees about the app (pushed to the sidecar on every change) */
J.ctx = { activeView: 'home', selection: null };
J.setCtx = (o) => { Object.assign(J.ctx, o); const pre = $('#ctxpre'); if (pre) pre.textContent = JSON.stringify(J.ctx, null, 2); };

/* ---------- registries ---------- */
J.pages = {}; J.page = (id, def) => { J.pages[id] = def; };
J.act = {}; J.inp = {};
J.canCreateAgents = false;
J.DLG = {}; J.dlg = (k, def) => { J.DLG[k] = def; };
function displayAgent(entry) {
  const name = entry.name || (entry.id === 'main' ? 'Tandem' : entry.id);
  const scope = entry.scope || {};
  const scopes = entry.scopes || [...(Array.isArray(scope.read) ? scope.read : scope.read ? [scope.read] : []),
    ...(Array.isArray(scope.write) ? scope.write : scope.write ? [scope.write] : [])];
  return {
    ...entry,
    name,
    role: entry.description || entry.role || entry.type || 'Workspace agent',
    model: entry.model || entry.harness || 'Workspace configured',
    av: entry.av || (entry.id === 'main' ? 'orb' : name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()),
    color: /^#[\da-f]{6}$/i.test(entry.color || '') ? entry.color : '#4F46E5',
    scopes,
    sandbox: typeof entry.sandbox === 'string' ? entry.sandbox : entry.sandbox?.policy || (entry.id === 'main' ? 'Workspace scope' : entry.harness) || 'Workspace scope',
    pinned: entry.pinned || entry.id === 'main',
    unread: entry.unread || 0,
    status: entry.status || 'idle',
    archived: entry.archived === true,
  };
}
// §18/§21: the harness an agent runs in, as a logo (deepagents and folders of your own get the bot icon).
const HARNESS_LOGO = { 'claude-code': 'claude-code', codex: 'codex', 'gemini-cli': 'gemini' };
J.HARNESS_LOGO = HARNESS_LOGO;
J.harnessLogo = (h, s = 14) => HARNESS_LOGO[h] ? `<img src="assets/logos/${HARNESS_LOGO[h]}.svg" alt="" width="${s}" height="${s}">` : J.ic('bot', s);
// A sidebar agent row (§21): avatar with harness badge, project monogram, status dot.
J.agentRow = (a, on) => {
  const project = a.project && J.projects ? J.projects.list.find((p) => p.id === a.project) : null;
  const badge = a.harness && !a.pinned ? `<span class="ag-hb" title="${esc(a.harnessName || a.harness)}">${J.harnessLogo(a.harness, 9)}</span>` : '';
  const task = a.status === 'running' && J.lanes.find(l => l.agent === a.id && l.status === 'running');
  const status = { running: 'Running', waiting_approval: 'Waiting for your approval', error: 'Last run failed' }[a.status] || 'Idle';
  return `<button class="si ${on ? 'on' : ''} ${a.archived ? 'archived' : ''}" data-go="chat" data-agent="${esc(a.id)}"><span class="ag-av">${J.avatar(a, 18)}${badge}</span><span class="nm">${esc(a.name)}${task ? `<small style="display:block;overflow:hidden;text-overflow:ellipsis" title="${esc(task.name)}">${esc(task.name)}</small>` : ''}</span>${a.pinned ? '<span class="tag">MAIN</span>' : project ? `<span class="ag-pm" title="${esc(project.name)}">${esc(project.mono)}</span>` : ''}${a.unread ? `<span class="cnt hot">${a.unread}</span>` : ''}${a.pinned || a.archived ? '' : `<span class="st ${a.status === 'waiting_approval' ? 'waiting' : esc(a.status)}" data-status="${esc(a.status)}" title="${status}"></span>`}</button>`;
};
Object.defineProperty(J, 'profile', { get: () => getProfile() });
Object.defineProperty(J, 'agents', { get: () => J.allAgents.filter((a) => !a.archived) });
// Archived agents included (§18: archive keeps the folder and the history; the sidebar shows them in their own group).
Object.defineProperty(J, 'allAgents', { get: () => read('agent').filter((a) => !a.error && !a.draft).map(displayAgent).sort((a, b) => Number(b.pinned) - Number(a.pinned)) });
const GENERIC_ASSISTANT_ROLES = new Set(['assistant', 'bot', 'model', 'system']);
J.resolveAgent = (who, fallbackAgentId = 'main') => {
  if (who === 'me') return { id: 'me', name: J.profile?.name || 'You' };
  const raw = typeof who === 'string' ? who.trim() : '';
  const normalized = !raw || GENERIC_ASSISTANT_ROLES.has(raw.toLowerCase()) ? (fallbackAgentId || 'main') : raw;
  const candidate = J.allAgents.find((a) => a.id === normalized)
    || (fallbackAgentId ? J.allAgents.find((a) => a.id === fallbackAgentId) : null)
    || J.allAgents.find((a) => a.pinned)
    || J.agents[0];
  if (candidate) return candidate;
  return { id: normalized || 'main', name: normalized === 'main' || !normalized ? 'Tandem' : normalized, av: normalized === 'main' || !normalized ? 'orb' : normalized.slice(0, 2).toUpperCase() };
};
J.avatar = (a, s = 20, st = J.S.jarvisAv) => {
  if (!a) return `<span class="av" style="width:${s}px;height:${s}px;font-size:${Math.round(s * .36)}px;border-radius:${Math.round(s * .3)}px">TN</span>`;
  if (a.id === 'me') return `<span class="av" style="width:${s}px;height:${s}px;font-size:${Math.round(s * .36)}px;border-radius:${Math.round(s * .3)}px">${esc(J.profile.initials || 'TA')}</span>`;
  if (a.av === 'orb') {
    if (st === 'mono') return `<span class="agv" style="width:${s}px;height:${s}px;border-radius:${Math.round(s * .3)}px;background:var(--cta-bg);color:var(--cta-fg);font-size:${Math.round(s * .5)}px">J</span>`;
    if (st === 'bot') return `<span class="agv" style="width:${s}px;height:${s}px;border-radius:${Math.round(s * .3)}px;background:var(--accent);">${J.ic('bot', Math.round(s * .62))}</span>`;
    if (st === 'ring') return `<span class="agv" style="width:${s}px;height:${s}px;border-radius:50%;background:conic-gradient(from 90deg,var(--accent),#F59E0B,#EC4899,var(--accent));padding:2px"><span style="width:100%;height:100%;border-radius:50%;background:var(--surface);display:flex;align-items:center;justify-content:center;color:var(--text);font-size:${Math.round(s * .42)}px">J</span></span>`;
    return `<span class="agv" style="width:${s}px;height:${s}px;border-radius:50%">${J.orbSvg(s)}</span>`;
  }
  return `<span class="agv" style="width:${s}px;height:${s}px;border-radius:${Math.round(s * .3)}px;background:${a.color || '#4F46E5'};font-size:${Math.round(s * .4)}px">${esc(a.av)}</span>`;
};

/* Parallel Subagent lanes: runs in the brain. */
Object.defineProperty(J, 'lanes', { get: () => read('run') });
const runDone = new Map();
J.addLane = async (name, agent, note, { done, onDone } = {}) => { const { runId } = await request('runs.start', { name, agent, note, done }); if (onDone) runDone.set(runId, onDone); await refresh('run'); renderRight(); };
// Leaving a text field saves it, often with the mouse already down on the next button. A repaint before the button is
// released would replace it, and the click would be lost.
let pressed = false, dirty = false, heldUntil = 0;
const busy = () => pressed || Date.now() < heldUntil;
J.hold = (ms) => { heldUntil = Date.now() + ms; }; // a half-typed date cannot be put back, so a repaint waits for it
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, (e) => { if (type !== 'blur' || e.target === window) pressed = false; }, true);
J.released = () => new Promise((done) => { (function wait() { setTimeout(() => (busy() ? wait() : done()), busy() ? 30 : 0); })(); });
function liveRefresh() {
  if (!busy()) return J.refresh();
  if (dirty) return;
  dirty = true; J.released().then(() => { dirty = false; J.refresh(); });
}
J.watchRuns = () => {
  on('run', ({ runId, kind, data }) => {
    if (kind !== 'result' || !runDone.has(runId)) return;
    const fn = runDone.get(runId);
    runDone.delete(runId);
    if (['failed', 'cancelled'].includes(data?.status)) return;
    fn();
  });
  J.voiceState = 'idle';
  on('voice.state', (ev) => {
    if (!ev || typeof ev.state !== 'string') return;
    J.voiceState = ev.state;
    document.documentElement.dataset.voiceState = ev.state;
    if (J.S.page === 'chat') renderHead();
  });
  on('notify', (n) => J.banner(n));
  let shown = '';
  watch((entity) => {
    // A bell entry redraws only the top bar; updates (§22) also count in the sidebar, on Updates and on Mission Control.
    if (entity === 'notification') { renderTop(); if (['updates', 'home'].includes(J.S.page)) J.refresh(); else renderSide(); return; }
    if (entity !== 'run') { liveRefresh(); return; }
    // Progress ticks move the bars in place; the pane is redrawn only when a run starts or ends.
    const now = J.lanes.map((l) => l.id + l.status).join();
    if (now !== shown) { shown = now; J.released().then(() => { renderRight(); if (['chat', 'tasks'].includes(J.S.page)) J.renderStage(true); }); return; }
    J.lanes.forEach((l) => { const el = document.getElementById('lane-' + l.id); if (el) el.querySelector('.bar i').style.width = l.pct + '%'; });
  });
};

/* ---------- navigation ---------- */
const NAV_CATS = () => [
  ['tasks', J.t('Aufgaben', 'Tasks'), 'checkSq'],
  ['calendar', J.t('Kalender', 'Calendar'), 'calendar'],
  ['fitness', 'Fitness', 'dumbbell'],
  ['health', J.t('Gesundheit', 'Health & Sleep'), 'heart'],
  ['finance', J.t('Finanzen', 'Finance & Admin'), 'wallet'],
  ['projects', J.t('Projekte', 'Projects'), 'folder'],
  ['automations', J.t('Automationen', 'Automations'), 'zap'],
];
J.go = (page, opts = {}) => {
  if (!J.pages[page]) return;
  J.S.page = page;
  if (J.pages[page].onGo) J.pages[page].onGo(opts);
  J.setCtx({ activeView: page, selection: null });
  J.render(true);
  hideReply();
};
J.renderAsk = () => renderAsk();
J.render = (anim) => { renderTop(); renderRail(); renderSide(); renderHead(); J.renderStage(false, anim); renderRight(); renderAsk(); };
J.refresh = () => { renderTop(); renderRail(); renderSide(); renderHead(); J.renderStage(true); renderRight(); renderAsk(); };

function renderTop() {
  const unread = J.notifs.filter((n) => !n.read).length;
  const top = $('#top');
  top.setAttribute('data-tauri-drag-region', '');
  if (!top.dataset.dragWired) {
    top.dataset.dragWired = '1';
    top.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.detail !== 1) return;
      if (e.target.closest('button, input, textarea, select, a, [data-act]')) return;
      window.__TAURI__?.core?.invoke?.('drag_window')?.catch?.(() => {});
    });
  }
  const sideLabel = J.t('Navigation ein- oder ausklappen', 'Collapse or expand navigation');
  const rightOn = !J.S.rightOff || needsRight();
  const rightLabel = J.t('Seitenleiste mit Kontext', 'Context panel');
  top.innerHTML = `
    <div class="lights"><button class="r" data-act="close-win" data-g="×" title="${J.t('Fenster schließen (Orb bleibt aktiv)', 'Close window (orb stays on your desktop)')}"></button><button class="y" data-act="close-win" data-g="–" title="${J.t('Minimieren', 'Minimize')}"></button><button class="g" data-act="toggle-full" data-g="+" title="Zoom"></button></div>
    <div class="top-title" data-tauri-drag-region><b>Tandem</b></div>
    <button class="ib ${J.S.sideOff ? '' : 'on'}" data-act="toggle-side" aria-pressed="${!J.S.sideOff}" aria-label="${sideLabel}" title="${sideLabel}">${J.ic('pleft', 16)}</button>
    <button class="search" data-act="palette">${J.ic('search', 14)}<span class="sp">${J.t('Suchen, springen oder Befehl ausführen', 'Search, jump or run a command…')}</span><span class="kbd">⌘K</span></button>
    <button class="ib" data-act="notif" title="${J.t('Benachrichtigungen', 'Notifications')}" aria-label="${J.t('Benachrichtigungen', 'Notifications')}">${J.ic('bell', 16)}${unread ? `<span class="pip">${unread}</span>` : ''}</button>
    <button class="ib ${rightOn ? 'on' : ''}" data-act="toggle-right" aria-pressed="${rightOn}" aria-label="${rightLabel}" title="${rightLabel}">${J.ic('pright', 16)}</button>`;
}
function renderRail() {
  const q = [
    ['home', 'Mission Control', 'home'],
    ['chat', J.t('Agenten', 'Agent Chat'), 'chat'],
    ['inbox', J.t('Posteingang', 'Inbox'), 'inbox'],
    ['tasks', J.t('Aufgaben', 'Tasks'), 'checkSq'],
    ['calendar', J.t('Kalender', 'Calendar'), 'calendar'],
    ['fitness', 'Fitness', 'dumbbell'],
    ['projects', J.t('Projekte', 'Projects'), 'folder'],
  ];
  const rail = $('#rail');
  rail.hidden = !J.S.sideOff;
  rail.innerHTML = `<button class="rail-logo" data-act="toggle-side" title="${J.t('Navigation einblenden', 'Expand sidebar')}">${J.orbSvg(26)}</button>
    ${q.map(([id, t, i]) => `<button class="ib ${J.S.page === id ? 'on' : ''}" data-go="${id}" data-tip="${t}" aria-label="${t}">${J.ic(i, 18)}</button>`).join('')}
    <div class="rail-foot"><button class="ib only-off" data-go="settings" data-tip="${J.t('Einstellungen', 'Settings')}" aria-label="${J.t('Einstellungen', 'Settings')}">${J.ic('gear', 18)}</button><button class="only-off" data-go="settings" data-tab="profile" title="${J.t('Profil', 'Profile')}"><span class="av on">${esc(J.profile.initials || 'TA')}</span></button></div>`;
}
function renderSide() {
  const prevScroll = $('#side .side-b')?.scrollTop || 0;
  const S = J.S, pg = S.page, prof = J.profile;
  const it = (id, label, icon, extra = '', attrs = '') => `<button class="si ${pg === id && !attrs ? 'on' : ''}" data-go="${id}" ${attrs}>${J.ic(icon, 16)}<span class="nm">${label}</span>${extra}</button>`;
  const badge = (id) => { const b = J.pages[id]?.badge?.(); return b ? `<span class="cnt ${b.hot ? 'hot' : ''}">${b.v}</span>` : ''; };
  let h = `<div class="side-h"><button class="ws" data-act="ws-menu" title="${J.t('Arbeitsbereich-Menü', 'Workspace menu')}"><span class="ws-t">${esc(prof.workspaceInitial || 'T')}</span>${esc(prof.workspaceTitle || 'Tandem')} ${J.ic('chevd', 13)}</button><button class="ib sm" data-act="palette" title="${J.t('Suchen (⌘K)', 'Search (⌘K)')}">${J.ic('search', 14)}</button></div><div class="side-b">`;
  h += it('home', 'Mission Control', 'home', badge('home'));
  h += it('ready', J.t('Vorbereitet', 'Prepared for you'), 'sparkles', badge('ready'));
  h += it('updates', 'Updates', 'bell', badge('updates')); // §22: part of the work list, so not in NAV_CATS
  h += `<div class="sec"><span class="lbl">${J.t('Agenten', 'Agents')}</span><button class="ib sm" data-dlg="agent" ${J.canCreateAgents ? '' : 'disabled'} title="${J.canCreateAgents ? J.t('Neuer Agent', 'New agent') : 'Agent files are managed under Agents/'}">${J.ic('plus', 14)}</button></div>`;
  const order = (a) => (a.pinned ? 0 : a.status === 'running' ? 1 : 2);
  h += [...J.agents].sort((a, b) => order(a) - order(b) || (a.pinned || b.pinned ? 0 : a.name.localeCompare(b.name))).map((a) => J.agentRow(a, pg === 'chat' && S.agent === a.id)).join('');
  const archived = J.allAgents.filter((a) => a.archived);
  if (archived.length) h += `<button class="si sub" data-act="arch-toggle" aria-expanded="${!!S.archOpen}">${J.ic('archive', 14)}<span class="nm">${J.t('Archiviert', 'Archived')}</span><span class="cnt">${archived.length}</span></button>` + (S.archOpen ? archived.map((a) => J.agentRow(a, pg === 'chat' && S.agent === a.id)).join('') : '');
  const ib = J.inbox ? J.inbox.threads.filter((t) => t.unread && S.sources.includes(t.src)) : [];
  h += `<div class="sec"><span class="lbl">${J.t('Bereiche', 'Areas')}</span><button class="ib sm" data-dlg="compose" title="${J.t('Nachricht schreiben', 'Compose')}">${J.ic('pencil', 13)}</button></div>`;
  const ibOpen = pg === 'inbox' && S.inboxTree !== false;
  h += `<button class="si ${pg === 'inbox' ? 'on' : ''}" data-act="inbox-nav" data-nav="inbox" title="${pg === 'inbox' ? (ibOpen ? J.t('Quellen einklappen', 'Collapse sources') : J.t('Quellen anzeigen', 'Show sources')) : J.t('Posteingang öffnen', 'Open Inbox')}">${J.ic('inbox', 16)}<span class="nm">${J.t('Posteingang', 'Inbox')}</span>${ib.length ? `<span class="cnt hot">${ib.length}</span>` : ''}<span class="chv ${ibOpen ? 'open' : ''}" style="display:inline-flex">${J.ic('chev', 12, 2)}</span></button>`;
  if (ibOpen && S.sources.length) {
    h += S.sources.map((s) => {
      const cnt = ib.filter((t) => t.src === s).length;
      const on = pg === 'inbox' && J.inboxSrc === s;
      const name = J.APPS[s]?.name || s;
      return `<button class="si sub ${on ? 'on' : ''}" data-go="inbox" data-src="${esc(s)}">${J.tile(s, 16)}<span class="nm">${esc(name)}</span>${cnt ? `<span class="cnt">${cnt}</span>` : ''}</button>`;
    }).join('') + `<button class="si sub addl" data-go="apps">${J.ic('plus', 13)}<span class="nm">${J.t('Quelle verbinden', 'Connect source')}</span></button>`;
  }
  h += NAV_CATS().map(([id, l, i]) => {
    if (id === 'projects') { const open = pg === 'projects' && S.projTree !== false; let x = `<button class="si ${pg === 'projects' ? 'on' : ''}" data-act="proj-nav" data-nav="projects" title="${pg === 'projects' ? (open ? J.t('Ordner einklappen', 'Collapse folders') : J.t('Ordner anzeigen', 'Show folders')) : J.t('Projekte öffnen', 'Open Projects')}">${J.ic('folder', 16)}<span class="nm">${l}</span>${badge(id)}<span class="chv ${open ? 'open' : ''}" style="display:inline-flex">${J.ic('chev', 12, 2)}</span></button>`;
      if (open && J.projects) x += J.projects.list.map((p, k) => `<button class="si sub ${J.projects.S.proj === p.id ? 'on' : ''}${p.missing ? ' is-missing' : ''}" data-act="proj" data-p="${p.id}"${p.missing ? ` title="${J.t('Ordner fehlt auf der Festplatte', 'Folder missing on disk')}"` : ''}>${J.projects.mono(p, k, 16)}<span class="nm">${esc(p.name)}</span>${p.missing ? `<span class="miss-tag">${J.t('Ordner fehlt', 'Missing')}</span>` : ''}</button>`).join('') + `<button class="si sub addl" data-dlg="project">${J.ic('plus', 13)}<span class="nm">${J.t('Neues Projekt', 'New project')}</span></button>`;
      return x; }
    return it(id, l, i, badge(id));
  }).join('');
  h += `<div class="sec"><span class="lbl">${J.t('Verwaltung', 'Workspace')}</span></div>`;
  h += it('apps', J.t('Verbundene Apps', 'Connected Apps'), 'plug', badge('apps')) + it('settings', J.t('Einstellungen', 'Settings'), 'gear');
  h += `</div><div class="side-f"><button class="me" data-act="me-menu" title="${J.t('Status und Geräte', 'Status and devices')}"><span class="av on">${esc(prof.initials || 'TA')}<i class="pres ${PRES[S.presence][1]}"></i></span><span style="min-width:0"><b style="font-size:12.5px;display:block">${esc(prof.name || 'Tandem')}</b><small>${S.paused ? J.t('Tandem pausiert · 1 Std.', 'Tandem paused · 1 h') : PRES[S.presence][0] + ' · Mac'}</small></span></button><button class="ib" data-go="settings" title="${J.t('Einstellungen', 'Settings')}">${J.ic('gear', 16)}</button></div>`;
  $('#side').innerHTML = h;
  const sideBody = $('#side .side-b');
  if (sideBody && prevScroll) sideBody.scrollTop = prevScroll;
}
let lastHeader;
function renderHead() {
  const p = J.pages[J.S.page]; const t = typeof p.title === 'function' ? p.title() : p.title;
  const head = $('#page-h');
  const customHeader = typeof p.header === 'function' ? p.header() : null;
  head.classList.toggle('chat-h', !!customHeader);
  if (customHeader) {
    if (customHeader !== lastHeader) head.innerHTML = customHeader;
    lastHeader = customHeader;
    return;
  }
  lastHeader = undefined;
  const sub = typeof p.sub === 'function' ? p.sub() : p.sub;
  $('#page-h').innerHTML = `<div class="pt"><span class="pic">${J.ic(p.icon, 17)}</span><div style="min-width:0"><h1>${t}</h1>${sub ? `<p>${sub}</p>` : ''}</div></div>
    <div class="pa">${p.actions ? p.actions() : ''}</div>`;
}
/** Replaces what an element shows. Removing a field somebody types in fires `change`, as if the typing was finished; `J.painting` tells the two apart. */
J.painting = false;
J.paint = (el, html) => { J.painting = true; try { el.innerHTML = html; } finally { J.painting = false; } };
J.renderStage = (keepScroll, anim) => {
  const p = J.pages[J.S.page], st = $('#stage');
  // Streaming and Stop update the stage independently of the rest of the shell.
  if (p.header) renderHead();
  const scroller = keepScroll ? J.$$('#stage, #stage [data-keep]').map((e) => [e.dataset.keep || 'stage', e.scrollTop]) : [];
  const flush = typeof p.flush === 'function' ? p.flush() : p.flush;
  st.className = 'stage' + (flush ? ' flush' : '') + (anim ? ' enter' : '');
  J.paint(st, p.render());
  if (p.after) p.after(st);
  scroller.forEach(([k, y]) => { const e = k === 'stage' ? st : st.querySelector(`[data-keep="${k}"]`); if (e) e.scrollTop = y; });
  if (anim) setTimeout(() => st.classList.remove('enter'), 260);
};
// A page can need the pane for what is selected (`needsRight`); it opens for that long, also when it is turned off.
const needsRight = () => !!J.pages[J.S.page].needsRight?.();
let doneRunsOpen = false, rightShows = '';
J.act['toggle-done-runs'] = () => { doneRunsOpen = !doneRunsOpen; renderRight(); };
function renderRight() {
  const p = J.pages[J.S.page];
  const statusMeta = (st) => {
    if (st === 'running') return { dot: 'a', pill: 'a', lbl: J.t('Läuft', 'Running') };
    if (st === 'done') return { dot: 'g', pill: 'g', lbl: J.t('Fertig', 'Done') };
    if (st === 'waiting') return { dot: 'y', pill: 'y', lbl: J.t('Wartet', 'Waiting') };
    if (st === 'failed') return { dot: 'r', pill: 'r', lbl: J.t('Fehler', 'Failed') };
    if (st === 'blocked') return { dot: 'r', pill: 'r', lbl: J.t('Blockiert', 'Blocked') };
    if (st === 'cancelled') return { dot: 'm', pill: '', lbl: J.t('Gestoppt', 'Cancelled') };
    return { dot: 'm', pill: '', lbl: J.t('Warteschlange', 'Queued') };
  };
  const lane = (l) => {
    const m = statusMeta(l.status);
    const failed = l.status === 'failed' || l.status === 'blocked';
    const hasWt = /worktree/i.test(String(l.sandbox || '')) || /worktree/i.test(String(l.note || ''));
    return `<div class="lane" id="lane-${l.id}"><div class="row"><span class="dot ${m.dot}"></span><b style="font-size:12.5px" class="sp">${esc(l.name)}</b><span class="pill ${m.pill}">${m.lbl}</span></div>
    <div class="small sub">${esc(l.note)}</div><div class="bar ${l.status === 'done' ? 'g' : failed ? 'r' : ''}"><i style="width:${l.pct}%"></i></div>
    <div class="row tiny muted">${J.ic('shield', 11)}<span class="sp">${esc(l.agent)} · ${esc(l.sandbox)}</span>${hasWt && l.status === 'done' ? `<button class="btn xs" data-act="run-diff" data-id="${esc(l.id)}">Diff</button>` : ''}${failed ? `<button class="btn xs" data-act="retry-run" data-agent="${esc(l.agent)}" data-task="${esc(l.name)}">${J.t('Erneut', 'Retry')}</button>` : ''}</div></div>`;
  };
  const activeRuns = J.lanes.filter((l) => ['running', 'waiting', 'queued'].includes(l.status));
  const pastRuns = J.lanes.filter((l) => !['running', 'waiting', 'queued'].includes(l.status));
  const ctxHtml = p.context ? p.context() : `<p class="n-hint">${J.t('Tandem sieht diese Seite, wenn du unten fragst.', 'Tandem sees this page when you ask below.')}</p>`;
  const need = needsRight(), app = $('#app');
  app.classList.toggle('right-need', need); app.classList.toggle('right-off', J.S.rightOff && !need);
  const shows = `${J.S.page}:${J.ctx?.selection?.id ?? ''}`, scrolled = shows === rightShows ? $('#right .right-b')?.scrollTop : 0;
  rightShows = shows;
  J.paint($('#right'), `<div class="right-h"><span class="semi" style="font-size:13px">${J.t('Kontext', 'Context')}</span><button class="ib sm" data-act="toggle-right" title="${J.t('Seitenleiste schließen', 'Hide pane')}" aria-label="${J.t('Seitenleiste schließen', 'Hide pane')}">${J.ic('x', 14)}</button></div>
    <div class="right-b">
      ${ctxHtml}
      <div class="row" style="justify-content:space-between;margin-top:4px"><span class="lbl">${J.t('Läuft gerade', 'Running now')}${activeRuns.length ? ` · ${activeRuns.length}` : ''}</span><button class="btn xs" data-act="run-sub">${J.ic('play', 11)}${J.t('Starten', 'Run')}</button></div>
      ${activeRuns.length ? activeRuns.slice(0, 6).map(lane).join('') : `<p class="n-hint tiny">${J.t('Gerade läuft kein Hintergrund-Agent.', 'No background agent running right now.')}</p>`}
      ${pastRuns.length ? `<button class="n-fold" data-act="toggle-done-runs" aria-expanded="${doneRunsOpen}">${J.ic('check', 13, 2.4)}<span>${J.t(`${pastRuns.length} ${pastRuns.length === 1 ? 'Lauf' : 'Läufe'} abgeschlossen`, `${pastRuns.length} ${pastRuns.length === 1 ? 'run' : 'runs'} finished`)}</span>${J.ic('chevd', 13)}</button>${doneRunsOpen ? `<div class="col" style="gap:8px">${pastRuns.slice(0, 6).map(lane).join('')}</div>` : ''}` : ''}
      <details class="ctxjson"><summary><span class="lbl">${J.t('Seitenkontext → Agent', 'Live in-app context → agent')}</span>${J.ic('chevd', 13)}</summary><pre id="ctxpre">${esc(JSON.stringify(J.ctx, null, 2))}</pre></details>
    </div>`);
  if (scrolled) $('#right .right-b').scrollTop = scrolled;
}
J.act['run-diff'] = async (el) => {
  const runId = el.dataset.id;
  if (!runId) return;
  try {
    const res = await request('runs.diff', { runId });
    const dlg = document.createElement('dialog');
    dlg.className = 'sv-modal';
    dlg.innerHTML = `<div class="sv-h">
      <div class="doccard-meta"><b>Worktree Diff · ${esc(runId)}</b><small>${esc(res.path || 'Kein aktiver Worktree')}</small></div>
      ${res.hasWorktree ? `<button class="btn sm p" data-wt-merge="1">Merge in Repo</button><button class="btn sm" data-wt-discard="1">Verwerfen</button>` : ''}
      <form method="dialog"><button class="btn sm">Schließen</button></form>
    </div>
    <div class="sv-b">
      ${res.status ? `<div class="lbl" style="margin-bottom:6px">Git Status</div><pre class="mono" style="font-size:11.5px;padding:10px;border-radius:8px;background:var(--surface);overflow:auto">${esc(res.status)}</pre>` : ''}
      <div class="lbl" style="margin:12px 0 6px">Diff</div>
      <pre class="mono" style="font-size:11.5px;padding:12px;border-radius:8px;background:var(--surface);overflow:auto;white-space:pre-wrap">${esc(res.diff || 'Keine uncommitteten Änderungen.')}</pre>
    </div>`;
    dlg.querySelector('[data-wt-merge]')?.addEventListener('click', async () => {
      try {
        const m = await request('runs.merge_worktree', { runId, confirmed: true });
        J.toast({ kind: 'ok', title: 'Worktree gemerged', body: m.branch ? `Branch ${m.branch} übernommen.` : 'Änderungen übernommen.' });
        dlg.close();
      } catch (e) { J.toast({ kind: 'warn', title: 'Merge fehlgeschlagen', body: e?.message || String(e) }); }
    });
    dlg.querySelector('[data-wt-discard]')?.addEventListener('click', async () => {
      try {
        await request('runs.discard_worktree', { runId });
        J.toast({ kind: 'ok', title: 'Worktree verworfen', body: runId });
        dlg.close();
      } catch (e) { J.toast({ kind: 'warn', title: 'Verwerfen fehlgeschlagen', body: e?.message || String(e) }); }
    });
    dlg.addEventListener('close', () => dlg.remove(), { once: true });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    dlg.showModal();
  } catch (err) {
    J.toast({ kind: 'warn', title: 'Diff fehlgeschlagen', body: err?.message || String(err) });
  }
};
J.act['retry-run'] = async (el) => {
  const agent = el.dataset.agent || 'main';
  const task = (el.dataset.task || '').trim();
  if (!task) return;
  try {
    await request('chat.send', { agent, text: task, via: 'workspace' });
    J.toast({ kind: 'ok', title: 'Run restarted', body: `${agent}: ${task.slice(0, 60)}` });
  } catch (err) {
    J.toast({ kind: 'warn', title: 'Retry failed', body: err?.message || String(err) });
  }
};
J.act['run-sub'] = () => {
  const opts = { home: ['Daily Brief', 'Summarizing today across all categories'], inbox: ['Inbox Triage', 'Re-scoring threads with the current rules'], calendar: ['Calendar Prep', 'Building prep notes for this week'], fitness: ['Fitness Review', 'Comparing this week to your goals'], health: ['Recovery Check', 'Checking guardrails against last night'], finance: ['Invoice Capture', 'Scanning mail for invoices and receipts'], projects: ['Folder Research', 'Reading the project folder for open points'] };
  const [n, note] = opts[J.S.page] || ['Background Task', 'Working in its own sandbox'];
  J.addLane(n, 'Tandem', note); J.toast({ kind: 'subagent', title: 'Parallel Subagent started', body: `${n} runs in its own Strands Box sandbox.` });
};

/* ---------- ask bar (centered) ---------- */
const TALK_GLYPHS = { control: '⌃', option: '⌥', alt: '⌥', shift: '⇧', command: '⌘', meta: '⌘' };
function formatTalkChord(chord) {
  if (!Array.isArray(chord) || !chord.length) return '⌥⌘';
  return chord.map((k) => TALK_GLYPHS[String(k).toLowerCase()] || String(k).toUpperCase()).join('');
}
function renderAsk() {
  const p = J.pages[J.S.page];
  const chatAgent = J.S.page === 'chat' ? J.allAgents.find((a) => a.id === J.S.agent) : null;
  const ph = chatAgent?.archived
    ? J.t(`${chatAgent.name} ist archiviert · zum Schreiben wiederherstellen`, `${chatAgent.name} is archived · restore it to write`)
    : J.S.page === 'chat'
      ? J.t(`Nachricht an ${(J.agents.find((a) => a.id === J.S.agent) || {}).name || 'Tandem'} · @ für Übergabe`, `Message ${(J.agents.find((a) => a.id === J.S.agent) || {}).name || 'Tandem'} · type @ to hand off to another agent`)
      : (typeof p.askPh === 'function' ? p.askPh() : p.askPh) || J.t('Frag Tandem zu dieser Seite…', 'Ask Tandem about this page…');
  $('#ask-in').placeholder = O.voicePh || ph; // a call's state stays through page updates
  $('#ask-in').disabled = !!chatAgent?.archived;
  const askSend = $('#ask-send');
  if (askSend) {
    const lbl = J.t('Senden', 'Send');
    askSend.setAttribute('aria-label', lbl);
    askSend.title = lbl;
    const hasVal = !!($('#ask-in')?.value || '').trim();
    askSend.classList.toggle('is-ready', hasVal && !$('#ask-in')?.disabled);
    askSend.disabled = !!$('#ask-in')?.disabled;
  }
  const stop = $('#ask-stop');
  if (stop) {
    stop.hidden = !O.voicePh;
    stop.title = J.t('Stoppen', 'Stop'); stop.setAttribute('aria-label', stop.title);
  }
  // T19.7: the agent's pinned context file sits in the input as a chip; × unpins it (agents.set_context null).
  const ctx = chatAgent && !chatAgent.archived ? (chatAgent.context || [])[0] : '';
  let chip = $('#ask-ctx');
  if (!ctx) chip?.remove();
  else {
    if (!chip) { chip = document.createElement('span'); chip.id = 'ask-ctx'; chip.className = 'ctx-chip'; $('#ask-in').before(chip); }
    chip.innerHTML = `${J.ic('pin', 11)}<span title="${J.t('Wird bei jedem Lauf zuerst gelesen', 'Read first in every run')}">${esc(ctx)}</span><button type="button" data-act="ctx-clear" data-agent="${esc(chatAgent.id)}" title="${J.t('Kontext lösen', 'Unpin context')}" aria-label="${J.t('Kontext lösen', 'Unpin context')}">${J.ic('x', 11)}</button>`;
  }
  const kbd = $('#ask-talk-kbd');
  if (kbd) {
    const chord = formatTalkChord(J.S.hotkeys?.talk);
    const listening = O.listening || $('#ask')?.dataset.voice === 'listening';
    kbd.classList.toggle('on', listening);
    kbd.innerHTML = `${J.ic('mic', 14)}<span>${listening ? J.t('Hört zu…', 'Listening…') : J.t('Sprechen', 'Talk')}</span><kbd>${esc(chord)}</kbd>`;
  }
}
const hideReply = () => $('#reply').classList.remove('show');
J.reply = (html, steps = []) => {
  const r = $('#reply');
  r.innerHTML = `${J.avatar(J.agents[0], 26)}<div class="sp"><div class="row" style="gap:6px"><b style="font-size:12.5px">Tandem</b><span class="tiny muted">uses: ${esc(J.ctx.activeView)}${J.ctx.selection ? ' · ' + esc(J.ctx.selection.label || J.ctx.selection.id || '') : ''}</span></div><div style="font-size:13px;line-height:1.55;margin-top:2px">${html}</div>${steps.length ? `<div class="steps">${steps.map((s) => `<span class="step">${J.ic('check', 11, 2.4)}${esc(s)}</span>`).join('')}</div>` : ''}</div><button class="ib sm" data-act="hide-reply">${J.ic('x', 13)}</button>`;
  r.classList.add('show'); clearTimeout(J._rt); J._rt = setTimeout(hideReply, 12000);
};
J.act['hide-reply'] = hideReply;
J.act['tog-only'] = (el) => el.classList.toggle('on');
function submitAsk(e) {
  e.preventDefault(); const inp = $('#ask-in'); const t = inp.value.trim(); if (!t) return; inp.value = ''; $('#ask-send')?.classList.remove('is-ready'); AM.dismissed = null; closeMention();
  if (J.S.page === 'chat') return J.chatSend(t);
  const p = J.pages[J.S.page]; const r = p.ask ? p.ask(t) : null;
  if (r === false) return;
  if (r) return J.reply(r.html, r.steps || []);
  J.reply(`Got it. I’ll use what’s on screen (<b>${esc(J.pages[J.S.page].title instanceof Function ? J.S.page : J.pages[J.S.page].title)}</b>) as context. Open <a href="#" data-go="chat" data-agent="${esc(J.agents[0]?.id || '')}" style="color:var(--accent)">Agent Chat</a> for a longer conversation.`, ['Read in-app context']);
}
/* @mention & /command autocomplete: one menu above the ask bar. It never grows past its max-height (app.css), the list
   scrolls inside, and the input keeps the focus while the arrow keys move the selection. */
const AM = { raw: '', items: [], sel: -1, moved: false, scope: 'all', html: '', dismissed: null, seq: 0, skills: {} };
const amNorm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-/, '');
// Best name match first; descriptions count from three letters on, and only at the start of a word.
function amRank(x, q) {
  const n = amNorm(q), m = amNorm(x.name); if (!n) return 0;
  return m === n ? 0 : m.startsWith(n) ? 1 : m.includes('-' + n) ? 2 : m.includes(n) ? 3 : n.length > 2 && ('-' + amNorm(x.desc)).includes('-' + n) ? 4 : 9;
}
const amMatch = (list, q) => list.map((x) => [amRank(x, q), x]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
// Descriptions come from SKILL.md, cut at 140 characters: drop the backticks and end a cut one on a whole word.
const amClean = (s) => { const t = String(s || '').replace(/`/g, '').trim(); return String(s || '').length < 139 || /[.!?)…]$/.test(t) ? t : t.replace(/\s+\S*$/, '') + ' …'; };
const amShort = (s) => amClean(s).replace(/\s*\(z\.B\..*\)$/, '');
function amMark(name, q) {
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
  return i < 0 ? esc(name) : `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + q.length))}</mark>${esc(name.slice(i + q.length))}`;
}
// The item is already typed out in full: Enter sends it instead of filling it in.
const amTyped = (x) => x.fill.trim().toLowerCase() === AM.raw.trim().toLowerCase();
function closeMention() {
  $('#mention').classList.remove('show'); $('#mention').innerHTML = '';
  Object.assign(AM, { items: [], sel: -1, moved: false, html: '', scope: 'all' });
  const inp = $('#ask-in'); inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant');
}
/* groups: [{ key, label, items: [{ name, desc, attrs, fill, tag, icon }] }]. `fill` is the text the item stands for; one ending
   in a space waits for more input. opts: q (highlight), tabs (scope switch), none (text for no match), idle (select nothing yet). */
function drawMention(raw, groups, { q = '', tabs = false, none = '', idle = false } = {}) {
  const box = $('#mention'), total = groups.reduce((n, g) => n + g.items.length, 0);
  if (AM.dismissed === raw || (!total && !none)) return closeMention();
  if (AM.scope !== 'all' && (!tabs || !groups.find((g) => g.key === AM.scope)?.items.length)) AM.scope = 'all';
  const shown = groups.filter((g) => g.items.length && (AM.scope === 'all' || AM.scope === g.key)).sort((a, b) => amRank(a.items[0], q) - amRank(b.items[0], q));
  const items = shown.flatMap((g) => g.items);
  const tab = (key, label, n) => `<button type="button" data-act="mention-scope" data-v="${key}" aria-pressed="${AM.scope === key}" ${n ? '' : 'disabled'}>${label}<span>${n}</span></button>`;
  let i = 0;
  const row = (x) => `<div class="mn-o" role="option" id="mn-${i++}" aria-selected="false" ${x.attrs}><span class="n${x.icon ? '' : ' mono'}" title="${esc(x.name)}">${x.icon || ''}${amMark(x.name, q)}</span><span class="d">${esc(amShort(x.desc))}</span>${x.tag ? `<span class="t">${esc(x.tag)}</span>` : ''}</div>`;
  const rows = shown.map((g) => (AM.scope === 'all' ? `<div class="mn-g" role="presentation">${esc(g.label)}</div>` : '') + g.items.map(row).join('')).join('');
  const head = tabs ? `<div class="mn-h" role="group" aria-label="${J.t('Anzeigen', 'Show')}">${tab('all', J.t('Alle', 'All'), total)}${groups.map((g) => tab(g.key, esc(g.label), g.items.length)).join('')}</div>` : '';
  const html = head + (items.length
    ? `<div class="mn-l${AM.scope === 'all' ? '' : ' flat'}" id="mention-list" role="listbox" aria-label="${J.t('Vorschläge', 'Suggestions')}">${rows}</div>
      <div class="mn-f"><p id="mn-det"></p><span><kbd>↑↓</kbd>${J.t('wählen', 'select')}</span><span><kbd>↵</kbd><i id="mn-verb"></i></span><span><kbd>esc</kbd>${J.t('schließen', 'close')}</span></div>`
    : `<div class="mn-0">${esc(none)}</div>`);
  // Background refreshes redraw the same menu: a selection the user made and the scroll position stay.
  if (html === AM.html && raw === AM.raw) return;
  const keep = raw === AM.raw && AM.moved && AM.sel >= 0 ? AM.items[AM.sel]?.fill : null, top = keep ? $('.mn-l', box)?.scrollTop : 0;
  box.innerHTML = html; box.classList.add('show');
  Object.assign(AM, { raw, items, html, sel: -1, moved: !!keep });
  $('#ask-in').setAttribute('aria-expanded', String(!!items.length));
  if (items.length) $('.mn-l', box).scrollTop = top || 0;
  const at = keep ? items.findIndex((x) => x.fill === keep) : -1;
  selectMention(at >= 0 ? at : idle ? -1 : 0, true);
}
function selectMention(i, scroll) {
  const inp = $('#ask-in'), rows = J.$$('#mention .mn-o');
  AM.sel = AM.items.length && i >= 0 ? i % AM.items.length : -1;
  rows.forEach((o, k) => o.setAttribute('aria-selected', String(k === AM.sel)));
  const x = AM.items[AM.sel], o = rows[AM.sel];
  if (!rows.length) return;
  $('#mn-verb').textContent = x?.fill.endsWith(' ') && !amTyped(x) ? J.t('einfügen', 'insert') : J.t('starten', 'run');
  if (!x) { $('#mn-det').textContent = ''; inp.removeAttribute('aria-activedescendant'); return; }
  inp.setAttribute('aria-activedescendant', o.id);
  // The footer only says what the row does not already show in full.
  const d = $('.d', o), full = d.offsetParent && d.scrollWidth <= d.clientWidth && amShort(x.desc) === amClean(x.desc);
  $('#mn-det').textContent = full ? '' : amClean(x.desc);
  if (!scroll) return;
  const list = $('#mention-list'), y = o.offsetTop - list.offsetTop, head = AM.scope === 'all' ? 28 : 6;
  if (AM.sel === 0) list.scrollTop = 0;
  else if (y - head < list.scrollTop) list.scrollTop = y - head;
  else if (y + o.offsetHeight + 6 > list.scrollTop + list.clientHeight) list.scrollTop = y + o.offsetHeight + 6 - list.clientHeight;
}
function mentionKeys(e) {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !$('#mention').classList.contains('show')) return;
  if (e.key === 'Escape') { AM.dismissed = AM.raw; closeMention(); }
  else if (e.key === 'ArrowDown' && AM.items.length) { AM.moved = true; selectMention(AM.sel + 1, true); }
  else if (e.key === 'ArrowUp' && AM.items.length) { AM.moved = true; selectMention(AM.sel <= 0 ? AM.items.length - 1 : AM.sel - 1, true); }
  else if (e.key === 'Enter' && AM.sel >= 0 && !amTyped(AM.items[AM.sel])) { const row = J.$$('#mention .mn-o')[AM.sel]; J.act[row.dataset.act](row); }
  else return;
  e.preventDefault(); e.stopPropagation();
}
const skillItem = (s, prefix) => ({ name: prefix === '/' ? '/' + s.name : s.name, desc: s.description, tag: s.scope === 'folder' ? J.t('Ordner', 'Folder') : '', fill: `${prefix}${s.name} `, attrs: `data-act="slash-arg" data-val="${esc(`${prefix}${s.name} `)}"` });
// Draws with the skills known so far, then again once the brain has answered.
function withSkills(draw) {
  const agent = J.S.agent, seq = AM.seq;
  draw(AM.skills[agent] || [], !!AM.skills[agent]);
  if (typeof J.loadSlashSkills !== 'function') return;
  J.loadSlashSkills(agent).then((rows) => {
    AM.skills[agent] = Array.isArray(rows) ? rows : [];
    if (seq === AM.seq && J.S.page === 'chat' && J.S.agent === agent) draw(AM.skills[agent], true);
  });
}
J.inp['ask'] = (el) => {
  $('#ask-send')?.classList.toggle('is-ready', !!el.value.trim() && !el.disabled);
  const seq = ++AM.seq;
  if (J.S.page !== 'chat') return closeMention();
  const raw = el.value.trimStart();
  if (raw !== AM.dismissed) AM.dismissed = null;
  const modelMatch = /^\/model\s+([\w./:-]*)$/i.exec(raw);
  if (modelMatch && typeof J.loadSlashModels === 'function') {
    const q = modelMatch[1];
    J.loadSlashModels(J.S.agent).then((rows) => {
      if (seq !== AM.seq || J.S.page !== 'chat') return;
      const list = [{ id: 'default', name: 'Harness default' }, ...(rows || [])].map((m) => ({ name: m.id, desc: m.name && m.name !== m.id ? m.name : '', fill: `/model ${m.id}`, attrs: `data-act="slash-arg" data-val="${esc(`/model ${m.id}`)}" data-run="1"` }));
      // Nothing is selected before a letter is typed: "/model" and Enter shows the current model, it must not switch it.
      drawMention(raw, [{ key: 'model', label: J.t('Modell wechseln', 'Switch model'), items: amMatch(list, q) }], { q, idle: !q });
    });
    return;
  }
  const skillMatch = /^\/skill\s+(\S*)$/i.exec(raw);
  if (skillMatch) {
    const q = skillMatch[1];
    withSkills((skills) => drawMention(raw, [{ key: 'skill', label: 'Skills', items: amMatch(skills.map((s) => skillItem(s, '/skill ')), q) }], { q }));
    return;
  }
  const s = /^\/([^\s/]*)$/.exec(raw);
  if (s && Array.isArray(J.slashCommands)) {
    const q = s[1];
    const cmds = J.slashCommands.map((c) => ({ name: c.cmd.trim(), desc: c.desc, fill: c.cmd, attrs: `data-act="slash" data-cmd="${esc(c.cmd)}"` }));
    withSkills((skills, known) => drawMention(raw, [
      { key: 'cmd', label: J.t('Befehle', 'Commands'), items: amMatch(cmds, q) },
      { key: 'skill', label: 'Skills', items: amMatch(skills.map((sk) => skillItem(sk, '/')), q) },
    ], { q, tabs: true, none: known ? `${J.t('Nichts gefunden für', 'Nothing found for')} „${raw}“` : '' }));
    return;
  }
  const m = /@([\wäöü-]*)$/i.exec(el.value);
  if (!m) return closeMention();
  const before = raw.slice(0, raw.length - m[0].length);
  const list = J.agents.filter((a) => a.id !== J.S.agent && a.name.toLowerCase().startsWith(m[1].toLowerCase()));
  drawMention(raw, [{ key: 'agent', label: J.t('An Agent übergeben', 'Hand off to agent'), items: list.map((a) => ({ name: a.name, desc: a.role || '', icon: J.avatar(a, 20), fill: `${before}@${a.name} `, attrs: `data-act="mention" data-name="${esc(a.name)}"` })) }], { q: m[1] });
};
J.act['mention-scope'] = (el) => { const inp = $('#ask-in'); AM.scope = el.dataset.v; AM.moved = false; J.inp.ask(inp); inp.focus(); };
J.act['mention'] = (el) => { const inp = $('#ask-in'); inp.value = inp.value.replace(/@([\wäöü-]*)$/i, '@' + el.dataset.name + ' '); closeMention(); inp.focus(); };
J.act['slash'] = (el) => { const inp = $('#ask-in'); const cmd = el.dataset.cmd || ''; inp.value = cmd; closeMention(); inp.focus(); if (!cmd.endsWith(' ')) { inp.value = ''; J.chatSend(cmd); } else J.inp.ask(inp); };
J.act['slash-arg'] = (el) => { const inp = $('#ask-in'); const val = el.dataset.val || ''; closeMention(); if (el.dataset.run === '1') { inp.value = ''; J.chatSend(val); } else { inp.value = val; inp.focus(); } };
J.refreshMentions = () => { const inp = $('#ask-in'); if (inp) J.inp.ask(inp); };

/* ---------- dialogs (every manual dialog = a future agent tool) ---------- */
let curDlg = null;
J.dialog = (key, data = {}) => {
  const d = J.DLG[key]; if (!d) return;
  if (d.open) return d.open(data); // a pop-up of its own instead of the form below
  curDlg = { key, d, data };
  const fields = (typeof d.fields === 'function' ? d.fields(data) : d.fields) || [];
  const fh = (f) => {
    const v = data[f.k] ?? f.val ?? '';
    const attrs = `data-k="${f.k}" ${f.rerender ? 'data-rr="1"' : ''}`;
    if (f.type === 'row') return `<div class="frow">${f.items.map(fh).join('')}</div>`;
    if (f.type === 'html') return `<div>${typeof f.html === 'function' ? f.html(data) : f.html}</div>`;
    if (f.type === 'hidden') return `<input type="hidden" ${attrs} value="${esc(v)}">`;
    let ctl;
    if (f.type === 'select') ctl = `<select ${attrs}>${f.opts.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
    else if (f.type === 'searchable_select') {
      const opts = (f.opts || []).map((o) => Array.isArray(o) ? [String(o[0]), String(o[1])] : [String(o), String(o)]);
      const curLabel = opts.find(([val]) => val === String(v))?.[1] || (v ? String(v) : (f.empty || 'None selected'));
      ctl = `<div class="ss-wrap" data-ss-wrap="${esc(f.k)}">
        <input type="hidden" ${attrs} value="${esc(v)}">
        <div class="ss-bar">
          <input type="search" class="ss-search" data-ss-for="${esc(f.k)}" placeholder="${esc(f.ph || 'Search…')}" autocomplete="off" aria-label="Search ${esc(f.label || f.k)}">
          <span class="pill ss-cur" data-ss-cur="${esc(f.k)}" title="${esc(curLabel)}">${esc(curLabel)}</span>
        </div>
        <div class="ss-list" role="listbox" aria-label="${esc(f.label || f.k)}" data-ss-list="${esc(f.k)}">
          ${opts.length ? opts.map(([val, lab]) => `<button type="button" role="option" class="ss-opt ${val === String(v) ? 'on' : ''}" aria-selected="${val === String(v)}" data-act="ss-pick" data-ss-k="${esc(f.k)}" data-v="${esc(val)}" data-lab="${esc(lab)}"><span class="ss-label">${esc(lab)}</span>${val === String(v) ? J.ic('check', 12) : ''}</button>`).join('') : `<div class="ss-empty">${esc(f.empty || 'No options available')}</div>`}
          <div class="ss-empty ss-nomatch" hidden>No matching options</div>
        </div>
      </div>`;
    }
    else if (f.type === 'textarea') ctl = `<textarea ${attrs} placeholder="${esc(f.ph || '')}">${esc(v)}</textarea>`;
    else if (f.type === 'seg') ctl = `<div class="seg ${f.cls || ''}" ${attrs} data-type="seg">${f.opts.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<button type="button" data-v="${esc(val)}" class="${String(val) === String(v) ? 'on' : ''}">${lab}</button>`; }).join('')}</div>`;
    else if (f.type === 'checks') { const arr = Array.isArray(v) ? v : (f.val || []); ctl = `<div class="chips" ${attrs} data-type="checks">${f.opts.map((o) => `<button type="button" class="chip ${arr.includes(o) ? 'on' : ''}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`; }
    else if (f.type === 'toggle') ctl = `<button type="button" class="tog ${v ? 'on' : ''}" ${attrs} data-type="toggle"></button>`;
    else if (f.type === 'file') ctl = `<div class="drop">${J.ic('upload', 16)}<span>${esc(f.ph || 'Drop a file or click to attach')}</span></div>`;
    else ctl = `<input ${attrs} type="${f.type || 'text'}" value="${esc(v)}" placeholder="${esc(f.ph || '')}" ${f.step ? `step="${f.step}"` : ''}>`;
    return f.type === 'toggle' ? `<label class="fld" style="flex-direction:row;align-items:center;justify-content:space-between">${f.label}${ctl}</label>` : `<label class="fld">${f.label || ''}${ctl}</label>`;
  };
  $('#dlg').className = 'dlg' + (d.wide ? ' wide' : '');
  $('#dlg').innerHTML = `<h2>${esc(typeof d.title === 'function' ? d.title(data) : d.title)}</h2>${d.sub ? `<div class="dsub">${typeof d.sub === 'function' ? d.sub(data) : d.sub}</div>` : ''}
    ${fields.map(fh).join('')}
    ${d.live ? `<div class="live" id="dlg-live"></div>` : ''}
    ${d.gate ? `<div class="tiny muted row" style="gap:6px">${J.ic('shield', 12)}<span>${esc(d.gate)}</span></div>` : ''}
    <div class="row" style="justify-content:flex-end"><button class="btn" data-act="dlg-x">Cancel</button><button class="btn p" data-act="dlg-ok">${esc(d.ok_label || 'Save')}</button></div>`;
  $('#modal').classList.add('open');
  updateLive();
  const first = $('#dlg input, #dlg textarea'); if (first && !data._nofocus) setTimeout(() => { if (first.isConnected && !$('#dlg')?.contains(document.activeElement)) first.focus(); }, 30);
};
J.dlgVals = () => {
  const o = {};
  J.$$('#dlg [data-k]').forEach((el) => {
    const k = el.dataset.k, t = el.dataset.type;
    if (t === 'seg') o[k] = el.querySelector('.on')?.dataset.v;
    else if (t === 'checks') o[k] = J.$$('.chip.on', el).map((c) => c.dataset.v);
    else if (t === 'toggle') o[k] = el.classList.contains('on');
    else o[k] = el.value;
  });
  return o;
};
function updateLive() { if (curDlg?.d.live) { const el = $('#dlg-live'); if (el) el.innerHTML = curDlg.d.live({ ...curDlg.data, ...J.dlgVals() }); } }
J.closeDlg = () => { $('#modal').classList.remove('open'); curDlg = null; };
J.act['dlg-x'] = J.closeDlg;
const SUGG_DE = {
  'sug-nl-cleanup': {
    title: 'Newsletter aufräumen',
    why: 'Newsletter gesammelt archivieren und vor jeder Verschiebung nachfragen.',
    ev: ['12 archiviert', '3 Absender'],
    tl: 'Fr 17:00',
    act: 'Skill newsletter-cleanup ausführen',
  },
  'sug-member-replies': {
    title: 'Mitglieder-Fragen',
    why: 'Antworten auf wiederkehrende Beitragsfragen anhand deiner Unterlagen entwerfen.',
    ev: ['4 Antworten', 'Satzung §7'],
    tl: 'Mail von einem Vereinsmitglied',
    act: 'Antwort mit antwort-mitglied entwerfen',
  },
  'sug-tax-export': {
    title: 'Monatlicher Steuer-Export',
    why: 'Belege regelmäßig bündeln und nach research/exports/ exportieren.',
    ev: ['2 Exporte', '42 Belege'],
    tl: 'Mo 09:00',
    act: 'Belege nach research/exports/ exportieren',
  },
};
J.suggText = (s) => {
  if (J.lang() === 'de' && s?.id && SUGG_DE[s.id]) return { ...s, ...SUGG_DE[s.id] };
  return s;
};
// A mail's time as a Date, or null: providers give ISO, RFC 822 or epoch seconds.
J.mailDate = (raw) => {
  const str = String(raw ?? '').trim();
  let d = null;
  if (/^\d{10,13}$/.test(str)) {
    const n = Number(str);
    d = new Date(str.length === 10 ? n * 1000 : n);
  } else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(str) || /^[A-Za-z]{3},\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}/.test(str)) {
    d = new Date(str);
  }
  return !d || Number.isNaN(d.getTime()) ? null : d;
};
J.newestFirst = (a, b) => (J.mailDate(b.time)?.getTime() || 0) - (J.mailDate(a.time)?.getTime() || 0);
J.fmtMailTime = (raw, { full = false } = {}) => {
  const d = J.mailDate(raw);
  if (!d) return String(raw ?? '').trim();
  const de = J.lang() === 'de';
  const loc = de ? 'de-DE' : 'en-GB';
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  const hhmm = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  if (full) {
    const dayStr = d.toLocaleDateString(loc, { day: '2-digit', month: 'short', year: 'numeric' });
    return `${dayStr} · ${hhmm}`;
  }
  if (sameDay(d, now)) return de ? `Heute ${hhmm}` : `Today ${hhmm}`;
  if (sameDay(d, yest)) return de ? `Gestern ${hhmm}` : `Yesterday ${hhmm}`;
  if (d.getFullYear() === now.getFullYear()) {
    const dm = d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
    return `${dm} · ${hhmm}`;
  }
  return d.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: 'numeric' });
};
J.act['ss-pick'] = (el) => {
  const k = el.dataset.ssK, val = el.dataset.v ?? '', lab = el.dataset.lab ?? val;
  const wrap = el.closest('[data-ss-wrap]');
  if (!wrap) return;
  const hidden = wrap.querySelector(`[data-k="${k}"]`);
  if (hidden) hidden.value = val;
  const cur = wrap.querySelector(`[data-ss-cur="${k}"]`);
  if (cur) { cur.textContent = lab; cur.title = lab; }
  J.$$('.ss-opt', wrap).forEach((b) => {
    const on = b === el;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    const oldCheck = b.querySelector('svg');
    if (oldCheck) oldCheck.remove();
    if (on) b.insertAdjacentHTML('beforeend', J.ic('check', 12));
  });
  updateLive();
};
document.addEventListener('input', (e) => {
  const inp = e.target;
  if (!inp?.classList?.contains('ss-search')) return;
  const wrap = inp.closest('[data-ss-wrap]');
  if (!wrap) return;
  const q = inp.value.trim().toLowerCase();
  let shown = 0;
  J.$$('.ss-opt', wrap).forEach((b) => {
    const match = !q || `${b.dataset.v || ''} ${b.dataset.lab || ''}`.toLowerCase().includes(q);
    b.hidden = !match;
    if (match) shown += 1;
  });
  const nm = wrap.querySelector('.ss-nomatch');
  if (nm) nm.hidden = shown > 0;
});
// ok() may be async (it writes through the brain): the dialog stays open until it settles, and false keeps it open.
J.act['dlg-ok'] = async () => { if (!curDlg) return; const v = J.dlgVals(); const r = await (curDlg.d.ok ? curDlg.d.ok(v, curDlg.data) : null); if (r === false) return; J.closeDlg(); };
J.confirm = ({ title, body, tool, ok_label = 'Approve', ok, danger }) => {
  const fields = tool ? [{ type: 'html', html: `<pre class="mono" style="margin:6px 0 0;padding:8px 10px;border-radius:8px;background:var(--surface);border:1px solid var(--line);font-size:11.5px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(tool)}</pre>` }] : [];
  J.DLG.__confirm = { title, sub: body, tool: tool || 'approval gate', gate: 'Nothing leaves your Mac without this approval.', ok_label, fields, ok };
  J.dialog('__confirm');
};

/* ---------- notifications & toasts ---------- */
Object.defineProperty(J, 'notifs', { get: () => read('notification') });
const NK = { priority: ['inbox', ''], renewal: ['repeat', 'y'], guardrail: ['shield', 'g'], subagent: ['bot', 'v'], suggestion: ['sparkles', ''], ok: ['check', 'g'], warn: ['shield', 'y'], error: ['x', 'r'] };
J.toast = ({ kind = 'ok', title, body, go, tab, thread, action, stay }) => {
  const [ic, c] = NK[kind] || NK.ok;
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<span class="nk ${c}">${J.ic(ic, 15)}</span><div class="sp" style="min-width:0"><b style="font-size:12.5px">${esc(title)}</b>${body ? `<div class="small sub" style="margin-top:2px;line-height:1.45">${esc(body)}</div>` : ''}${go ? `<button class="btn xs" style="margin-top:7px" data-go="${go}" ${tab ? `data-tab="${tab}"` : ''} ${thread ? `data-thread="${thread}"` : ''}>${esc(action || 'Open')}</button>` : ''}</div><button class="ib sm" data-act="toast-x">${J.ic('x', 12)}</button>`;
  $('#toasts').prepend(el);
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  el._kill = kill; if (!stay) setTimeout(kill, 5200);
  J.orbPulse();
};
J.act['toast-x'] = (el) => el.closest('.toast')._kill();
// A banner, unless the status or the notification settings hold it back (the motion layer wraps it).
J.banner = (n) => {
  renderTop(); if ($('#npanel').classList.contains('open')) renderNotif();
  const pr = J.S.presence; if (pr === 'dnd' || (pr === 'focus' && n.kind !== 'priority')) return;
  if (J.S.notifPrefs[n.kind] !== false) J.toast(n);
};
J.notify = async (n) => { await apply({ entity: 'notification', op: 'insert', data: { time: new Date().toTimeString().slice(0, 5), read: false, ...n } }); J.banner(n); };
function renderNotif() {
  $('#npanel').innerHTML = `<div class="row" style="padding:12px 14px;box-shadow:0 1px 0 var(--line)"><b style="font-size:13px" class="sp">Notifications</b><button class="btn xs" data-act="notif-read">Mark all read</button></div>
    <div class="nlist">${J.notifs.map((n) => { const [ic, c] = NK[n.kind] || NK.ok; return `<button class="nitem ${n.read ? '' : 'unread'}" style="width:100%" data-go="${n.go || J.S.page}" ${n.thread ? `data-thread="${n.thread}"` : ''} data-nid="${n.id}"><span class="nk ${c}">${J.ic(ic, 14)}</span><span class="sp" style="min-width:0"><span class="row"><b style="font-size:12.5px" class="sp">${esc(n.title)}</b><span class="tiny muted">${n.time}</span></span><span class="small sub" style="display:block;margin-top:2px">${esc(n.body)}</span></span></button>`; }).join('') || '<div class="empty">All clear.</div>'}</div>
    <div class="tiny muted" style="padding:9px 14px;box-shadow:0 -1px 0 var(--line)">Configure which types show a banner in Settings → Notifications.</div>`;
}
J.act['notif'] = () => { const p = $('#npanel'); p.classList.toggle('open'); if (p.classList.contains('open')) { renderNotif(); document.querySelectorAll('#toasts .toast').forEach((t) => t._kill && t._kill()); } };
J.act['notif-read'] = async () => { for (const n of J.notifs.filter((x) => !x.read)) await apply({ entity: 'notification', op: 'update', id: n.id, data: { read: true } }); renderNotif(); renderTop(); };
document.addEventListener('click', (e) => { const nid = e.target.closest('[data-nid]')?.dataset.nid; if (nid) { const n = J.notifs.find((x) => x.id === nid); $('#npanel').classList.remove('open'); if (n && !n.read) apply({ entity: 'notification', op: 'update', id: nid, data: { read: true } }).then(renderTop); else renderTop(); } }, true);

/* fly a label from an element to a target (Approve & File, Approve & Send …) */
J.fly = (fromEl, toSel, label) => {
  const to = typeof toSel === 'string' ? $(toSel) : toSel; if (!fromEl || !to) return;
  const a = fromEl.getBoundingClientRect(), b = to.getBoundingClientRect();
  const g = document.createElement('div'); g.className = 'flyer'; g.textContent = label; document.body.append(g);
  g.style.left = a.left + 'px'; g.style.top = a.top + 'px';
  requestAnimationFrame(() => requestAnimationFrame(() => { g.style.transform = `translate(${b.left + 20 - a.left}px,${b.top + 4 - a.top}px) scale(.45)`; g.style.opacity = '.15'; }));
  setTimeout(() => { g.remove(); to.classList.add('ping'); setTimeout(() => to.classList.remove('ping'), 700); }, 780);
};

/* ---------- PRD drawer ---------- */
J.act['prd'] = () => {
  const p = J.pages[J.S.page], r = p.prd || {};
  const dl = Object.entries(J.DLG).filter(([k, d]) => d.page === J.S.page);
  const sec = (t, arr) => arr && arr.length ? `<div><div class="lbl" style="margin-bottom:6px">${t}</div><ul>${arr.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '';
  $('#prd').innerHTML = `<div class="dh"><div class="row">${J.ic('doc', 16)}<b style="font-size:14px">PRD · ${J.S.page === 'chat' ? 'Agent Chat' : (typeof p.title === 'function' ? p.title() : p.title)}</b></div><button class="ib" data-act="prd-x">${J.ic('x', 15)}</button></div>
    <div class="db">
      <div class="card" style="font-size:13px;line-height:1.55"><div class="lbl" style="margin-bottom:5px">Goal</div>${r.goal || ''}</div>
      ${sec('Functions', r.functions)}
      ${dl.length ? `<div><div class="lbl" style="margin-bottom:6px">Manual dialogs → agent tools</div><div class="col">${dl.map(([k, d]) => `<button class="hopto" data-act="prd-dlg" data-k="${k}"><b style="font-size:12px">${esc(typeof d.title === 'function' ? d.title({}) : d.title)}</b><span class="sp mono" style="font-size:10px;color:var(--accent)">${esc(d.tool)}</span></button>`).join('')}</div></div>` : ''}
      ${sec('Data & storage', r.data)}
      ${sec('Notifications & animations', r.notify)}
      ${sec('Agent context (workspace_context)', r.context)}
      ${sec('Decisions', r.decisions)}
      ${sec('Open questions', r.open)}
    </div>`;
  $('#prd').classList.add('open');
};
J.act['prd-x'] = () => $('#prd').classList.remove('open');
J.act['prd-dlg'] = (el) => { $('#prd').classList.remove('open'); J.dialog(el.dataset.k); };

/* ---------- command palette ---------- */
let palSel = 0, palItems = [];
J.act['palette'] = () => {
  const P2 = $('#palette'); P2.classList.add('open');
  P2.innerHTML = `<div class="pal"><input id="pal-in" data-in="pal" placeholder="Jump to a page or run an action…" autocomplete="off"><div class="pl" id="pal-l"></div></div>`;
  palFilter(''); setTimeout(() => $('#pal-in').focus(), 20);
};
function palAll() {
  const a = Object.entries(J.pages).map(([id, p]) => ({ t: id === 'chat' ? 'Agent Chat' : (typeof p.title === 'function' ? p.title() : p.title), ic: p.icon, k: 'Go to', run: () => J.go(id) }));
  Object.entries(J.DLG).filter(([k, d]) => d.page && !k.startsWith('__')).forEach(([k, d]) => a.push({ t: typeof d.title === 'function' ? d.title({}) : d.title, ic: 'plus', k: 'Action', run: () => J.dialog(k) }));
  a.push({ t: 'Toggle V1 Dark / V2 Light', ic: 'palette', k: 'Appearance', run: () => J.set({ theme: J.S.theme === 'dark' ? 'light' : 'dark' }) });
  a.push({ t: 'Close window (orb follows the cursor)', ic: 'x', k: 'Window', run: () => J.act['close-win']() });
  a.push({ t: 'Toggle sidebar', ic: 'pleft', k: 'Window', run: () => J.act['toggle-side']() });
  return a;
}
function palFilter(q) {
  palItems = palAll().filter((x) => x.t.toLowerCase().includes(q.toLowerCase())); palSel = 0; drawPal();
}
function drawPal() { $('#pal-l').innerHTML = palItems.map((x, i) => `<button class="po ${i === palSel ? 'sel' : ''}" data-act="pal-run" data-i="${i}">${J.ic(x.ic, 15)}<span class="sp">${esc(x.t)}</span><span class="tiny muted">${x.k}</span></button>`).join('') || '<div class="empty">No match</div>'; }
J.act['pal-run'] = (el) => { const x = palItems[+el.dataset.i]; $('#palette').classList.remove('open'); x?.run(); };
J.inp['pal'] = (el) => palFilter(el.value);

/* ---------- window + floating orb ---------- */
const O = { x: innerWidth - 120, y: innerHeight - 60, s: 38, mx: innerWidth / 2, my: innerHeight / 2, mode: 'docked', hud: false, listening: false };
J.orb = O;
document.addEventListener('mousemove', (e) => { O.mx = e.clientX; O.my = e.clientY; });
function orbLoop() {
  const el = $('#orb'); let tx, ty, ts;
  if (O.mode === 'docked') {
    const r = $('#orb-dock')?.getBoundingClientRect();
    if (r && r.width) { tx = r.left + r.width / 2; ty = r.top + r.height / 2; ts = r.width; } else { tx = O.x; ty = O.y; ts = O.s; }
  } else if (O.hud || !J.S.orbFollow) { tx = O.x; ty = O.y; ts = 58; if (!J.S.orbFollow && !O.hud) { tx = innerWidth - 70; ty = innerHeight - 150; } }
  else { tx = J.orbSpring ? O.x : O.mx + 38; ty = J.orbSpring ? O.y : O.my + 38; ts = 58; }
  const k = O.mode === 'docked' ? .16 : .14;
  O.x += (tx - O.x) * k; O.y += (ty - O.y) * k; O.s += (ts - O.s) * .14;
  el.style.width = el.style.height = O.s + 'px';
  el.style.transform = `translate(${O.x - O.s / 2}px,${O.y - O.s / 2}px)`;
  if (O.hud) { const h = $('#hud'); h.style.left = (O.x + O.s / 2 + 10) + 'px'; h.style.top = (O.y - 21) + 'px'; }
  requestAnimationFrame(orbLoop);
}
J.drawOrb = () => { $('#orb').innerHTML = J.orbSvg(64); $('#orb').classList.toggle('hidden', !J.S.orbShow && O.mode === 'docked'); };
J.orbPulse = () => { if (!J.sphereOpts().reduced) J._pulseUntil = performance.now() + 900; }; // something arrived: the sphere brightens for a moment
J.act['close-win'] = () => {
  $('#win').classList.add('closed'); O.mode = 'free'; $('#orb').classList.add('free'); $('#orb').classList.remove('hidden');
  $('#npanel').classList.remove('open'); $('#prd').classList.remove('open');
  stopListening();
};
J.act['open-win'] = () => {
  O.hud = false; $('#hud').classList.remove('open');
  $('#win').classList.remove('closed'); O.mode = 'docked'; $('#orb').classList.remove('free'); J.drawOrb();
};
J.act['toggle-full'] = () => J.toast({ kind: 'ok', title: 'Zoom', body: 'The real window is resizable and remembers its size per display.' });
J.act['toggle-side'] = async () => { await J.set({ sideOff: !J.S.sideOff }); $('#app').classList.toggle('side-off', J.S.sideOff); renderTop(); renderRail(); if (J.S.page === 'settings') J.renderStage(true); };
J.act['toggle-right'] = async () => {
  if (needsRight()) { J.pages[J.S.page].esc(); if (J.S.rightOff) return; }
  await J.set({ rightOff: !J.S.rightOff }); $('#app').classList.toggle('right-off', J.S.rightOff); renderTop(); if (J.S.page === 'settings') J.renderStage(true);
};
function applyVoiceState(state, step) {
  const st = String(state || 'idle').toLowerCase();
  const map = { connecting: 'think', listening: 'listen', thinking: 'think', executing: 'execute', speaking: 'talk', done: 'done', alert: 'alert', error: 'alert', idle: 'idle' };
  const norm = st || 'idle';
  const connecting = step === 'silent' ? J.t('Dein Mikrofon liefert keinen Ton. Ist es stumm geschaltet?', "Your microphone isn't sending any sound. Is it muted?") : J.t('Verbinde…', 'Connecting…');
  J._orbState = map[norm] || 'idle';
  O.listening = norm === 'listening';
  const lost = J.t('Verbindung unterbrochen. Zum Neuverbinden auf die Kugel klicken.', 'Connection lost. Click the sphere to reconnect.');
  O.voicePh = {
    connecting,
    listening: J.t('Hört zu…', 'Listening…'), thinking: J.t('Denkt nach…', 'Thinking…'), executing: J.t('Führt aus…', 'Working…'), speaking: J.t('Spricht…', 'Speaking…'),
    error: lost, alert: lost,
  }[norm] || '';
  $('#orb').classList.toggle('listening', O.listening);
  $('#ask').classList.toggle('in-voice', !!O.voicePh);
  $('#ask-status').textContent = O.voicePh;
  renderAsk();
}
on('voice.state', (ev) => applyVoiceState(ev?.state, ev?.step));
// How loud it is right now (0…1), from the app: 'mic' is you, 'voice' is Tandem speaking. It comes about 20 times a
// second while there is sound; an old one no longer counts.
const loud = { mic: { v: 0, at: -1e9 }, voice: { v: 0, at: -1e9 } };
window.__voiceLevel = ({ from, v }) => { if (loud[from]) loud[from] = { v: Math.max(0, Math.min(1, +v || 0)), at: performance.now() }; };
J.voiceLevel = (state) => {
  const h = { listen: loud.mic, talk: loud.voice }[state];
  return h && performance.now() - h.at < 400 ? h.v : null;
};
if (globalThis.__TAURI__?.core?.invoke) {
  const sendFocus = (focused) => globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'workspace_focus', focused } }).catch(() => {});
  window.addEventListener('focus', () => sendFocus(true));
  window.addEventListener('blur', () => sendFocus(false));
  if (document.hasFocus()) sendFocus(true);
}
function toggleVoice() {
  if (globalThis.__TAURI__?.core?.invoke) {
    globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'voice_toggle' } })
      .catch((e) => J.toast({ kind: 'warn', title: J.t('Sprachmodus nicht verfügbar', 'Voice mode unavailable'), body: e?.message || String(e) }));
    return;
  }
  applyVoiceState(O.voicePh ? 'idle' : 'listening');
}
function stopListening() { applyVoiceState('idle'); }
// Stops whatever the bar is showing: the call, listening, or a request that is still running. It never opens a call.
// After a lost connection only the message goes.
J.act['voice-stop'] = () => {
  const { listening } = O, lost = J._orbState === 'alert';
  stopListening();
  if (lost) return;
  globalThis.__TAURI__?.core?.invoke('sidecar_send', { msg: { type: 'voice_stop', listening } }).catch(() => {});
};
J.act['orb'] = () => {
  if (O.mode === 'docked') return toggleVoice();
  O.hud = !O.hud; $('#hud').classList.toggle('open', O.hud);
};
J.act['hud-talk'] = () => { O.hud = false; $('#hud').classList.remove('open'); toggleVoice(); };
J.act['hud-look'] = () => { O.hud = false; $('#hud').classList.remove('open'); J.toast({ kind: 'ok', title: 'Look', body: 'Tandem reads the active app via accessibility + OCR.' }); };
J.act['hud-draw'] = () => { O.hud = false; $('#hud').classList.remove('open'); J.toast({ kind: 'ok', title: 'Draw', body: 'Screen ink overlay: Tandem can point and annotate.' }); };

/* ---------- popover menus ---------- */
J.pop = (anchor, html, up = false) => {
  let p = $('#pop'); if (!p) { p = document.createElement('div'); p.id = 'pop'; p.className = 'pop'; document.body.appendChild(p); }
  if (p.classList.contains('open') && p._a === anchor) return J.popClose();
  p.innerHTML = html; p._a = anchor; const r = anchor.getBoundingClientRect();
  p.style.left = r.left + 'px'; p.style.width = Math.max(r.width, 264) + 'px';
  if (up) { p.style.top = ''; p.style.bottom = (innerHeight - r.top + 6) + 'px'; } else { p.style.bottom = ''; p.style.top = (r.bottom + 6) + 'px'; }
  p.classList.add('open');
};
J.popClose = () => { const p = $('#pop'); if (p) { p.classList.remove('open'); p._a = null; } };
const pi = (act, icon, label, extra = '', attrs = '') => `<button class="pi" data-act="${act}" ${attrs}>${J.ic(icon, 14)}<span class="sp">${label}</span>${extra}</button>`;
J.act['ws-menu'] = (el) => {
  const prof = J.profile;
  const pCount = read('project').length;
  const aCount = J.agents.length;
  const folder = prof.secondBrainRoot || '~/Tandem';
  J.pop(el, `<div class="pop-h"><span class="ws-t lg">${esc(prof.workspaceInitial || 'T')}</span><div class="sp"><b>${esc(prof.workspaceTitle || 'Tandem')}</b><small>${esc(folder)} · ${pCount} project${pCount === 1 ? '' : 's'} · ${aCount} agent${aCount === 1 ? '' : 's'}</small></div></div>
  <div class="pop-l">Workspaces</div>
  ${pi('ws-switch', 'check', esc(prof.workspaceTitle || 'Tandem'), '<span class="tiny muted">Personal</span>', 'data-v="me"')}
  ${pi('ws-new', 'plus', 'New workspace from a folder…')}
  <div class="pop-s"></div>
  ${pi('ws-pause', J.S.paused ? 'play' : 'pause', J.S.paused ? 'Resume all agents' : 'Pause all agents', '<span class="kbd">⇧⌘P</span>')}
  ${pi('ws-finder', 'folder', 'Open Second Brain in Finder')}
  <div class="pop-s"></div>
  ${pi('ws-keys', 'keyboard', 'Keyboard shortcuts', '<span class="kbd">⌘/</span>')}
  ${pi('close-win', 'minimize', 'Hide workspace', '<span class="kbd">⌃⌥J</span>')}
  ${pi('ws-quit', 'power', 'Quit Tandem', '<span class="kbd">⌘Q</span>')}`);
};
J.act['me-menu'] = (el) => {
  const prof = J.profile;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  const hm = new Date().toTimeString().slice(0, 5);
  J.pop(el, `<div class="pop-h"><span class="av on" style="width:34px;height:34px">${esc(prof.initials || 'TA')}</span><div class="sp"><b>${esc(prof.name || 'Tandem')}</b><small>${esc(tz)} · ${hm}</small></div></div>
  <div class="pop-l">Status · tells Tandem how to treat you</div>
  ${Object.entries(PRES).map(([k, [l, c, d]]) => `<button class="pi" data-act="set-pres" data-v="${k}"><span class="dot ${c}"></span><span class="sp">${l}<small>${d}</small></span>${J.S.presence === k ? J.ic('check', 13, 2.4) : ''}</button>`).join('')}
  <div class="pop-s"></div><div class="pop-l">Devices</div>
  <div class="pi ro">${J.ic('monitor', 14)}<span class="sp">This Mac<small>Local workspace · active</small></span><span class="dot g"></span></div>
  <div class="pop-s"></div>
  ${pi('ws-pause', J.S.paused ? 'play' : 'pause', J.S.paused ? 'Resume Tandem' : 'Pause Tandem for 1 hour')}`, true);
};
J.act['set-pres'] = async (el) => { await J.set({ presence: el.dataset.v }); J.popClose(); renderSide(); J.toast({ kind: 'ok', title: `Status: ${PRES[el.dataset.v][0]}`, body: PRES[el.dataset.v][2] + '.' }); };
J.act['ws-pause'] = () => { J.S.paused = !J.S.paused; J.popClose(); renderSide(); J.toast({ kind: J.S.paused ? 'warn' : 'ok', title: J.S.paused ? 'All agents paused' : 'Agents resumed', body: J.S.paused ? 'Scheduled jobs and automations wait. Talk still works.' : 'Missed runs are caught up now.' }); };
J.act['ws-switch'] = (el) => { J.popClose(); if (el.dataset.v !== 'me') J.toast({ kind: 'ok', title: 'Shared workspaces come later', body: 'A workspace is one Second Brain folder with its own agents, sources and memory.' }); };
J.act['ws-new'] = () => { J.popClose(); J.toast({ kind: 'ok', title: 'New workspace', body: 'Pick a folder. Tandem writes an AGENTS.md and CONTEXT.md and asks what it is for.' }); };
J.act['ws-finder'] = () => { J.popClose(); J.toast({ kind: 'ok', title: 'Opened in Finder', body: J.profile.secondBrainRoot || '~/Tandem' }); };
J.act['ws-sync'] = () => { J.popClose(); J.toast({ kind: 'ok', title: 'Synced', body: 'iPhone is up to date.' }); };
J.act['ws-quit'] = () => { J.popClose(); J.confirm({ title: 'Quit Tandem?', body: 'The orb and voice stop. Scheduled jobs and automations do not run until you start Tandem again.', tool: 'quit_app()', ok_label: 'Quit', ok() { J.toast({ kind: 'warn', title: 'Prototype', body: 'In the app this quits; here nothing happens.' }); } }); };
J.act['arch-toggle'] = () => { J.S.archOpen = !J.S.archOpen; renderSide(); };
J.act['inbox-nav'] = () => {
  if (J.S.page === 'inbox') {
    if (J.inboxSrc && J.inboxSrc !== 'all') { J.inboxSrc = 'all'; J.S.inboxTree = true; J.go('inbox', { src: 'all' }); }
    else { J.S.inboxTree = J.S.inboxTree === false; renderSide(); }
  } else {
    J.S.inboxTree = true;
    J.go('inbox', { src: 'all' });
  }
};
J.act['proj-nav'] = () => { if (J.S.page === 'projects') { J.S.projTree = J.S.projTree === false; renderSide(); } else { J.S.projTree = true; J.go('projects'); } };
J.act['ws-keys'] = () => { J.popClose(); J.dialog('__keys'); };

/* ---------- global events ---------- */
document.addEventListener('click', (e) => {
  if (e.target.id === 'modal') return J.closeDlg();
  if (e.target.id === 'palette') return $('#palette').classList.remove('open');
  if (!e.target.closest('#npanel') && !e.target.closest('[data-act="notif"]')) $('#npanel').classList.remove('open');
  if (!e.target.closest('#pop .pi[data-act="ws-menu"]') && !e.target.closest('[data-act="ws-menu"],[data-act="me-menu"]') && !e.target.closest('#pop')) J.popClose();
  // dialog controls
  const segB = e.target.closest('#dlg [data-type="seg"] button');
  if (segB) { J.$$('button', segB.parentElement).forEach((b) => b.classList.toggle('on', b === segB)); if (segB.parentElement.dataset.rr) J.dialog(curDlg.key, { ...curDlg.data, ...J.dlgVals(), _nofocus: 1 }); else updateLive(); return; }
  const chk = e.target.closest('#dlg [data-type="checks"] .chip'); if (chk) { chk.classList.toggle('on'); updateLive(); return; }
  const tg = e.target.closest('#dlg [data-type="toggle"]'); if (tg) { tg.classList.toggle('on'); updateLive(); return; }
  const el = e.target.closest('[data-go],[data-act],[data-dlg]'); if (!el) return;
  if (el.tagName === 'A') e.preventDefault();
  if (el.dataset.dlg) return J.dialog(el.dataset.dlg, { ...el.dataset });
  if (el.dataset.act) { const fn = J.act[el.dataset.act]; if (fn) fn(el, e); return; }
  if (el.dataset.go) J.go(el.dataset.go, { ...el.dataset });
});
document.addEventListener('dblclick', (e) => { if (e.target.closest('#orb') && O.mode === 'free') J.act['open-win'](); });
const onInput = (e) => {
  if (e.target.closest('#dlg')) { if (e.target.dataset.rr && e.type === 'change') J.dialog(curDlg.key, { ...curDlg.data, ...J.dlgVals(), _nofocus: 1 }); else updateLive(); }
  const k = e.target.dataset.in; if (k && J.inp[k]) J.inp[k](e.target, e);
};
document.addEventListener('input', onInput); document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' || e.target.dataset.rr) onInput(e); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return J.act['palette'](); }
  if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); return $('#win').classList.contains('closed') ? J.act['open-win']() : J.act['close-win'](); }
  if ($('#palette').classList.contains('open')) {
    if (e.key === 'ArrowDown') { palSel = Math.min(palItems.length - 1, palSel + 1); drawPal(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { palSel = Math.max(0, palSel - 1); drawPal(); e.preventDefault(); }
    else if (e.key === 'Enter') { const x = palItems[palSel]; $('#palette').classList.remove('open'); x?.run(); }
    else if (e.key === 'Escape') $('#palette').classList.remove('open');
    return;
  }
  const radio = e.target.closest?.('[role="radio"][data-act]');
  if (radio && radio.tagName !== 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); J.act[radio.dataset.act]?.(radio, e); return; }
  if (e.key === 'Escape') { if ($('#modal').classList.contains('open')) return J.closeDlg(); if ($('#prd').classList.contains('open')) return $('#prd').classList.remove('open'); if (J.pages[J.S.page].esc) J.pages[J.S.page].esc(); }
});

/* ---------- boot ---------- */
J.boot = () => {
  J.applyPrefs();
  if (innerWidth < 1240) J.override({ rightOff: true });
  $('#app').classList.toggle('side-off', J.S.sideOff); $('#app').classList.toggle('right-off', J.S.rightOff);
  $('#ask').addEventListener('submit', submitAsk);
  $('#ask-in').addEventListener('keydown', mentionKeys);
  // A click in the menu leaves the caret in the input; moving the mouse (not scrolling under it) selects.
  $('#mention').addEventListener('mousedown', (e) => e.preventDefault());
  $('#mention').addEventListener('mousemove', (e) => { const o = e.target.closest('.mn-o'); const i = o ? J.$$('#mention .mn-o').indexOf(o) : -1; if (i >= 0 && i !== AM.sel) { AM.moved = true; selectMention(i, false); } });
  $('#orb').addEventListener('click', () => J.act['orb']());
  J.drawOrb();
  const q = new URLSearchParams(location.search);
  ['theme', 'accent', 'chat'].forEach((k) => { if (q.get(k)) J.override({ [k]: q.get(k) }); });
  if (q.get('right') === '0') { J.override({ rightOff: true }); $('#app').classList.add('right-off'); }
  if (q.get('right') === '1') { J.override({ rightOff: false }); $('#app').classList.remove('right-off'); }
  J.applyPrefs();
  J.watchRuns();
  const opts = Object.fromEntries(q.entries());
  J.go(q.get('page') || 'home', opts);
  if (q.get('closed')) J.act['close-win']();
  if (q.get('dlg')) J.dialog(q.get('dlg'), opts);
  if (q.get('prd')) J.act['prd']();
  if (q.get('notif')) J.act['notif']();
  requestAnimationFrame(() => { const r = $('#orb-dock').getBoundingClientRect(); if (r.width) { O.x = r.left + r.width / 2; O.y = r.top + r.height / 2; O.s = r.width; } orbLoop(); });
};
