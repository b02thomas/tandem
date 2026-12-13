// Inbox: threads scored by code (entity `thread`), triage rules (entity `triage_rule`), thresholds in settings.
import { J } from '../core.js';
import { apply, read, setting } from '../brain.js';

const { ic, esc, $ } = J;

Object.defineProperty(J, 'inbox', { get: () => ({ threads: read('thread'), rules: read('triage_rule'), th: setting('triage') }) });
const edits = {}; // draft text you are typing, per thread; stored when you send
J.bucket = (s) => s >= J.inbox.th.priority ? 'priority' : s >= J.inbox.th.reply ? 'reply' : s >= J.inbox.th.fyi ? 'fyi' : 'noise';
const BUCKETS = [['priority', 'Priority'], ['reply', 'Needs reply'], ['fyi', 'FYI'], ['noise', 'Noise'], ['all', 'All']];
const ROUTE = { verein: 'Projects · Verein', studium: 'Projects · Studium', steve: 'Projects · Steve', finance: 'Finance & Admin' };
J.inboxSrc = 'all';
const IB = { tab: 'priority', sel: 't1' };

/* =================== INBOX =================== */
const visible = () => J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && (J.inboxSrc === 'all' || t.src === J.inboxSrc));
J.page('inbox', {
  title: 'Inbox', icon: 'inbox', flush: true,
  sub: () => `Unified · ${J.S.sources.length} sources · scored by code before any AI`,
  badge: () => null,
  onGo: (o) => { if (o.src) J.inboxSrc = o.src; if (o.thread) { const t = J.inbox.threads.find((x) => x.id === o.thread); if (t) { IB.sel = t.id; IB.tab = J.bucket(t.score); J.inboxSrc = 'all'; } } },
  actions: () => `<button class="btn sm" data-dlg="rules">${ic('filter', 13)}Triage rules</button><button class="btn sm p" ${globalThis.__TAURI__ ? 'disabled title="Inbox is read only"' : ''} data-dlg="compose">${ic('pencil', 13)}Compose</button>`,
  askPh: 'Ask about the inbox… e.g. “summarize unread” or “why is this priority?”',
  render() {
    const all = visible(); const list = all.filter((t) => IB.tab === 'all' || J.bucket(t.score) === IB.tab).sort((a, b) => b.score - a.score);
    if (!list.find((t) => t.id === IB.sel) && list[0]) IB.sel = list[0].id;
    const t = J.inbox.threads.find((x) => x.id === IB.sel);
    J.setCtx({ activeView: 'inbox', selection: t ? { type: 'thread', id: t.id, label: t.subj, score: t.score, route: t.route } : null });
    return `<div class="ilist"><div class="ilist-h"><div class="seg sm" style="width:100%">${BUCKETS.map(([k, l]) => { const n = k === 'all' ? all.length : all.filter((x) => J.bucket(x.score) === k).length; return `<button class="${IB.tab === k ? 'on' : ''}" data-act="ib-tab" data-v="${k}" style="flex:1;justify-content:center">${l}<span class="tiny muted">${n}</span></button>`; }).join('')}</div>
      <div class="chips"><button class="chip ${J.inboxSrc === 'all' ? 'on' : ''}" data-act="ib-src" data-v="all">All</button>${J.S.sources.map((s) => `<button class="chip ${J.inboxSrc === s ? 'on' : ''}" data-act="ib-src" data-v="${s}">${J.tile(s, 14)}${J.APPS[s].name}</button>`).join('')}</div></div>
      <div class="ilist-b" data-keep="il">${list.map((x) => `<button class="th ${x.id === IB.sel ? 'on' : ''} ${x.unread ? 'unread' : ''}" data-act="ib-sel" data-t="${esc(x.id)}">${J.tile(x.src, 26)}<div style="min-width:0;flex:1"><div class="t1"><b>${esc(x.from)}</b><span class="tiny muted">${esc(x.time)}</span></div><div class="t2">${esc(x.subj)}</div><div class="t3">${esc(x.snip)}</div><div class="row" style="margin-top:6px;gap:5px"><span class="score ${x.score >= 70 ? 'hi' : x.score < 0 ? 'lo' : ''}">${x.score}</span>${x.route ? `<span class="pill">${esc(ROUTE[x.route])}</span>` : ''}${x.draft && !x.sent ? '<span class="pill a">Draft</span>' : ''}${x.sent ? '<span class="pill g">Sent</span>' : ''}</div></div></button>`).join('') || '<div class="empty">Nothing here. Noise is never deleted, only filtered.</div>'}</div></div>
      <div class="idetail" data-keep="id">${t ? detail(t) : '<div class="empty">Select a thread</div>'}</div>`;
  },
  context: () => {
    const t = J.inbox.threads.find((x) => x.id === IB.sel); if (!t) return '';
    return `<div class="card"><div class="lbl" style="margin-bottom:8px">Why this score · deterministic</div><div class="sbreak">${t.why.map(([l, w]) => `<div><span class="sub">${esc(l)}</span><span class="${w >= 0 ? 'pos' : 'neg'}">${w >= 0 ? '+' : ''}${w}</span></div>`).join('')}<div class="hr" style="margin:4px 0"></div><div><b>Total</b><b class="mono">${t.score} → ${BUCKETS.find((b) => b[0] === J.bucket(t.score))[1]}</b></div></div></div>`;
  },
  ask: (q) => { const n = visible().filter((t) => t.unread).length; return { html: `${n} unread. Two need you: <b>Markus (Verein)</b> has a draft ready, <b>Prof. Schmid</b> moved the IoT exam; I proposed the calendar change. The rest is FYI or noise.`, steps: ['Read Inbox · unread', 'Used triage scores'] }; },
  prd: {
    goal: 'One inbox for every connected messaging app. Code scores each thread before any AI runs, routes it to the right category or project folder, and drafts replies from that folder’s context. Nothing is sent or deleted without your approval.',
    functions: ['Sources are added/removed in Settings → Inbox sources (Gmail, Outlook, Slack, WhatsApp, GitHub, Telegram, Linear…)', 'Deterministic triage: keyword/sender/header rules + BM25 match against project folders + optional local Bayes from your clicks', 'Buckets by score thresholds: Priority ≥70 · Needs reply ≥40 · FYI ≥0 · Noise <0', 'Cross-routing: invoices → Finance & Admin, meeting requests → Calendar proposal', 'Folder-grounded draft (e.g. Verein/_context/), editable, with cited files and the skill used', 'Approve & Send is the only send path; edits become style notes for the drafting agent'],
    data: ['Threads cached locally (SQLite or JSON), bodies never leave the Mac except to the chosen model', 'Rules in ~/Tandem/Data/triage-rules.json; per-project keywords live in the project’s AGENTS.md'],
    notify: ['Banner only for Priority', 'Approve & Send → card lifts, “Sent” state, toast', 'Edited draft → “Style note saved” toast'],
    context: ['selection: thread id, subject, score, route'],
    decisions: ['Q3 → B + code-first triage', 'Tandem only sends after your approval; drafts are editable'],
    open: ['Do we learn priority from clicks (Bayes) in v1 or v2?'],
  },
});
function detail(t) {
  const b = J.bucket(t.score);
  return `<div><div class="row" style="gap:10px;margin-bottom:6px">${J.tile(t.src, 28)}<div class="sp"><b style="font-size:13px">${esc(t.from)}</b><div class="tiny muted">${J.APPS[t.src].name}${t.acct ? ' · ' + esc(t.acct) : ''} · ${esc(t.time)}</div></div><span class="pill ${b === 'priority' ? 'a' : b === 'noise' ? '' : 'y'}">${BUCKETS.find((x) => x[0] === b)[1]}</span><span class="score ${t.score >= 70 ? 'hi' : ''}">score ${t.score}</span></div>
    <h2 style="font-size:19px;letter-spacing:-.02em;margin:10px 0 2px">${esc(t.subj)}</h2>
    ${t.route ? `<div class="row small sub" style="margin-top:6px">${ic('hop', 13)}Routed to <button class="chip" data-act="ib-route" data-r="${t.route}">${esc(ROUTE[t.route])}</button></div>` : ''}</div>
    <div class="card flat"><div class="mailbody">${esc(t.body)}</div>${t.attach ? `<div class="row" style="margin-top:12px"><span class="chip">${ic('doc', 12)}${esc(t.attach)}</span></div>` : ''}</div>
    ${t.cal ? `<div class="card" style="box-shadow:0 0 0 1px var(--accent)"><div class="card-h"><h3>${ic('calendar', 14)}Calendar proposal</h3><span class="pill a">needs approval</span></div><div class="small" style="margin-bottom:10px">${esc(t.cal)}</div><div class="row"><button class="btn sm a" data-act="ib-cal" data-t="${t.id}">Approve change</button><button class="btn sm" data-go="calendar">Open Calendar</button></div></div>` : ''}
    ${t.fin ? `<div class="card"><div class="card-h"><h3>${ic('receipt', 14)}Finance & Admin</h3><span class="pill y">Needs review</span></div><div class="small" style="margin-bottom:10px">${esc(t.fin)}</div><button class="btn sm" data-go="finance">Review in Finance ${ic('arrow', 11)}</button></div>` : ''}
    ${t.draft && !globalThis.__TAURI__ ? (t.sent ? `<div class="card"><div class="row grn">${ic('check', 15, 2.4)}<b>Sent via ${J.APPS[t.src].name} at ${t.sent}</b></div>${t.styleNote ? `<div class="small sub" style="margin-top:6px">${ic('brain', 12)} Style note saved for the drafting agent: “${esc(t.styleNote)}”</div>` : ''}</div>`
      : `<div class="card draft" id="draft"><div class="card-h"><h3>${ic('sparkles', 14)}Draft reply</h3><span class="tiny muted">${t.skill ? `skill: ${esc(t.skill)}` : 'Tandem'}</span></div>
      <textarea data-in="draft" data-t="${t.id}">${esc(edits[t.id] ?? t.edit ?? t.draft)}</textarea>
      ${t.cites ? `<div class="chips" style="margin-top:8px"><span class="tiny muted">Grounded in</span>${t.cites.map((c) => `<button class="chip mono" style="font-size:10.5px" data-go="projects" data-p="${t.route}" data-file="${c.split('/').slice(1).join('/')}">${ic('doc', 11)}${esc(c)}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn a" data-act="ib-send" data-t="${t.id}">${ic('send', 13)}Approve & Send</button><button class="btn" data-act="ib-regen">${ic('refresh', 13)}Regenerate</button><span class="sp"></span><button class="btn ghost danger" data-act="ib-discard" data-t="${t.id}">Discard</button></div>
      <div class="tiny muted" style="margin-top:8px">${ic('shield', 11)} Tandem never sends on its own. Your edits teach the drafting agent your style.</div></div>`) : ''}`;
}
J.act['ib-tab'] = (el) => { IB.tab = el.dataset.v; J.renderStage(true); J.refresh(); };
J.act['ib-src'] = (el) => { J.inboxSrc = el.dataset.v; J.refresh(); };
J.act['ib-sel'] = async (el) => { IB.sel = el.dataset.t; const t = J.inbox.threads.find((x) => x.id === IB.sel); if (t?.unread) await apply({ entity: 'thread', op: 'update', id: t.id, data: { unread: false } }); J.refresh(); };
J.act['ib-route'] = (el) => { const r = el.dataset.r; if (r === 'finance') J.go('finance'); else J.go('projects', { p: r }); };
J.inp['draft'] = (el) => { edits[el.dataset.t] = el.value; };
// Approve & Send. The motion layer animates the card and then calls J.inboxSend as well.
J.inboxSend = async (id) => {
  const t = J.inbox.threads.find((x) => x.id === id), edit = edits[id] ?? t.edit;
  const styleNote = edit && edit !== t.draft ? (edit.length < t.draft.length ? 'You prefer shorter replies here' : 'You add more detail for this sender') : t.styleNote;
  await apply({ entity: 'thread', op: 'update', id, data: { sent: new Date().toTimeString().slice(0, 5), edit, styleNote } });
  delete edits[id];
  J.refresh();
  J.toast({ kind: 'ok', title: 'Sent', body: `Reply to ${t.from} sent via ${J.APPS[t.src].name}.` });
  if (styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: styleNote + '. Used in future drafts.' }), 700);
};
J.act['ib-send'] = (el) => {
  const id = el.dataset.t;
  $('#draft').classList.add('sent');
  J.fly(el, `.th[data-t="${id}"]`, 'Sent ✓');
  setTimeout(() => J.inboxSend(id), 600);
};
J.act['ib-regen'] = () => J.toast({ kind: 'ok', title: 'Regenerating', body: 'New draft from the same folder context.' });
J.act['ib-discard'] = async (el) => { await apply({ entity: 'thread', op: 'update', id: el.dataset.t, data: { draft: null } }); J.refresh(); J.toast({ kind: 'ok', title: 'Draft discarded' }); };
J.act['ib-cal'] = (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t);
  J.confirm({ title: 'Approve calendar change?', body: esc(t.cal) + '. Attendees get an update from your account.', tool: 'update_event(id, start, notify_attendees=true)', async ok() { await apply({ entity: 'thread', op: 'update', id: t.id, data: { cal: null } }); if (t.id === 't3') await apply({ entity: 'event', op: 'update', id: 'e3', data: { start: 10.5 } }); J.refresh(); J.toast({ kind: 'ok', title: 'Calendar updated', body: 'Change saved and attendees notified.', go: 'calendar' }); } });
};
J.dlg('compose', {
  page: 'inbox', title: 'Compose', sub: 'Write yourself or let Tandem draft from a project folder. Sending always needs your approval.',
  tool: 'draft_message(channel, to, subject, body, project?)', ok_label: 'Save draft', gate: 'Drafts only. Sending is a separate, approved step.',
  fields: () => [
    { type: 'row', items: [{ k: 'via', label: 'Send via', type: 'select', opts: J.S.sources.map((s) => [s, J.APPS[s].name]) }, { k: 'project', label: 'Ground in folder', type: 'select', opts: ['None', 'Verein', 'Studium', 'Steve', 'Finanzexperten-CRM'] }] },
    { k: 'to', label: 'To', ph: 'name, email or channel' }, { k: 'subj', label: 'Subject', ph: '' },
    { k: 'body', label: 'Message', type: 'textarea', ph: 'Write, or leave empty and let Tandem draft' },
  ],
  ok(v) { J.toast({ kind: 'ok', title: 'Draft saved', body: `Waiting for your approval · ${J.APPS[v.via].name}` }); },
});
J.dlg('rules', {
  page: 'inbox', title: 'Triage rules', wide: true, sub: 'Code scores every message before any AI runs: your rules, then a local BM25 match against project folders, then optional learning from your clicks.',
  tool: 'add_triage_rule(keyword, where, weight, route)', ok_label: 'Save rules',
  fields: () => [
    { type: 'html', html: () => `<table class="tbl"><tr><th>Keyword / signal</th><th>Where</th><th class="num">Weight</th><th>Route to</th><th></th></tr>${J.inbox.rules.map((r, i) => `<tr><td><b>${esc(r.kw)}</b></td><td class="sub">${esc(r.where)}</td><td class="num mono" style="color:${r.w >= 0 ? 'var(--green)' : 'var(--red)'}">${r.w > 0 ? '+' : ''}${r.w}</td><td>${esc(r.route)}</td><td><button class="ib sm" data-act="rule-del" data-i="${i}">${ic('trash', 13)}</button></td></tr>`).join('')}</table>` },
    { type: 'row', items: [{ k: 'kw', label: 'New keyword', ph: 'e.g. Mahnung' }, { k: 'where', label: 'Where', type: 'select', opts: ['subject or body', 'subject', 'sender', 'header'] }, { k: 'w', label: 'Weight', type: 'select', opts: [['40', '+40 priority'], ['20', '+20 relevant'], ['-40', '−40 noise']] }, { k: 'route', label: 'Route', type: 'select', opts: ['—', 'Verein', 'Studium', 'Steve', 'Finance & Admin', 'Calendar'] }] },
    { type: 'html', html: '<button class="btn sm" data-act="rule-add">' + J.ic('plus', 12) + 'Add rule</button>' },
    { type: 'html', html: () => `<div class="grid g3">${[['Rules (code)', 'Keyword, sender and header rules', true], ['Folder match (BM25)', 'Local search over each project’s _context/', true], ['Learn from clicks', 'Naive Bayes on what you open and archive', false]].map(([a, b, on]) => `<div class="card" style="padding:11px"><div class="row"><b style="font-size:12px" class="sp">${a}</b><span class="tog ${on ? 'on' : ''}" data-act="tog-only"></span></div><div class="tiny muted" style="margin-top:4px">${b}</div></div>`).join('')}</div>` },
    { type: 'html', html: () => `<div class="small sub">Thresholds: Priority ≥ <b>${J.inbox.th.priority}</b> · Needs reply ≥ <b>${J.inbox.th.reply}</b> · FYI ≥ <b>${J.inbox.th.fyi}</b> · below is Noise (filtered, never deleted)</div>` },
  ],
  ok() { J.toast({ kind: 'ok', title: 'Rules saved', body: `${J.inbox.threads.length} threads re-scored locally in 3 ms.` }); },
});
J.act['rule-del'] = async (el) => { await apply({ entity: 'triage_rule', op: 'delete', id: J.inbox.rules[+el.dataset.i].id }); J.dialog('rules', { _nofocus: 1 }); };
J.act['rule-add'] = async () => { const v = J.dlgVals(); if (!v.kw) return; await apply({ entity: 'triage_rule', op: 'insert', data: { kw: v.kw, where: v.where, w: +v.w, route: v.route } }); J.dialog('rules', { _nofocus: 1 }); };
