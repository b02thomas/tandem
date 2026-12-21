// Settings → Connected Apps → Health (Phase 3 M20 · CONTRACTS §19): Garmin (directly or through Strava), WHOOP and
// Strava. The brain syncs each source on its own interval (`wearables.*`); this section connects, shows the state and
// changes the interval. Garmin's password goes to the brain once for the sign-in and is never stored here.
import { J } from '../core.js';
import { read, refresh, request } from '../brain.js';

const { ic, esc } = J;

// App tile id → wearable kind. Garmin's tile means Garmin direct; Garmin through Strava is a Strava source.
export const WEARABLE_APPS = { garmin: 'garmin_direct', whoop: 'whoop', strava: 'strava' };
const APP_OF = Object.fromEntries(Object.entries(WEARABLE_APPS).map(([app, kind]) => [kind, app]));
const INTERVALS = [15, 30, 60, 180];
const MIN_INTERVAL = { garmin_direct: 30 }; // CONTRACTS §19: Garmin direct at most every 30 minutes, the rest 15

const sources = () => read('wearable_source');
const intervalLbl = (m) => (m % 60 ? `every ${m} min` : m === 60 ? 'hourly' : `every ${m / 60} h`);
const syncedLbl = (iso) => {
  if (!iso) return 'Not synced yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not synced yet';
  const sameDay = d.toDateString() === new Date().toDateString();
  return `Synced ${sameDay ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' '}${d.toTimeString().slice(0, 5)}`;
};

export function healthSection({ composioKey }) {
  const rows = sources();
  const line = (s) => {
    const app = APP_OF[s.kind] || s.kind, floor = MIN_INTERVAL[s.kind] || 15;
    return `<div class="row" data-wearable="${esc(s.id)}" style="gap:10px;padding:8px 0;border-top:1px solid var(--line)">
      ${J.tile(app, 26)}<div class="sp"><b style="font-size:13px">${esc(s.label)}</b><div class="tiny muted">${esc(syncedLbl(s.last_sync))} · ${esc(intervalLbl(s.interval_min || 60))}${s.on === false ? ' · paused' : ''}</div></div>
      ${s.error ? `<span class="pill a" title="${esc(s.error)}">Sync failed</span>` : '<span class="pill g"><span class="dot g"></span>Connected</span>'}
      <select class="inp" style="width:120px" data-in="wear-int" data-w="${esc(s.id)}" title="How often Tandem syncs">${INTERVALS.filter((m) => m >= floor).map((m) => `<option value="${m}" ${m === (s.interval_min || 60) ? 'selected' : ''}>${intervalLbl(m)}</option>`).join('')}</select>
      <button class="btn xs" data-act="wear-sync" data-w="${esc(s.id)}">Sync now</button>
      <button class="btn xs ghost danger" data-act="wear-off" data-w="${esc(s.id)}">Disconnect</button></div>`;
  };
  const offer = (app) => {
    const kind = WEARABLE_APPS[app], connected = rows.some((s) => s.kind === kind);
    const viaComposio = kind !== 'garmin_direct';
    return `<button class="btn sm ${connected ? 'ghost' : ''}" data-act="wear-connect" data-a="${app}" ${viaComposio && !composioKey ? 'data-nokey="1"' : ''}>${J.tile(app, 16)}${connected && viaComposio ? 'Add account' : connected ? 'Signed in' : 'Connect ' + esc(J.APPS[app].name)}</button>`;
  };
  return `<div class="card" id="health-sources" style="margin-bottom:14px">
    <div class="row" style="gap:10px;flex-wrap:wrap"><div class="sp" style="min-width:220px"><b style="font-size:13px">Health</b><div class="tiny muted">Sleep, recovery and workouts for Health &amp; Sleep and Fitness. Tandem only reads.</div></div>${Object.keys(WEARABLE_APPS).map(offer).join('')}</div>
    ${!composioKey ? `<div class="tiny muted" data-hint="composio" style="margin-top:8px">${ic('plug', 11)} WHOOP and Strava connect through Composio: <a href="#" data-act="comp-key-edit">add your Composio key</a> first. Garmin signs in directly.</div>` : ''}
    ${rows.length ? `<div style="margin-top:8px">${rows.map(line).join('')}</div>` : ''}
  </div>`;
}

const isLive = () => !!J.isLive;
async function connectComposio(kind, alias = '') {
  const link = await request('wearables.connect', { kind, alias });
  if (link?.redirect_url && isLive()) {
    if (globalThis.__TAURI__?.core?.invoke) {
      await globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'open_link', url: link.redirect_url } }).catch(() => {});
    } else {
      window.open(link.redirect_url, '_blank', 'noopener,noreferrer');
    }
  }
  J.toast({ title: `Finish signing in to ${J.APPS[APP_OF[kind]].name}`, body: link?.already_connected ? 'This account is already connected.' : 'Your browser opened. The source appears here once you signed in.' });
  await refresh('wearable_source');
}

