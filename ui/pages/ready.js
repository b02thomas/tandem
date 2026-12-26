// Prepared for you: action cards (entity `card`, CONTRACTS §9) decided through cards.* commands.
import { J } from '../core.js';
import { on, read, refresh, request } from '../brain.js';
import { REASONS as CALENDAR_REASONS, actionName, cardBody, editedArgs } from './calendar-data.js';
/* Prepared for you · action cards: Tandem prepares, you send / edit / dismiss, 5 s undo before anything leaves the Mac */
const { ic, esc, $ } = J;
const th = (id) => J.inbox.threads.find((t) => t.id === id);
const UNDO_MS = 5000;
const edits = {}; // draft edits and ask-bar rewrites until the brain has saved them: {card id: {edited, updated}}
const own = (c) => (typeof c.fields?.original === 'string' ? { edited: c.draft, draft: c.fields.original } : {});
Object.defineProperty(J, 'cards', { get: () => read('card').map((c) => ({ ...c, ...own(c), ...edits[c.id] })) });
const card = (id) => J.cards.find((x) => x.id === id);
const unsaved = {}, saving = new Set();
// Saved from the first key on, so that no newer draft takes the card meanwhile. Then the brain has the only copy.
async function save(id) {
  if (saving.has(id)) return;
  saving.add(id);
  try {
    while (id in unsaved) {
      const text = unsaved[id];
      delete unsaved[id];
      await request('cards.typed', { id, text });
      await refresh('card');
      if (edits[id]?.edited === text) delete edits[id].edited;
      await new Promise((next) => setTimeout(next, 300));
    }
  } catch { /* it stays on the page, and sending passes it on */ } finally { saving.delete(id); }
}
const edit = (id, data) => {
  edits[id] = { ...edits[id], ...data };
  if (typeof data.edited === 'string') { unsaved[id] = data.edited; save(id); }
};
const decided = async (call) => { const result = await call; await refresh('card'); return result; }; // re-read after a cards.* command
const appName = (id) => J.APPS[id]?.name || id || 'Tandem';
const orig = (c) => { const t = c.thread && th(c.thread); return t ? { from: t.from, meta: `${appName(t.src)}${t.acct ? ' · ' + t.acct : ''}${t.time ? ' · ' + J.fmtMailTime(t.time, { full: true }) : ''}`, text: J.mailText(t.body) } : null; };
const actionError = (title, e) => J.toast({ kind: 'warn', title, body: e?.message || 'The brain did not confirm this action. Try again.' });
// Use the local calendar at picker time, including after the window stays open overnight.
const weekday = (date) => date.toLocaleDateString('en-US', { weekday: 'short' });
const backLbl = (s) => {
  if (!s) return '';
  const date = new Date(s);
  return (date.toDateString() === new Date().toDateString() ? '' : weekday(date) + ' ') + s.slice(11, 16);
};

/* ---------- data: every card is a parked agent run (prepare_action) ---------- */

const R = { i: 0, filter: 'all', open: {}, edit: null, bar: null };
const live = () => J.cards.filter((c) => c.status === 'open' && (R.filter === 'all' || c.src === R.filter));
const cur = () => { const l = live(); if (R.i >= l.length) R.i = Math.max(0, l.length - 1); return l[R.i]; };

/* ---------- card parts ---------- */
const kindLbl = { email: 'Email', reply: 'Reply', post: 'Post', 'shift+reply': 'Calendar + reply', file: 'Filing', shift: 'Calendar change', calendar_change: J.t('Kalender', 'Calendar'), automation: 'New automation', folder_migration: 'Folders', wearable_reconnect: 'Reconnect',
  workout_plan: 'Week plan', plan_adjust: 'Lighter session', subscription_add: 'Subscription', scope_grant: 'Agent access', spawn_agent: 'Neuer Agent', harness_install: 'Install CLI' };
