// Settings: saved preferences (CONTRACTS settings.*, §11 hotkeys) and the keyboard-shortcut sheet.
import { J } from '../core.js';
import { formatHotkey, normalizeHotkeys } from '../preferences.js';

const { ic, esc } = J;

const TALK_PRESETS = [['control,option', '⌃⌥'], ['option,command', '⌥⌘'], ['control,shift', '⌃⇧']];
const TYPE_PRESETS = [['option,shift', '⌥⇧'], ['option,command', '⌥⌘'], ['control,shift', '⌃⇧']];
const AREA_PRESETS = [['control,command', '⌃⌘ + Drag'], ['control,option', '⌃⌥ + Drag'], ['option,shift', '⌥⇧ + Drag']];
const WS_PRESETS = [['Control+Alt+KeyJ', '⌃⌥J'], ['Control+Alt+KeyT', '⌃⌥T'], ['Alt+Command+KeyJ', '⌥⌘J']];

J.dlg('__keys', { page: 'settings', title: 'Keyboard shortcuts', sub: 'Global shortcuts work even when the workspace is closed.', tool: '', ok_label: 'Close', fields: () => [{ type: 'html', html: () => {
  const hk = normalizeHotkeys(J.S.hotkeys);
  return `<table class="tbl">${[[`${formatHotkey(hk.talk)} (hold)`, 'Talk to Tandem'], [formatHotkey(hk.type), 'Type to Tandem'], [formatHotkey(hk.area, { drag: true }), 'Ask about a screen area'], [formatHotkey(hk.workspace), 'Open / hide workspace'], ['⌘K', 'Search, jump or run a command'], ['⌘/', 'This list'], ['⇧⌘P', 'Pause / resume all agents'], ['H', 'Hop field on the open event'], ['Esc', 'Close dialog or drawer']].map(([k, d]) => `<tr><td style="width:140px"><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}</table>`;
} }], ok() {} });

/* =================== SETTINGS =================== */
const ST = { tab: 'appearance' };
const TABS = [['profile', 'Profile', 'user'], ['models', 'Models & sign-ins', 'key'], ['appearance', 'Appearance', 'palette'], ['sources', 'Inbox sources', 'inbox'], ['calendar', 'Calendar', 'calendar'], ['chat', 'Chat & avatar', 'chat'], ['orb', 'Floating orb', 'sparkles'], ['notifications', 'Notifications & motion', 'bell'], ['tools', 'Agent tools', 'bot'], ['safety', 'Safety', 'shield'], ['devices', 'iPhone & CarPlay', 'activity']];
const setRow = (t, s, ctl) => `<div class="setrow"><div class="sr-t"><b>${t}</b><span>${s}</span></div>${ctl}</div>`;
const tog = (on, act, extra = '') => `<button class="tog ${on ? 'on' : ''}" data-act="${act}" ${extra}></button>`;
function settingsBody() {
  const S = J.S;
  if (ST.tab === 'models' && J.modelsTab) return J.modelsTab();
  if (ST.tab === 'profile') {
    const prof = J.profile || {};
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    const sbLabel = prof.secondBrainRoot ? `${esc(prof.secondBrainRoot)} · Second Brain on disk` : 'Not configured yet · complete onboarding or choose a folder';
    return `<div class="row" style="gap:16px;margin-bottom:16px"><span class="av on" style="width:64px;height:64px;font-size:22px;border-radius:18px">${esc(prof.initials || 'TA')}</span><div><b style="font-size:16px">${esc(prof.name || 'Tandem')}</b><div class="small muted">Mac · ${esc(tz)}</div></div></div>
    ${setRow('Second Brain folder', sbLabel, '<button class="btn sm" data-go="projects">Open Projects</button>')}${setRow('Language', 'UI language; agents answer in the language you write', '<div class="seg sm"><button class="on">Deutsch</button><button>English</button></div>')}${setRow('Main model', 'Sign-ins, API keys and local models are under Models & sign-ins', '<button class="btn sm" data-act="set-tab" data-v="models">Open</button>')}`;
  }
  if (ST.tab === 'appearance') return `<div class="lbl" style="margin-bottom:10px">Layout · only V1 and V2</div><div class="grid g2" style="margin-bottom:20px">${[['dark', 'V1 · Geist Dark', '#000', '#0A0A0A', '#111'], ['light', 'V2 · Geist Light', '#FAFAFA', '#FFFFFF', '#F4F4F5']].map(([k, l, a, b, c]) => `<button class="theme-card ${S.theme === k ? 'on' : ''}" data-act="set-theme" data-v="${k}"><div class="tp" style="background:${a}"><i style="width:14%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="width:26%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="flex:1;background:${c};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="width:20%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i></div><div class="tl">${l}${S.theme === k ? ic('check', 14, 2.4) : ''}</div></button>`).join('')}</div>
    <div class="lbl" style="margin-bottom:10px">Accent color</div><div class="sw" style="margin-bottom:20px">${[['blue', '#0070F3', 'Blue'], ['amber', '#F59E0B', 'Tandem Amber'], ['emerald', '#10B981', 'Emerald'], ['crimson', '#E11D48', 'Crimson'], ['violet', '#8B5CF6', 'Violet'], ['mono', '#A1A1AA', 'Mono']].map(([k, c, l]) => `<button class="${S.accent === k ? 'on' : ''}" data-act="set-accent" data-v="${k}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>
    ${setRow('Density', 'Compact fits more rows in Inbox and tables', `<div class="seg sm"><button class="${S.density !== 'compact' ? 'on' : ''}" data-act="set-density" data-v="comfortable">Comfortable</button><button class="${S.density === 'compact' ? 'on' : ''}" data-act="set-density" data-v="compact">Compact</button></div>`)}
    ${setRow('Sidebar', 'Click the orb logo at the top of the rail to toggle it', tog(!S.sideOff, 'toggle-side'))}${setRow('Right pane (Parallel Subagent)', 'Toggle with the panel button in the title bar', tog(!S.rightOff, 'toggle-right'))}`;
  if (ST.tab === 'sources') { const inboxApps = Object.keys(J.APPS).filter((id) => J.APPS[id].inbox); return `<div class="small sub" style="margin-bottom:12px">Choose which apps and accounts feed the unified Inbox. An app can have several accounts; each message is labelled with its account.</div>${inboxApps.map((id) => { const c = J.conn[id]; return `<div class="srcblk">${setRow(`<span class="row" style="gap:10px">${J.tile(id, 24)}${J.APPS[id].name}</span>`, c ? `${J.acctLbl(c)} · ${c.accts.filter((x) => x.on).length} in Inbox` : 'Not connected', c ? tog(S.sources.includes(id), 'src-tog', `data-a="${id}"`) : `<button class="btn sm" data-go="apps" data-connect="${id}">Connect</button>`)}${c ? `<div class="accts ${S.sources.includes(id) ? '' : 'off'}">${c.accts.map((x, i) => `<div class="acct"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b><span class="tiny muted sp">${esc(x.d)}</span><span class="tiny muted">In Inbox</span>${tog(x.on, 'acct-tog', `data-a="${id}" data-i="${i}"`)}<button class="ib sm" data-act="acct-rm" data-a="${id}" data-i="${i}" title="Remove account">${ic('x', 13)}</button></div>`).join('')}<button class="btn xs ghost" data-dlg="account" data-app="${id}">${ic('plus', 11)}Add ${J.APPS[id].name} account</button></div>` : ''}</div>`; }).join('')}`; }
  if (ST.tab === 'calendar') { const hrs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i); const sel = (k, list) => `<select class="inp" style="width:96px" data-in="cal-h" data-k="${k}">${list.map((h) => `<option value="${h}" ${S[k] === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
    return `<div class="lbl" style="margin-bottom:10px">Visible hours in Week view</div><div class="sw" style="margin-bottom:12px">${[['Work', 8, 19], ['Day', 7, 22], ['Early bird', 5, 21], ['Full day', 0, 24]].map(([l, a, b]) => `<button class="${S.calH0 === a && S.calH1 === b ? 'on' : ''}" data-act="cal-preset" data-a="${a}" data-b="${b}">${l}<span class="tiny muted">${String(a).padStart(2, '0')}–${String(b).padStart(2, '0')}</span></button>`).join('')}</div>
      ${setRow('Custom range', 'Events outside it stay in Agenda view', `<div class="row" style="gap:6px">${sel('calH0', hrs(0, 12))}<span class="muted">to</span>${sel('calH1', hrs(13, 24))}</div>`)}
      ${setRow('Working hours', 'Shaded outside; “Next free” and Tandem plan only inside them (Mon–Fri)', `<div class="row" style="gap:6px">${sel('workH0', hrs(5, 12))}<span class="muted">to</span>${sel('workH1', hrs(14, 23))}</div>`)}
      ${setRow('Default event length', 'Used by + Event and by Tandem when it proposes a slot', `<div class="seg sm">${[30, 45, 60, 90].map((m) => `<button class="${S.evLen === m ? 'on' : ''}" data-act="cal-len" data-v="${m}">${m} min</button>`).join('')}</div>`)}
      ${setRow('Calendars', 'Google Calendar · Work, Apple Calendar · iCloud, Tandem plan', '<button class="btn sm" data-go="apps">Manage in Connected Apps</button>')}`; }
  if (ST.tab === 'chat') {
    const sample = [{ day: 'Today' }, { who: 'me', t: '09:14', text: '@Verein-Assistent answer Markus' }, { who: 'jarvis', t: '09:14', text: 'Handed off. Draft ready in Inbox.', steps: ['Read satzung.md'] }, { who: 'verein', t: '09:15', text: 'Entwurf erstellt, wartet auf Freigabe.' }];
    return `<div class="lbl" style="margin-bottom:10px">Chat style</div><div class="grid g2" style="margin-bottom:20px">${[['slack', 'Slack', 'Avatars, names, flat rows'], ['grok', 'Grok', 'Centered column, your messages as pills'], ['bubbles', 'Bubbles', 'Messenger bubbles, left and right'], ['compact', 'Compact', 'Dense log, tiny avatars']].map(([k, l, d]) => `<button class="style-card ${S.chat === k ? 'on' : ''}" data-act="chat-style" data-v="${k}"><div class="chatprev"><div class="msgs" data-chat="${k}">${sample.map(J.msgHtml).join('')}</div></div><div class="row"><b style="font-size:12.5px" class="sp">${l}</b>${S.chat === k ? ic('check', 14, 2.4) : ''}</div><span class="tiny muted">${d}</span></button>`).join('')}</div>
      <div class="lbl" style="margin-bottom:10px">Tandem avatar</div><div class="sw">${[['orb', 'Animated orb'], ['mono', 'Monogram'], ['bot', 'Robot glyph'], ['ring', 'Gradient ring']].map(([k, l]) => { const av = J.avatar(J.agents[0], 22, k); return `<button class="${S.jarvisAv === k ? 'on' : ''}" data-act="set-av" data-v="${k}" style="height:40px">${av}${l}</button>`; }).join('')}</div>`;
  }
  if (ST.tab === 'orb') {
    const hk = normalizeHotkeys(S.hotkeys);
    const summary = `${formatHotkey(hk.talk)} talk · ${formatHotkey(hk.type)} type · ${formatHotkey(hk.area, { drag: true })} area · ${formatHotkey(hk.workspace)} workspace`;
    const hkSel = (slot, cur, opts) => `<select class="inp" style="width:150px" data-in="set-hk" data-v="${slot}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    return `<div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px"><div style="width:72px;height:72px">${J.orbSvg(72)}</div><div class="sp"><b>The orb lives in two places</b><div class="small sub" style="margin-top:4px;line-height:1.5">Window open: docked in the ask bar (click to talk). Window closed: it flies out and follows your cursor; click for Talk · Look · Draw · Open workspace, double-click to reopen.</div></div><button class="btn a" data-act="close-win">Try it: close window</button></div>
    <div class="lbl" style="margin-bottom:10px">Orb color</div><div class="sw" style="margin-bottom:16px">${['amber', 'blue', 'emerald', 'mono'].map((k) => `<button class="${S.orbTheme === k ? 'on' : ''}" data-act="set-orb" data-v="${k}" style="height:44px">${J.orbSvg(28, k)}${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    ${setRow('Follow the cursor', 'When the window is closed, the orb trails your mouse', tog(S.orbFollow, 'set-follow'))}${setRow('Show orb in the window', 'Docked in the ask bar; turn off to show a plain mic', tog(S.orbShow, 'set-orbshow'))}${setRow('Active hotkeys', esc(summary), `<span class="kbd" data-hk-summary>${esc(formatHotkey(hk.workspace))}</span>`)}
    <div class="lbl" style="margin:18px 0 6px">Shortcuts · applied live</div>
    ${setRow('Talk (push-to-talk)', 'Hold to speak, release to send', hkSel('talk', hk.talk.join(','), TALK_PRESETS))}
    ${setRow('Type (Ask Bar)', 'Open the desktop ask bar anywhere', hkSel('type', hk.type.join(','), TYPE_PRESETS))}
    ${setRow('Area select', 'Hold and drag to ask about a screen region', hkSel('area', hk.area.join(','), AREA_PRESETS))}
    ${setRow('Workspace window', 'Show or hide the Tandem workspace', hkSel('workspace', hk.workspace, WS_PRESETS))}`;
  }
  if (ST.tab === 'notifications') {
    const np = S.notifPrefs;
    return `<div class="lbl" style="margin-bottom:6px">Banners</div>${[['priority', 'Priority messages', 'Only threads that score Priority'], ['renewal', 'Renewals & due dates', '7 days before a subscription renews'], ['guardrail', 'Recovery guardrails', 'When a guardrail proposes a change'], ['subagent', 'Parallel Subagent finished', 'Background work done'], ['suggestion', 'Automation suggestions', 'New pattern found overnight'], ['quiet', 'Quiet hours 22:00–07:00', 'Everything waits in the notification center']].map(([k, t, s]) => setRow(t, s, tog(np[k] !== false, 'set-notif', `data-k="${k}"`))).join('')}
      <div class="lbl" style="margin:20px 0 6px">Motion map · press play to preview</div>
      ${[['Toast banner', 'Slides in from the right, auto-hides after 5 s', 'demo-toast'], ['Approve & File', 'A label flies from the row to its destination in the sidebar', 'demo-fly'], ['Approve & Send', 'Draft lifts, turns into a “Sent” line', 'demo-send'], ['Event shift', 'Event slides to its new slot after approval', 'demo-shift'], ['Orb pulse', 'The orb pulses when Tandem wants attention', 'demo-pulse'], ['Parallel Subagent lane', 'Progress bar fills, turns green, toast on finish', 'run-sub'], ['Window close / open', 'Window scales down, orb detaches and follows the cursor', 'close-win']].map(([n, d, a]) => `<div class="anim-row"><button class="btn xs" data-act="${a}">${ic('play', 10)}Play</button><b style="width:170px">${n}</b><span class="sub sp">${d}</span></div>`).join('')}`;
  }
  if (ST.tab === 'tools') { const groups = {}; Object.entries(J.DLG).filter(([k]) => !k.startsWith('__')).forEach(([k, d]) => { (groups[d.page] = groups[d.page] || []).push([k, d]); }); return `<div class="small sub" style="margin-bottom:12px;line-height:1.5">Every manual dialog in the app has the same fields as a tool the agent can call. Build the dialog once, get the voice/agent tool for free. ${Object.keys(J.DLG).filter((k) => !k.startsWith('__')).length} tools so far.</div>${Object.entries(groups).map(([p, arr]) => `<div class="lbl" style="margin:14px 0 4px">${esc(J.pages[p] ? (typeof J.pages[p].title === 'function' ? 'Agent Chat' : J.pages[p].title) : p)}</div><table class="tbl">${arr.map(([k, d]) => `<tr><td style="width:200px"><b>${esc(typeof d.title === 'function' ? d.title({}) : d.title)}</b></td><td><code class="mono" style="font-size:10.5px;color:var(--accent)">${esc(d.tool)}</code></td><td class="num"><button class="btn xs" data-dlg="${k}">Open</button></td></tr>`).join('')}</table>`).join('')}`; }
  if (ST.tab === 'safety') return `${setRow('Approval before anything leaves the Mac', 'Sends, invites, payments, deletes. Cannot be turned off.', '<span class="pill g">always on</span>')}${setRow('Allow actions by default', 'New apps start read-only', tog(false, 'tog-only'))}${setRow('sources/ folders are read-only', 'Evidence can be cited, never changed', '<span class="pill g">always on</span>')}${setRow('Sandbox every agent', 'Strands Box: default-deny network, scoped folders, credential injection', '<span class="pill g">always on</span>')}${setRow('Hands-off apps', 'Tandem never reads or clicks in these', '<div class="chips"><span class="chip">Passwords</span><span class="chip">Banking</span><span class="chip">+ Add</span></div>')}${setRow('Redact secrets from memory', 'Passwords and card numbers are removed before facts are saved', '<span class="pill g">on</span>')}`;
  return `<div class="grid g2"><div class="card"><div class="row">${ic('activity', 16)}<b class="sp">iPhone 16 Pro</b><span class="pill g">paired</span></div><div class="small sub" style="margin-top:6px;line-height:1.55">Private companion app over Tailscale. Same agent, memory and calendar. Live Activity + Action Button start Live voice.</div></div><div class="card"><div class="row">${ic('chat', 16)}<b class="sp">CarPlay</b><span class="pill">phase 1</span></div><div class="small sub" style="margin-top:6px;line-height:1.55">“Call Tandem” uses the CarPlay call screen; car mic and speakers go to Gemini Live. Inbox and Today templates come with the CarPlay entitlement.</div></div></div>`;
}
J.page('settings', {
  title: 'Settings', icon: 'gear', sub: () => TABS.find((t) => t[0] === ST.tab)[1],
  onGo: (o) => { if (o.tab) ST.tab = o.tab; },
  render() { J.setCtx({ activeView: 'settings', tab: ST.tab, selection: null }); return `<div style="display:flex;gap:28px;max-width:1040px"><nav class="setnav">${TABS.map(([k, l, i]) => `<button class="${ST.tab === k ? 'on' : ''}" data-act="set-tab" data-v="${k}">${ic(i, 15)}${l}</button>`).join('')}</nav><div class="sp" style="min-width:0">${settingsBody()}</div></div>`; },
  prd: {
    goal: 'All personal configuration in one place, reached only through the gear at the bottom of the sidebar.',
    functions: ['Profile, Second Brain folder, language, main model', 'Appearance: V1 Dark / V2 Light + 6 accent colors + density (theme is never in a page header)', 'Inbox sources: add/remove apps and several accounts per app (e.g. Outlook · Uni + Work)', 'Calendar: visible hours (presets or custom), working hours, default event length', 'Chat & avatar: 4 chat styles with live previews, 4 Tandem avatars', 'Floating orb: color, follow cursor, dock in ask bar, hotkeys', 'Notifications & motion: banner types, quiet hours, motion map with previews', 'Agent tools: every dialog → tool signature', 'Safety and iPhone/CarPlay pairing'],
    data: ['Preferences in ~/Tandem/Data/settings.json (prototype: localStorage)'],
    notify: ['Changes apply instantly, no save button'],
    decisions: ['Only V1 + V2 layouts, plus color customization', 'Only the gear opens Settings; the profile picture opens status + devices', 'Chat style is chosen only here, not in the chat header'],
  },
});
J.act['set-tab'] = (el) => { ST.tab = el.dataset.v; J.refresh(); };
J.act['cal-preset'] = (el) => J.set({ calH0: +el.dataset.a, calH1: +el.dataset.b }).then(J.refresh);
J.act['cal-len'] = (el) => J.set({ evLen: +el.dataset.v }).then(J.refresh);
J.inp['cal-h'] = (el) => J.set({ [el.dataset.k]: +el.value }).then(J.refresh);
J.inp['set-hk'] = async (el) => {
  const slot = el.dataset.v;
  const hk = normalizeHotkeys(J.S.hotkeys);
  if (slot === 'workspace') hk.workspace = el.value;
  else hk[slot] = el.value.split(',').map((x) => x.trim()).filter(Boolean);
  await J.set({ hotkeys: hk });
  if (globalThis.__TAURI__?.core?.invoke) {
    const invoke = globalThis.__TAURI__.core.invoke;
    if (slot === 'workspace') await invoke('set_workspace_hotkey', { accel: hk.workspace }).catch((e) => J.toast({ kind: 'warn', title: 'Shortcut could not be bound', body: String(e) }));
    else await invoke('sidecar_send', { msg: { type: 'set_keys', talk: hk.talk, write: hk.type, highlight: hk.area } }).catch(() => {});
  }
  J.refresh();
};
const setP = async (k, v) => { await J.set({ [k]: v }); J.drawOrb(); J.render(); };
J.act['set-theme'] = (el) => setP('theme', el.dataset.v);
J.act['set-accent'] = (el) => setP('accent', el.dataset.v);
J.act['set-density'] = (el) => setP('density', el.dataset.v);
J.act['set-orb'] = (el) => setP('orbTheme', el.dataset.v);
J.act['set-av'] = (el) => setP('jarvisAv', el.dataset.v);
J.act['set-follow'] = () => setP('orbFollow', !J.S.orbFollow);
J.act['set-orbshow'] = () => setP('orbShow', !J.S.orbShow);
J.act['set-notif'] = (el) => { const np = J.S.notifPrefs, k = el.dataset.k; J.set({ notifPrefs: { ...np, [k]: np[k] === false } }).then(J.refresh); };
J.act['demo-toast'] = () => J.notify({ kind: 'priority', title: 'Priority · Verein', body: 'Example banner.', go: 'inbox' });
J.act['demo-fly'] = (el) => J.fly(el, '.si[data-nav="projects"]', 'Rechnung → Admin & Finanzen');
J.act['demo-send'] = () => J.go('inbox', { thread: 't1' });
J.act['demo-shift'] = () => { J.go('calendar', { open: 'e6' }); setTimeout(() => J.calShift(J.cal.events.find((x) => x.id === 'e6'), '30'), 500); };
J.act['demo-pulse'] = () => J.orbPulse();
