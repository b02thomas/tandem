// macOS permissions (Settings → Safety): what really works, and one button to renew what an update switched off.
import { J } from '../core.js';

const { esc } = J;
const invoke = (...args) => globalThis.__TAURI__?.core?.invoke(...args);
const KINDS = () => [
  ['mic', J.t('Mikrofon', 'Microphone'), J.t('Für Sprache und Anrufe', 'For voice and calls'), 'Privacy_Microphone'],
  ['accessibility', J.t('Bedienungshilfen', 'Accessibility'), J.t('Zum Lesen, Klicken und Tippen in anderen Apps', 'To read, click and type in other apps'), 'Privacy_Accessibility'],
  ['screen', J.t('Bildschirmaufnahme', 'Screen Recording'), J.t('Für Bildschirmfotos von Apps', 'For screenshots of apps'), 'Privacy_ScreenCapture'],
];
const RENEWABLE = ['accessibility', 'screen'];
const P = { perms: null, busy: null, restart: false, timer: 0 };
const shown = () => J.S.page === 'settings' && !!document.querySelector('[data-perms]');

export async function checkPermissions() {
  const perms = await invoke('perm_status')?.catch(() => null);
  if (typeof perms !== 'object' || !perms || perms.unsupported) return P.perms;
  const before = P.perms;
  P.perms = perms;
  // Screen Recording may need a restart before it counts: one real screenshot tells.
  if (perms.screen === 'granted' && before && before.screen !== 'granted') P.restart = !(await invoke('screen_check')?.catch(() => null))?.seen;
  if (P.busy && perms[P.busy] === 'granted') stopWaiting();
  if (shown() && JSON.stringify(before) !== JSON.stringify(perms)) J.refresh();
  return perms;
}

function stopWaiting() { clearInterval(P.timer); P.timer = 0; P.busy = null; }

const badge = (state) => (state === 'granted' ? `<span class="pill g">${J.t('Aktiv', 'On')}</span>`
  : state === 'stale' ? `<span class="pill r">${J.t('Muss erneuert werden', 'Needs renewing')}</span>`
    : state ? `<span class="pill r">${J.t('Aus', 'Off')}</span>` : `<span class="pill">${J.t('Wird geprüft…', 'Checking…')}</span>`);

export function permissionRows() {
  if (!globalThis.__TAURI__ || (P.perms && P.perms.accessibility == null)) return ''; // only macOS has these switches
  const p = P.perms ?? {};
  const rows = KINDS().map(([kind, label, why, pane]) => {
    const state = p[kind], renew = RENEWABLE.includes(kind) && state && state !== 'granted';
    const hint = P.busy === kind ? J.t('Schalte Tandem in den Systemeinstellungen ein. Fehlt es in der Liste, zieh das Symbol hinein.', 'Switch Tandem on in System Settings. If it is not in the list, drag the icon in.')
      : renew ? J.t('Gilt gerade nicht. Ist der Schalter trotzdem an, gehört er zu einer älteren Version von Tandem.', 'Not in effect. If the switch is on anyway, it belongs to an older version of Tandem.') : why;
    return `<div class="perm-row" data-perm="${kind}"><div class="sp"><b style="font-size:12.5px">${label}</b><div class="tiny muted">${hint}</div></div>${badge(state)}${renew
      ? `<button class="btn xs p" data-act="perm-renew" data-v="${kind}">${J.t('Erlaubnis erneuern', 'Renew permission')}</button>`
      : `<button class="btn xs" data-act="perm-open" data-pane="${esc(pane)}">${J.t('Öffnen', 'Open')}</button>`}</div>`;
  }).join('');
  const folders = `<div class="perm-row"><div class="sp"><b style="font-size:12.5px">${J.t('Ordnerzugriff', 'Folder access')}</b><div class="tiny muted">${J.t('Für Projektordner, z. B. Schreibtisch oder Dokumente. macOS fragt je Ordner.', 'For project folders such as Desktop or Documents. macOS asks per folder.')}</div></div><button class="btn xs" data-act="perm-open" data-pane="Privacy_FilesAndFolders">${J.t('Öffnen', 'Open')}</button></div>`;
  const restart = P.restart ? `<div class="perm-row"><div class="sp"><b style="font-size:12.5px">${J.t('Noch ein Neustart', 'One restart left')}</b><div class="tiny muted">${J.t('Die Bildschirmaufnahme gilt erst, wenn Tandem neu startet.', 'Screen Recording only counts once Tandem restarts.')}</div></div><button class="btn xs p" data-act="perm-restart">${J.t('Tandem neu starten', 'Restart Tandem')}</button></div>` : '';
  return `<div data-perms><div class="row" style="justify-content:space-between;margin:20px 0 8px"><span class="lbl">${J.t('macOS-Berechtigungen', 'macOS permissions')}</span><button class="btn xs" data-act="perm-check">${J.t('Neu prüfen', 'Check again')}</button></div>${rows}${folders}${restart}</div>`;
}

J.act['perm-check'] = () => checkPermissions();
J.act['perm-open'] = (el) => { invoke('open_settings', { pane: el.dataset.pane })?.catch(() => {}); };
J.act['perm-restart'] = () => { invoke('relaunch')?.catch(() => {}); };
J.act['perm-renew'] = async (el) => {
  stopWaiting();
  P.busy = el.dataset.v;
  J.refresh();
  await invoke('perm_renew', { kind: P.busy })?.catch(() => {});
  // The switch is flipped in System Settings: look every 1.5 s, for two minutes at most.
  let left = 80;
  P.timer = setInterval(() => { if (!left--) { stopWaiting(); J.refresh(); } else checkPermissions(); }, 1500);
};

/** After an update and when a call starts: say so once when something that worked before no longer does. */
let warned = false;
async function warnWhenStale() {
  const perms = await checkPermissions();
  if (warned || !perms || shown() || !RENEWABLE.some((k) => perms[k] === 'stale')) return;
  warned = true;
  J.toast({
    kind: 'warn', title: J.t('Tandem darf gerade nicht alles bedienen', 'Tandem can\'t control everything right now'),
    body: J.t('macOS verlangt die Erlaubnis noch einmal, meist nach einem Update.', 'macOS wants the permission once more, usually after an update.'),
    go: 'settings', tab: 'safety', action: J.t('Erneuern', 'Renew'), stay: true,
  });
}

// Called by the shell (main.rs permissions_hint).
globalThis.__permissions = (what) => {
  if (what === 'missing') J.go('settings', { tab: 'safety' });
  else warnWhenStale();
};
addEventListener('focus', () => { if (shown()) checkPermissions(); });
setTimeout(warnWhenStale, 3000);