// §22: each card kind with its own body; a kind without one shows its fields as before.
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const blk = (icon, title, sub, body) => `<div class="ac-blk"><div class="ac-bh">${ic(icon, 14)}<b>${esc(title)}</b><span class="tiny muted">${esc(sub)}</span></div>${body}</div>`;
const fieldList = (pairs) => `<div class="ac-fields">${pairs.map(([k, v]) => `<span class="muted">${esc(k)}</span><b>${esc(v)}</b>`).join('')}</div>`;
const BLOCKS = {
  // The week as a day strip; each session's weekday can be changed (onto a used day the two swap).
  workout_plan: (c) => { const days = c.fields.days || []; return blk('dumbbell', `${days.length} sessions`, c.fields.personalised === false ? 'Template, not personalised' : 'Planned by the fitness coach', `<div class="col" style="gap:6px;margin-top:6px" data-plan="${esc(c.id)}">${days.map((d, i) => `<div class="row" style="gap:8px"><select data-in="ac-plan-day" data-c="${esc(c.id)}" data-i="${i}" aria-label="Day for ${esc(d.title)}">${WD.map((w, k) => `<option value="${k}"${k === d.day ? ' selected' : ''}>${w}</option>`).join('')}</select><b class="sp" style="font-size:13px">${esc(d.title)}</b><span class="tiny muted">${esc(d.sport)} · ${esc(d.dur)} min</span></div>`).join('')}</div>`); },
  shift: (c) => (c.fields?.events ? blk('calendar', `${c.fields.events.length} calendar blocks`, 'added when you send', `<div class="ac-fields">${c.fields.events.map((e) => `<span class="muted">${esc(WD[e.day] || e.date)}</span><b>${esc(e.title)} · ${esc(e.dur)} min</b>`).join('')}</div>`) : ''),
  plan_adjust: (c) => blk('heart', 'Today', c.fields.reason || '', fieldList([['Planned', c.fields.from || '–'], ['Lighter', c.fields.to || '–']])),
  subscription_add: (c) => blk('receipt', c.fields.name || 'Subscription', 'detected in a receipt or mail', fieldList([['Price', c.fields.price ?? '–'], ['Cycle', c.fields.cycle || '–'], ['Next renewal', c.fields.next || '–']])),
  scope_grant: (c) => blk('shield', 'Read access', 'for this agent only', fieldList([['File', shortPath(c.fields.path)], ['Access', c.fields.access || 'read']])),
  calendar_change: (c) => `<div class="ac-blk"><div class="ac-bh">${ic('calendar', 14)}<b>${actionName(c)}</b></div>${cardBody(c)}</div>`,
  spawn_agent: (c) => {
    const f = c.fields || {};
    const os = /win/i.test(navigator?.platform || '') ? 'Windows' : /linux/i.test(navigator?.platform || '') ? 'Linux' : 'Mac';
    const curMode = f._mode || (f.worktree ? 'coding' : (f.terminal && f.network ? 'host_cli' : (f.network ? 'workspace' : 'strict')));
    const modes = [
      ['strict', 'Strikt', 'Offline'],
      ['workspace', 'Workspace', 'Proxy-Web'],
      ['host_cli', `${os} & CLI`, 'Terminal + Web'],
      ['coding', 'Coding', 'Worktree + CLI'],
    ];
    const pills = [
      f.project || f.folder ? `<span class="chip">${ic('folder', 11)}${esc(f.project || shortPath(f.folder))}</span>` : '',
      f.terminal ? `<span class="pill a">${ic('terminal', 10)}Terminal</span>` : '<span class="pill">Kein Terminal</span>',
      f.network ? `<span class="pill y">${ic('globe', 10)}Netzwerk</span>` : '<span class="pill">Offline</span>',
      f.worktree ? `<span class="pill g">${ic('git', 10)}Worktree</span>` : '',
    ].filter(Boolean).join('');
    return blk('shield', `${f.name || 'Neuer Agent'} · Modus & Rechte`, '1-Klick anpassen vor dem Start', `
      <div class="ac-spawn-modes">${modes.map(([id, title, sub]) => `<button type="button" class="ac-spawn-mode ${curMode === id ? 'on' : ''}" data-act="ac-spawn-mode" data-c="${esc(c.id)}" data-m="${id}"><b>${esc(title)}</b><span>${esc(sub)}</span></button>`).join('')}</div>
      <div class="ac-spawn-pills">${pills}</div>
    `);
  },
  harness_install: (c) => blk('download', c.fields.harness || 'CLI', 'runs the install command after you send', `<div class="ac-body mono" style="font-size:11.5px">${esc(c.fields.install || '')}</div>`),
};
// A reply to a mail always has a text field, also while there is no draft yet.
const isReply = (c) => c.tool === 'mail_reply' && (c.kind === 'email' || c.kind === 'reply');
const hasText = (c) => !!c.draft || isReply(c) || R.edit === c.id; // the last one: the brain asked for text on another card
const replyText = (c) => c.edited ?? c.draft ?? '';
const draftNote = (c) => ({
  writing: J.t('Tandem schreibt gerade einen Entwurf. Du kannst auch selbst schreiben.', 'Tandem is writing a draft. You can also write it yourself.'),
  no_model: J.t('Kein Entwurf: In den Einstellungen ist kein Chat-Modell ausgewählt.', 'No draft: no chat model is selected in Settings.'),
  no_answer: J.t('Der Entwurf hat nicht geklappt. Das Chat-Modell hat keinen Text geliefert.', 'The draft did not work. The chat model returned no text.'),
  stopped: J.t('Der Entwurf wurde nicht fertig, weil Tandem beendet wurde.', 'The draft was not finished because Tandem was closed.'),
}[c.fields?.draft_state] || '');
function draftBlock(c) {
  if (!hasText(c)) return '';
  const body = replyText(c), note = c.edited ? '' : draftNote(c);
  const edited = c.edited != null && c.edited !== (c.draft ?? ''), updated = c.updated;
  const isPost = c.kind === 'post';
  const charLimit = isPost ? (c.src === 'x' ? 280 : c.src === 'linkedin' ? 3000 : 0) : 0;
  const overLimit = charLimit > 0 && body.length > charLimit;
  const headerIcon = isPost ? 'send' : 'reply';
  const headerTitle = isPost ? `Post to ${appName(c.src)}` : `Reply to ${esc(c.to)}`;
  const countPill = charLimit > 0 ? `<span class="pill ${overLimit ? 'r' : ''}" style="font-family:var(--mono)">${body.length}/${charLimit}</span>` : '';
  return `<div class="ac-blk ac-draft ${R.edit === c.id ? 'editing' : ''}">
    <div class="ac-bh">${ic(headerIcon, 14)}<b>${headerTitle}</b><span class="tiny muted">${appName(c.src)}${c.acct ? ' · ' + c.acct : ''}</span><span class="sp"></span>${countPill}${updated ? '<span class="ac-tag up">Updated</span>' : edited ? '<span class="ac-tag ed">Edited</span>' : body.trim() ? '<span class="ac-tag">Draft</span>' : ''}</div>
    ${c.to ? `<div class="ac-to"><span class="muted">To</span>${esc(c.to)}</div>` : ''}
    ${note ? `<p class="ac-note" role="status">${esc(note)}</p>` : ''}
    ${R.edit === c.id ? `<textarea class="ac-ta" data-in="ac-edit" data-c="${esc(c.id)}" spellcheck="false" aria-label="${J.t('Antworttext', 'Reply text')}" placeholder="${J.t('Antwort schreiben …', 'Write your reply …')}">${esc(body)}</textarea><div class="tiny muted" style="margin-top:6px">${ic('brain', 11)} Your changes become a style note for the next draft · <span class="kbd">⌘↵</span> send</div>`
      : !body.trim() ? `<button class="btn sm" data-act="ac-edit" data-c="${esc(c.id)}">${ic('pencil', 13)}${J.t('Antwort schreiben', 'Write a reply')}</button>`
      : `<div class="ac-body">${updated ? esc(body).replace(esc(updated), `<mark>${esc(updated)}</mark>`) : esc(body)}</div>`}
    ${c.draft && (edited || updated) ? `<button class="ac-link" data-act="ac-orig" data-c="${esc(c.id)}">${R.open[c.id + 'd'] ? 'Hide' : 'See'} original draft</button>${R.open[c.id + 'd'] ? `<div class="ac-body ac-old">${esc(c.draft)}</div>` : ''}` : ''}
    ${c.cites ? `<div class="chips" style="margin-top:10px">${c.cites.map((f) => `<span class="chip">${ic('doc', 11)}${esc(f)}</span>`).join('')}</div>` : ''}</div>`;
}
const changeBlock = (c) => c.change ? `<div class="ac-blk"><div class="ac-bh">${ic('calendar', 14)}<b>${esc(c.change.what)}</b><span class="sp"></span><span class="ac-tag">Change</span></div>
  <div class="ac-diff"><span class="old">${esc(c.change.from)}</span>${ic('arrow', 14)}<span class="new">${esc(c.change.to)}</span></div><div class="tiny muted">${esc(c.change.note)}</div></div>` : '';
