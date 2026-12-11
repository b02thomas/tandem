/* Prepared for you · action cards: Tandem prepares, you send / edit / dismiss, 5 s undo before anything leaves the Mac */
(() => {
'use strict';
const { ic, esc, $ } = J;
const th = (id) => J.inbox.threads.find((t) => t.id === id);
const UNDO_MS = 5000;

/* ---------- data: every card is a parked agent run (prepare_action) ---------- */
J.cards = [
  { id: 'c1', src: 'gmail', acct: 'Verein', goal: 'Verein · member questions', kind: 'reply', thread: 't1',
    title: 'Answer Markus about the 2027 fee',
    why: 'He asks for the deadline and whether SEPA works. Satzung §4 answers both; the SEPA form is already in the Verein folder.',
    to: 'Markus Weber', cites: ['Verein/_context/satzung.md', 'Verein/_context/mitglieder-faq.md'], cta: 'Send reply', tool: 'send_approved(draft_id)' },
  { id: 'c2', src: 'slack', goal: 'Steve · Tandem v2', kind: 'shift+reply', thread: 't3',
    title: 'Move the sync to 10:30 and tell Lena',
    why: 'Her train is late tomorrow. 10:30–11:30 is free for all three attendees, and nothing else moves.',
    to: 'Lena · #jarvis-v2', change: { what: 'Architecture Sync · Tandem v2', from: 'Tue 10:00–11:00', to: 'Tue 10:30–11:30', note: '3 attendees get an update' }, cta: 'Move & reply', tool: 'shift_event(e3, 10:30) + send_approved(draft_id)' },
  { id: 'c3', src: 'outlook', acct: 'Work', goal: 'Admin & Finanzen · invoices', kind: 'file', thread: 't2',
    title: 'File the Huber invoice (380 €)',
    why: 'Due 20 Dec and tax-deductible. It goes to Admin & Finanzen/_raw/2026-12/ and into the monthly total.',
    fields: [['Vendor', 'Steuerkanzlei Huber'], ['Amount', '380,00 €'], ['Due', '20.12.2026'], ['Category', 'Tax advisor · deductible'], ['Folder', 'Admin & Finanzen/_raw/2026-12/']], cta: 'Approve & file', tool: 'file_invoice(i1)' },
  { id: 'c4', src: 'whatsapp', goal: 'Family', kind: 'reply', thread: 't4',
    title: 'Say yes to Sunday lunch',
    why: 'Your Sunday 12:00–15:00 is free, and you said yes the last two times.',
    to: 'Papa', cta: 'Send reply', tool: 'send_approved(draft_id)' },
  { id: 'c5', src: 'outlook', acct: 'Uni', goal: 'Studium · exams', kind: 'shift', thread: 't8',
    title: 'Move the IoT exam to 19 Feb',
    why: 'Prof. Schmid moved the exam. No reply needed; your calendar and the 2-week study block move with it.',
    change: { what: 'Klausur Internet of Things', from: 'Fri 12 Feb 2027 · 10:00', to: 'Fri 19 Feb 2027 · 10:00 · Hörsaal B2', note: 'Study block 29 Jan–11 Feb moves to 5–18 Feb' }, cta: 'Update calendar', tool: 'shift_event(exam, 2027-02-19T10:00)' },
  { id: 'c6', src: 'gmail', goal: 'Automations · from your patterns', kind: 'automation',
    title: 'Auto-file Hetzner invoices from now on',
    why: 'You filed 5 of the last 5 Hetzner invoices within a day, always as “Cloud hosting”.',
    rule: { when: 'Invoice from Hetzner Online arrives', then: 'File as Cloud hosting without asking', scope: 'write: Admin & Finanzen/_raw/' }, cta: 'Turn on', tool: 'accept_suggestion(s2)' },
];
const slug = (s) => s.toLowerCase().replace(/[äöü]/g, (m) => ({ ä: 'ae', ö: 'oe', ü: 'ue' }[m])).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 4).join('-');
J.cards.forEach((c) => { c.file = `Prepared/2026-12-09-${slug(c.title)}.md`; });
J.cards.forEach((c) => { const t = c.thread && th(c.thread); if (t && t.draft && c.kind.includes('reply')) c.draft = t.draft; c.orig = t ? { from: t.from, meta: `${J.APPS[t.src].name}${t.acct ? ' · ' + t.acct : ''} · ${t.time}`, text: t.body } : null; c.state = 'open'; });

const R = { i: 0, filter: 'all', open: {}, edit: null, pending: null };
const live = () => J.cards.filter((c) => c.state === 'open' && (R.filter === 'all' || c.src === R.filter));
const cur = () => { const l = live(); if (R.i >= l.length) R.i = Math.max(0, l.length - 1); return l[R.i]; };

/* ---------- card parts ---------- */
const kindLbl = { reply: 'Reply', 'shift+reply': 'Calendar + reply', file: 'Filing', shift: 'Calendar change', automation: 'New automation' };
function draftBlock(c) {
  if (!c.draft) return '';
  const edited = c.edited != null && c.edited !== c.draft, updated = c.updated;
  const body = c.edited ?? c.draft;
  return `<div class="ac-blk ac-draft ${R.edit === c.id ? 'editing' : ''}">
    <div class="ac-bh">${ic('reply', 14)}<b>Reply to ${esc(c.to)}</b><span class="tiny muted">${J.APPS[c.src].name}${c.acct ? ' · ' + c.acct : ''}</span><span class="sp"></span>${updated ? '<span class="ac-tag up">Updated</span>' : edited ? '<span class="ac-tag ed">Edited</span>' : '<span class="ac-tag">Draft</span>'}</div>
    <div class="ac-to"><span class="muted">To</span>${esc(c.to)}</div>
    ${R.edit === c.id ? `<textarea class="ac-ta" data-in="ac-edit" data-c="${c.id}" spellcheck="false">${esc(body)}</textarea><div class="tiny muted" style="margin-top:6px">${ic('brain', 11)} Your changes become a style note for the next draft · <span class="kbd">⌘↵</span> send</div>`
      : `<div class="ac-body">${updated ? esc(body).replace(esc(updated), `<mark>${esc(updated)}</mark>`) : esc(body)}</div>`}
    ${edited || updated ? `<button class="ac-link" data-act="ac-orig" data-c="${c.id}">${R.open[c.id + 'd'] ? 'Hide' : 'See'} original draft</button>${R.open[c.id + 'd'] ? `<div class="ac-body ac-old">${esc(c.draft)}</div>` : ''}` : ''}
    ${c.cites ? `<div class="chips" style="margin-top:10px">${c.cites.map((f) => `<span class="chip">${ic('doc', 11)}${esc(f)}</span>`).join('')}</div>` : ''}</div>`;
}
const changeBlock = (c) => c.change ? `<div class="ac-blk"><div class="ac-bh">${ic('calendar', 14)}<b>${esc(c.change.what)}</b><span class="sp"></span><span class="ac-tag">Change</span></div>
  <div class="ac-diff"><span class="old">${esc(c.change.from)}</span>${ic('arrow', 14)}<span class="new">${esc(c.change.to)}</span></div><div class="tiny muted">${esc(c.change.note)}</div></div>` : '';
const fileBlock = (c) => c.fields ? `<div class="ac-blk"><div class="ac-bh">${ic('receipt', 14)}<b>Invoice</b><span class="tiny muted">Rechnung-2026-118.pdf</span><span class="sp"></span><span class="ac-tag">Extracted</span></div>
  <div class="ac-fields">${c.fields.map(([k, v]) => `<span class="muted">${k}</span><b>${esc(v)}</b>`).join('')}</div></div>` : '';
const ruleBlock = (c) => c.rule ? `<div class="ac-blk"><div class="ac-bh">${ic('zap', 14)}<b>Automation</b><span class="sp"></span><span class="ac-tag">Suggestion</span></div>
  <div class="ac-fields"><span class="muted">When</span><b>${esc(c.rule.when)}</b><span class="muted">Then</span><b>${esc(c.rule.then)}</b><span class="muted">Sandbox</span><b class="mono" style="font-size:11.5px">${esc(c.rule.scope)}</b></div></div>` : '';

function cardHtml(c, cls = '') {
  const o = c.orig;
  return `<article class="acard ${cls}" data-card="${c.id}">
    <header class="ac-h">${J.tile(c.src, 30)}<div class="sp" style="min-width:0"><div class="ac-goal">${esc(c.goal)}</div><h2>${esc(c.title)}</h2></div>
      <span class="pill">${kindLbl[c.kind]}</span><button class="ib" data-act="ac-snooze" data-c="${c.id}" title="Snooze">${ic('clock', 16)}</button></header>
    <div class="ac-why">${J.avatar(J.agents[0], 26)}<p>${esc(c.why)}</p></div>
    ${o ? `<div class="ac-blk ac-orig ${R.open[c.id] ? 'open' : ''}"><div class="ac-bh"><b>${esc(o.from)}</b><span class="tiny muted">${esc(o.meta)}</span><span class="sp"></span><button class="ac-link" data-act="ac-expand" data-c="${c.id}">${R.open[c.id] ? 'Collapse' : 'Expand'}</button></div><div class="ac-body">${esc(o.text)}</div></div>` : ''}
    ${changeBlock(c)}${fileBlock(c)}${ruleBlock(c)}${draftBlock(c)}
    <footer class="ac-f">
      <button class="ac-x" data-act="ac-dismiss" data-c="${c.id}" title="Dismiss (⌫)">${ic('x', 16)}</button>
      ${c.draft ? `<button class="btn ac-edit ${R.edit === c.id ? 'on' : ''}" data-act="ac-edit" data-c="${c.id}" title="Edit (E)">${ic('pencil', 14)}${R.edit === c.id ? 'Done' : 'Edit'}</button>` : ''}
      <button class="ac-cta" data-act="ac-send" data-c="${c.id}">${J.tile(c.src, 18)}<span>${esc(c.cta)}</span><span class="kbd">⌘↵</span></button>
    </footer>
    <div class="ac-tool">${ic('shield', 11)} Runs <code>${esc(c.tool)}</code> only after you press the button · 5 s to undo<span class="sp"></span><span class="ac-file" title="Each card is a Markdown file in your workspace; the parked run waits in agent-state.db">${ic('doc', 11)}${esc(c.file)}</span></div>
  </article>`;
}

/* ---------- page ---------- */
J.page('ready', {
  title: 'Prepared for you', icon: 'sparkles',
  sub: () => `${J.cards.filter((c) => c.state === 'open').length} ready · Tandem prepared these, nothing leaves the Mac until you press the button`,
  badge: () => { const n = J.cards.filter((c) => c.state === 'open').length; return n ? { v: n, hot: true } : null; },
  askPh: 'Tell Tandem how to change this card… e.g. “shorter” or “add that the form is attached”',
  render() {
    const l = live(), c = cur();
    J.setCtx({ activeView: 'ready', selection: c ? { type: 'action_card', id: c.id, kind: c.kind, title: c.title, draft: c.edited ?? c.draft ?? null } : null });
    const srcs = [...new Set(J.cards.filter((x) => x.state === 'open').map((x) => x.src))];
    const bubble = (id, label, n, tileHtml) => `<button class="bub ${R.filter === id ? 'on' : ''}" data-act="ac-filter" data-v="${id}"><span class="bub-i">${tileHtml}${n ? `<i>${n}</i>` : ''}</span><span>${label}</span></button>`;
    const row = `<div class="bubs">${bubble('all', 'All', J.cards.filter((x) => x.state === 'open').length, ic('sparkles', 18))}${srcs.map((s) => bubble(s, J.APPS[s].name, J.cards.filter((x) => x.state === 'open' && x.src === s).length, J.tile(s, 26))).join('')}${J.cards.filter((x) => x.state === 'snoozed').map((x) => `<button class="snz-pill" data-act="ac-unsnz" data-c="${x.id}" title="${esc(x.title)} · click to bring it back now">${ic('clock', 11)}Back ${esc(x.back || '18:00')}</button>`).join('')}</div>`;
    if (!c) return `<div class="ready">${row}<div class="ac-empty">${ic('check', 28, 2.2)}<b>All done</b><span class="sub small">Tandem prepares new cards as mail, invoices and changes come in.</span>${J.cards.some((x) => x.state === 'snoozed') ? `<button class="btn sm" data-act="ac-unsnooze">${ic('clock', 13)}Show ${J.cards.filter((x) => x.state === 'snoozed').length} snoozed</button>` : ''}</div></div>`;
    const behind = l.slice(R.i + 1, R.i + 3);
    return `<div class="ready">${row}
      <div class="ac-stage">${behind.map((b, k) => `<div class="ac-ghost g${k + 1}"></div>`).reverse().join('')}${cardHtml(c, R.anim || '')}</div>
      <div class="ac-nav"><button class="ib sm" data-act="ac-prev" ${R.i === 0 ? 'disabled' : ''}>${ic('chevl', 14)}</button><span class="tiny muted">${R.i + 1} of ${l.length}</span><button class="ib sm" data-act="ac-next" ${R.i >= l.length - 1 ? 'disabled' : ''}>${ic('chev', 14)}</button><span class="tiny muted" style="margin-left:10px"><span class="kbd">←</span> <span class="kbd">→</span> browse · <span class="kbd">E</span> edit · <span class="kbd">⌫</span> dismiss</span></div></div>`;
  },
  after(st) { if (R.anim) st.scrollTop = 0; R.anim = ''; const ta = $('.ac-ta'); if (ta && document.activeElement !== ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.style.height = ta.scrollHeight + 'px'; } },
  context: () => { const done = J.cards.filter((c) => c.state === 'done').length, notes = J.cards.filter((c) => c.styleNote); return `<div class="card"><div class="lbl" style="margin-bottom:8px">How action cards work</div><div class="col tiny sub" style="gap:6px;line-height:1.5"><span>1. A workflow stops at its approval step and parks the run.</span><span>2. Tandem shows what it prepared and why.</span><span>3. Send, edit or dismiss. Sends wait 5 s so you can undo.</span><span>4. Edits and dismiss reasons are saved as notes; dreaming turns them into style notes.</span></div></div>
    <div class="card"><div class="lbl" style="margin-bottom:8px">Today</div><div class="col small" style="gap:6px"><div class="row"><span class="dot a"></span>${J.cards.filter((c) => c.state === 'open').length} waiting</div><div class="row"><span class="dot g"></span>${done} done</div><div class="row"><span class="dot m"></span>${J.cards.filter((c) => c.state === 'dismissed').length} dismissed · ${J.cards.filter((c) => c.state === 'snoozed').length} snoozed</div></div></div>
    ${notes.length ? `<div class="card"><div class="lbl" style="margin-bottom:8px">Learned from your edits</div><div class="col tiny sub" style="gap:6px">${notes.map((c) => `<span>${ic('brain', 11)} ${esc(c.styleNote)}</span>`).join('')}</div></div>` : ''}`; },
  ask(t) {
    const c = cur(); if (!c || !c.draft) { J.toast({ kind: 'warn', title: 'Nothing to rewrite', body: 'This card has no text. Send or dismiss it.' }); return false; }
    const base = c.edited ?? c.draft; let add = '';
    if (/kürz|short|kurz/i.test(t)) { const first = base.split('\n\n'); c.edited = [first[0], first[1].split('. ')[0] + '.', first[first.length - 1]].join('\n\n'); c.updated = null; }
    else { add = /form|formular|anhang|attach/i.test(t) ? 'Das SEPA-Formular hängt an.' : t.replace(/^(add|füge|schreib)\s*/i, '').replace(/^./, (x) => x.toUpperCase()); const parts = base.split('\n\n'); if (parts.length < 3) parts[parts.length - 1] += ' ' + add; else parts.splice(parts.length - 1, 0, add); c.edited = parts.join('\n\n'); c.updated = add; }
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
J.act['ac-next'] = () => { if (R.i < live().length - 1) { R.i++; go('in-r'); } };
J.act['ac-prev'] = () => { if (R.i > 0) { R.i--; go('in-l'); } };
J.act['ac-expand'] = (el) => { R.open[el.dataset.c] = !R.open[el.dataset.c]; J.renderStage(true); };
J.act['ac-orig'] = (el) => { R.open[el.dataset.c + 'd'] = !R.open[el.dataset.c + 'd']; J.renderStage(true); };
J.act['ac-edit'] = (el) => { const c = J.cards.find((x) => x.id === el.dataset.c); if (R.edit === c.id) { R.edit = null; } else { R.edit = c.id; c.updated = null; } J.renderStage(true); };
J.inp['ac-edit'] = (el) => { const c = J.cards.find((x) => x.id === el.dataset.c); c.edited = el.value; el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };

function leave(c, dir, then) { const el = document.querySelector(`.acard[data-card="${c.id}"]`); const ms = el && J.acLeave ? J.acLeave(el, dir, c) : 0; if (el && !ms) el.classList.add(dir); setTimeout(then, ms || 280); }
function undoBar(c, label, kind) {
  clearTimeout(R.pending?.t); if (R.pending) R.pending.commit();
  const bar = document.createElement('div'); bar.className = 'undo-bar k-' + kind; bar.dataset.src = c.src;
  bar.innerHTML = `${J.tile(c.src, 22)}<span class="sp"><b>${esc(label)}</b>${kind === 'dismiss' ? `<span class="why">Why? <button data-r="Not now">Not now</button><button data-r="Wrong draft">Wrong draft</button><button data-r="Never for this sender">Never for this sender</button></span>` : `<span class="tiny muted">Sending in 5 s</span>`}</span><button class="undo-b">${ic('undo', 13)}Undo</button><i class="undo-p"></i>`;
  document.body.appendChild(bar);
  const close = () => { bar.classList.add('out'); setTimeout(() => bar.remove(), 220); };
  const p = { c, commit: () => { R.pending = null; close(); p.done(); }, done: () => {} };
  R.pending = p;
  bar.querySelector('.undo-b').onclick = () => { clearTimeout(p.t); R.pending = null; close(); c.state = 'open'; R.i = Math.max(0, live().indexOf(c)); go('in-up'); J.toast({ kind: 'ok', title: 'Undone', body: 'The card is back. Nothing was sent.' }); };
  bar.querySelectorAll('.why button').forEach((b) => b.onclick = () => { b.parentElement.innerHTML = `${ic('brain', 11)} Noted: “${b.dataset.r}”`; c.reason = b.dataset.r; });
  p.t = setTimeout(p.commit, UNDO_MS);
  return p;
}
J.act['ac-send'] = (el) => {
  const c = J.cards.find((x) => x.id === el.dataset.c); if (!c || c.state !== 'open') return;
  leave(c, 'out-up', () => {
    c.state = 'pending'; R.edit = null; J.refresh();
    const p = undoBar(c, c.kind === 'file' ? 'Filing the Huber invoice' : c.kind === 'automation' ? 'Turning on the automation' : c.kind === 'shift' ? 'Updating the calendar' : `Reply to ${c.to}`, 'send');
    p.done = () => {
      c.state = 'done';
      const t = c.thread && th(c.thread);
      if (t && c.draft) { t.sent = new Date().toTimeString().slice(0, 5); if (c.edited && c.edited !== c.draft) { t.edit = c.edited; c.styleNote = (c.edited.length < c.draft.length ? 'Shorter replies' : 'More detail') + ` for ${c.to}`; } }
      if (c.kind.startsWith('shift') && t) t.cal = null;
      if (c.kind === 'file') { const i = J.fin.invoices.find((x) => x.id === 'i1'); if (i) i.status = 'filed'; }
      if (c.kind === 'automation') { const s = J.auto.sugg.find((x) => x.id === 's2'); if (s) s.gone = true; }
      if (J.S.page === 'ready') J.refresh(); else J.render();
      J.toast({ kind: 'ok', title: c.kind === 'file' ? 'Filed' : c.kind === 'automation' ? 'Automation on' : c.kind === 'shift' ? 'Calendar updated' : 'Sent', body: c.title });
      if (c.styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: c.styleNote + '. Used in the next draft.' }), 600);
    };
  });
};
J.act['ac-dismiss'] = (el) => {
  const c = J.cards.find((x) => x.id === el.dataset.c); if (!c || c.state !== 'open') return;
  leave(c, 'out-left', () => { c.state = 'dismissed'; R.edit = null; go('in'); const p = undoBar(c, 'Dismissed', 'dismiss'); p.done = () => { if (J.S.page === 'ready') J.refresh(); }; });
};
/* Snooze: three presets, or pick the day and the hour the card comes back */
const DAYS = (() => { const N = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], out = [['0', 'Today', '']]; for (let i = 1; out.length < 5; i++) { const d = new Date(2026, 11, 9 + i); if (i === 1) out.push(['1', 'Tomorrow', N[d.getDay()]]); else if (d.getDay() !== 0) out.push([String(i), N[d.getDay()], N[d.getDay()]]); } return out; })();
const snzHtml = (cid) => {
  const d = R.snzDay || '0', day = DAYS.find((x) => x[0] === d), nowH = new Date().getHours(), at = (t) => (day[2] ? day[2] + ' ' : '') + t;
  const pre = [['Later today', '18:00', '18:00'], ['Tomorrow morning', 'Thu 08:00', 'Thu 08:00'], ['Next week', 'Mon 08:00', 'Mon 08:00']];
  return `<div class="pop-l">Snooze until</div>${pre.map(([l, t, v]) => `<button class="pi" data-act="ac-snooze-do" data-c="${cid}" data-t="${v}">${ic('clock', 14)}<span class="sp">${l}</span><span class="tiny muted">${t}</span></button>`).join('')}
  <div class="pop-s"></div><div class="pop-l">Pick a day and hour</div>
  <div class="snz-days" role="group" aria-label="Day">${DAYS.map(([k, l]) => `<button class="${k === d ? 'on' : ''}" data-act="ac-snz-day" data-c="${cid}" data-d="${k}" aria-pressed="${k === d}">${l}</button>`).join('')}</div>
  <div class="snz-hours" role="group" aria-label="Hour">${Array.from({ length: 15 }, (_, i) => i + 7).map((h) => { const hh = String(h).padStart(2, '0'), off = d === '0' && h <= nowH; return `<button ${off ? 'disabled' : ''} data-act="ac-snooze-do" data-c="${cid}" data-t="${at(hh + ':00')}" title="${off ? 'Already past' : 'Back ' + at(hh + ':00')}">${hh}</button>`; }).join('')}</div>
  <div class="snz-f">${ic('doc', 11)}<span>The card waits as a file in <code>Prepared/</code> and the run stays parked until then.</span></div>`;
};
J.act['ac-snooze'] = (el) => { R.snzDay = '0'; J.pop(el, snzHtml(el.dataset.c)); const p = $('#pop'); if (p?.classList.contains('open')) { p.style.width = '312px'; const r = el.getBoundingClientRect(); p.style.left = Math.max(12, Math.min(r.right - 312, innerWidth - 324)) + 'px'; } };
J.act['ac-snz-day'] = (el) => { R.snzDay = el.dataset.d; const p = $('#pop'); if (p) p.innerHTML = snzHtml(el.dataset.c); };
J.act['ac-snooze-do'] = (el) => { const c = J.cards.find((x) => x.id === el.dataset.c); J.popClose(); leave(c, 'out-down', () => { c.state = 'snoozed'; c.back = el.dataset.t; J._snzNew = c.id; go('in'); J.toast({ kind: 'ok', title: 'Snoozed until ' + c.back, body: `${c.title}. It comes back on its own; click the pill to bring it back now.` }); }); };
J.act['ac-unsnz'] = (el) => { const c = J.cards.find((x) => x.id === el.dataset.c); c.state = 'open'; c.back = null; R.filter = 'all'; R.i = Math.max(0, live().indexOf(c)); go('in-up'); };
J.act['ac-unsnooze'] = () => { J.cards.forEach((c) => { if (c.state === 'snoozed') c.state = 'open'; }); R.i = 0; go('in'); };

document.addEventListener('keydown', (e) => {
  if (J.S.page !== 'ready' || $('#modal').classList.contains('open') || $('#palette').classList.contains('open')) return;
  const c = cur(); if (!c) return;
  const inText = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); return J.act['ac-send']({ dataset: { c: c.id } }); }
  if (inText) return;
  if (e.key === 'ArrowRight') J.act['ac-next']();
  else if (e.key === 'ArrowLeft') J.act['ac-prev']();
  else if (e.key.toLowerCase() === 'e' && c.draft) { e.preventDefault(); J.act['ac-edit']({ dataset: { c: c.id } }); }
  else if (e.key === 'Backspace') { e.preventDefault(); J.act['ac-dismiss']({ dataset: { c: c.id } }); }
});
})();