J.act['wear-connect'] = (el) => {
  const app = el.dataset.a, kind = WEARABLE_APPS[app];
  if (el.dataset.nokey) return J.toast({ kind: 'warn', title: 'Composio key needed', body: `${J.APPS[app].name} connects through Composio. Add your Composio key on this page first.` });
  if (kind === 'garmin_direct') return J.dialog('garmin', { via: 'direct' });
  return connectComposio(kind).catch((e) => J.toast({ kind: 'warn', title: 'Connect failed', body: e.message || String(e) }));
};
J.act['wear-sync'] = async (el) => {
  el.disabled = true;
  el.textContent = 'Syncing…';
  try {
    const { synced, errors = [], skipped = [] } = await request('wearables.sync', { id: el.dataset.w });
    await refresh('wearable_source', 'health_daily', 'workout');
    if (errors.length) J.toast({ kind: 'warn', title: 'Sync failed', body: errors[0].error });
    else if (skipped.length) J.toast({ title: 'Synced recently', body: 'Garmin syncs at most every 30 minutes.' });
    else J.toast({ kind: 'ok', title: 'Synced', body: synced ? 'Health and Fitness are up to date.' : 'Nothing new.' });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Sync failed', body: e.message || String(e) });
  } finally { el.disabled = false; el.textContent = 'Sync now'; J.refresh(); }
};
J.inp['wear-int'] = async (el, e) => {
  if (e?.type !== 'change') return; // a select fires input and change; one write is enough
  try {
    await request('wearables.set', { id: el.dataset.w, interval_min: +el.value });
    await refresh('wearable_source');
    J.toast({ kind: 'ok', title: 'Sync interval saved', body: intervalLbl(+el.value) });
  } catch (err) {
    J.toast({ kind: 'warn', title: 'Interval not saved', body: err.message || String(err) });
  }
  J.refresh();
};
J.act['wear-off'] = (el) => {
  const s = sources().find((x) => x.id === el.dataset.w);
  if (!s) return;
  J.confirm({ title: `Disconnect ${s.label}?`, body: 'Tandem stops syncing it and removes its sign-in. Nights and workouts already synced stay.', tool: `wearables.disconnect("${s.id}")`, ok_label: 'Disconnect',
    async ok() { await request('wearables.disconnect', { id: s.id }); await refresh('wearable_source'); J.refresh(); } });
};

J.dlg('garmin', { page: 'apps', title: 'Connect Garmin', sub: 'Directly with your Garmin account, or through Strava if your watch already uploads there.', tool: 'wearables.garmin.login(email, password, mfa?)', ok_label: 'Connect',
  fields: (d) => d.mfa
    ? [{ type: 'html', html: () => `<div class="tiny muted">Garmin sent a code to ${esc(d.email || 'you')}.</div>` }, { k: 'code', label: 'Code', type: 'input', ph: '6 digits' }]
    : [{ k: 'via', label: 'How', type: 'seg', rerender: true, opts: [['direct', 'Directly (all data, unofficial)'], ['strava', 'Through Strava (workouts only)']], val: 'direct' },
      ...(d.via === 'strava'
        ? [{ type: 'html', html: () => '<div class="tiny muted" style="line-height:1.5">Garmin uploads each activity to Strava; Tandem reads it there. Sleep, HRV and readiness stay on Garmin and are not read this way.</div>' }]
        : [{ type: 'row', items: [{ k: 'email', label: 'Garmin e-mail', type: 'email', ph: 'you@example.com' }, { k: 'password', label: 'Password', type: 'password' }] },
          { type: 'html', html: () => `<div class="tiny muted">${ic('lock', 11)} Used once to sign in; Tandem keeps only Garmin's session tokens, in the Keychain.</div>` }])],
  async ok(v, d) {
    try {
      if (d.mfa) {
        const res = await request('wearables.garmin.login', { email: d.email, mfa: (v.code || '').trim() });
        if (!res?.ok) return false;
      } else if (v.via === 'strava') {
        if (!J.hasComposioKey?.()) { J.toast({ kind: 'warn', title: 'Composio key needed', body: 'Strava connects through Composio. Add your Composio key first.' }); return false; }
        await connectComposio('strava', 'Garmin');
        return undefined;
      } else {
        const res = await request('wearables.garmin.login', { email: (v.email || '').trim(), password: v.password || '' });
        if (res?.needs_mfa) { J.dialog('garmin', { mfa: true, email: (v.email || '').trim() }); return false; }
        if (!res?.ok) return false;
      }
    } catch (e) {
      J.toast({ kind: 'warn', title: 'Garmin sign-in failed', body: e.message || String(e) });
      return false;
    }
    await refresh('wearable_source');
    J.refresh();
    J.toast({ kind: 'ok', title: 'Garmin connected', body: 'The first sync starts now.' });
    request('wearables.sync', { id: 'garmin' }).then(() => refresh('wearable_source', 'health_daily', 'workout')).then(() => J.refresh()).catch(() => {});
    return undefined;
  } });