const _INTERNAL_FIELD_KEYS = new Set(['thread', 'provider_message_id', 'ask_id', 'mcp_approval', 'draft_arg', 'draft_state', 'cites', 'styleNotes', 'outcome', 'mail_time', 'written', 'original']);
const visibleFields = (fields) => (Array.isArray(fields) ? fields : Object.entries(fields || {})).filter(([k, v]) => !_INTERNAL_FIELD_KEYS.has(String(k)) && v !== undefined && v !== null && v !== '');
// Only show an Invoice/File block for real invoice/file cards — never on plain email reply cards (M28 T28.2).
const fileBlock = (c) => {
  if (!c.fields || c.kind === 'folder_migration' || BLOCKS[c.kind]?.(c)) return '';
  const isInvoice = c.kind === 'file' || c.kind === 'invoice' || !!c.invoice;
  const pairs = visibleFields(c.fields);
  if (!isInvoice && (!pairs.length || c.kind === 'email' || c.kind === 'reply')) return '';
  if (!pairs.length) return '';
  const heading = isInvoice ? 'Invoice' : 'Details';
  const sub = isInvoice ? (c.invoice || 'Extracted details') : 'Action parameters';
  return `<div class="ac-blk"><div class="ac-bh">${ic(isInvoice ? 'receipt' : 'doc', 14)}<b>${heading}</b><span class="tiny muted">${esc(sub)}</span><span class="sp"></span><span class="ac-tag">${isInvoice ? 'Extracted' : 'Details'}</span></div>
  <div class="ac-fields">${pairs.map(([k, v]) => `<span class="muted">${esc(k)}</span><b>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</b>`).join('')}</div></div>`;
};
const ruleBlock = (c) => c.rule ? `<div class="ac-blk"><div class="ac-bh">${ic('zap', 14)}<b>Automation</b><span class="sp"></span><span class="ac-tag">Suggestion</span></div>
  <div class="ac-fields"><span class="muted">When</span><b>${esc(c.rule.when)}</b><span class="muted">Then</span><b>${esc(c.rule.then)}</b><span class="muted">Sandbox</span><b class="mono" style="font-size:11.5px">${esc(c.rule.scope)}</b></div></div>` : '';

// §17: the folder migration lists every rename (old → new name in its parent), each conflict left alone, and each
// AGENTS.md that gets the new folder names. Nothing moves before Send.
const shortPath = (p) => String(p || '').split('/').slice(-3).join('/');
function migrationBlock(c) {
  if (c.kind !== 'folder_migration' || !c.fields) return '';
  const f = c.fields, renames = f.renames || [], conflicts = f.conflicts || [], rewrites = f.rewrites || [];
  if (c.tool === 'workspace.move' && renames.length === 1) {
    const move = renames[0];
    return `<div class="ac-blk" data-mig="${esc(c.id)}" style="overflow-wrap:anywhere">
      <div class="tiny muted">Current folder</div><code>${esc(move.from)}</code>
      <div class="tiny muted" style="margin-top:8px">Move to</div><code>${esc(move.to)}</code></div>`;
  }
  const row = (x) => `<li class="mono" style="font-size:11.5px">${esc(shortPath(x.from))} → <b>${esc(String(x.to || '').split('/').pop())}</b></li>`;
  return `<div class="ac-blk" data-mig="${esc(c.id)}"><div class="ac-bh">${ic('folder', 14)}<b>${renames.length} folder${renames.length === 1 ? '' : 's'}</b><span class="tiny muted">renamed when you send</span></div>
    <ul class="col" style="gap:2px;margin:6px 0 0 16px">${renames.map(row).join('')}</ul>
    ${conflicts.length ? `<div class="tiny" style="margin-top:8px;color:var(--warn)">${conflicts.length} left alone: both names exist. Merge them by hand.</div><ul class="col" style="gap:2px;margin:4px 0 0 16px">${conflicts.map(row).join('')}</ul>` : ''}
    ${rewrites.length ? `<button class="ac-link" data-act="ac-expand-mig" data-c="${esc(c.id)}">${R.open[c.id + 'm'] ? 'Hide' : 'See'} ${rewrites.length} AGENTS.md change${rewrites.length === 1 ? '' : 's'}</button>${R.open[c.id + 'm'] ? rewrites.map((r) => `<pre class="ac-body mono" style="font-size:11px;white-space:pre-wrap">${esc(r.diff)}</pre>`).join('') : ''}` : ''}
  </div>`;
}

const CAL_TARGET_META = {
  outlookcalendar: ['outlookcalendar', 'Outlook Calendar'],
  ocal: ['outlookcalendar', 'Outlook Calendar'],
  googlecalendar: ['googlecalendar', 'Google Calendar'],
  gcal: ['googlecalendar', 'Google Calendar'],
  acal: ['acal', 'Apple Calendar'],
  jarvis: ['tandem', 'Tandem (lokal)'],
  tandem: ['tandem', 'Tandem (lokal)'],
};
function calTarget(c) {
  const f = c.fields || {};
  const explicit = f.calendar || f.target_calendar || f.src;
  if (explicit && CAL_TARGET_META[explicit]) return CAL_TARGET_META[explicit];
  const tool = c.tool || '';
  if (/OUTLOOK_CALENDAR/i.test(tool)) return CAL_TARGET_META.outlookcalendar;
  if (/GOOGLECALENDAR/i.test(tool)) return CAL_TARGET_META.googlecalendar;
  if (CAL_TARGET_META[c.src] && (c.src !== 'tandem' || c.kind === 'calendar' || c.kind === 'shift' || /create_event/i.test(tool))) return CAL_TARGET_META[c.src];
  return null;
}

