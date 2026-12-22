import { directory, enterDirectory } from './provider.js';
// Connected Apps (Phase 2 M14 · CONTRACTS §14): Composio BYOK API key + Multi-Account OAuth + Approval-gated actions.
import { J } from '../core.js';
import { apply, read, request, refresh, setting, setSettings } from '../brain.js';
import { WEARABLE_APPS, healthSection } from './health-sources.js';

const { ic, esc, $ } = J;

// Connected apps by id (entity `connection`, one row per app with its accounts).
Object.defineProperty(J, 'conn', { get: () => Object.fromEntries(read('connection').map((c) => [c.id, c])) });
const connApply = (op, id, data) => apply({ entity: 'connection', op, id, data });
const setSources = (sources) => J.set({ sources });
J.acctLbl = (c) => c.accts.length > 1 ? `${c.accts.length} accounts` : (c.accts[0]?.n || 'Account');
const isLive = () => !!J.isLive;

// Prioritized toolkits (M14): Outlook & Gmail first, then Calendar & Drive.
const TOOLKIT_MAP = {
  outlook: 'outlook',
  gmail: 'gmail',
  gcal: 'googlecalendar',
  ocal: 'outlook',
  drive: 'googledrive',
  onedrive: 'one_drive',
  slack: 'slack',
  github: 'github',
  linear: 'linear',
  notion: 'notion',
  dropbox: 'dropbox',
  linkedin: 'linkedin',
  x: 'twitter',
  vercel: 'vercel',
};
const PRIORITY_ORDER = ['outlook', 'gmail', 'gcal', 'drive', 'acal'];
// Outlook Calendar shares the Outlook toolkit and account; a linked Outlook account belongs to the Outlook app.
const APP_BY_TOOLKIT = Object.entries(TOOLKIT_MAP).reduce((m, [app, tk]) => (m[tk] ? m : { ...m, [tk]: app }), {});
// What `connectors.sync` runs for an app: its toolkit, except calendars, which sync events rather than mail.
const SYNC_KIND = { gcal: 'googlecalendar', ocal: 'outlookcalendar' };
const SYNC_ERRORS = {
  missing_key: ['Der Composio-Schlüssel fehlt oder der Schlüsselbund ist gesperrt.', 'The Composio key is missing or the keychain is locked.'],
  rate_limited: ['Der Anbieter bremst gerade. Tandem versucht es weiter.', 'The provider is limiting requests. Tandem keeps trying.'],
  mail_fetch_failed: ['Der Anbieter hat die Anfrage abgelehnt. Bleibt das so, das Konto neu verbinden.', 'The provider refused the request. If this stays, connect the account again.'],
  sync_failed: ['Keine Antwort. Ist der Mac online?', 'No answer. Is this Mac online?'],
};
const syncState = (status) => {
  const at = status?.success ? J.fmtMailTime(status.success, { full: true }) : '';
  if (!status?.error) return at ? J.t(`Zuletzt aktuell: ${at}`, `Up to date as of ${at}`) : J.t('Noch nicht abgerufen', 'Not fetched yet');
  const why = J.t(...(SYNC_ERRORS[status.error] || [`Der Abruf ist fehlgeschlagen (${status.error}).`, `Fetching failed (${status.error}).`]));
  return at ? `${why} ${J.t(`Zuletzt aktuell: ${at}`, `Last up to date: ${at}`)}` : why;
};
/** What is fetched on its own for one account: its mail (can be switched off) and its calendar. */
const syncLines = (id, x) => {
  const line = (what, status, button = '') => `<div class="row sync-line"><span class="tiny sp">${esc(x.n)} · ${what}<br><span class="${status?.error ? '' : 'muted'}">${esc(syncState(status))}</span></span>${button}</div>`;
  const calendar = id === 'outlook' ? 'outlookcalendar' : SYNC_KIND[id];
  const key = `mailWatch.${id}.${x.connectedAccountId}`, on = setting(key) === true;
  return (['gmail', 'outlook'].includes(id) ? line(on ? J.t('Mails alle 5 min', 'Mail every 5 min') : J.t('Mails nur auf Klick', 'Mail only on click'), setting(`${key}.status`),
    `<button aria-label="${J.t('Mails automatisch abrufen', 'Fetch mail automatically')}: ${esc(x.n)}" aria-pressed="${on}" class="tog ${on ? 'on' : ''}" data-act="mail-watch" data-app="${id}" data-key="${esc(key)}"></button>`) : '')
    + (calendar ? line(J.t('Kalender alle 15 min', 'Calendar every 15 min'), setting(`calendarWatch.${calendar}.${x.connectedAccountId}.status`)) : '');
};

