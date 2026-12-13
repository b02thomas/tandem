// Connected Apps: one row per connected app with its accounts (entity `connection`); Inbox sources are a setting.
import { J } from '../core.js';
import { apply, read, request, refresh } from '../brain.js';

const { ic, esc, $ } = J;

// Connected apps by id (entity `connection`, one row per app with its accounts).
Object.defineProperty(J, 'conn', { get: () => Object.fromEntries(read('connection').map((c) => [c.id, c])) });
const connApply = (op, id, data) => apply({ entity: 'connection', op, id, data });
const setSources = (sources) => J.set({ sources });
J.acctLbl = (c) => c.accts.length > 1 ? `${c.accts.length} accounts` : c.accts[0].n;
const desktop = !!globalThis.__TAURI__;
const runOAuth = (steps, done) => { let i = 0; const draw = () => { $('#oauth').innerHTML = steps.map((s, k) => `<div class="${k < i ? 'done' : k === i ? 'cur' : ''}"><span class="ob">${k < i ? ic('check', 11, 3) : ''}</span>${s}${k === i ? '…' : ''}</div>`).join(''); }; draw(); const t = setInterval(() => { i++; draw(); if (i >= steps.length) { clearInterval(t); setTimeout(done, 400); } }, 650); };
let pick = null;
J.page('apps', {
  title: 'Connected Apps', icon: 'plug', sub: desktop ? 'Gmail inbox previews via Composio · Read only' : 'One-click sign-in · keys in macOS Keychain · every write goes through the safety layer',
  badge: () => ({ v: Object.keys(J.conn).length }),
  actions: () => `<button class="btn sm p" data-dlg="connect">${ic('plus', 13)}Connect app</button>`,
  onGo: (o) => { if (o.connect) setTimeout(() => J.dialog('connect', { pick: o.connect }), 50); },
  render() {
    J.setCtx({ activeView: 'apps', selection: null });
    const ids = Object.keys(J.conn);
    return `<div class="grid g3">${ids.map((id) => { const a = J.APPS[id], c = J.conn[id]; return `<div class="appc"><div class="row" style="gap:12px">${J.tile(id, 38)}<div class="sp"><b style="font-size:13.5px">${a.name}</b><div class="tiny muted">${esc(J.acctLbl(c))} · ${a.cat}</div></div><span class="pill g"><span class="dot g"></span>Connected</span></div>
      <div class="col" style="gap:4px">${c.accts.map((x) => `<div class="row tiny"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b><span class="muted sp">${esc(x.d)}</span>${id === 'gmail' && x.on && x.connectedAccountId ? `<button class="btn xs" data-act="gmail-sync" data-account="${esc(x.connectedAccountId)}">Sync to Inbox</button>` : ''}</div>`).join('')}<button class="btn xs ghost" style="align-self:flex-start" data-dlg="account" data-app="${id}">${ic('plus', 11)}Add account</button></div>
      <div class="row"><span class="small sub sp">Access</span><div class="seg sm"><button class="${c.access === 'read' ? 'on' : ''}" data-act="app-acc" data-a="${id}" data-v="read">Read only</button><button class="${c.access === 'actions' ? 'on' : ''}" data-act="app-acc" data-a="${id}" data-v="actions" ${desktop ? 'disabled' : ''}>Allow actions</button></div></div>
      ${a.inbox ? `<div class="row"><span class="small sub sp">Show in Inbox</span><button class="tog ${J.S.sources.includes(id) ? 'on' : ''}" data-act="src-tog" data-a="${id}"></button></div>` : `<div class="row"><span class="small sub sp">Used by</span><span class="tiny">${a.cat === 'Calendar' ? 'Calendar, Mission Control' : a.cat === 'Health' ? 'Health & Sleep, Fitness' : 'Projects'}</span></div>`}
      <div class="row"><span class="tiny muted sp">${c.access === 'actions' ? 'Writes ask for approval' : 'Tandem can only read'}</span><button class="btn xs ghost danger" data-act="app-off" ${desktop ? 'disabled' : ''} data-a="${id}">Disconnect</button></div></div>`; }).join('')}
      <button class="appc" data-dlg="connect" style="align-items:center;justify-content:center;box-shadow:inset 0 0 0 1.5px var(--line2);background:none;min-height:150px;color:var(--sub)">${ic('plus', 20)}<b style="font-size:13px">Connect another app</b><span class="tiny muted">Telegram, Linear, Garmin, Strava, Notion…</span></button></div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Safety</div><div class="col tiny sub" style="gap:5px;line-height:1.5"><span>${ic('lock', 11)} Keys stored in macOS Keychain, injected per call by the sandbox.</span><span>${ic('shield', 11)} “Allow actions” is off by default; every write still needs approval.</span><span>${ic('eye', 11)} The UI shows plain labels (“Checked Slack”), never raw tool names.</span></div></div>`,
  prd: {
    goal: 'Connect the apps Tandem may read or act in, with one sign-in each. Access is per app and starts read-only.',
    functions: ['Catalog by category: mail, chat, engineering, calendar, health, docs, files', 'One-click OAuth in the browser; progress steps shown in the dialog', 'Per app: Read only / Allow actions (confirm), Show in Inbox (for messaging apps), Disconnect', 'Messaging apps appear as Inbox sources (also editable in Settings → Inbox sources)'],
    data: ['Tokens in macOS Keychain; account metadata in local settings'],
    notify: ['OAuth stepper animation; toast when the first sync finishes'],
    context: ['activeView: apps'],
    decisions: ['No integration-provider tool names in the UI', 'App icons on every card'],
  },
});
J.act['app-acc'] = (el) => { const c = J.conn[el.dataset.a], a = J.APPS[el.dataset.a]; if (el.dataset.v === 'actions' && c.access !== 'actions') return J.confirm({ title: `Allow actions in ${a.name}?`, body: 'Tandem may then prepare sends, edits and moves in this app. Each one still asks you first.', tool: `set_app_access("${el.dataset.a}", "actions")`, ok_label: 'Allow', async ok() { await connApply('update', c.id, { access: 'actions' }); J.refresh(); } }); connApply('update', c.id, { access: el.dataset.v }).then(J.refresh); };
J.act['src-tog'] = async (el) => { const id = el.dataset.a, s = J.S.sources; await setSources(s.includes(id) ? s.filter((x) => x !== id) : [...s, id]); J.refresh(); };
J.act['app-off'] = (el) => { const id = el.dataset.a; J.confirm({ title: `Disconnect ${J.APPS[id].name}?`, body: 'The token is removed from Keychain. Cached messages stay until you clear them.', tool: `disconnect_app("${id}")`, ok_label: 'Disconnect', async ok() { await connApply('delete', id); await setSources(J.S.sources.filter((x) => x !== id)); J.refresh(); } }); };
J.act['gmail-sync'] = async (el) => {
  el.disabled = true;
  el.textContent = 'Syncing…';
  try {
    const { changed } = await request('gmail.sync', { account: el.dataset.account });
    await refresh('thread');
    if (!J.S.sources.includes('gmail')) await setSources([...J.S.sources, 'gmail']);
    J.toast({ title: 'Gmail synced', body: changed ? `${changed} conversations updated` : 'Inbox is up to date' });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Gmail sync failed', body: error.message });
  } finally { el.disabled = false; }
};

const unavailable = {
  page: 'apps', title: 'Account connections', ok_label: 'Close',
  sub: 'Gmail sign-in is unavailable in this build. No account has been connected.',
  fields: [{ type: 'html', html: 'For linked accounts, Composio handles Google tokens and passes inbox previews to Tandem. Previews are saved locally. Sending is disabled.' }],
};
J.dlg('connect', desktop ? unavailable : { page: 'apps', title: 'Connect an app', wide: true, sub: 'Sign in once in your browser. Tandem starts with read-only access.', tool: 'connect_app(app_id) → oauth', ok_label: 'Sign in',
  fields: (d) => { pick = d.pick || pick; return [{ type: 'html', html: () => `<div class="cat">${Object.entries(J.APPS).map(([id, a]) => `<button class="${pick === id ? 'on' : ''}" data-act="conn-pick" data-a="${id}" ${J.conn[id] ? 'disabled' : ''}>${J.tile(id, 30)}<span>${a.name}</span><span class="tiny muted">${J.conn[id] ? 'connected' : a.cat}</span></button>`).join('')}</div><div class="oauth" id="oauth" style="margin-top:12px"></div>` }]; },
  ok() {
    if (!pick || J.conn[pick]) return false; const id = pick;
    const steps = ['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'];
    let i = 0; const draw = () => { $('#oauth').innerHTML = steps.map((s, k) => `<div class="${k < i ? 'done' : k === i ? 'cur' : ''}"><span class="ob">${k < i ? ic('check', 11, 3) : ''}</span>${s}${k === i ? '…' : ''}</div>`).join(''); };
    draw(); const t = setInterval(() => { i++; draw(); if (i >= steps.length) { clearInterval(t); setTimeout(async () => { await connApply('insert', undefined, { id, access: 'read', accts: [{ n: 'Personal', d: J.APPS[id].name + ' account', on: true }] }); if (J.APPS[id].inbox && !J.S.sources.includes(id)) await setSources([...J.S.sources, id]); pick = null; J.closeDlg(); J.S.page === 'apps' ? J.refresh() : J.go('apps'); J.toast({ kind: 'ok', title: `${J.APPS[id].name} connected`, body: J.APPS[id].inbox ? 'Added to your Inbox sources.' : 'Read-only access.' }); }, 400); } }, 650);
    return false;
  } });
J.act['conn-pick'] = (el) => { pick = el.dataset.a; J.$$('#dlg .cat button').forEach((b) => b.classList.toggle('on', b === el)); };

J.dlg('account', desktop ? unavailable : { page: 'apps', title: (d) => `Add a ${J.APPS[d.app || 'gmail'].name} account`, sub: 'Each account signs in separately. Its mail shows in the same Inbox source, labelled with the account name.', tool: 'add_account(app_id, label) → oauth', ok_label: 'Sign in',
  fields: (d) => [{ type: 'row', items: [{ k: 'label', label: 'Label in the Inbox', type: 'input', ph: 'e.g. Work, Verein, Uni' }, { k: 'kind', label: 'Account type', type: 'select', opts: d.app === 'outlook' ? ['Microsoft 365', 'Exchange', 'Outlook.com'] : d.app === 'slack' ? ['Workspace'] : ['Personal', 'Workspace / Business'] }] }, { k: 'inbox', label: 'Show in Unified Inbox', type: 'toggle', val: true }, { type: 'html', html: () => '<div class="oauth" id="oauth"></div>' }],
  ok(v, d) { const id = d.app || 'gmail'; runOAuth(['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'], async () => { const c = J.conn[id]; await connApply('update', id, { accts: [...c.accts, { n: v.label || 'Account ' + (c.accts.length + 1), d: v.kind, on: v.inbox !== false }] }); J.closeDlg(); J.refresh(); J.toast({ kind: 'ok', title: `${J.APPS[id].name} · ${v.label || 'account'} added`, body: 'Its messages are labelled with the account name in the Inbox.' }); }); return false; } });
J.act['acct-tog'] = async (el) => { const c = J.conn[el.dataset.a], i = +el.dataset.i; await connApply('update', c.id, { accts: c.accts.map((x, k) => (k === i ? { ...x, on: !x.on } : x)) }); J.refresh(); };
J.act['acct-rm'] = (el) => { const id = el.dataset.a, c = J.conn[id], x = c.accts[+el.dataset.i]; J.confirm({ title: `Remove ${J.APPS[id].name} · ${x.n}?`, body: 'Its token is removed from Keychain. Other accounts of this app stay connected.', tool: `remove_account("${id}", "${x.n}")`, ok_label: 'Remove', async ok() { const accts = c.accts.filter((_, k) => k !== +el.dataset.i); if (accts.length) await connApply('update', id, { accts }); else { await connApply('delete', id); await setSources(J.S.sources.filter((s) => s !== id)); } J.refresh(); } }); };