// The brain's and senses' error codes in plain words; an unknown one shows the text that came with it.
const REASONS = {
  ...CALENDAR_REASONS,
  outcome_unknown: ['Es kam keine eindeutige Antwort.', 'No clear answer arrived.'],
  partly_done: ['Ein Teil wurde ausgeführt, der Rest nicht.', 'One part was carried out, the rest was not.'],
  provider_unreachable: ['Der Anbieter war nicht erreichbar. Es wurde nichts gesendet.', 'The provider could not be reached. Nothing was sent.'],
  senses_unavailable: ['Tandems Verbindungsdienst hat nicht geantwortet.', 'Tandem’s connection service did not answer.'],
  rate_limited: ['Der Anbieter bremst gerade. Versuch es gleich noch einmal.', 'The provider is limiting requests. Try again in a moment.'],
  mail_fetch_failed: ['Der Anbieter hat die Aktion abgelehnt.', 'The provider refused the action.'],
  event_not_found: ['Diesen Termin gibt es im Kalender nicht mehr.', 'This event is no longer in the calendar.'],
  missing_key: ['Der Composio-Schlüssel fehlt oder der Schlüsselbund ist gesperrt.', 'The Composio key is missing or the keychain is locked.'],
};
// What the last try left behind. "Unclear" must never read like "failed": sending again could do it twice.
export function outcomeBlock(c) {
  const o = c.fields?.outcome; if (!o?.state) return '';
  const unclear = o.state === 'unclear', app = c.src && c.src !== 'tandem' ? appName(c.src) : '';
  return `<div class="ac-blk ac-outcome" role="status"><div class="ac-bh">${ic('bell', 14)}<b>${unclear ? J.t('Ausgang unklar', 'Outcome unclear') : J.t('Nicht ausgeführt', 'Not carried out')}</b></div>
    <p>${esc(REASONS[o.code] ? J.t(...REASONS[o.code]) : o.reason || '')}</p>
    <p class="sub">${unclear ? esc(J.t(`Sieh zuerst ${app ? `in ${app} ` : ''}nach, ob es geklappt hat. Tandem wiederholt es nicht von selbst.`, `Check ${app ? `in ${app} ` : ''}first whether it worked. Tandem does not repeat it on its own.`))
    : J.t('Du kannst es hier noch einmal freigeben.', 'You can approve it here again.')}</p>
    ${unclear ? `<button class="btn sm" data-act="ac-done" data-c="${esc(c.id)}">${ic('check', 13)}${J.t('Hat geklappt', 'It worked')}</button>` : ''}</div>`;
}

function cardHtml(c, cls = '') {
  const o = orig(c);
  const ct = calTarget(c);
  const leadTile = ct ? J.tile(ct[0], 30) : J.tile(c.src, 30);
  const ctaTile = ct ? J.tile(ct[0], 18) : J.tile(c.src, 18);
  const calBadge = ct ? `<span class="pill ac-cal-target" title="Ziel-Kalender: ${esc(ct[1])}">${J.tile(ct[0], 13)}<span>${esc(ct[1])}</span></span>` : '';
  return `<article class="acard ${cls}" data-card="${esc(c.id)}">
    <header class="ac-h">${leadTile}<div class="sp" style="min-width:0"><div class="ac-goal">${esc(c.goal)}</div><h2>${esc(c.title)}</h2></div>
      ${calBadge}<span class="pill">${kindLbl[c.kind] || 'Action'}</span><button class="ib" data-act="ac-snooze" data-c="${esc(c.id)}" title="Snooze">${ic('clock', 16)}</button></header>
    <div class="ac-why">${J.avatar(J.agents[0], 26)}<p>${esc(c.why)}</p></div>
    ${outcomeBlock(c)}
    ${o ? `<div class="ac-blk ac-orig ${R.open[c.id] ? 'open' : ''}"><div class="ac-bh"><b>${esc(o.from)}</b><span class="tiny muted">${esc(o.meta)}</span><span class="sp"></span><button class="ac-link" data-act="ac-expand" data-c="${esc(c.id)}">${R.open[c.id] ? 'Collapse' : 'Expand'}</button></div><div class="ac-body">${esc(o.text)}</div></div>` : ''}
    ${changeBlock(c)}${fileBlock(c)}${c.fields && BLOCKS[c.kind] ? BLOCKS[c.kind](c) : ''}${ruleBlock(c)}${migrationBlock(c)}${draftBlock(c)}
    <footer class="ac-f">
      <button class="ac-x" data-act="ac-dismiss" data-c="${esc(c.id)}" title="Dismiss (⌫)">${ic('x', 16)}</button>
      <button class="btn ac-chat" data-act="ac-chat" data-c="${esc(c.id)}" title="Mit Tandem im Chat besprechen">${ic('chat', 14)}Chat</button>
      ${hasText(c) ? `<button class="btn ac-edit ${R.edit === c.id ? 'on' : ''}" data-act="ac-edit" data-c="${esc(c.id)}" title="${J.t('Bearbeiten (E)', 'Edit (E)')}">${ic('pencil', 14)}${R.edit === c.id ? J.t('Fertig', 'Done') : J.t('Bearbeiten', 'Edit')}</button>` : ''}
      <button class="ac-cta" data-act="ac-send" data-c="${esc(c.id)}">${ctaTile}<span>${c.fields?.outcome?.state === 'unclear' ? J.t('Wiederholen', 'Repeat') : esc(c.cta)}</span><span class="kbd">⌘↵</span></button>
    </footer>
    <div class="ac-tool">${ic('shield', 11)} Runs <code>${esc(c.tool)}</code> only after you press the button · 5 s to undo<span class="sp"></span><span class="ac-file" title="Each card is a Markdown file in your workspace; the parked run waits in agent-state.db">${ic('doc', 11)}${esc(c.file)}</span></div>
  </article>`;
}
J.renderApprovalCard = cardHtml;