// Composio is the source of truth for linked accounts: adopt ACTIVE accounts of this installation that Tandem never
// recorded (a sign-in finished after the dialog gave up) as read-only, and flag recorded ones that are no longer ACTIVE.
let reconciled = false;
async function reconcileAccounts() {
  if (!isLive() || reconciled) return false;
  reconciled = true;
  let accounts;
  try { ({ accounts } = await request('connectors.accounts')); } catch { reconciled = false; return false; }
  if (!Array.isArray(accounts)) return false;
  const status = new Map(accounts.map((a) => [a.id, a.status]));
  const tracked = new Set(Object.values(J.conn).flatMap((c) => c.accts.map((x) => x.connectedAccountId).filter(Boolean)));
  const adopt = {};
  for (const a of accounts) {
    const appId = APP_BY_TOOLKIT[a.toolkit];
    if (a.status !== 'ACTIVE' || tracked.has(a.id) || !appId || !J.APPS[appId]) continue;
    (adopt[appId] ||= []).push({ n: a.alias || 'Primary', d: J.APPS[appId].name, on: true, connectedAccountId: a.id });
  }
  let changed = false;
  for (const [appId, c] of Object.entries(J.conn)) {
    const accts = c.accts.map((x) => (x.connectedAccountId ? { ...x, lost: status.has(x.connectedAccountId) && status.get(x.connectedAccountId) !== 'ACTIVE' } : x));
    const flagsMoved = accts.some((x, i) => !!x.lost !== !!c.accts[i].lost);
    if (adopt[appId] || flagsMoved) {
      await connApply('update', appId, { accts: [...accts, ...(adopt[appId] || [])] });
      changed = true;
    }
    delete adopt[appId];
  }
  for (const [appId, accts] of Object.entries(adopt)) {
    await connApply('insert', undefined, { id: appId, access: 'read', accts });
    if (J.APPS[appId]?.inbox && !J.S.sources.includes(appId)) await setSources([...J.S.sources, appId]);
    changed = true;
  }
  return changed;
}

let composioLast4 = null;
let composioLoaded = false;
let composioEditing = false;
const hasActiveComposioAccounts = () => Object.values(J.conn || {}).some((c) => (c.accts || []).some((a) => a.connectedAccountId));
J.hasComposioKey = () => !!composioLast4 || hasActiveComposioAccounts();

async function loadComposioKey() {
  try {
    const res = await request('keys.list');
    const keys = Array.isArray(res) ? res : (Array.isArray(res?.keys) ? res.keys : []);
    const row = keys.find((k) => k.id === 'composio' || k.provider === 'composio');
    composioLast4 = row?.last4 || (row?.saved ? '••••' : null);
    composioLoaded = true;
  } catch {
    composioLast4 = null;
    composioLoaded = false;
  }
}

const runOAuth = (steps, done) => { let i = 0; const draw = () => { $('#oauth').innerHTML = steps.map((s, k) => `<div class="${k < i ? 'done' : k === i ? 'cur' : ''}"><span class="ob">${k < i ? ic('check', 11, 3) : ''}</span>${s}${k === i ? '…' : ''}</div>`).join(''); }; draw(); const t = setInterval(() => { i++; draw(); if (i >= steps.length) { clearInterval(t); setTimeout(done, 400); } }, 650); };
let pick = null;

