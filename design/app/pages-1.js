/* Mission Control · Agent Chat · Inbox */
(() => {
'use strict';
const { ic, esc, $ } = J;

/* =================== shared ring =================== */
J.ring = (pct, size = 86, label = '', sub = '', color = 'var(--accent)', stroke = 8) => {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(1, pct)));
  return `<div class="ring-wrap" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line2)" stroke-width="${stroke}" fill="none"/><circle class="pr" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg><div class="rv"><b>${label}</b><span>${sub}</span></div></div>`;
};

/* =================== INBOX data =================== */
const T = (o) => ({ unread: true, ...o, score: o.why.reduce((a, [, w]) => a + w, 0) });
J.inbox = {
  rules: [
    { kw: 'Beitrag', where: 'subject or body', w: 40, route: 'Verein' },
    { kw: 'Verein', where: 'body', w: 20, route: 'Verein' },
    { kw: 'Klausur', where: 'subject', w: 40, route: 'Studium' },
    { kw: 'Rechnung | Invoice | Beleg', where: 'subject', w: 25, route: 'Finance & Admin' },
    { kw: 'Header: List-Unsubscribe', where: 'header', w: -40, route: '—' },
    { kw: 'Sender: *@github.com', where: 'sender', w: -10, route: '—' },
  ],
  th: { priority: 70, reply: 40, fyi: 0 },
  threads: [
    T({ id: 't1', src: 'gmail', acct: 'Verein', from: 'Markus Weber', time: '08:41', subj: 'Frage zum Mitgliedsbeitrag 2027', snip: 'Hallo Benedikt, ich habe den Beitrag für 2027 noch nicht überwiesen. Bis wann muss das passieren und geht das auch per SEPA?',
      body: 'Hallo Benedikt,\n\nich habe den Beitrag für 2027 noch nicht überwiesen. Bis wann muss das passieren und geht das auch per SEPA?\n\nDanke dir und viele Grüße\nMarkus',
      why: [['Rule “Beitrag” in subject', 40], ['Rule “Verein” in signature', 20], ['Folder match → Verein (BM25 0.71)', 12], ['Known sender · 4 earlier threads', 6], ['Contains a question', 4]],
      route: 'verein', skill: 'antwort-mitglied', cites: ['Verein/_context/satzung.md', 'Verein/_context/mitglieder-faq.md'],
      draft: 'Hallo Markus,\n\nder Mitgliedsbeitrag für 2027 beträgt 36 € und ist bis zum 31.03.2027 fällig (Satzung §4). SEPA geht gern, das Formular schicke ich dir mit. Eine Mahnung kommt erst nach 30 Tagen.\n\nViele Grüße\nBenedikt' }),
    T({ id: 't8', src: 'outlook', acct: 'Uni', from: 'Prof. Schmid', time: '10:12', subj: 'Klausurtermin IoT verschoben', snip: 'Liebe Studierende, die Klausur „Internet of Things“ findet nicht am 12.02., sondern am 19.02.2027 um 10:00 in Hörsaal B2 statt.',
      body: 'Liebe Studierende,\n\ndie Klausur „Internet of Things“ findet nicht am 12.02., sondern am 19.02.2027 um 10:00 Uhr in Hörsaal B2 statt.\n\nBeste Grüße\nM. Schmid',
      why: [['Rule “Klausur” in subject', 40], ['Folder match → Studium (BM25 0.64)', 14], ['Date + time found', 12], ['Sender domain: university', 10]],
      route: 'studium', cal: 'Move “Klausur IoT” from Fri 12 Feb to Fri 19 Feb 2027, 10:00 · Hörsaal B2' }),
    T({ id: 't3', src: 'slack', from: 'Lena · #jarvis-v2', time: '11:05', subj: 'Can we move the architecture sync to 10:30?', snip: '@benedikt my train is late tomorrow. Could we push the sync to 10:30? Same link.',
      body: '@benedikt my train is late tomorrow. Could we push the sync to 10:30? Same link.',
      why: [['Direct mention', 30], ['Meeting request detected', 18], ['Folder match → Steve (BM25 0.58)', 14]],
      route: 'steve', cal: 'Move “Architecture Sync” Tue 10:00 → 10:30 (slot is free)', draft: 'Sure, moved to 10:30. The invite updates once I approve it in Tandem.' }),
    T({ id: 't2', src: 'outlook', acct: 'Work', from: 'Steuerkanzlei Huber', time: '09:30', subj: 'Rechnung 2026-118 · Jahresabschluss', snip: 'Sehr geehrter Herr Thomas, anbei unsere Rechnung über 380,00 € für den Jahresabschluss. Zahlbar bis 20.12.2026.',
      body: 'Sehr geehrter Herr Thomas,\n\nanbei unsere Rechnung 2026-118 über 380,00 € für den Jahresabschluss 2025. Zahlbar bis 20.12.2026.\n\nMit freundlichen Grüßen\nKanzlei Huber', attach: 'Rechnung-2026-118.pdf',
      why: [['Rule “Rechnung” in subject', 25], ['Attachment: PDF invoice', 15], ['Amount + due date found', 10], ['Known sender', 6]],
      route: 'finance', fin: 'Captured as invoice · 380,00 € · due 20 Dec · tax-deductible', draft: 'Sehr geehrte Damen und Herren,\n\nvielen Dank, die Rechnung ist eingegangen und wird bis zum 20.12. beglichen.\n\nMit freundlichen Grüßen\nBenedikt Thomas' }),
    T({ id: 't4', src: 'whatsapp', from: 'Papa', time: '12:47', subj: 'Sonntag Mittagessen?', snip: 'Kommst du Sonntag zum Essen? Mama macht Rouladen.', body: 'Kommst du Sonntag zum Essen? Mama macht Rouladen.',
      why: [['Favorite contact', 25], ['Personal chat', 15], ['Contains a question', 4]], route: null, draft: 'Ja, gern! Bin um 12 da.' }),
    T({ id: 't6', src: 'gmail', from: 'Hetzner Online', time: '07:02', subj: 'Ihre Rechnung Dezember 2026', snip: 'Ihre Rechnung R0012345678 über 12,49 € steht bereit.', body: 'Ihre Rechnung R0012345678 über 12,49 € steht im Kundenportal bereit.', attach: 'R0012345678.pdf', unread: false,
      why: [['Rule “Rechnung” in subject', 25], ['Attachment: PDF invoice', 15], ['Bulk sender', -10]], route: 'finance', fin: 'Auto-captured · 12,49 € · Cloud hosting' }),
    T({ id: 't5', src: 'github', from: 'EricTechPro/jarvis', time: 'Yesterday', subj: 'Release v0.2.13', snip: 'Gemini Live session resumption, faster sidecar boot, fixes for the hands helper.', body: 'Release v0.2.13\n\n• Gemini Live session resumption\n• Faster sidecar boot\n• Fixes for the hands helper', unread: false,
      why: [['Watched repository', 15], ['Release note', 5], ['Rule: sender *@github.com', -10]], route: 'steve' }),
    T({ id: 't7', src: 'gmail', from: 'Product Hunt Daily', time: 'Yesterday', subj: 'Top 5 launches today', snip: 'Today’s top products, hand-picked for you…', body: 'Today’s top products, hand-picked for you…', unread: false,
      why: [['Header List-Unsubscribe', -40], ['Bulk sender', -10]], route: null }),
    T({ id: 't9', src: 'slack', from: '#general', time: 'Yesterday', subj: 'Lunch order Friday', snip: '@here who’s in for pizza on Friday?', body: '@here who’s in for pizza on Friday?', unread: false,
      why: [['@here broadcast', -5]], route: null }),
  ],
};
J.bucket = (s) => s >= J.inbox.th.priority ? 'priority' : s >= J.inbox.th.reply ? 'reply' : s >= J.inbox.th.fyi ? 'fyi' : 'noise';
const BUCKETS = [['priority', 'Priority'], ['reply', 'Needs reply'], ['fyi', 'FYI'], ['noise', 'Noise'], ['all', 'All']];
const ROUTE = { verein: 'Projects · Verein', studium: 'Projects · Studium', steve: 'Projects · Steve', finance: 'Finance & Admin' };
J.inboxSrc = 'all';
const IB = { tab: 'priority', sel: 't1' };