/* ---------- page ---------- */
J.page('ready', {
  onGo: (o) => { if (!o.card) return; R.filter = 'all'; const i = live().findIndex((c) => c.id === o.card); if (i >= 0) R.i = i; }, // §22: open a card an update prepared
  title: 'Prepared for you', icon: 'sparkles',
  sub: () => `${J.cards.filter((c) => c.status === 'open').length} ready · Tandem prepared these, nothing leaves the Mac until you press the button`,
  badge: () => { const n = J.cards.filter((c) => c.status === 'open').length; return n ? { v: n, hot: true } : null; },
  askPh: 'Tell Tandem how to change this card… e.g. “shorter” or “add that the form is attached”',
  render() {
    const l = live(), c = cur(), field = document.activeElement;
    R.caret = field?.matches('.ac-ta') && field.closest('.acard')?.dataset.card === c?.id ? [field.selectionStart, field.selectionEnd] : null; // saving redraws the page
    J.setCtx({ activeView: 'ready', selection: c ? { type: 'action_card', id: c.id, kind: c.kind, title: c.title, draft: c.edited ?? c.draft ?? null } : null });
    const srcs = [...new Set(J.cards.filter((x) => x.status === 'open').map((x) => x.src))];
    const bubble = (id, label, n, tileHtml) => `<button class="bub ${R.filter === id ? 'on' : ''}" data-act="ac-filter" data-v="${id}"><span class="bub-i">${tileHtml}${n ? `<i>${n}</i>` : ''}</span><span>${label}</span></button>`;
    const lowPriCount = J.cards.filter((x) => x.status === 'open' && ['email', 'reply'].includes(x.kind) && (/bulk\/newsletter|\(fyi,|\(noise,/i.test(x.why || '') || /no[-_.]?reply|noreply|notifications@|newsletter/i.test(x.to || ''))).length;
    const mailCardCount = J.cards.filter((x) => x.status === 'open' && (String(x.id || '').startsWith('mail_') || (['email', 'reply'].includes(x.kind) && x.tool === 'mail_reply') || (x.kind === 'file' && x.tool === 'connectors.file_mail'))).length;
    const row = `<div class="bubs">${bubble('all', 'All', J.cards.filter((x) => x.status === 'open').length, ic('sparkles', 18))}${srcs.map((s) => bubble(s, appName(s), J.cards.filter((x) => x.status === 'open' && x.src === s).length, J.tile(s, 26))).join('')}${lowPriCount ? `<button class="btn xs" data-act="ac-clean-low" style="margin-left:auto" title="Dismiss newsletter and low-priority FYI email cards">${ic('x', 11)}Clean ${lowPriCount} newsletters</button>` : ''}${mailCardCount ? `<button class="btn xs ghost danger" data-act="ac-clean-mail" ${lowPriCount ? '' : 'style="margin-left:auto"'} title="Alle offenen automatisch erzeugten E-Mail-Karten verwerfen">${ic('trash', 11)}Auto-Karten aufräumen (${mailCardCount})</button>` : ''}${J.cards.filter((x) => x.status === 'snoozed').map((x) => `<button class="snz-pill" data-act="ac-unsnz" data-c="${esc(x.id)}" title="${esc(x.title)} · click to bring it back now">${ic('clock', 11)}Back ${esc(backLbl(x.snooze_until))}</button>`).join('')}</div>`;
    // Approved and past the undo bar: it stays visible until the action itself has answered.
    const running = J.cards.filter((x) => x.status === 'pending' && R.bar?.c.id !== x.id)
      .map((x) => `<div class="ac-running" role="status">${J.tile(x.src, 18)}<b>${esc(x.title)}</b><span class="muted">${J.t('wird ausgeführt …', 'is running …')}</span></div>`).join('');
    if (!c) return `<div class="ready">${row}${running}<div class="ac-empty">${ic('check', 28, 2.2)}<b>All done</b><span class="sub small">Tandem prepares new cards as mail, invoices and changes come in.</span>${J.cards.some((x) => x.status === 'snoozed') ? `<button class="btn sm" data-act="ac-unsnooze">${ic('clock', 13)}Show ${J.cards.filter((x) => x.status === 'snoozed').length} snoozed</button>` : ''}</div></div>`;
    const behind = l.slice(R.i + 1, R.i + 3);
    return `<div class="ready">${row}${running}
      <div class="ac-stage">${behind.map((b, k) => `<div class="ac-ghost g${k + 1}"></div>`).reverse().join('')}${cardHtml(c, R.anim || '')}</div>
      <div class="ac-nav"><button class="ib sm" data-act="ac-prev" ${R.i === 0 ? 'disabled' : ''}>${ic('chevl', 14)}</button><span class="tiny muted">${R.i + 1} of ${l.length}</span><button class="ib sm" data-act="ac-next" ${R.i >= l.length - 1 ? 'disabled' : ''}>${ic('chev', 14)}</button><span class="tiny muted" style="margin-left:10px"><span class="kbd">←</span> <span class="kbd">→</span> browse · <span class="kbd">E</span> edit · <span class="kbd">⌫</span> dismiss</span></div></div>`;
  },
  after(st) { if (R.anim) st.scrollTop = 0; R.anim = ''; const ta = $('.ac-ta'); if (ta && document.activeElement !== ta) { ta.focus(); ta.setSelectionRange(...(R.caret || [ta.value.length, ta.value.length])); ta.style.height = ta.scrollHeight + 'px'; } },
  context: () => { const done = J.cards.filter((c) => c.status === 'done').length, notes = J.cards.filter((c) => c.styleNote); return `<div class="card"><div class="lbl" style="margin-bottom:8px">How action cards work</div><div class="col tiny sub" style="gap:6px;line-height:1.5"><span>1. A workflow stops at its approval step and parks the run.</span><span>2. Tandem shows what it prepared and why.</span><span>3. Send, edit or dismiss. Sends wait 5 s so you can undo.</span><span>4. Edits and dismiss reasons are saved as notes; dreaming turns them into style notes.</span></div></div>
    <div class="card"><div class="lbl" style="margin-bottom:8px">Today</div><div class="col small" style="gap:6px"><div class="row"><span class="dot a"></span>${J.cards.filter((c) => c.status === 'open').length} waiting</div><div class="row"><span class="dot g"></span>${done} done</div><div class="row"><span class="dot m"></span>${J.cards.filter((c) => c.status === 'dismissed').length} dismissed · ${J.cards.filter((c) => c.status === 'snoozed').length} snoozed</div></div></div>
    ${notes.length ? `<div class="card"><div class="lbl" style="margin-bottom:8px">Learned from your edits</div><div class="col tiny sub" style="gap:6px">${notes.map((c) => `<span>${ic('brain', 11)} ${esc(c.styleNote)}</span>`).join('')}</div></div>` : ''}`; },
  ask(t) {
    const c = cur(); if (!c || !(c.edited ?? c.draft)) { J.toast({ kind: 'warn', title: 'Nothing to rewrite', body: 'This card has no text. Send or dismiss it.' }); return false; }
    const base = c.edited ?? c.draft; let add = '';
    if (/kürz|short|kurz/i.test(t)) { const first = base.split('\n\n'); edit(c.id, { edited: [first[0], first[1].split('. ')[0] + '.', first[first.length - 1]].join('\n\n'), updated: null }); }
    else { add = /form|formular|anhang|attach/i.test(t) ? 'Das SEPA-Formular hängt an.' : t.replace(/^(add|füge|schreib)\s*/i, '').replace(/^./, (x) => x.toUpperCase()); const parts = base.split('\n\n'); if (parts.length < 3) parts[parts.length - 1] += ' ' + add; else parts.splice(parts.length - 1, 0, add); edit(c.id, { edited: parts.join('\n\n'), updated: add }); }
    J.refresh();
    J.toast({ kind: 'ok', title: 'Draft updated', body: add ? `Added “${add}”. It still waits for you.` : 'Shorter now. It still waits for you.' });
    return false;
  },
  prd: { goal: 'One place for everything Tandem prepared: replies, calendar changes, filings and automation suggestions. Each card explains why and waits for one decision.',
    functions: ['Card = parked run from prepare_action: source app, goal, title, reasoning, original message, the prepared change', 'Send / Edit / Dismiss / Snooze; ask bar rewrites the draft (“Updated” tag with highlight)', '5-second undo before anything leaves the Mac; dismiss asks for an optional reason', 'Filter bubbles per app with counts; ← → browse; keyboard ⌘↵, E, ⌫'],
    data: ['cards table in jarvis.db (id, run_id, kind, payload, state); draft-vs-sent diff → memory/buffer.md'],
    notify: ['Card leaves upward on send, left on dismiss; next card rises from the stack', 'Undo toast at the top with a 5 s progress bar'], context: ['activeView: ready, selection: action_card'],
    decisions: ['Nothing is sent from a card without the button press', 'Edits are training data (GTM agent lesson)'] },
});

/* ---------- actions ---------- */
const go = (anim) => { R.anim = anim; R.edit = null; J.refresh(); };
J.act['ac-filter'] = (el) => { R.filter = el.dataset.v; R.i = 0; go('in'); };
J.act['ac-clean-low'] = async () => {
  try {
    const res = await request('cards.dismiss_low_priority', {});
    await refresh('card');
    R.i = 0;
    J.refresh();
    J.toast({ kind: 'ok', title: `Cleaned ${res?.dismissed || 0} newsletter / FYI cards` });
  } catch (err) {
    J.toast({ kind: 'warn', title: 'Could not clean cards', body: err?.message || String(err) });
  }
};
J.act['ac-clean-mail'] = () => {
  const count = J.cards.filter((x) => x.status === 'open' && (String(x.id || '').startsWith('mail_') || (['email', 'reply'].includes(x.kind) && x.tool === 'mail_reply') || (x.kind === 'file' && x.tool === 'connectors.file_mail'))).length;
  if (!count) return;
  J.confirm({
    title: `${count} E-Mail-Karten aufräumen?`,
    body: 'Alle offenen automatisch vorbereiteten E-Mail- & Ablage-Karten in „Prepared for you“ werden verworfen. Die E-Mails selbst bleiben unverändert in deiner Inbox.',
    tool: 'cards.dismiss_mail_cards(include_finance=true)',
    ok_label: 'Alle verwerfen',
    async ok() {
      try {
        const res = await request('cards.dismiss_mail_cards', { include_finance: true });
        await refresh('card');
        R.i = 0;
        J.refresh();
        J.toast({ kind: 'ok', title: `${res?.dismissed || 0} E-Mail-Karten verworfen`, body: 'Die E-Mails bleiben in deiner Inbox.' });
      } catch (err) {
        J.toast({ kind: 'warn', title: 'Aufräumen fehlgeschlagen', body: err?.message || String(err) });
      }
    },
  });
};
J.act['ac-next'] = () => { if (R.i < live().length - 1) { R.i++; go('in-r'); } };
J.act['ac-prev'] = () => { if (R.i > 0) { R.i--; go('in-l'); } };
J.act['ac-expand'] = (el) => { R.open[el.dataset.c] = !R.open[el.dataset.c]; J.renderStage(true); };
J.act['ac-orig'] = (el) => { R.open[el.dataset.c + 'd'] = !R.open[el.dataset.c + 'd']; J.renderStage(true); };
J.act['ac-expand-mig'] = (el) => { R.open[el.dataset.c + 'm'] = !R.open[el.dataset.c + 'm']; J.renderStage(true); };
J.act['ac-edit'] = (el) => {
  const c = card(el.dataset.c);
  if (!c) return;
  if (R.edit === c.id) { R.edit = null; } else { R.edit = c.id; edit(c.id, { updated: null }); }
  J.renderStage(true);
  if (R.edit === c.id) {
    requestAnimationFrame(() => {
      const ta = document.querySelector(`.acard[data-card="${CSS.escape(c.id)}"] .ac-ta`);
      if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.style.height = ta.scrollHeight + 'px'; }
    });
  }
};
J.act['ac-chat'] = async (el) => {
  const c = card(el.dataset.c);
  if (!c) return;
  J.go('chat', { agent: 'main' });
  try {
    await request('chat.send', { agent: 'main', text: `Lass uns diese Prepared-Karte besprechen: „${c.title}“ (${c.why || c.kind}).` });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Konnte nicht an Tandem senden', body: e?.message || String(e) });
  }
};
J.inp['ac-edit'] = (el) => { J.hold(500); edit(el.dataset.c, { edited: el.value }); el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };

function undoBar(c, label, kind) {
  R.bar?.close();
  const bar = document.createElement('div'); bar.className = 'undo-bar k-' + kind; bar.dataset.src = c.src;
  bar.innerHTML = `${J.tile(c.src, 22)}<span class="sp"><b>${esc(label)}</b>${kind === 'dismiss' ? `<span class="why">Reason? <button data-r="Not now">Not now</button><button data-r="Wrong draft">Wrong draft</button><button data-r="Never for this sender">Never for this sender</button></span>` : `<span class="tiny muted">Sending in 5 s</span>`}</span>${kind === 'send' ? `<button class="undo-b">${ic('undo', 13)}Undo</button><i class="undo-p"></i>` : ''}`;
  document.body.appendChild(bar);
  const p = { c, close: () => { clearTimeout(p.t); if (R.bar === p) R.bar = null; bar.classList.add('out'); setTimeout(() => bar.remove(), 220); } };
  R.bar = p;
  const undoBtn = bar.querySelector('.undo-b');
  if (undoBtn) {
    undoBtn.onclick = async () => {
      p.close();
      try { await decided(request('cards.undo', { id: c.id })); } catch (e) { return J.toast(e?.code === 'bad_state' ? { kind: 'warn', title: 'Too late to undo', body: 'It already left the Mac.' } : { kind: 'warn', title: 'Undo did not reach the brain', body: e?.message || 'Try again.' }); }
      R.i = Math.max(0, live().findIndex((x) => x.id === c.id)); go('in-up'); J.toast({ kind: 'ok', title: 'Undone', body: 'The card is back. Nothing was sent.' });
    };
  }
  bar.querySelectorAll('.why button').forEach((b) => b.onclick = async () => {
    if (b.dataset.r === 'Not now') return p.close();
    try {
      await decided(request('cards.note', { id: c.id, reason: b.dataset.r }));
      b.parentElement.textContent = `Noted: “${b.dataset.r}”`;
    } catch (e) { actionError('Could not save this note', e); }
  });
  p.t = setTimeout(() => { p.close(); if (kind === 'send' && J.S.page === 'ready') J.refresh(); }, UNDO_MS);
}
function leave(c, dir, then) { const el = [...document.querySelectorAll('.acard')].find((item) => item.dataset.card === c.id); const ms = el && J.acLeave ? J.acLeave(el, dir, c) : 0; if (el && !ms) el.classList.add(dir); setTimeout(then, ms || 280); }
J.inp['ac-plan-day'] = (el) => {
  const c = card(el.dataset.c), days = c.fields.days.map((d) => ({ ...d })), i = +el.dataset.i, to = +el.value, other = days.find((d) => d.day === to);
  if (other) other.day = days[i].day;
  days[i].day = to;
  edit(c.id, { fields: { ...c.fields, days: days.sort((a, b) => a.day - b.day) } });
  J.refresh();
};
const needsText = (c) => {
  J.toast({ kind: 'warn', title: J.t('Die Antwort hat noch keinen fertigen Text', 'This reply has no finished text yet'), body: J.t('Schreibe oder ergänze sie zuerst. Es wurde nichts gesendet.', 'Write or complete it first. Nothing was sent.') });
  if (R.edit !== c.id) J.act['ac-edit']({ dataset: { c: c.id } });
};
J.act['ac-spawn-mode'] = (el) => {
  const c = card(el.dataset.c);
  if (!c) return;
  const m = el.dataset.m;
  const presets = {
    strict: { network: false, terminal: false, worktree: false },
    workspace: { network: true, terminal: false, worktree: false },
    host_cli: { network: true, terminal: true, worktree: false },
    coding: { network: true, terminal: true, worktree: true },
  };
  edit(c.id, { fields: { ...(c.fields || {}), ...(presets[m] || {}), _mode: m } });
  J.renderStage(true);
};
J.act['ac-send'] = (el) => {
  const c = card(el.dataset.c); if (!c || c.status !== 'open') return;
  if (isReply(c) && !replyText(c).trim()) return needsText(c);
  delete unsaved[c.id];
  leave(c, 'out-up', async () => {
    R.edit = null;
    try {
      const spawnEdits = (c.kind === 'spawn_agent' || c.tool === 'agent.spawn' || c.tool === 'agent_spawn')
        ? { network: !!c.fields?.network, terminal: !!c.fields?.terminal, worktree: !!c.fields?.worktree }
        : {};
      await decided(request('cards.decide', { id: c.id, decision: 'send', edits: { draft: c.edited ?? c.draft, ...(c.kind === 'workout_plan' ? { days: c.fields.days } : {}), ...editedArgs(c.id), ...spawnEdits } }));
      J.refresh();
      undoBar(c, c.kind === 'folder_migration' ? 'Renaming folders' : c.kind === 'file' ? 'Filing the invoice' : c.kind === 'automation' ? 'Turning on the automation' : c.kind === 'shift' ? 'Updating the calendar' : c.kind === 'calendar_change' ? c.title : c.kind === 'workout_plan' ? 'Planning your week' : `Reply to ${c.to}`, 'send');
    } catch (e) { await refresh('card').catch(() => {}); J.refresh(); if (e?.code === 'unfinished_reply') needsText(c); else actionError('Send was not started', e); }
  });
};
J.act['ac-done'] = async (el) => {
  try { await decided(request('cards.decide', { id: el.dataset.c, decision: 'done' })); go('in'); }
  catch (e) { await refresh('card').catch(() => {}); J.refresh(); actionError(J.t('Die Karte wurde nicht geschlossen', 'The card was not closed'), e); }
};
// The brain reports the outcome once the approved action itself has finished (status done).
on('card', async ({ id, status }) => {
  if (status !== 'done') return;
  await refresh('card', 'thread', 'event');
  await J.released();
  delete edits[id];
  const c = card(id); if (!c) return;
  if (['ready', 'calendar'].includes(J.S.page)) J.refresh(); else J.render();
  J.toast({ kind: 'ok', title: c.kind === 'folder_migration' ? 'Renaming folders' : c.kind === 'file' ? 'Filed' : c.kind === 'automation' ? 'Automation on' : c.kind === 'shift' ? 'Calendar updated' : c.kind === 'calendar_change' ? J.t('Kalender geändert', 'Calendar changed') : ['email', 'reply', 'post'].includes(c.kind) ? 'Sent' : J.t('Erledigt', 'Done'), body: c.title });
  if (c.styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: c.styleNote + '. Used in the next draft.' }), 600);
});
J.act['ac-dismiss'] = (el) => {
  const c = card(el.dataset.c); if (!c || c.status !== 'open') return;
  leave(c, 'out-left', async () => {
    R.edit = null;
    try { await decided(request('cards.decide', { id: c.id, decision: 'dismiss' })); go('in'); undoBar(c, 'Dismissed', 'dismiss'); }
    catch (e) { await refresh('card').catch(() => {}); J.refresh(); actionError('Card was not dismissed', e); }
  });
};
/* Snooze: three presets, or pick the day and the hour the card comes back */
const snzHtml = (cid) => {
  const now = new Date(), nowH = now.getHours(), d = R.snzDay || '0';
  const iso = (offset, hour) => {
    const date = new Date(now);
    date.setDate(now.getDate() + offset);
    return date.toLocaleDateString('sv-SE') + 'T' + String(hour).padStart(2, '0') + ':00';
  };
  const DAYS = [['0', 'Today', '']];
  for (let i = 1; DAYS.length < 5; i++) {
    const date = new Date(iso(i, 12));
    if (i === 1 || date.getDay() !== 0) DAYS.push([String(i), i === 1 ? 'Tomorrow' : weekday(date), weekday(date)]);
  }
  const day = DAYS.find(x => x[0] === d), at = t => day?.[2] ? day[2] + ' ' + t : t;
  const presets = [['Tomorrow morning', iso(1, 8)], ['Next week', iso(8 - (now.getDay() || 7), 8)]];
  if (nowH < 18) presets.unshift(['Later today', iso(0, 18)]);
  const pre = presets.map(([l, v]) => [l, backLbl(v), v]);
  return `<div class="pop-l">Snooze until</div>${pre.map(([l, t, v]) => `<button class="pi" data-act="ac-snooze-do" data-c="${esc(cid)}" data-t="${v}">${ic('clock', 14)}<span class="sp">${l}</span><span class="tiny muted">${t}</span></button>`).join('')}
  <div class="pop-s"></div><div class="pop-l">Pick a day and hour</div>
  <div class="snz-days" role="group" aria-label="Day">${DAYS.map(([k, l]) => `<button class="${k === d ? 'on' : ''}" data-act="ac-snz-day" data-c="${esc(cid)}" data-d="${k}" aria-pressed="${k === d}">${l}</button>`).join('')}</div>
  <div class="snz-hours" role="group" aria-label="Hour">${Array.from({ length: 15 }, (_, i) => i + 7).map((h) => { const hh = String(h).padStart(2, '0'), off = d === '0' && h <= nowH; return `<button ${off ? 'disabled' : ''} data-act="ac-snooze-do" data-c="${esc(cid)}" data-t="${iso(+d, h)}" title="${off ? 'Already past' : 'Back ' + at(hh + ':00')}">${hh}</button>`; }).join('')}</div>
  <div class="snz-f">${ic('doc', 11)}<span>The card waits as a file in <code>Prepared/</code> and the run stays parked until then.</span></div>`;
};
J.act['ac-snooze'] = (el) => { R.snzDay = '0'; J.pop(el, snzHtml(el.dataset.c)); const p = $('#pop'); if (p?.classList.contains('open')) { p.style.width = '312px'; const r = el.getBoundingClientRect(); p.style.left = Math.max(12, Math.min(r.right - 312, innerWidth - 324)) + 'px'; } };
J.act['ac-snz-day'] = (el) => { R.snzDay = el.dataset.d; const p = $('#pop'); if (p) p.innerHTML = snzHtml(el.dataset.c); };
J.act['ac-snooze-do'] = (el) => { const c = card(el.dataset.c); if (!c || c.status !== 'open') return; J.popClose(); leave(c, 'out-down', async () => { try { await decided(request('cards.snooze', { id: c.id, until: el.dataset.t })); J._snzNew = c.id; go('in'); J.toast({ kind: 'ok', title: 'Snoozed until ' + backLbl(el.dataset.t), body: `${c.title}. It comes back on its own; click the pill to bring it back now.` }); } catch (e) { await refresh('card').catch(() => {}); J.refresh(); actionError('Card was not snoozed', e); } }); };
J.act['ac-unsnz'] = async (el) => { const id = el.dataset.c; try { await decided(request('cards.reopen', { id })); R.filter = 'all'; R.i = Math.max(0, live().findIndex((x) => x.id === id)); go('in-up'); } catch (e) { actionError('Card was not reopened', e); } };
J.act['ac-unsnooze'] = async () => { try { for (const c of J.cards.filter((x) => x.status === 'snoozed')) await decided(request('cards.reopen', { id: c.id })); R.i = 0; go('in'); } catch (e) { actionError('Some cards were not reopened', e); } };

document.addEventListener('keydown', (e) => {
  if (J.S.page !== 'ready' || $('#modal').classList.contains('open') || $('#palette').classList.contains('open')) return;
  const c = cur(); if (!c) return;
  const inText = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); return J.act['ac-send']({ dataset: { c: c.id } }); }
  if (inText) return;
  if (e.key === 'ArrowRight') J.act['ac-next']();
  else if (e.key === 'ArrowLeft') J.act['ac-prev']();
  else if (e.key.toLowerCase() === 'e' && hasText(c)) { e.preventDefault(); J.act['ac-edit']({ dataset: { c: c.id } }); }
  else if (e.key === 'Backspace') { e.preventDefault(); J.act['ac-dismiss']({ dataset: { c: c.id } }); }
});