function orderedApps() {
  const entries = Object.entries(J.APPS);
  return entries.sort(([a], [b]) => {
    const ia = PRIORITY_ORDER.indexOf(a), ib = PRIORITY_ORDER.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });
}

J.page('apps', {
  title: 'Connected Apps', icon: 'plug', sub: 'BYOK via Composio · Multi-Account · keys in macOS Keychain · every write needs an Approval-Card',
  badge: () => ({ v: Object.keys(J.conn).length }),
  actions: () => `<button class="btn sm p" data-dlg="connect">${ic('plus', 13)}Connect app</button>`,
  onGo: (o) => {
    enterDirectory();
    loadComposioKey().then(() => { if (J.S.page === 'apps') J.refresh(); });
    if (o.connect) setTimeout(() => J.dialog('connect', { pick: o.connect }), 50);
  },
  render() {
    J.setCtx({ activeView: 'apps', selection: null });
    if (!composioLoaded) loadComposioKey().then(() => { if (J.S.page === 'apps') J.refresh(); });
    else if (J.hasComposioKey() && !reconciled) reconcileAccounts().then((changed) => { if (changed && J.S.page === 'apps') J.refresh(); });

    const keyConfigured = J.hasComposioKey();
    const byokCard = `<div class="card" style="margin-bottom:14px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <div class="sp" style="min-width:220px">
        <b style="font-size:13px">Composio API Key (BYOK)</b>
        <div class="tiny muted" style="margin-top:2px">${composioLast4 ? `Key saved in macOS Keychain · •••• ${esc(composioLast4)}` : keyConfigured ? 'Composio connected · active linked accounts detected' : 'Enter your own Composio API key to link Outlook, Gmail, Calendar & Drive (multi-account).'}</div>
      </div>
      ${composioEditing ? `<div class="row" style="gap:6px"><input class="inp" style="width:230px" type="password" placeholder="Paste Composio API key" data-in="comp-key" autocomplete="off" spellcheck="false"><button class="btn sm p" data-act="comp-key-save">Save</button><button class="btn sm ghost" data-act="comp-key-x">Cancel</button></div>`
        : composioLast4 ? `<div class="row" style="gap:6px"><span class="pill g"><span class="dot g"></span>•••• ${esc(composioLast4)}</span><button class="btn sm ghost" data-act="comp-key-edit">Replace</button><button class="btn sm ghost danger" data-act="comp-key-del">Remove</button></div>`
        : `<button class="btn sm p" data-act="comp-key-edit">${ic('plus', 12)}Add Composio key</button>`}
    </div>`;
    return directory(byokCard + healthSection({ composioKey: !!composioLast4 }), (id) => {
      const a = J.APPS[id] || { name: id, cat: 'App', inbox: false }, c = J.conn[id];
      const syncable = id === 'outlook' || id === 'gmail' || id === 'gcal' || id === 'ocal';
      return `<div class="row" style="gap:12px">${J.tile(id, 38)}<div class="sp"><b style="font-size:13.5px">${esc(a.name)}</b><div class="tiny muted">${esc(J.acctLbl(c))} · ${esc(a.cat)}</div></div><span class="pill g"><span class="dot g"></span>Connected</span></div>
      <div class="col" style="gap:4px">${c.accts.map((x, idx) => `<div class="row tiny"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b>${x.lost ? '<span class="pill a" title="Composio no longer reports this account as active. Remove it and add it again.">Needs sign-in</span>' : ''}<span class="muted sp">${esc(x.d || '')}</span>${syncable && x.on && x.connectedAccountId ? `<button class="btn xs" data-act="conn-sync" data-app="${esc(id)}" data-account="${esc(x.connectedAccountId)}">Sync</button>` : ''}${id === 'outlook' && x.on && x.connectedAccountId ? `<button class="btn xs" data-act="conn-sync" data-app="ocal" data-account="${esc(x.connectedAccountId)}">Sync Calendar</button>` : ''}<button class="btn xs ghost" data-act="acct-tog" data-a="${esc(id)}" data-i="${idx}" title="Toggle account">${x.on ? 'On' : 'Off'}</button></div>`).join('')}<button class="btn xs ghost" style="align-self:flex-start" data-dlg="account" data-app="${esc(id)}">${ic('plus', 11)}Add account</button></div>
      ${syncable ? c.accts.filter((x) => x.on && x.connectedAccountId).map((x) => syncLines(id, x)).join('') : ''}
      <div class="row"><span class="small sub sp">Access</span><div class="seg sm"><button class="${c.access === 'read' ? 'on' : ''}" data-act="app-acc" data-a="${esc(id)}" data-v="read">Read only</button><button class="${c.access === 'actions' ? 'on' : ''}" data-act="app-acc" data-a="${esc(id)}" data-v="actions">Allow actions</button></div></div>
      ${a.inbox ? `<div class="row"><span class="small sub sp">Show in Inbox</span><button class="tog ${J.S.sources.includes(id) ? 'on' : ''}" data-act="src-tog" data-a="${esc(id)}"></button></div>` : `<div class="row"><span class="small sub sp">Used by</span><span class="tiny">${a.cat === 'Calendar' ? 'Calendar, Mission Control' : a.cat === 'Health' ? 'Health & Sleep, Fitness' : 'Projects'}</span></div>`}
      <div class="row"><span class="tiny muted sp">${c.access === 'actions' ? 'Writes require Approval-Card' : 'Tandem can only read'}</span><button class="btn xs ghost danger" data-act="app-off" data-a="${esc(id)}">Disconnect</button></div>`;
    }, `<button class="appc" data-dlg="connect" style="align-items:center;justify-content:center;box-shadow:inset 0 0 0 1.5px var(--line2);background:none;min-height:150px;color:var(--sub)">${ic('plus', 20)}<b style="font-size:13px">Connect another app</b><span class="tiny muted">Outlook, Gmail, Calendar, Drive…</span></button>`);
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Safety & Privacy</div><div class="col tiny sub" style="gap:5px;line-height:1.5"><span>${ic('lock', 11)} Your Composio API key stays in macOS Keychain (BYOK); Tandem never logs or exposes it.</span><span>${ic('shield', 11)} “Allow actions” is off by default; every send/create still requires an Approval-Card + one-time grant.</span><span>${ic('eye', 11)} Multi-account linking isolates watermarks and labels each account in Unified Inbox.</span></div></div>`,
  prd: {
    goal: 'Connect the apps Tandem may read or act in via BYOK Composio multi-account OAuth. Access starts read-only.',
    functions: ['Composio BYOK API key stored in macOS Keychain', 'Priority order: Outlook, Gmail, Calendar, Drive, Apple Calendar', 'Multi-account support per app (allow_multiple: true)', 'Approval-Card + one-time grant required for all external writes'],
    data: ['API key in macOS Keychain; account metadata in local Store'],
    notify: ['Toast when sync or account linking completes'],
    context: ['activeView: apps'],
    decisions: ['BYOK from day one so every user brings their own Composio key', 'No unapproved write/send actions'],
  },
});

J.act['comp-key-edit'] = () => { composioEditing = true; J.refresh(); setTimeout(() => $('[data-in="comp-key"]')?.focus(), 0); };
J.act['comp-key-x'] = () => { composioEditing = false; J.refresh(); };
J.act['comp-key-save'] = async () => {
  const input = $('[data-in="comp-key"]');
  const value = (input?.value || '').trim();
  if (value.length < 8) { J.toast({ kind: 'warn', title: 'Key looks too short' }); return; }
  try {
    const res = await request('keys.set', { id: 'composio', value });
    if (input) input.value = '';
    composioLast4 = res?.last4 || value.slice(-4);
    composioEditing = false;
    reconciled = false;
    J.refresh();
    J.toast({ kind: 'ok', title: 'Composio key saved', body: `Stored in Keychain (•••• ${composioLast4})` });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Could not save key', body: e.message || String(e) });
  }
};
J.act['comp-key-del'] = async () => {
  await request('keys.delete', { id: 'composio' });
  composioLast4 = null;
  J.refresh();
  J.toast({ kind: 'ok', title: 'Composio key removed' });
};

J.act['app-acc'] = (el) => { const c = J.conn[el.dataset.a], a = J.APPS[el.dataset.a]; if (el.dataset.v === 'actions' && c.access !== 'actions') return J.confirm({ title: `Allow actions in ${a.name}?`, body: 'Tandem may then prepare sends, edits and moves in this app. Each one still asks you first via an Approval-Card.', tool: `set_app_access("${el.dataset.a}", "actions")`, ok_label: 'Allow', async ok() { await connApply('update', c.id, { access: 'actions' }); J.refresh(); } }); connApply('update', c.id, { access: el.dataset.v }).then(J.refresh); };
J.act['src-tog'] = async (el) => { const id = el.dataset.a, s = J.S.sources; await setSources(s.includes(id) ? s.filter((x) => x !== id) : [...s, id]); J.refresh(); };
J.act['app-off'] = (el) => { const id = el.dataset.a; J.confirm({ title: `Disconnect ${J.APPS[id].name}?`, body: 'The account tokens are removed. Cached messages stay until you clear them.', tool: `disconnect_app("${id}")`, ok_label: 'Disconnect', async ok() { for (const a of J.conn[id]?.accts || []) if (a.connectedAccountId) await request('connectors.disconnect', { account: a.connectedAccountId }).catch(() => {}); await connApply('delete', id); await setSources(J.S.sources.filter((x) => x !== id)); J.refresh(); } }); };
J.act['mail-watch'] = async el => {
  const { key, app } = el.dataset;
  const enabled = !setting(key);
  await setSettings({ [key]: enabled });
  if (enabled) {
    if (!J.S.sources.includes(app)) await setSources([...J.S.sources, app]);
    await request('connectors.poll_mail');
  }
};
J.act['conn-sync'] = async (el) => {
  const appId = el.dataset.app, account = el.dataset.account;
  const toolkit = SYNC_KIND[appId] || TOOLKIT_MAP[appId] || appId;
  el.disabled = true;
  el.textContent = 'Syncing…';
  try {
    const { changed } = appId === 'gmail'
      ? await request('gmail.sync', { account, mirror: true })
      : await request('connectors.sync', { toolkit, account, mirror: !toolkit.includes('calendar') });
    await refresh(toolkit.includes('calendar') ? 'event' : 'thread', 'card');
    if ((appId === 'gmail' || appId === 'outlook') && !J.S.sources.includes(appId)) await setSources([...J.S.sources, appId]);
    J.toast({ title: `${J.APPS[appId]?.name || appId} synced`, body: changed ? `${changed} items updated` : 'Already up to date' });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Sync failed', body: error.message });
  } finally { el.disabled = false; el.textContent = 'Sync'; }
};
J.act['gmail-sync'] = (el) => { el.dataset.app = 'gmail'; return J.act['conn-sync'](el); };

async function finishDesktopLink(appId, label, kind) {
  const toolkit = TOOLKIT_MAP[appId];
  if (!toolkit) throw new Error(`${appId} linking is not configured yet.`);
  const host = $('#oauth');
  const setMsg = (msg) => { if (host && host.isConnected) host.innerHTML = `<div class="step on"><span class="m-spin" style="display:inline-block;margin-right:8px"></span>${esc(msg)}</div>`; };
  setMsg(`Starting ${J.APPS[appId]?.name || appId} sign-in via Composio…`);
  const link = await request('connectors.link', { toolkit, alias: label || 'Primary' });
  let st = link?.already_connected ? { status: 'ACTIVE', connected_account_id: link.connected_account_id } : null;
  if (!st) {
    if (link?.redirect_url) {
      if (globalThis.__TAURI__?.core?.invoke) {
        await globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'open_link', url: link.redirect_url } }).catch(() => {});
      } else {
        window.open(link.redirect_url, '_blank', 'noopener,noreferrer');
      }
    }
    setMsg('Browser opened — finish signing in there, then return to Tandem…');
    // Keeps polling after the dialog closes, so a sign-in finished later is still recorded. MFA sign-ins take minutes.
    const deadline = Date.now() + 300_000;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        st = await request('connectors.status', { request_id: link.request_id });
        lastError = null;
      } catch (e) { lastError = e; }
      if (st?.status === 'ACTIVE') break;
      if (st?.status === 'FAILED') throw new Error('Composio reported sign-in failed. Please try again.');
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (st?.status !== 'ACTIVE') {
      throw new Error(lastError ? `Could not confirm the sign-in: ${lastError.message || lastError}` : 'Timed out waiting for browser sign-in. If you finished it, the app appears here on its own.');
    }
  }
  const acct = { n: label || 'Primary', d: kind || J.APPS[appId].name, on: true, connectedAccountId: st?.connected_account_id || link.request_id };
  const existing = J.conn[appId];
  if (existing?.accts.some((x) => x.connectedAccountId === acct.connectedAccountId)) return;
  if (existing) await connApply('update', appId, { accts: [...existing.accts, acct] });
  else await connApply('insert', undefined, { id: appId, access: 'read', accts: [acct] });
  if (J.APPS[appId]?.inbox && !J.S.sources.includes(appId)) await setSources([...J.S.sources, appId]);
  if ((appId === 'gmail' || appId === 'outlook') && acct.connectedAccountId) {
    await setSettings({ [`mailWatch.${appId}.${acct.connectedAccountId}`]: true });
    request('connectors.poll_mail').catch(() => {});
  }
}

J.dlg('connect', { page: 'apps', title: 'Connect an app', wide: true, sub: 'Sign in once in your browser via Composio (BYOK). Tandem starts with read-only access.', tool: 'connect_app(app_id) → oauth', ok_label: 'Sign in',
  fields: (d) => { pick = d.pick || pick; return [{ type: 'html', html: () => `<div class="cat">${orderedApps().map(([id, a]) => `<button class="${pick === id ? 'on' : ''}" data-act="conn-pick" data-a="${esc(id)}" ${J.conn[id] ? 'disabled' : ''}>${J.tile(id, 30)}<span>${esc(a.name)}</span><span class="tiny muted">${J.conn[id] ? 'connected' : esc(a.cat)}</span></button>`).join('')}</div><div class="oauth" id="oauth" style="margin-top:12px"></div>` }]; },
  ok() {
    if (!pick || J.conn[pick]) return false;
    const id = pick;
    if (WEARABLE_APPS[id]) { pick = null; J.closeDlg(); J.act['wear-connect']({ dataset: { a: id, ...(id !== 'garmin' && !composioLast4 ? { nokey: '1' } : {}) } }); return false; }
    if (isLive() && TOOLKIT_MAP[id]) {
      const host = $('#oauth');
      finishDesktopLink(id, 'Primary', J.APPS[id].name)
        .then(() => { pick = null; if (host?.isConnected) J.closeDlg(); if (J.S.page === 'apps') J.refresh(); else if (host?.isConnected) J.go('apps'); J.toast({ kind: 'ok', title: `${J.APPS[id].name} connected`, body: 'Read-only access active.' }); })
        .catch((e) => J.toast({ kind: 'warn', title: 'Connect failed', body: e.message || String(e) }));
      return false;
    }
    const steps = ['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'];
    runOAuth(steps, async () => {
      await connApply('insert', undefined, { id, access: 'read', accts: [{ n: 'Personal', d: J.APPS[id].name + ' account', on: true }] });
      if (J.APPS[id].inbox && !J.S.sources.includes(id)) await setSources([...J.S.sources, id]);
      pick = null; J.closeDlg(); J.S.page === 'apps' ? J.refresh() : J.go('apps');
      J.toast({ kind: 'ok', title: `${J.APPS[id].name} connected`, body: J.APPS[id].inbox ? 'Added to your Inbox sources.' : 'Read-only access.' });
    });
    return false;
  } });
J.act['conn-pick'] = (el) => { pick = el.dataset.a; J.$$('#dlg .cat button').forEach((b) => b.classList.toggle('on', b === el)); };

J.dlg('account', { page: 'apps', title: (d) => `Add a ${J.APPS[d.app || 'outlook'].name} account`, sub: 'Each account signs in separately (allow_multiple). Its mail shows in the same Inbox source, labelled with the account name.', tool: 'add_account(app_id, label) → oauth', ok_label: 'Sign in',
  fields: (d) => [{ type: 'row', items: [{ k: 'label', label: 'Label in the Inbox', type: 'input', ph: 'e.g. Work, Verein, Uni' }, { k: 'kind', label: 'Account type', type: 'select', opts: d.app === 'outlook' ? ['Microsoft 365', 'Exchange', 'Outlook.com'] : d.app === 'slack' ? ['Workspace'] : ['Personal', 'Workspace / Business'] }] }, { k: 'inbox', label: 'Show in Unified Inbox', type: 'toggle', val: true }, { type: 'html', html: () => '<div class="oauth" id="oauth"></div>' }],
  ok(v, d) {
    const id = d.app || 'outlook';
    const label = v.label || 'Account ' + ((J.conn[id]?.accts?.length || 0) + 1);
    if (isLive() && TOOLKIT_MAP[id]) {
      const host = $('#oauth');
      finishDesktopLink(id, label, v.kind)
        .then(() => { if (host?.isConnected) J.closeDlg(); J.refresh(); J.toast({ kind: 'ok', title: `${J.APPS[id].name} · ${label} added` }); })
        .catch((e) => J.toast({ kind: 'warn', title: 'Add account failed', body: e.message || String(e) }));
      return false;
    }
    runOAuth(['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'], async () => {
      const c = J.conn[id];
      await connApply('update', id, { accts: [...c.accts, { n: label, d: v.kind, on: v.inbox !== false }] });
      J.closeDlg(); J.refresh();
      J.toast({ kind: 'ok', title: `${J.APPS[id].name} · ${label} added`, body: 'Its messages are labelled with the account name in the Inbox.' });
    });
    return false;
  } });
J.act['acct-tog'] = async (el) => { const c = J.conn[el.dataset.a], i = +el.dataset.i; await connApply('update', c.id, { accts: c.accts.map((x, k) => (k === i ? { ...x, on: !x.on } : x)) }); J.refresh(); };
J.act['acct-rm'] = (el) => { const id = el.dataset.a, c = J.conn[id], x = c.accts[+el.dataset.i]; J.confirm({ title: `Remove ${J.APPS[id].name} · ${x.n}?`, body: 'Its token is removed. Other accounts of this app stay connected.', tool: `remove_account("${id}", "${x.n}")`, ok_label: 'Remove', async ok() { if (x.connectedAccountId) await request('connectors.disconnect', { account: x.connectedAccountId }).catch(() => {}); const accts = c.accts.filter((_, k) => k !== +el.dataset.i); if (accts.length) await connApply('update', id, { accts }); else { await connApply('delete', id); await setSources(J.S.sources.filter((x) => x !== id)); } J.refresh(); } }); };