/* =================== MISSION CONTROL =================== */
J.page('home', {
  title: 'Mission Control', icon: 'home', sub: 'Wed, 9 Dec 2026 · Week 50 · your day across every category',
  askPh: 'Ask about your day… e.g. “what should I prep for tonight?”',
  actions: () => `<button class="btn sm" data-dlg="event">${ic('plus', 13)}Event</button><button class="btn sm" data-dlg="workout">${ic('plus', 13)}Workout</button><button class="btn sm" data-dlg="meal">${ic('plus', 13)}Meal</button>`,
  render() {
    const evs = (J.cal?.events || []).filter((e) => e.day === 2 && (e.rep || !e.wk)).sort((a, b) => a.start - b.start);
    const pri = J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && J.bucket(t.score) !== 'noise' && t.unread).sort((a, b) => b.score - a.score).slice(0, 3);
    const fw = J.fit ? J.fit.weekStats() : { done: 3, goal: 6 };
    const nut = J.fit ? J.fit.dayTotals() : { kcal: 0 }, tgt = J.fit ? J.fit.targets() : { kcal: 2400 };
    const subs = J.fin ? J.fin.subsSoon() : [];
    const sug = J.auto ? J.auto.sugg.filter((s) => !s.gone) : [];
    return `
    <div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px">
      ${J.avatar(J.agents[0], 46)}
      <div class="sp"><div class="lbl">Daily brief · written by Tandem at 07:00</div><div style="font-size:15px;font-weight:600;margin:3px 0 4px;letter-spacing:-.01em">Guten Abend, Benedikt. Tonight is the Vorstandssitzung. Your prep note is ready.</div>
      <div class="small sub">2 mails need you · Readiness 84% · ${J.num(Math.max(0, tgt.kcal - nut.kcal))} kcal left today · Claude Pro renews in 3 days</div></div>
      ${J.cards ? `<button class="btn" data-go="ready">${ic('sparkles', 14)}Review ${J.cards.filter((c) => c.state === 'open').length} prepared</button>` : ''}<button class="btn a" data-go="chat" data-agent="jarvis">${ic('chat', 14)}Talk it through</button>
    </div>
    <div class="grid g3">
      <div class="card span2"><div class="card-h"><h3>${ic('calendar', 15)}Today</h3><button class="btn xs" data-go="calendar">Week view ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:6px">${evs.map((e) => `<div class="row" style="padding:8px 10px;border-radius:9px;background:var(--surface);box-shadow:0 0 0 1px var(--line)">
          <span class="mono tiny muted" style="width:86px">${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</span><span style="width:3px;height:26px;border-radius:2px;background:${J.cal.color(e.cat)}"></span>
          <span class="sp"><b style="font-size:12.5px">${esc(e.title)}</b><span class="tiny muted" style="display:block">${esc(e.loc || J.cal.catName(e.cat))}</span></span>
          ${e.hopIn ? `<button class="btn xs a" data-act="hop-in" data-e="${e.id}">${ic(e.hopIn.kind === 'map' ? 'pin' : 'video', 11)}Hop in</button>` : ''}<button class="btn xs" data-go="calendar" data-open="${e.id}">${ic('hop', 11)}Hop</button></div>`).join('') || '<div class="empty">Nothing today</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('heart', 15)}Readiness</h3><span class="pill g">Watch synced 14:02</span></div>
        <div class="row" style="gap:16px">${J.ring(.84, 92, '84%', 'ready', 'var(--green)')}<div class="col small" style="gap:5px"><span>${ic('moon', 13)} Sleep <b>7h 42m</b></span><span>${ic('activity', 13)} HRV <b>68 ms</b></span><span>${ic('heart', 13)} RHR <b>51 bpm</b></span></div></div>
        <div class="small sub" style="margin-top:10px">${ic('shield', 12)} Guardrails: all clear. No workout changes.</div></div>
      <div class="card"><div class="card-h"><h3>${ic('inbox', 15)}Priority inbox</h3><button class="btn xs" data-go="inbox">Open ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:4px">${pri.map((t) => `<button class="row" style="padding:7px 6px;border-radius:8px;width:100%" data-go="inbox" data-thread="${t.id}">${J.tile(t.src, 20)}<span class="sp" style="min-width:0"><b style="font-size:12px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.subj)}</b><span class="tiny muted">${esc(t.from)}${t.draft ? ' · draft ready' : ''}</span></span><span class="score ${t.score >= 70 ? 'hi' : ''}">${t.score}</span></button>`).join('')}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('dumbbell', 15)}Fitness · W50</h3><button class="btn xs" data-go="fitness">Open ${ic('arrow', 11)}</button></div>
        <div class="row" style="gap:16px">${J.ring(fw.done / fw.goal, 92, `${fw.done}/${fw.goal}`, 'sessions')}<div class="col small" style="gap:5px"><span>Next: <b>Thu · Lower Strength</b></span><span>${J.num(fw.km, 1)} / ${fw.kmGoal} km</span><span class="det">${ic('check', 10, 2.6)} kcal: ${J.num(nut.kcal)} / ${J.num(tgt.kcal)}</span></div></div></div>
      <div class="card"><div class="card-h"><h3>${ic('wallet', 15)}Finance & Admin</h3><button class="btn xs" data-go="finance">Open ${ic('arrow', 11)}</button></div>
        <div class="col small" style="gap:7px"><div class="row"><span class="dot y"></span><span class="sp">2 invoices need review</span><b>392,49 €</b></div>${subs.map((s) => `<div class="row"><span class="dot r"></span><span class="sp">${esc(s.name)} renews in ${s.days} days</span><b>${J.eur(s.price)}</b></div>`).join('')}</div></div>
      <div class="card span2"><div class="card-h"><h3>${ic('sparkles', 15)}Tandem suggests</h3><button class="btn xs" data-go="automations">All suggestions ${ic('arrow', 11)}</button></div>
        <div class="grid g2">${sug.slice(0, 2).map((s) => `<div class="sugg"><b style="font-size:12.5px">${esc(s.title)}</b><span class="small sub">${esc(s.why)}</span><div class="row"><button class="btn xs p" data-act="sugg-ok" data-s="${s.id}">Accept</button><button class="btn xs" data-act="sugg-no" data-s="${s.id}">Dismiss</button></div></div>`).join('') || '<div class="empty">No open suggestions.</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('folder', 15)}Recently changed</h3></div>
        <div class="col small" style="gap:2px">${J.recent.map((r) => `<button class="recent" data-go="projects" data-p="${r.p}" data-file="${r.file}" data-line="${r.line}" title="Open at the changed line"><div class="row"><span class="mono tiny" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.label}</span><span class="tiny muted">${r.t}</span></div><div class="tiny muted">${r.why} · line ${r.line + 1}</div></button>`).join('')}</div></div>
    </div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Today at a glance</div><div class="col small" style="gap:6px"><div class="row"><span class="dot a"></span>3 events · next 19:00</div><div class="row"><span class="dot y"></span>2 drafts awaiting approval</div><div class="row"><span class="dot g"></span>Readiness 84%</div></div></div>`,
  ask: (t) => ({ html: 'Tonight: <b>Vorstandssitzung 19:00</b>. Prep from <span class="mono tiny">Verein/_context/satzung.md</span>: Beitrag stays 36 €, 2 open member questions (one draft is ready). Leave by 18:35 to arrive on time.', steps: ['Read Calendar · today', 'Read Verein folder', 'Checked Inbox drafts'] }),
  prd: {
    goal: 'One screen that answers “what matters today?” across calendar, inbox, fitness, health, finance and suggestions. It is the default home and the same summary feeds iPhone and CarPlay.',
    functions: ['Daily brief written by Tandem at a set time (default 07:00), refreshed on demand', 'Today timeline with Hop In / Hop buttons per event', 'Top 3 priority threads by deterministic score, with draft status', 'Readiness ring + guardrail status from Health & Sleep', 'Fitness week ring, next workout, kcal left (computed in code)', 'Finance: invoices to review + renewals within 7 days', 'Automation suggestions with Accept / Dismiss', 'Quick-add: Event, Workout, Meal'],
    data: ['Reads only. Every card is a view over the category stores', 'Daily brief stored as Markdown in the Second Brain (_context/daily/2026-12-09.md)'],
    notify: ['Brief ready (07:00, silent)', 'Cards animate in on load; counters update live'],
    context: ['activeView: "home"', 'selection: the card you clicked (event / thread / suggestion)'],
    decisions: ['Q1 → B: Mission Control replaces “Visual Map” as home'],
  },
});

/* =================== AGENT CHAT =================== */
J.threads = {
  jarvis: [
    { day: 'Today' },
    { who: 'me', t: '08:02', text: 'Was steht heute an?' },
    { who: 'jarvis', t: '08:02', text: 'Guten Morgen Benedikt. Heute: 3 Termine, 2 Priority-Mails, Readiness 84%.\n• 12:00 Lunch mit Lena\n• 19:00 Vorstandssitzung Verein, Prep liegt bereit\n• Markus fragt nach dem Beitrag 2027, Entwurf ist fertig', steps: ['Checked Calendar', 'Read Inbox · Priority', 'Read Health · last night'] },
    { who: 'me', t: '09:14', text: '@Verein-Assistent beantworte Markus bitte auf Basis der Satzung' },
    { who: 'jarvis', t: '09:14', text: 'Handed off to Verein-Assistent as a Parallel Subagent. It runs in its own sandbox and can only read Verein/.', card: { agent: 'verein', lane: 'lv', title: 'Reply to Markus Weber · Beitrag 2027', go: 'inbox', thread: 't1' } },
    { who: 'me', t: '11:30', text: 'Wenn das Architecture Sync morgen länger geht, schieb meinen Lauf auf 19:00' },
    { who: 'jarvis', t: '11:31', text: 'Done. If Tuesday’s 10:00 sync runs past 11:15, I move the Zone 2 Run to 19:00 and ask you first.', steps: ['Read Calendar · Tue', 'Drafted an automation (needs your OK)'] },
  ],
  verein: [
    { day: 'Today' },
    { who: 'jarvis', t: '09:14', text: '@Verein-Assistent Markus Weber fragt nach Beitrag 2027 und SEPA. Bitte Entwurf aus der Satzung.' },
    { who: 'verein', t: '09:15', text: 'Entwurf erstellt. Quelle: _context/satzung.md (§4 Beitrag 36 €, fällig 31.03.) und mitglieder-faq.md (SEPA, Mahnung nach 30 Tagen). Wartet auf deine Freigabe im Inbox.', steps: ['Read _context/satzung.md', 'Read _context/mitglieder-faq.md', 'Used skill antwort-mitglied'] },
  ],
  coach: [
    { day: 'Monday' },
    { who: 'coach', t: '07:20', text: 'Week 50 plan is in _context/fitness/2026-w50.md. 6 sessions, 40 km goal. Protein target 157 g/day from your 78.4 kg.', steps: ['Read Health · weight trend', 'Wrote _context/fitness/2026-w50.md'] },
    { who: 'me', t: '07:41', text: 'Bench felt heavy today, RPE 9 on the last set' },
    { who: 'coach', t: '07:41', text: 'Logged. Next upper session: keep 80 kg for 4×8 and aim for RPE 8 before adding 2.5 kg.', steps: ['Updated Mon · Upper Strength'] },
  ],
};
J.typing = null;
const nameOf = (id) => id === 'me' ? 'Benedikt' : (J.agents.find((a) => a.id === id) || { name: id }).name;
function msgHtml(m) {
  if (m.day) return `<div class="daysep">${esc(m.day)}</div>`;
  const a = m.who === 'me' ? { id: 'me' } : J.agents.find((x) => x.id === m.who) || J.agents[0];
  const txt = esc(m.text).replace(/@([A-ZÄÖÜa-zäöü][\wäöü-]*(?: Coach)?)/g, '<span class="at">@$1</span>');
  let card = '';
  if (m.card) {
    const l = J.lanes.find((x) => x.id === m.card.lane) || { status: 'running', pct: 30 };
    const ag = J.agents.find((x) => x.id === m.card.agent) || J.agents[0];
    card = `<div class="subcard"><div class="row">${J.avatar(ag, 22)}<b style="font-size:12.5px" class="sp">${esc(ag.name)} · Parallel Subagent</b><span class="pill ${l.status === 'done' ? 'g' : 'a'}">${l.status === 'done' ? 'Done' : 'Running'}</span></div>
      <div class="small">${esc(m.card.title)}</div><div class="bar ${l.status === 'done' ? 'g' : ''}"><i style="width:${l.pct}%"></i></div>
      <div class="row tiny muted">${ic('shield', 11)}<span class="sp">${esc(ag.sandbox || 'Strands Box')}</span>${l.status === 'done' && m.card.go ? `<button class="btn xs" data-go="${m.card.go}" ${m.card.thread ? `data-thread="${m.card.thread}"` : ''}>Open result ${ic('arrow', 10)}</button>` : ''}</div></div>`;
  }
  return `<div class="msg ${m.who === 'me' ? 'me' : ''}"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(nameOf(m.who))}</b><span>${m.t}</span></div><div class="m-text">${txt}</div>${m.steps ? `<div class="steps">${m.steps.map((s) => `<span class="step">${ic('check', 11, 2.4)}${esc(s)}</span>`).join('')}</div>` : ''}${card}</div></div>`;
}
J.msgHtml = msgHtml;
J.chatSend = (text) => {
  const id = J.S.agent, th = J.threads[id] || (J.threads[id] = []);
  const now = new Date().toTimeString().slice(0, 5);
  th.push({ who: 'me', t: now, text });
  J.typing = id; J.thinkLbl = text.includes('@') ? 'handing off' : id === 'coach' ? 'reading Health and Calendar' : id === 'verein' ? 'searching Verein/' : 'reading Calendar and Inbox'; J.renderStage(true);
  const target = J.agents.find((a) => a.id !== id && text.includes('@' + a.name));
  setTimeout(() => {
    J.typing = null;
    if (target) {
      const lane = J.addLane(`${target.name} · Handoff`, target.name, text.replace('@' + target.name, '').trim().slice(0, 60) || 'Working on your request');
      lane.done = `${target.name} finished: result posted in its DM`; lane.speed = .5;
      lane.onDone = () => { (J.threads[target.id] = J.threads[target.id] || []).push({ who: target.id, t: new Date().toTimeString().slice(0, 5), text: 'Done. Here is what I found, grounded in my scoped folders only.', steps: ['Read scoped context', 'Posted result'] }); target.unread = (target.unread || 0) + 1; J.refresh(); };
      th.push({ who: id, t: now, text: `Handed off to ${target.name} as a Parallel Subagent. It works in its own sandbox and reports back here.`, card: { agent: target.id, lane: lane.id, title: text.replace('@' + target.name, '').trim() || 'Task', go: 'chat' } });
    } else th.push({ who: id, t: now, ...J.agentReply(id, text) });
    J.renderStage(true); J.refresh();
  }, 1100);
};
J.agentReply = (id, t) => {
  const l = t.toLowerCase();
  if (id === 'coach') return /lauf|run|long/.test(l) ? { text: 'Saturday Long Run: 16 km at Zone 2, pace 5:50–6:10 /km, start 09:00. Readiness forecast is fine. Added to Calendar as planned.', steps: ['Read Health · readiness', 'Read Calendar · Sat', 'Updated Fitness plan'] } : { text: 'Logged. I keep the numbers in code. Want me to adjust this week’s goals?', steps: ['Updated Fitness'] };
  if (id === 'verein') return { text: 'Ich habe nur im Ordner Verein/ nachgesehen. Dazu steht in _context/satzung.md nichts Konkretes. Soll ich eine Notiz in _research/ anlegen?', steps: ['Searched Verein/_context'] };
  if (id === 'jarvis') return /heute|today|termin|tag/.test(l) ? { text: 'Heute noch: 19:00 Vorstandssitzung (Prep fertig). Ein Entwurf wartet auf dich im Inbox.', steps: ['Checked Calendar', 'Checked Inbox'] } : { text: 'Erledigt. Ich habe den aktuellen App-Kontext mitgenutzt und nichts ohne deine Freigabe gesendet.', steps: ['Read in-app context'] };
  const a = J.agents.find((x) => x.id === id);
  return { text: `I work as “${a.role}”. I can only reach: ${a.scopes.join(', ')}. Tell me what to do.`, steps: ['Loaded role + scopes'] };
};
J.page('chat', {
  title: () => nameOf(J.S.agent), icon: 'chat', flush: true,
  sub: () => { const a = J.agents.find((x) => x.id === J.S.agent); return a ? esc(a.role) : ''; },
  onGo: (o) => { if (o.agent) J.S.agent = o.agent; const a = J.agents.find((x) => x.id === J.S.agent); if (a) a.unread = 0; },
  actions: () => `<button class="btn sm" data-dlg="agent">${ic('plus', 13)}New agent</button>`,
  render() {
    const a = J.agents.find((x) => x.id === J.S.agent) || J.agents[0];
    const th = J.threads[a.id] || [];
    return `<div class="chat"><div class="chat-h">${J.avatar(a, 36)}<div class="sp" style="min-width:0"><div class="row"><b style="font-size:14px">${esc(a.name)}</b>${a.pinned ? '<span class="pill a">Main</span>' : '<span class="pill">Role agent</span>'}<span class="pill">${esc(a.model)}</span></div><div class="tiny muted" style="margin-top:2px">${ic('shield', 11)} ${esc(a.sandbox)} · can reach: ${esc(a.scopes.join(', '))}</div></div>
      <div class="row">${J.agents.filter((x) => x.id !== a.id).map((x) => `<button class="btn xs" data-act="handoff" data-name="${esc(x.name)}" title="Hand off with @mention">@${esc(x.name.split(' ')[0])}</button>`).join('')}</div></div>
      <div class="msgs" data-chat="${J.S.chat}" data-keep="msgs" id="msgs">${th.map(msgHtml).join('')}${J.typing === a.id ? `<div class="msg"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(a.name)}</b></div><div class="think">${J.orbSvg(16)}<span class="tx">Thinking · ${esc(J.thinkLbl || 'reading context')}</span></div></div></div>` : ''}${!th.length ? `<div class="empty">New conversation with ${esc(a.name)}.</div>` : ''}</div></div>`;
  },
  after: () => { const m = $('#msgs'); if (m) m.scrollTop = m.scrollHeight; },
  context: () => { const a = J.agents.find((x) => x.id === J.S.agent) || J.agents[0]; return `<div class="card"><div class="lbl" style="margin-bottom:8px">Agent sandbox</div><div class="col small" style="gap:6px"><div class="row">${ic('shield', 13)}<span>${esc(a.sandbox)}</span></div><div class="row">${ic('folder', 13)}<span>${esc(a.scopes.join(', '))}</span></div><div class="row">${ic('lock', 13)}<span>Credentials injected by the box, never visible to the agent</span></div></div></div>`; },
  prd: {
    goal: 'Slack/Grok-style chat with the main Tandem agent and any number of role agents. Each agent has its own DM and its own sandbox. Main Tandem hands work to them with @mentions; the handoff runs as a Parallel Subagent.',
    functions: ['DM per agent; Main Tandem pinned on top', '+ New agent: name, role, model, avatar, scopes, sandbox policy', '@mention autocomplete → handoff card with live progress → result link', 'Tool steps shown as plain-language chips (never raw tool names)', '4 chat styles: Slack · Grok · Bubbles · Compact (Settings → Chat & Avatar)', 'Voice: orb in the composer starts Gemini Live; transcript lands in the thread'],
    data: ['Threads stored per agent in ~/Tandem/Data/sessions/<agent>/', 'Agent definitions in ~/Tandem/Agents/<slug>/AGENT.md (role, model, scopes, policy)'],
    notify: ['Typing indicator', 'Handoff card progress bar; toast when the subagent finishes', 'Unread badge on the agent in the sidebar'],
    context: ['activeView: "chat", agent id', 'Main Tandem also receives the last selection from other pages'],
    decisions: ['Q2 → C: DM per agent + @mention handoff', 'Each agent runs in its own Strands Box sandbox (Dogwood default-deny, credential injection)'],
    open: ['Can role agents message each other directly, or only through Main Tandem?'],
  },
});
J.act['chat-style'] = (el) => { J.S.chat = el.dataset.v; J.save(); J.refresh(); };
J.act['handoff'] = (el) => { const i = $('#ask-in'); i.value = '@' + el.dataset.name + ' '; i.focus(); };
J.dlg('agent', {
  page: 'chat', title: 'New agent', sub: 'The agent gets its own DM and its own Strands Box sandbox. Main Tandem can hand work to it with @mentions.',
  tool: 'spawn_agent(name, role, model, avatar, scopes[], sandbox_policy)', ok_label: 'Create agent', gate: 'Agents never see your credentials; the sandbox injects them per call.',
  fields: [
    { type: 'row', items: [{ k: 'name', label: 'Name', ph: 'e.g. Inbox Butler' }, { k: 'model', label: 'Model', type: 'select', opts: ['Claude Sonnet', 'Gemini Flash', 'Gemini Pro', 'ChatGPT', 'Local · Ollama'] }] },
    { k: 'role', label: 'Role', type: 'select', opts: ['Drafts replies for a project', 'Researcher (read-only)', 'Fitness & nutrition coach', 'Finance clerk', 'Custom…'] },
    { k: 'color', label: 'Avatar color', type: 'seg', opts: [['#4F46E5', '● Indigo'], ['#DB2777', '● Pink'], ['#059669', '● Green'], ['#D97706', '● Amber']], val: '#4F46E5' },
    { k: 'scopes', label: 'Can reach', type: 'checks', opts: ['Inbox', 'Calendar', 'Fitness', 'Health & Sleep', 'Finance & Admin', 'Projects', 'Automations'], val: ['Projects'] },
    { k: 'policy', label: 'Sandbox policy', type: 'select', opts: ['Strands Box · default-deny network', 'Strands Box · allow listed domains', 'Strands Box · read-only filesystem'] },
  ],
  ok(v) {
    const name = v.name.trim() || 'New Agent';
    const a = { id: 'a' + J.uid(), name, role: v.role, model: v.model, av: name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(), color: v.color, scopes: v.scopes.length ? v.scopes : ['Projects'], sandbox: v.policy };
    J.agents.push(a); J.threads[a.id] = [{ day: 'Today' }, { who: a.id, t: new Date().toTimeString().slice(0, 5), text: `Hi, I’m ${name}. Role: ${v.role}. I can reach ${a.scopes.join(', ')} and nothing else.`, steps: ['Sandbox created', 'Role loaded'] }];
    J.go('chat', { agent: a.id }); J.toast({ kind: 'ok', title: 'Agent created', body: `${name} runs in its own sandbox.` });
  },
});

/* =================== INBOX =================== */
const visible = () => J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && (J.inboxSrc === 'all' || t.src === J.inboxSrc));
J.page('inbox', {
  title: 'Inbox', icon: 'inbox', flush: true,
  sub: () => `Unified · ${J.S.sources.length} sources · scored by code before any AI`,
  badge: () => null,
  onGo: (o) => { if (o.src) J.inboxSrc = o.src; if (o.thread) { const t = J.inbox.threads.find((x) => x.id === o.thread); if (t) { IB.sel = t.id; IB.tab = J.bucket(t.score); J.inboxSrc = 'all'; } } },
  actions: () => `<button class="btn sm" data-dlg="rules">${ic('filter', 13)}Triage rules</button><button class="btn sm p" data-dlg="compose">${ic('pencil', 13)}Compose</button>`,
  askPh: 'Ask about the inbox… e.g. “summarize unread” or “why is this priority?”',
  render() {
    const all = visible(); const list = all.filter((t) => IB.tab === 'all' || J.bucket(t.score) === IB.tab).sort((a, b) => b.score - a.score);
    if (!list.find((t) => t.id === IB.sel) && list[0]) IB.sel = list[0].id;
    const t = J.inbox.threads.find((x) => x.id === IB.sel);
    J.setCtx({ activeView: 'inbox', selection: t ? { type: 'thread', id: t.id, label: t.subj, score: t.score, route: t.route } : null });
    return `<div class="ilist"><div class="ilist-h"><div class="seg sm" style="width:100%">${BUCKETS.map(([k, l]) => { const n = k === 'all' ? all.length : all.filter((x) => J.bucket(x.score) === k).length; return `<button class="${IB.tab === k ? 'on' : ''}" data-act="ib-tab" data-v="${k}" style="flex:1;justify-content:center">${l}<span class="tiny muted">${n}</span></button>`; }).join('')}</div>
      <div class="chips"><button class="chip ${J.inboxSrc === 'all' ? 'on' : ''}" data-act="ib-src" data-v="all">All</button>${J.S.sources.map((s) => `<button class="chip ${J.inboxSrc === s ? 'on' : ''}" data-act="ib-src" data-v="${s}">${J.tile(s, 14)}${J.APPS[s].name}</button>`).join('')}</div></div>
      <div class="ilist-b" data-keep="il">${list.map((x) => `<button class="th ${x.id === IB.sel ? 'on' : ''} ${x.unread ? 'unread' : ''}" data-act="ib-sel" data-t="${x.id}">${J.tile(x.src, 26)}<div style="min-width:0;flex:1"><div class="t1"><b>${esc(x.from)}</b><span class="tiny muted">${x.time}</span></div><div class="t2">${esc(x.subj)}</div><div class="t3">${esc(x.snip)}</div><div class="row" style="margin-top:6px;gap:5px"><span class="score ${x.score >= 70 ? 'hi' : x.score < 0 ? 'lo' : ''}">${x.score}</span>${x.route ? `<span class="pill">${esc(ROUTE[x.route])}</span>` : ''}${x.draft && !x.sent ? '<span class="pill a">Draft</span>' : ''}${x.sent ? '<span class="pill g">Sent</span>' : ''}</div></div></button>`).join('') || '<div class="empty">Nothing here. Noise is never deleted, only filtered.</div>'}</div></div>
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
  return `<div><div class="row" style="gap:10px;margin-bottom:6px">${J.tile(t.src, 28)}<div class="sp"><b style="font-size:13px">${esc(t.from)}</b><div class="tiny muted">${J.APPS[t.src].name}${t.acct ? ' · ' + t.acct : ''} · ${t.time}</div></div><span class="pill ${b === 'priority' ? 'a' : b === 'noise' ? '' : 'y'}">${BUCKETS.find((x) => x[0] === b)[1]}</span><span class="score ${t.score >= 70 ? 'hi' : ''}">score ${t.score}</span></div>
    <h2 style="font-size:19px;letter-spacing:-.02em;margin:10px 0 2px">${esc(t.subj)}</h2>
    ${t.route ? `<div class="row small sub" style="margin-top:6px">${ic('hop', 13)}Routed to <button class="chip" data-act="ib-route" data-r="${t.route}">${esc(ROUTE[t.route])}</button></div>` : ''}</div>
    <div class="card flat"><div class="mailbody">${esc(t.body)}</div>${t.attach ? `<div class="row" style="margin-top:12px"><span class="chip">${ic('doc', 12)}${esc(t.attach)}</span></div>` : ''}</div>
    ${t.cal ? `<div class="card" style="box-shadow:0 0 0 1px var(--accent)"><div class="card-h"><h3>${ic('calendar', 14)}Calendar proposal</h3><span class="pill a">needs approval</span></div><div class="small" style="margin-bottom:10px">${esc(t.cal)}</div><div class="row"><button class="btn sm a" data-act="ib-cal" data-t="${t.id}">Approve change</button><button class="btn sm" data-go="calendar">Open Calendar</button></div></div>` : ''}
    ${t.fin ? `<div class="card"><div class="card-h"><h3>${ic('receipt', 14)}Finance & Admin</h3><span class="pill y">Needs review</span></div><div class="small" style="margin-bottom:10px">${esc(t.fin)}</div><button class="btn sm" data-go="finance">Review in Finance ${ic('arrow', 11)}</button></div>` : ''}
    ${t.draft ? (t.sent ? `<div class="card"><div class="row grn">${ic('check', 15, 2.4)}<b>Sent via ${J.APPS[t.src].name} at ${t.sent}</b></div>${t.styleNote ? `<div class="small sub" style="margin-top:6px">${ic('brain', 12)} Style note saved for the drafting agent: “${esc(t.styleNote)}”</div>` : ''}</div>`
      : `<div class="card draft" id="draft"><div class="card-h"><h3>${ic('sparkles', 14)}Draft reply</h3><span class="tiny muted">${t.skill ? `skill: ${esc(t.skill)}` : 'Tandem'}</span></div>
      <textarea data-in="draft" data-t="${t.id}">${esc(t.edit ?? t.draft)}</textarea>
      ${t.cites ? `<div class="chips" style="margin-top:8px"><span class="tiny muted">Grounded in</span>${t.cites.map((c) => `<button class="chip mono" style="font-size:10.5px" data-go="projects" data-p="${t.route}" data-file="${c.split('/').slice(1).join('/')}">${ic('doc', 11)}${esc(c)}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn a" data-act="ib-send" data-t="${t.id}">${ic('send', 13)}Approve & Send</button><button class="btn" data-act="ib-regen">${ic('refresh', 13)}Regenerate</button><span class="sp"></span><button class="btn ghost danger" data-act="ib-discard" data-t="${t.id}">Discard</button></div>
      <div class="tiny muted" style="margin-top:8px">${ic('shield', 11)} Tandem never sends on its own. Your edits teach the drafting agent your style.</div></div>`) : ''}`;
}
J.act['ib-tab'] = (el) => { IB.tab = el.dataset.v; J.renderStage(true); J.refresh(); };
J.act['ib-src'] = (el) => { J.inboxSrc = el.dataset.v; J.refresh(); };
J.act['ib-sel'] = (el) => { IB.sel = el.dataset.t; const t = J.inbox.threads.find((x) => x.id === IB.sel); t.unread = false; J.refresh(); };
J.act['ib-route'] = (el) => { const r = el.dataset.r; if (r === 'finance') J.go('finance'); else J.go('projects', { p: r }); };
J.inp['draft'] = (el) => { const t = J.inbox.threads.find((x) => x.id === el.dataset.t); t.edit = el.value; };
J.act['ib-send'] = (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t); const card = $('#draft');
  card.classList.add('sent');
  J.fly(el, `.th[data-t="${t.id}"]`, 'Sent ✓');
  setTimeout(() => {
    t.sent = new Date().toTimeString().slice(0, 5);
    if (t.edit && t.edit !== t.draft) t.styleNote = t.edit.length < t.draft.length ? 'You prefer shorter replies here' : 'You add more detail for this sender';
    J.refresh();
    J.toast({ kind: 'ok', title: 'Sent', body: `Reply to ${t.from} sent via ${J.APPS[t.src].name}.` });
    if (t.styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: t.styleNote + '. Used in future drafts.' }), 700);
  }, 600);
};
J.act['ib-regen'] = () => J.toast({ kind: 'ok', title: 'Regenerating', body: 'New draft from the same folder context.' });
J.act['ib-discard'] = (el) => { const t = J.inbox.threads.find((x) => x.id === el.dataset.t); t.draft = null; J.refresh(); J.toast({ kind: 'ok', title: 'Draft discarded' }); };
J.act['ib-cal'] = (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t);
  J.confirm({ title: 'Approve calendar change?', body: esc(t.cal) + '. Attendees get an update from your account.', tool: 'update_event(id, start, notify_attendees=true)', ok() { t.cal = null; if (t.id === 't3' && J.cal) { const e = J.cal.events.find((x) => x.id === 'e3'); if (e) e.start = 10.5; } J.refresh(); J.toast({ kind: 'ok', title: 'Calendar updated', body: 'Change saved and attendees notified.', go: 'calendar' }); } });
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
J.act['rule-del'] = (el) => { J.inbox.rules.splice(+el.dataset.i, 1); J.dialog('rules', { _nofocus: 1 }); };
J.act['rule-add'] = () => { const v = J.dlgVals(); if (!v.kw) return; J.inbox.rules.push({ kw: v.kw, where: v.where, w: +v.w, route: v.route }); J.dialog('rules', { _nofocus: 1 }); };
J.act['tog-only'] = (el) => el.classList.toggle('on');
})();
