/* Calendar (Hop field) · Fitness (workouts, nutrition, templates, goals) · Health & Sleep */
(() => {
'use strict';
const { ic, esc, $ } = J;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], DATES = [7, 8, 9, 10, 11, 12, 13], TODAY = 2;

/* =================== CALENDAR =================== */
const CATS = { work: ['Work', '#3B82F6'], fitness: ['Fitness', '#10B981'], verein: ['Verein', '#EC4899'], studium: ['Studium', '#818CF8'], finance: ['Finance', '#F59E0B'], personal: ['Personal', '#A1A1AA'], focus: ['Deep work', '#14B8A6'] };
const E = (o) => ({ att: 0, src: 'gcal', hopTo: [], wk: 0, ...o });
J.cal = {
  color: (c) => (CATS[c] || CATS.personal)[1], catName: (c) => (CATS[c] || CATS.personal)[0],
  events: [
    E({ id: 'e1', rep: true, day: 0, start: 7, dur: 1, title: 'Upper Strength', cat: 'fitness', src: 'jarvis', hopTo: [{ l: 'Workout plan', s: 'Fitness · Mon', go: 'fitness' }] }),
    E({ id: 'e2', day: 0, start: 10, dur: 1.5, title: 'Vorlesung IoT', cat: 'studium', src: 'acal', loc: 'Hörsaal B2', hopIn: { kind: 'map', l: 'Navigate · Hörsaal B2' }, hopTo: [{ l: 'Studium folder', s: 'Projects', go: 'projects', p: 'studium' }] }),
    E({ id: 'e3', day: 1, start: 10, dur: 1, title: 'Architecture Sync · Tandem v2', cat: 'work', att: 3, hopIn: { kind: 'video', l: 'Join Google Meet' }, hopTo: [{ l: 'Steve project', s: 'AGENTS.md', go: 'projects', p: 'steve' }, { l: 'Lena · move to 10:30?', s: 'Inbox · Slack', go: 'inbox', thread: 't3' }] }),
    E({ id: 'e4', day: 1, start: 18.5, dur: 0.83, title: 'Zone 2 Run · 8 km', cat: 'fitness', src: 'jarvis', hopTo: [{ l: 'Workout detail', s: 'Fitness · Tue', go: 'fitness' }] }),
    E({ id: 'e5', rep: true, day: 2, start: 7, dur: 0.5, title: 'Mobility & Core', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e6', day: 2, start: 12, dur: 1, title: 'Lunch mit Lena', cat: 'personal', loc: 'Café Luitpold', hopIn: { kind: 'map', l: 'Navigate · Café Luitpold (9 min)' } }),
    E({ id: 'e7', day: 2, start: 19, dur: 1.5, title: 'Vorstandssitzung Verein', cat: 'verein', att: 6, loc: 'Vereinsheim Weichs', hopIn: { kind: 'map', l: 'Navigate · Vereinsheim (14 min)' },
      hopTo: [{ l: 'Verein folder', s: '_context/satzung.md', go: 'projects', p: 'verein', file: '_context/satzung.md' }, { l: 'Markus · Beitrag 2027', s: 'Inbox · draft ready', go: 'inbox', thread: 't1' }, { l: 'Prep: Vereinsfest 2027', s: '_research/vereinsfest-2027.md', go: 'projects', p: 'verein', file: '_research/vereinsfest-2027.md' }],
      prep: ['Beitrag bleibt 36 € (Protokoll 03.11.)', '2 offene Mitgliederfragen, 1 Entwurf fertig', 'Vereinsfest 2027: Zelt, Musik, Genehmigung offen'] }),
    E({ id: 'e8', rep: true, day: 3, start: 7, dur: 0.83, title: 'Lower Strength', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e9', day: 3, start: 14, dur: 0.75, title: 'CRM Demo · Finanzexperten', cat: 'work', att: 2, hopIn: { kind: 'video', l: 'Join Zoom' }, hopTo: [{ l: 'Finanzexperten-CRM', s: 'Projects', go: 'projects', p: 'crm' }] }),
    E({ id: 'e10', rep: true, day: 4, start: 7, dur: 0.75, title: 'Indoor Cycling', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e11', day: 4, start: 9, dur: 3, title: 'Deep Work · Tandem Workspace', cat: 'focus', src: 'jarvis', guard: 'Protected focus block. Tandem declines new meetings here.', hopTo: [{ l: 'Steve project', s: 'Projects', go: 'projects', p: 'steve' }] }),
    E({ id: 'e12', day: 4, start: 17, dur: 0.5, title: 'Call Steuerkanzlei Huber', cat: 'finance', att: 1, hopIn: { kind: 'call', l: 'Call Kanzlei Huber' }, hopTo: [{ l: 'Rechnung 2026-118', s: 'Finance & Admin', go: 'finance' }, { l: 'Mail from Kanzlei', s: 'Inbox · Outlook', go: 'inbox', thread: 't2' }] }),
    E({ id: 'e13', day: 5, start: 9, dur: 1.67, title: 'Long Run · 16 km', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e14', rep: true, day: 6, start: 10, dur: 1.5, title: 'Fußball', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'w1', wk: -1, day: 1, start: 16, dur: 1, title: 'Zahnarzt Dr. Brandl', cat: 'personal', src: 'acal', loc: 'Pfaffenhofen' }),
    E({ id: 'w2', wk: -1, day: 3, start: 19, dur: 2, title: 'Mitgliederversammlung', cat: 'verein', att: 24, loc: 'Vereinsheim Weichs' }),
    E({ id: 'w3', wk: 1, day: 0, start: 10, dur: 1.5, title: 'Vorlesung IoT · letzte vor Weihnachten', cat: 'studium', src: 'acal', loc: 'Hörsaal B2' }),
    E({ id: 'w4', wk: 1, day: 2, start: 21, dur: 0.5, title: 'Abgabe IoT-Projektbericht', cat: 'studium', src: 'jarvis' }),
    E({ id: 'w5', wk: 1, day: 2, start: 14, dur: 1, title: 'Sprint Review · Tandem v2', cat: 'work', att: 4, hopIn: { kind: 'video', l: 'Join Google Meet' } }),
    E({ id: 'w6', wk: 1, day: 4, start: 19, dur: 3, title: 'Weihnachtsfeier Verein', cat: 'verein', att: 40, loc: 'Vereinsheim Weichs' }),
    E({ id: 'w7', wk: 2, day: 3, start: 16, dur: 6, title: 'Heiligabend bei den Eltern', cat: 'personal', src: 'acal' }),
    E({ id: 'w8', wk: 2, day: 0, start: 9, dur: 2, title: 'Steuer-Unterlagen sortieren', cat: 'finance', src: 'jarvis' }),
    E({ id: 'w9', wk: 3, day: 3, start: 20, dur: 4, title: 'Silvester', cat: 'personal', src: 'acal' }),
    E({ id: 'e15', day: 6, start: 13, dur: 2, title: 'Mittagessen bei den Eltern', cat: 'personal', src: 'acal', hopTo: [{ l: 'Papa · WhatsApp', s: 'Inbox', go: 'inbox', thread: 't4' }] }),
  ],
};
const CS = { open: null, view: 'week', wk: 0 };
const inW = (x) => x.rep || x.wk === CS.wk;
const wkDate = (i) => new Date(2026, 11, 7 + CS.wk * 7 + i);
const isoWk = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dLbl = (i) => { const d = wkDate(i); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const isToday = (i) => CS.wk === 0 && i === TODAY;
const wkSub = () => { const a = wkDate(0), b = wkDate(6); return `Week ${isoWk(a)} · ${a.getDate()}${a.getMonth() !== b.getMonth() ? ' ' + MON[a.getMonth()] : ''}–${b.getDate()} ${MON[b.getMonth()]} ${b.getFullYear()}${CS.wk === 0 ? ' · this week' : CS.wk === 1 ? ' · next week' : CS.wk === -1 ? ' · last week' : ''}`; };
const RH = 46; let H0 = 7, H1 = 22;
const calRange = () => { H0 = J.S.calH0 ?? 7; H1 = J.S.calH1 ?? 22; };
const srcName = { gcal: 'Google Calendar', acal: 'Apple Calendar', jarvis: 'Tandem plan' };
const offHours = () => { const a = Math.max(0, (J.S.workH0 ?? 9) - H0), b = Math.max(0, H1 - (J.S.workH1 ?? 18)); return `${a ? `<div class="offh" style="top:0;height:${a * RH}px"></div>` : ''}${b ? `<div class="offh" style="bottom:0;height:${b * RH}px"></div>` : ''}`; };
function nextFree(e) {
  const others = J.cal.events.filter((x) => x.day === e.day && x.id !== e.id && (x.rep || e.rep || x.wk === e.wk));
  const w0 = J.S.workH0 ?? 9, w1 = J.S.workH1 ?? 18, inWork = e.day < 5 && e.start >= w0 && e.start < w1; // work events stay in working hours, evening ones in the visible range
  const end = inWork ? Math.min(H1, w1) : H1;
  for (let s = e.start + 0.25; s + e.dur <= end; s += 0.25) if (!others.some((o) => s < o.start + o.dur && o.start < s + e.dur)) return s;
  return null;
}
function applyShift(e, day, start) {
  const oldTop = (e.start - H0) * RH, oldDay = e.day;
  e.day = day; e.start = start; J.refresh();
  const el = $(`.ev[data-e="${e.id}"]`);
  if (el && oldDay === day) { el.style.transition = 'none'; el.style.top = oldTop + 'px'; void el.offsetWidth; el.style.transition = ''; el.style.top = ((start - H0) * RH) + 'px'; }
}
J.calShift = (e, mode) => {
  let day = e.day, start = e.start;
  if (mode === '15') start += .25; else if (mode === '30') start += .5; else if (mode === 'tomorrow') day = Math.min(6, day + 1);
  else if (mode === 'free') { const s = nextFree(e); if (s == null) return J.toast({ kind: 'warn', title: 'No free slot left today' }); start = s; }
  const label = `${DAYS[day]} ${J.hhmm(start)}`;
  if (e.att) J.confirm({ title: `Move to ${label}?`, body: `“${esc(e.title)}” has ${e.att} attendee${e.att > 1 ? 's' : ''}. They get an update from your account. Nothing is sent without this approval.`, tool: `update_event("${e.id}", start="${label}", notify_attendees=true)`, ok_label: 'Approve & notify', ok() { applyShift(e, day, start); J.toast({ kind: 'ok', title: 'Event moved', body: `${e.title} → ${label}. ${e.att} attendees notified.` }); } });
  else { applyShift(e, day, start); J.toast({ kind: 'ok', title: 'Event moved', body: `${e.title} → ${label}` }); }
};
function evDrawer(e) {
  const hi = e.hopIn ? `<button class="hopin" data-act="hop-in" data-e="${e.id}">${ic(e.hopIn.kind === 'map' ? 'pin' : e.hopIn.kind === 'call' ? 'chat' : 'video', 15)}${esc(e.hopIn.l)}</button>` : `<button class="hopto" data-dlg="event" data-edit="${e.id}">${ic('plus', 13)}Add a call link or place</button>`;
  return `<div class="sdrawer"><div class="sdh"><span style="width:4px;align-self:stretch;border-radius:2px;background:${J.cal.color(e.cat)}"></span><div class="sp"><b style="font-size:15px;letter-spacing:-.01em">${esc(e.title)}</b><div class="small sub" style="margin-top:3px">${DAYS[e.day]}, ${DATES[e.day]} Dec · ${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</div><div class="row tiny muted" style="margin-top:5px">${e.src === 'jarvis' ? ic('sparkles', 11) : J.tile(e.src, 13)}${srcName[e.src]} · ${J.cal.catName(e.cat)}</div></div><button class="ib sm" data-act="cal-close">${ic('x', 14)}</button></div>
    <div class="sdb">
      <div class="hop"><div class="row"><b style="font-size:12.5px" class="sp">${ic('hop', 14)} Hop field</b><span class="kbd">H</span></div>
        <div class="hrow"><span class="lbl">Hop in</span>${hi}</div>
        <div class="hrow"><span class="lbl">Hop to context</span>${e.hopTo.length ? e.hopTo.map((h, i) => `<button class="hopto" data-act="hop-to" data-e="${e.id}" data-i="${i}">${ic(h.go === 'inbox' ? 'inbox' : h.go === 'projects' ? 'folder' : h.go === 'finance' ? 'wallet' : 'dumbbell', 14)}<b style="font-size:12px">${esc(h.l)}</b><span class="sp">${esc(h.s)}</span></button>`).join('') : '<span class="tiny muted">No linked context yet. Tandem links threads and notes automatically when it finds a match.</span>'}</div>
        <div class="hrow"><span class="lbl">Quick hop time ${e.att ? `· asks before notifying ${e.att}` : ''}</span><div class="row" style="flex-wrap:wrap;gap:6px">${[['15', '+15m'], ['30', '+30m'], ['free', 'Next free'], ['tomorrow', 'Tomorrow']].map(([m, l]) => `<button class="btn sm" data-act="cal-shift" data-e="${e.id}" data-m="${m}">${l}</button>`).join('')}</div></div>
      </div>
      ${e.loc ? `<div class="row small">${ic('pin', 14)}<span>${esc(e.loc)}</span></div>` : ''}
      ${e.att ? `<div class="row small">${ic('users', 14)}<span>${e.att} attendee${e.att > 1 ? 's' : ''}</span></div>` : ''}
      ${e.guard ? `<div class="card small" style="padding:10px 12px">${ic('shield', 13)} ${esc(e.guard)}</div>` : ''}
      ${e.prep ? `<div class="card"><div class="card-h"><h3>${ic('sparkles', 14)}Prep by Tandem</h3><span class="tiny muted">from Verein/</span></div><ul style="padding-left:16px;font-size:12.5px;line-height:1.7;color:var(--sub)">${e.prep.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
      <div class="row"><button class="btn sm" data-dlg="event" data-edit="${e.id}">${ic('pencil', 12)}Edit</button><button class="btn sm ghost danger" data-act="cal-del" data-e="${e.id}">${ic('trash', 12)}Delete</button></div>
    </div></div>`;
}
J.page('calendar', {
  title: 'Calendar', icon: 'calendar', flush: true, sub: () => wkSub() + ' · Google + Apple Calendar + Tandem plan',
  badge: () => ({ v: J.cal.events.filter((e) => e.day === TODAY && (e.rep || !e.wk)).length }),
  onGo: (o) => { if (o.open) CS.open = o.open; },
  actions: () => `<div class="row" style="gap:4px"><button class="ib sm" data-act="cal-nav" data-d="-1" title="Previous week (←)">${ic('chevl', 14)}</button><button class="btn sm ${CS.wk === 0 ? '' : 'a'}" data-act="cal-nav" data-d="0" title="Back to this week (T)">Today</button><button class="ib sm" data-act="cal-nav" data-d="1" title="Next week (→)">${ic('chev', 14)}</button></div><div class="seg sm"><button class="${CS.view === 'week' ? 'on' : ''}" data-act="cal-view" data-v="week">Week</button><button class="${CS.view === 'agenda' ? 'on' : ''}" data-act="cal-view" data-v="agenda">Agenda</button></div><button class="btn sm p" data-dlg="event">${ic('plus', 13)}Event</button>`,
  askPh: 'Ask about your week… e.g. “hop this +30m” or “find 1h for a run on Friday”',
  render() {
    calRange(); const e = J.cal.events.find((x) => x.id === CS.open);
    J.setCtx({ activeView: 'calendar', selection: e ? { type: 'event', id: e.id, label: e.title, day: DAYS[e.day], start: J.hhmm(e.start), hopLinks: e.hopTo.map((h) => h.l), attendees: e.att } : null });
    if (CS.view === 'agenda') return `<div class="cal" style="overflow-y:auto;padding:16px 24px 120px" data-keep="ag">${DAYS.map((d, i) => { const ev = J.cal.events.filter((x) => x.day === i && inW(x)).sort((a, b) => a.start - b.start); return `<div style="margin-bottom:14px"><div class="lbl" style="margin-bottom:6px">${d} ${dLbl(i)}${isToday(i) ? ' · today' : ''}</div>${ev.map((x) => `<button class="row" style="width:100%;padding:9px 10px;border-radius:9px;margin-bottom:4px;background:var(--card);box-shadow:0 0 0 1px var(--line)" data-act="cal-open" data-e="${x.id}"><span class="mono tiny muted" style="width:96px">${J.hhmm(x.start)}–${J.hhmm(x.start + x.dur)}</span><span style="width:3px;height:22px;border-radius:2px;background:${J.cal.color(x.cat)}"></span><b style="font-size:12.5px" class="sp">${esc(x.title)}</b>${x.hopIn ? `<span class="pill a">${ic('hop', 10)}Hop in</span>` : ''}</button>`).join('') || '<div class="tiny muted">Free</div>'}</div>`; }).join('')}</div>${e ? evDrawer(e) : ''}`;
    const now = (() => { const d = new Date(); const h = d.getHours() + d.getMinutes() / 60; return h >= H0 && h <= H1 ? h : 15.33; })();
    const hours = []; for (let h = H0; h < H1; h++) hours.push(h);
    return `<div class="cal ${e ? 'has-drawer' : ''}"><div class="cal-h ${CS.anim || ''}"><div></div>${DAYS.map((d, i) => `<div class="${isToday(i) ? 'today' : ''}">${d}<b>${wkDate(i).getDate()}</b></div>`).join('')}</div>
      <div class="cal-b" data-keep="calb"><div class="cal-g ${CS.anim || ''}"><div>${hours.map((h) => `<div class="hlab">${String(h).padStart(2, '0')}:00</div>`).join('')}</div>
      ${DAYS.map((d, i) => `<div style="position:relative">${hours.map(() => '<div class="hcell"></div>').join('')}
        ${i < 5 ? offHours() : `<div class="offh" style="top:0;bottom:0"></div>`}${J.cal.events.filter((x) => x.day === i && inW(x) && x.start + x.dur > H0 && x.start < H1).map((x) => `<div class="ev ${x.id === CS.open ? 'on' : ''} ${x.cat === 'focus' ? 'focus' : ''}" data-act="cal-open" data-e="${x.id}" style="--c:${J.cal.color(x.cat)};top:${(x.start - H0) * RH}px;height:${Math.max(22, x.dur * RH - 3)}px;left:3px;right:3px"><b>${esc(x.title)}</b><span>${J.hhmm(x.start)}${x.hopIn ? ' · hop in' : ''}${x.att ? ` · ${x.att}👤` : ''}</span></div>`).join('')}
        ${isToday(i) ? `<div class="nowline" style="top:${(now - H0) * RH}px;left:0;right:0"></div>` : ''}</div>`).join('')}</div></div>
      ${e ? evDrawer(e) : ''}</div>`;
  },
  after: (st) => { CS.anim = ''; const b = st.querySelector('.cal-b'); if (b && !b._init && !J._calScrolled) { b.scrollTop = RH * 1.5; J._calScrolled = true; } },
  esc: () => { if (CS.open) { CS.open = null; J.refresh(); } },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Calendars</div><div class="col small" style="gap:7px">${[['gcal', 'Google Calendar · work'], ['acal', 'Apple Calendar · Uni + family'], [null, 'Tandem plan · workouts, focus']].map(([s, l]) => `<div class="row">${s ? J.tile(s, 16) : `<span style="width:16px;display:flex;justify-content:center">${ic('sparkles', 13)}</span>`}<span class="sp">${l}</span><span class="tog on" data-act="tog-only"></span></div>`).join('')}</div><div class="hr"></div><div class="legend">${Object.values(CATS).map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join('')}</div></div>`,
  ask(t) {
    const e = J.cal.events.find((x) => x.id === CS.open); const m = /(\d+)\s*(m|min|minuten)/i.exec(t);
    if (e && (m || /hop|verschieb|move|später|later/i.test(t))) { const mode = m && +m[1] === 15 ? '15' : '30'; setTimeout(() => J.calShift(e, mode), 300); return { html: `Moving <b>${esc(e.title)}</b> by ${mode} minutes${e.att ? `. ${e.att} attendees need your approval first` : ''}.`, steps: ['Used selected event', 'Checked conflicts'] }; }
    if (/free|frei|run|lauf/i.test(t)) return { html: 'Friday has a free hour at <b>12:00–13:00</b> after Deep Work. Shall I add a run there?', steps: ['Read Calendar · Fri', 'Checked guardrails'] };
    return null;
  },
  prd: {
    goal: 'A week calendar that merges Google Calendar, Apple Calendar and Tandem’ own plan (workouts, focus blocks, reminders). Every event opens with a Hop field: join, jump to the right context, or shift time in one click.',
    functions: ['Week + Agenda view, colored by category, current-time line', 'Hop in: Meet/Zoom link, Maps route with travel time, or phone call', 'Hop to context: linked project folder, inbox thread, prep note (auto-linked by keyword/BM25 match)', 'Quick hop time: +15m, +30m, next free slot (computed in code), tomorrow; asks before notifying attendees', 'Prep by Tandem for events with a linked folder', 'Protected focus blocks; recovery guardrails can move workouts', '+ Event dialog'],
    data: ['Events read/written via the connected calendar apps; Tandem-plan events stored locally', 'Hop links stored per event in the local DB, mirrored as Markdown in the project folder'],
    notify: ['Event shift animates to its new slot', 'Approval dialog for any change that notifies others', 'Toast after change; reminder 10 min before Hop-in events'],
    context: ['selection: event id, title, start, hop links, attendees → “hop this +30m” works by voice'],
    decisions: ['Q4 → A: 3-in-1 Hop field (Hop in · Hop to · Quick hop time)'],
  },
});
J.act['cal-open'] = (el) => { CS.open = el.dataset.e; J.refresh(); };
J.act['cal-close'] = () => { CS.open = null; J.refresh(); };
J.act['cal-view'] = (el) => { CS.view = el.dataset.v; J.refresh(); };
J.act['cal-nav'] = (el) => { const d = +el.dataset.d; if (d === 0 && CS.wk === 0) return; CS.anim = d < 0 || (d === 0 && CS.wk > 0) ? 'wk-l' : 'wk-r'; CS.wk = d === 0 ? 0 : CS.wk + d; CS.open = null; J.refresh(); };
document.addEventListener('keydown', (e) => { if (J.S.page !== 'calendar' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('#modal.open, #palette.open')) return; const d = { ArrowLeft: -1, ArrowRight: 1, t: 0 }[e.key]; if (d === undefined) return; e.preventDefault(); J.act['cal-nav']({ dataset: { d } }); });
J.act['cal-shift'] = (el) => J.calShift(J.cal.events.find((x) => x.id === el.dataset.e), el.dataset.m);
J.act['cal-del'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e); J.confirm({ title: 'Delete event?', body: `“${esc(e.title)}” is removed from ${srcName[e.src]}.`, tool: `delete_event("${e.id}")`, ok_label: 'Delete', ok() { J.cal.events = J.cal.events.filter((x) => x !== e); CS.open = null; J.refresh(); J.toast({ kind: 'ok', title: 'Event deleted' }); } }); };
J.act['hop-in'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e); J.toast({ kind: 'ok', title: e.hopIn.l, body: e.hopIn.kind === 'map' ? 'Opening Maps with the route.' : e.hopIn.kind === 'call' ? 'Starting the call on your iPhone.' : 'Opening the meeting in your browser.' }); };
J.act['hop-to'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e), h = e.hopTo[+el.dataset.i]; J.go(h.go, { p: h.p, file: h.file, thread: h.thread }); };
J.dlg('event', {
  page: 'calendar', title: (d) => d.edit ? 'Edit event' : 'New event', sub: 'Shows up in Calendar and Mission Control. Hop links make it one click to join or jump to context.',
  tool: 'create_event(title, day, start, duration_min, category, hop_in?, hop_to?, attendees?)', ok_label: 'Save event', gate: 'Inviting attendees needs a second approval.',
  fields: (d) => { const e = d.edit ? J.cal.events.find((x) => x.id === d.edit) : null; return [
    { k: 'title', label: 'Title', val: e?.title || '', ph: 'e.g. Zahnarzt' },
    { type: 'row', items: [{ k: 'day', label: 'Day', type: 'select', opts: DAYS.map((x, i) => [i, `${x} ${dLbl(i)}`]), val: e?.day ?? TODAY }, { k: 'start', label: 'Start', type: 'time', val: e ? J.hhmm(e.start) : '16:00' }, { k: 'dur', label: 'Minutes', type: 'number', val: e ? Math.round(e.dur * 60) : 60 }] },
    { type: 'row', items: [{ k: 'cat', label: 'Category', type: 'select', opts: Object.entries(CATS).map(([k, [n]]) => [k, n]), val: e?.cat || 'personal' }, { k: 'att', label: 'Attendees', type: 'number', val: e?.att || 0 }] },
    { k: 'hopin', label: 'Hop in · link or place', val: e?.hopIn?.l || '', ph: 'meet.google.com/… or an address' },
    { k: 'hopto', label: 'Hop to · project folder', type: 'select', opts: ['None', 'verein', 'studium', 'steve', 'crm'], val: 'None' },
  ]; },
  ok(v, d) {
    const [hh, mm] = (v.start || '16:00').split(':').map(Number); const start = hh + mm / 60;
    const e = d.edit ? J.cal.events.find((x) => x.id === d.edit) : { id: 'e' + J.uid(), src: 'jarvis', hopTo: [], wk: CS.wk };
    Object.assign(e, { title: v.title || 'Untitled', day: +v.day, start, dur: Math.max(.25, (+v.dur || 60) / 60), cat: v.cat, att: +v.att || 0 });
    if (v.hopin) e.hopIn = { kind: /meet|zoom|http/.test(v.hopin) ? 'video' : 'map', l: /meet|zoom|http/.test(v.hopin) ? 'Join call' : 'Navigate · ' + v.hopin };
    if (v.hopto !== 'None') e.hopTo.push({ l: v.hopto + ' folder', s: 'Projects', go: 'projects', p: v.hopto });
    if (!d.edit) J.cal.events.push(e);
    CS.open = e.id; if (J.S.page === 'calendar') J.refresh(); else J.go('calendar');
    J.toast({ kind: 'ok', title: d.edit ? 'Event updated' : 'Event created', body: `${e.title} · ${DAYS[e.day]} ${J.hhmm(start)}` });
  },
});

/* =================== FITNESS =================== */
const SPORTS = { strength: ['Strength', 'dumbbell', '#6366F1'], run: ['Run', 'run', '#10B981'], cycling: ['Cycling', 'bike', '#F59E0B'], swim: ['Swim', 'waves', '#0EA5E9'], team: ['Team sport', 'ball', '#EC4899'], mobility: ['Mobility', 'stretch', '#14B8A6'], custom: ['Custom', 'activity', '#A1A1AA'] };
const FOOD = {
  chicken: ['Hähnchenbrust', 165, 31, 0, 3.6], rice: ['Reis, gekocht', 130, 2.7, 28, 0.3], oats: ['Haferflocken', 389, 16.9, 66, 6.9], skyr: ['Skyr', 63, 11, 4, 0.2],
  banana: ['Banane', 89, 1.1, 23, 0.3], eggs: ['Eier', 143, 12.6, 0.7, 9.5], salmon: ['Lachs', 208, 20, 0, 13], whey: ['Whey Protein', 400, 80, 8, 6],
  broccoli: ['Brokkoli', 34, 2.8, 7, 0.4], bread: ['Vollkornbrot', 247, 13, 41, 3.4], pb: ['Erdnussbutter', 588, 25, 20, 50], oil: ['Olivenöl', 884, 0, 0, 100],
};
const ALIAS = { hähnchen: 'chicken', chicken: 'chicken', huhn: 'chicken', reis: 'rice', rice: 'rice', hafer: 'oats', haferflocken: 'oats', oats: 'oats', skyr: 'skyr', banane: 'banana', banana: 'banana', ei: 'eggs', eier: 'eggs', eggs: 'eggs', lachs: 'salmon', salmon: 'salmon', whey: 'whey', protein: 'whey', brokkoli: 'broccoli', broccoli: 'broccoli', brot: 'bread', bread: 'bread', erdnussbutter: 'pb', öl: 'oil', olivenöl: 'oil' };
const W = (o) => ({ done: false, ...o });
J.fit = {
  workouts: [
    W({ id: 'w1', day: 0, sport: 'strength', title: 'Upper Strength', dur: 52, done: true, ex: [['Bench Press', 4, 8, 80, 8, 77.5], ['Pull-ups', 4, 10, 0, 8, 0], ['Overhead Press', 3, 8, 50, 7, 47.5], ['Barbell Row', 3, 10, 70, 7, 70]] }),
    W({ id: 'w2', day: 1, sport: 'run', title: 'Zone 2 Run', dur: 49, done: true, km: 8.2, hr: 142, zone: 2 }),
    W({ id: 'w3', day: 2, sport: 'mobility', title: 'Mobility & Core', dur: 25, done: true }),
    W({ id: 'w4', day: 3, sport: 'strength', title: 'Lower Strength', dur: 50, ex: [['Back Squat', 5, 5, 100, 0, 97.5], ['Romanian Deadlift', 3, 8, 90, 0, 90], ['Bulgarian Split Squat', 3, 10, 24, 0, 22], ['Calf Raise', 3, 15, 60, 0, 60]] }),
    W({ id: 'w5', day: 4, sport: 'cycling', title: 'Indoor Cycling', dur: 45, km: 22 }),
    W({ id: 'w6', day: 5, sport: 'run', title: 'Long Run', dur: 100, km: 16, zone: 2 }),
    W({ id: 'w7', day: 6, sport: 'team', title: 'Fußball', dur: 90, rpe: 7 }),
  ],
  goals: { sessions: 6, km: 40, vol: 20000, min: 360, protein: 157 },
  profile: { sex: 'm', age: 24, h: 182, act: 1.55, goal: 'cut' },
  meals: { 'Frühstück': [['oats', 80], ['skyr', 250], ['banana', 120]], 'Mittag': [['chicken', 200], ['rice', 250], ['broccoli', 150]], 'Snack': [['whey', 30]], 'Abend': [] },
  templates: [
    { id: 'tp1', name: 'Push / Pull / Legs + 2 Runs', d: '5 sessions · ~4h 30m · 25 km', used: 'Used 6 times' },
    { id: 'tp2', name: 'Half-Marathon Build · Week 3', d: '4 runs + 2 strength · 42 km', used: 'Used 2 times' },
    { id: 'tp3', name: 'Deload Week', d: '3 light sessions · mobility focus', used: 'Used 1 time' },
  ],
  vol: (w) => (w.ex || []).reduce((a, [, s, r, kg]) => a + s * r * kg, 0),
  weekStats() { const d = this.workouts.filter((w) => w.done); return { done: d.length, goal: this.goals.sessions, km: d.reduce((a, w) => a + (w.km || 0), 0), kmGoal: this.goals.km, vol: d.reduce((a, w) => a + this.vol(w), 0), min: d.reduce((a, w) => a + w.dur, 0) }; },
  weight: () => J.health ? J.health.avg7() : 78.6,
  calc() { const p = this.profile, w = this.weight(); const bmr = 10 * w + 6.25 * p.h - 5 * p.age + (p.sex === 'm' ? 5 : -161); const tdee = bmr * p.act; const adj = { cut: -400, maintain: 0, bulk: 300 }[p.goal]; const kcal = tdee + adj; const prot = 2 * w, fat = .9 * w, carbs = (kcal - prot * 4 - fat * 9) / 4; return { w, bmr, tdee, adj, kcal, prot, fat, carbs }; },
  targets() { const c = this.calc(); return { kcal: Math.round(c.kcal), prot: Math.round(c.prot), carbs: Math.round(c.carbs), fat: Math.round(c.fat) }; },
  item: (f, g) => { const x = FOOD[f]; return { kcal: x[1] * g / 100, p: x[2] * g / 100, c: x[3] * g / 100, f: x[4] * g / 100 }; },
  sum(items) { return items.reduce((a, [f, g]) => { const i = this.item(f, g); return { kcal: a.kcal + i.kcal, p: a.p + i.p, c: a.c + i.c, f: a.f + i.f }; }, { kcal: 0, p: 0, c: 0, f: 0 }); },
  dayTotals() { return this.sum(Object.values(this.meals).flat()); },
};
const pace = (w) => w.km ? (w.sport === 'cycling' ? `${J.num(w.km / (w.dur / 60), 1)} km/h` : (() => { const s = w.dur * 60 / w.km; return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} /km`; })()) : '';
const FS = { tab: 'week', sel: 'w1' };
const goalCard = (l, v, g, fmt, sub) => `<div class="kpi"><span class="lbl">${l}</span><div class="v">${fmt(v)} <span class="small muted" style="font-weight:400">/ ${fmt(g)}</span></div><div class="bar ${v >= g ? 'g' : ''}"><i style="width:${Math.min(100, v / g * 100)}%"></i></div><span class="d">${sub}</span></div>`;
function workoutDetail(w) {
  const [sn, si, sc] = SPORTS[w.sport];
  let body = '';
  if (w.ex) body = `<table class="tbl"><tr><th>Exercise</th><th class="num">Sets × Reps</th><th class="num">kg</th><th class="num">RPE</th><th class="num">Last time</th><th class="num">Volume</th></tr>${w.ex.map(([n, s, r, kg, rpe, prev]) => `<tr><td><b>${esc(n)}</b></td><td class="num">${s} × ${r}</td><td class="num">${kg || 'BW'}</td><td class="num">${rpe || '–'}</td><td class="num">${prev ? `${prev} kg ${kg > prev ? `<span class="grn">▲ ${J.num(kg - prev, 1)}</span>` : ''}` : '–'}</td><td class="num mono">${kg ? J.num(s * r * kg) : '–'}</td></tr>`).join('')}<tr><td colspan="5"><b>Total volume</b> <span class="det">${ic('check', 10, 2.6)}computed in code</span></td><td class="num mono"><b>${J.num(J.fit.vol(w))} kg</b></td></tr></table>`;
  else if (w.km) body = `<div class="grid g4">${[['Distance', `${J.num(w.km, 1)} km`], ['Duration', J.mins(w.dur)], [w.sport === 'cycling' ? 'Speed' : 'Pace', pace(w)], ['Heart rate', w.hr ? `${w.hr} bpm · Z${w.zone}` : w.zone ? `Plan: Z${w.zone}` : '–']].map(([a, b]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:18px">${b}</div></div>`).join('')}</div>${w.done ? `<div style="margin-top:12px"><span class="lbl">Splits</span><div class="row" style="align-items:flex-end;gap:4px;height:60px;margin-top:6px">${Array.from({ length: Math.round(w.km) }, (_, i) => `<i style="flex:1;border-radius:3px 3px 0 0;background:${sc};opacity:.75;height:${55 + Math.sin(i * 1.7) * 18 + i}%"></i>`).join('')}</div></div>` : ''}`;
  else body = `<div class="grid g3">${[['Duration', J.mins(w.dur)], ['Effort', w.rpe ? `RPE ${w.rpe}` : 'easy'], ['Type', sn]].map(([a, b]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:18px">${b}</div></div>`).join('')}</div>`;
  return `<div class="card" style="margin-top:12px"><div class="card-h"><h3><span class="sport" style="width:26px;height:26px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;background:${sc}22;color:${sc}">${ic(si, 14)}</span>${esc(w.title)} <span class="tiny muted" style="font-weight:400">· ${DAYS[w.day]} ${DATES[w.day]} Dec · ${J.mins(w.dur)}</span></h3>
    <div class="row"><span class="pill ${w.done ? 'g' : ''}">${w.done ? 'Done' : 'Planned'}</span><button class="btn xs" data-act="fit-done" data-w="${w.id}">${w.done ? 'Mark planned' : 'Mark done'}</button><button class="btn xs" data-act="fit-dup" data-w="${w.id}">Copy to next week</button><button class="ib sm" data-act="fit-x">${ic('x', 13)}</button></div></div>${body}</div>`;
}
function weekTab() {
  const st = J.fit.weekStats(), g = J.fit.goals;
  const mix = Object.keys(SPORTS).map((k) => [k, J.fit.workouts.filter((w) => w.sport === k).reduce((a, w) => a + w.dur, 0)]).filter(([, m]) => m);
  const tot = mix.reduce((a, [, m]) => a + m, 0);
  const sel = J.fit.workouts.find((w) => w.id === FS.sel);
  return `<div class="grid g4" style="margin-bottom:12px">${goalCard('Sessions', st.done, g.sessions, (x) => x, `${g.sessions - st.done} left this week`)}${goalCard('Distance', st.km, g.km, (x) => J.num(x, 1) + ' km', 'Run + cycling + swim')}${goalCard('Strength volume', st.vol, g.vol, (x) => J.num(x / 1000, 1) + ' t', 'Σ sets × reps × kg')}${goalCard('Active time', st.min, g.min, J.mins, 'Done sessions')}</div>
    <div class="card"><div class="card-h"><h3>${ic('calendar', 15)}Week 50 · 7–13 Dec</h3><div class="row"><span class="tiny muted">Synced to <span class="mono">_context/fitness/2026-w50.md</span></span><button class="btn xs" data-dlg="template">Save week as template</button></div></div>
      <div class="days">${J.fit.workouts.sort((a, b) => a.day - b.day).map((w) => { const [sn, si, sc] = SPORTS[w.sport]; return `<div class="day ${w.id === FS.sel ? 'on' : ''} ${w.day === TODAY ? 'today' : ''}" data-act="fit-sel" data-w="${w.id}" role="button" tabindex="0"><div class="dn"><span>${DAYS[w.day].toUpperCase()} ${DATES[w.day]}</span><button class="chk ${w.done ? 'on' : ''}" data-act="fit-done" data-w="${w.id}" title="${w.done ? 'Done' : 'Mark done'}">${ic('check', 12, 3)}</button></div><span class="sport" style="color:${sc}">${ic(si, 16)}</span><div class="wt">${esc(w.title)}</div><div class="wm">${w.km ? `${J.num(w.km, 1)} km · ` : ''}${J.mins(w.dur)}${w.ex ? ` · ${w.ex.length} exercises` : ''}</div><span class="pill ${w.done ? 'g' : w.day === TODAY ? 'a' : ''}" style="margin-top:auto;align-self:flex-start">${w.done ? 'Done' : w.day < TODAY ? 'Missed' : w.day === TODAY ? 'Today' : 'Planned'}</span></div>`; }).join('')}</div>
      <div style="margin-top:14px" class="row"><span class="lbl" style="width:80px">Sport mix</span><div class="mix sp">${mix.map(([k, m]) => `<i style="width:${m / tot * 100}%;background:${SPORTS[k][2]}" title="${SPORTS[k][0]} ${J.mins(m)}"></i>`).join('')}</div></div>
      <div class="legend" style="margin-top:8px;margin-left:88px">${mix.map(([k, m]) => `<span><i style="background:${SPORTS[k][2]}"></i>${SPORTS[k][0]} ${J.mins(m)}</span>`).join('')}</div></div>
    ${sel ? workoutDetail(sel) : ''}`;
}
function nutritionTab() {
  const c = J.fit.calc(), t = J.fit.targets(), d = J.fit.dayTotals(), p = J.fit.profile;
  const r = (v, g, l, col) => `<div class="col" style="align-items:center;gap:6px">${J.ring(v / g, 84, J.num(v), `/ ${J.num(g)}${l === 'kcal' ? '' : ' g'}`, col, 7)}<span class="small med">${l}</span><span class="tiny muted">${J.num(Math.max(0, g - v))} left</span></div>`;
  return `<div class="grid g3">
    <div class="card"><div class="card-h"><h3>${ic('target', 15)}Profile & targets</h3><span class="det">${ic('check', 10, 2.6)}code, no AI math</span></div>
      <div class="grid g2" style="gap:8px">
        <label class="fld">Sex<select data-in="prof" data-f="sex"><option value="m" ${p.sex === 'm' ? 'selected' : ''}>Male</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>Female</option></select></label>
        <label class="fld">Age<input type="number" data-in="prof" data-f="age" value="${p.age}"></label>
        <label class="fld">Height (cm)<input type="number" data-in="prof" data-f="h" value="${p.h}"></label>
        <label class="fld">Weight (kg)<input value="${J.num(c.w, 1)}" disabled title="7-day average from Health & Sleep"></label>
        <label class="fld">Activity<select data-in="prof" data-f="act">${[[1.2, 'Sedentary 1.2'], [1.375, 'Light 1.375'], [1.55, 'Moderate 1.55'], [1.725, 'High 1.725']].map(([v, l]) => `<option value="${v}" ${+p.act === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="fld">Goal<select data-in="prof" data-f="goal">${[['cut', 'Cut −400'], ['maintain', 'Maintain'], ['bulk', 'Bulk +300']].map(([v, l]) => `<option value="${v}" ${p.goal === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div class="formula" id="formula" style="margin-top:10px">${formula(c)}</div>
      <div class="tiny muted" style="margin-top:6px">${ic('heart', 11)} Weight is the 7-day average from Health & Sleep (Mifflin-St Jeor).</div></div>
    <div class="card span2"><div class="card-h"><h3>${ic('flame', 15)}Today · Wed 9 Dec</h3><button class="btn sm p" data-dlg="meal">${ic('plus', 12)}Log meal</button></div>
      <div class="row" style="justify-content:space-around;margin:4px 0 14px" id="rings">${r(Math.round(d.kcal), t.kcal, 'kcal', 'var(--accent)')}${r(Math.round(d.p), t.prot, 'Protein', '#10B981')}${r(Math.round(d.c), t.carbs, 'Carbs', '#F59E0B')}${r(Math.round(d.f), t.fat, 'Fat', '#EC4899')}</div>
      ${Object.entries(J.fit.meals).map(([m, items]) => { const s = J.fit.sum(items); return `<div style="margin-top:6px"><div class="row" style="padding:6px 0"><b style="font-size:12.5px" class="sp">${m}</b><span class="tiny muted mono">${J.num(s.kcal)} kcal · P ${J.num(s.p)} · C ${J.num(s.c)} · F ${J.num(s.f)}</span><button class="ib sm" data-dlg="meal" data-meal="${m}">${ic('plus', 13)}</button></div>${items.length ? `<table class="tbl">${items.map(([f, g], i) => { const x = J.fit.item(f, g); return `<tr><td>${FOOD[f][0]}</td><td class="num mono">${g} g</td><td class="num mono">${J.num(x.kcal)} kcal</td><td class="num mono sub">P ${J.num(x.p, 1)}</td><td class="num mono sub">C ${J.num(x.c, 1)}</td><td class="num mono sub">F ${J.num(x.f, 1)}</td><td class="num"><button class="ib sm" data-act="meal-del" data-m="${m}" data-i="${i}">${ic('x', 12)}</button></td></tr>`; }).join('')}</table>` : '<div class="tiny muted" style="padding:4px 0 8px">Nothing logged</div>'}</div>`; }).join('')}
    </div>
    <div class="card"><div class="card-h"><h3>${ic('utensils', 15)}Saved meals</h3></div><div class="col">${[['Post-workout shake', [['whey', 40], ['banana', 120], ['oats', 50]]], ['Chicken & Reis Bowl', [['chicken', 200], ['rice', 250], ['broccoli', 150]]], ['Skyr Frühstück', [['skyr', 250], ['oats', 60], ['banana', 100]]]].map(([n, it], i) => { const s = J.fit.sum(it); return `<div class="row" style="padding:8px 10px;border-radius:9px;background:var(--surface);box-shadow:0 0 0 1px var(--line)"><span class="sp"><b style="font-size:12.5px">${n}</b><span class="tiny muted" style="display:block">${J.num(s.kcal)} kcal · ${J.num(s.p)} g protein</span></span><button class="btn xs" data-act="meal-saved" data-i="${i}">+ Add</button></div>`; }).join('')}</div></div>
    <div class="card span2"><div class="card-h"><h3>${ic('grid', 15)}Food database</h3><span class="tiny muted">per 100 g · local · editable</span><button class="btn xs" data-dlg="food">${ic('plus', 11)}Food</button></div>
      <table class="tbl"><tr><th>Food</th><th class="num">kcal</th><th class="num">Protein</th><th class="num">Carbs</th><th class="num">Fat</th></tr>${Object.values(FOOD).slice(0, 8).map(([n, k, p2, c2, f]) => `<tr><td>${n}</td><td class="num mono">${k}</td><td class="num mono">${p2}</td><td class="num mono">${c2}</td><td class="num mono">${f}</td></tr>`).join('')}</table></div>
  </div>`;
}
function formula(c) { const p = J.fit.profile; return `BMR = 10×<b>${J.num(c.w, 1)}</b> + 6.25×<b>${p.h}</b> − 5×<b>${p.age}</b> ${p.sex === 'm' ? '+ 5' : '− 161'} = <b>${J.num(c.bmr)} kcal</b><br>TDEE = BMR × <b>${p.act}</b> = <b>${J.num(c.tdee)} kcal</b><br>Target = TDEE ${c.adj >= 0 ? '+' : '−'} ${Math.abs(c.adj)} = <b>${J.num(c.kcal)} kcal</b><br>Protein 2.0 g/kg = <b>${J.num(c.prot)} g</b> · Fat 0.9 g/kg = <b>${J.num(c.fat)} g</b> · Carbs = rest = <b>${J.num(c.carbs)} g</b>`; }
function plansTab() {
  const g = J.fit.goals;
  return `<div class="grid g2"><div class="card"><div class="card-h"><h3>${ic('repeat', 15)}Weekly templates</h3><button class="btn xs" data-dlg="template">${ic('plus', 11)}Save this week</button></div>
    <div class="col">${J.fit.templates.map((t) => `<div class="row" style="padding:11px 12px;border-radius:10px;background:var(--surface);box-shadow:0 0 0 1px var(--line)"><span class="sp"><b style="font-size:13px">${esc(t.name)}</b><span class="tiny muted" style="display:block">${esc(t.d)} · ${esc(t.used)}</span></span><button class="btn xs" data-act="tpl-apply" data-t="${t.id}">Apply to W51</button></div>`).join('')}</div></div>
    <div class="card"><div class="card-h"><h3>${ic('target', 15)}Weekly goals</h3><button class="btn xs" data-dlg="goals">${ic('pencil', 11)}Edit</button></div>
    ${[['Sessions per week', g.sessions], ['Distance', g.km + ' km'], ['Strength volume', J.num(g.vol) + ' kg'], ['Active time', J.mins(g.min)], ['Protein per day', g.protein + ' g'], ['Calories per day', J.num(J.fit.targets().kcal) + ' kcal (from profile)']].map(([a, b]) => `<div class="setrow"><span class="sr-t"><b>${a}</b></span><span class="mono">${b}</span></div>`).join('')}</div></div>`;
}
J.page('fitness', {
  title: 'Fitness', icon: 'dumbbell', sub: 'Weekly plan, workouts, nutrition and goals · all numbers computed in code',
  badge: () => { const s = J.fit.weekStats(); return { v: `${s.done}/${s.goal}` }; },
  actions: () => `<div class="seg sm">${[['week', 'Week'], ['nutrition', 'Nutrition'], ['plans', 'Templates & goals']].map(([k, l]) => `<button class="${FS.tab === k ? 'on' : ''}" data-act="fit-tab" data-v="${k}">${l}</button>`).join('')}</div><button class="btn sm" data-dlg="meal">${ic('utensils', 13)}Log meal</button><button class="btn sm p" data-dlg="workout">${ic('plus', 13)}Add workout</button>`,
  onGo: (o) => { if (o.tab) FS.tab = o.tab; },
  askPh: 'e.g. “log 5 km run in 27 min” or “ate 250g Hähnchen and 120g Reis”',
  render() { const w = J.fit.workouts.find((x) => x.id === FS.sel); J.setCtx({ activeView: 'fitness', tab: FS.tab, selection: FS.tab === 'week' && w ? { type: 'workout', id: w.id, label: w.title, day: DAYS[w.day] } : null, weeklyFitness: J.fit.weekStats() }); return FS.tab === 'nutrition' ? nutritionTab() : FS.tab === 'plans' ? plansTab() : weekTab(); },
  context: () => { const s = J.fit.weekStats(); return `<div class="card"><div class="lbl" style="margin-bottom:8px">Linked</div><div class="col small" style="gap:7px"><div class="row">${ic('heart', 13)}<span class="sp">Weight 7-day avg</span><b>${J.num(J.fit.weight(), 1)} kg</b></div><div class="row">${ic('moon', 13)}<span class="sp">Readiness</span><b>84%</b></div><div class="row">${ic('calendar', 13)}<span class="sp">Workouts in Calendar</span><b>${J.fit.workouts.length}</b></div><div class="row">${ic('bot', 13)}<span class="sp">Agent</span><b>Fitness Coach</b></div></div></div>`; },
  ask(t) {
    const run = /(\d+(?:[.,]\d+)?)\s*km.*?(\d+)\s*min/i.exec(t);
    if (run) { const km = +run[1].replace(',', '.'), m = +run[2]; J.fit.workouts.push(W({ id: 'w' + J.uid(), day: TODAY, sport: 'run', title: 'Run', dur: m, km, done: true })); J.refresh(); return { html: `Logged a <b>${km} km run</b> in ${m} min (pace ${pace({ km, dur: m, sport: 'run' })}). Distance this week: ${J.num(J.fit.weekStats().km, 1)} km.`, steps: ['Parsed distance + time', 'Computed pace in code', 'Updated Fitness'] }; }
    const items = parseFood(t); if (items.length) { setTimeout(() => J.dialog('meal', { text: t }), 200); return { html: `I read ${items.map(([f, g]) => `${g} g ${FOOD[f][0]}`).join(', ')}. Check the numbers and save.`, steps: ['Parsed items + grams', 'Looked up the food database'] }; }
    return null;
  },
  prd: {
    goal: 'Plan and track training for many sports, see progress against weekly goals, and track food with exact numbers. The AI only parses what you say; code does all the math.',
    functions: ['Mon–Sun strip only on this page: click for detail, tick to mark done', 'Workout detail: strength (sets × reps × kg, RPE, last time, volume) and cardio (distance, duration, pace/speed, HR zone, splits)', 'Sports: strength, run, cycling, swim, team sport, mobility, custom', 'Weekly goals: sessions, distance, volume, active time, protein, calories', 'Weekly templates: save the current week, apply to next week', 'Nutrition: Mifflin-St Jeor BMR → TDEE → target with cut/maintain/bulk; macros from body weight; local food DB per 100 g; saved meals', 'Voice/text: “ate 250g Hähnchen” → parsed into Log meal for you to confirm'],
    data: ['Local DB tables: workouts, exercises, foods, meals, goals, templates', 'Weekly summary mirrored to _context/fitness/2026-w50.md for the agents', 'Watch workouts imported from Apple Health / Garmin / Strava when connected'],
    notify: ['Goal reached → green bar + toast', 'Sunday 20:00 weekly review (automation)', 'Guardrail from Health can propose a lighter session'],
    context: ['tab, selected workout, weeklyFitness stats'],
    decisions: ['Q5 → A + many sports, weekly templates, weekly goals, deterministic food tracking'],
  },
});
J.act['fit-tab'] = (el) => { FS.tab = el.dataset.v; J.refresh(); };
J.act['fit-sel'] = (el) => { FS.sel = el.dataset.w; J.refresh(); };
J.act['fit-x'] = () => { FS.sel = null; J.refresh(); };
J.act['fit-done'] = (el) => { const w = J.fit.workouts.find((x) => x.id === el.dataset.w); w.done = !w.done; const before = J.fit.weekStats(); J.refresh(); if (w.done) J.toast({ kind: 'ok', title: `${w.title} done`, body: `${before.done}/${before.goal} sessions this week.` }); };
J.act['fit-dup'] = (el) => { const w = J.fit.workouts.find((x) => x.id === el.dataset.w); J.toast({ kind: 'ok', title: 'Copied to Week 51', body: `${w.title} on ${DAYS[w.day]}${w.ex ? ', weights +2.5 kg where RPE ≤ 8' : ''}.` }); };
J.act['tpl-apply'] = (el) => { const t = J.fit.templates.find((x) => x.id === el.dataset.t); J.confirm({ title: `Apply “${esc(t.name)}” to Week 51?`, body: 'Creates planned workouts and Calendar blocks. Existing events are not moved.', tool: `apply_template("${t.id}", week="2026-W51")`, ok_label: 'Apply', ok() { J.toast({ kind: 'ok', title: 'Template applied', body: `${t.name} → Week 51 · Calendar blocks added.` }); } }); };
J.inp['prof'] = (el) => { const f = el.dataset.f; J.fit.profile[f] = f === 'sex' || f === 'goal' ? el.value : +el.value; $('#formula').innerHTML = formula(J.fit.calc()); if (el.tagName === 'SELECT') J.renderStage(true); };
J.act['meal-del'] = (el) => { J.fit.meals[el.dataset.m].splice(+el.dataset.i, 1); J.refresh(); };
J.act['meal-saved'] = (el) => { const sets = [[['whey', 40], ['banana', 120], ['oats', 50]], [['chicken', 200], ['rice', 250], ['broccoli', 150]], [['skyr', 250], ['oats', 60], ['banana', 100]]]; J.fit.meals['Abend'].push(...sets[+el.dataset.i]); J.refresh(); J.toast({ kind: 'ok', title: 'Meal added to Abend' }); };
function parseFood(t) { const out = []; const re = /(\d+)\s*g\s+([a-zäöüß]+)/gi; let m; while ((m = re.exec(t))) { const k = ALIAS[m[2].toLowerCase()]; if (k) out.push([k, +m[1]]); } return out; }
J.dlg('workout', {
  page: 'fitness', title: 'Add workout', sub: 'Pick the sport. Pace and volume are calculated in code.',
  tool: 'log_workout(day, sport, title, duration_min, exercises[] | distance_km, rpe?, done?)', ok_label: 'Save workout',
  fields: (d) => {
    const s = d.sport || 'strength';
    const base = [{ k: 'sport', label: 'Sport', type: 'seg', rerender: true, val: s, opts: Object.entries(SPORTS).map(([k, [n]]) => [k, n]) },
      { type: 'row', items: [{ k: 'title', label: 'Title', val: d.title || SPORTS[s][0], ph: '' }, { k: 'day', label: 'Day', type: 'select', opts: DAYS.map((x, i) => [i, `${x} ${DATES[i]}`]), val: d.day ?? TODAY }, { k: 'dur', label: 'Minutes', type: 'number', val: d.dur ?? 45 }] }];
    if (s === 'strength') return [...base, ...[0, 1, 2].map((i) => ({ type: 'row', items: [{ k: 'n' + i, label: i ? '' : 'Exercise', val: d['n' + i] ?? ['Bench Press', 'Barbell Row', ''][i], ph: 'Exercise' }, { k: 's' + i, label: i ? '' : 'Sets', type: 'number', val: d['s' + i] ?? (i < 2 ? 4 : '') }, { k: 'r' + i, label: i ? '' : 'Reps', type: 'number', val: d['r' + i] ?? (i < 2 ? 8 : '') }, { k: 'kg' + i, label: i ? '' : 'kg', type: 'number', step: '2.5', val: d['kg' + i] ?? ['80', '70', ''][i] }] })), { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? true }, { k: 'tpl', label: 'Also save as template', type: 'toggle', val: false }];
    if (['run', 'cycling', 'swim'].includes(s)) return [...base, { k: 'km', label: s === 'swim' ? 'Distance (m)' : 'Distance (km)', type: 'number', step: '0.1', val: d.km ?? (s === 'swim' ? 1500 : 8) }, { k: 'zone', label: 'Heart-rate zone', type: 'seg', opts: ['1', '2', '3', '4', '5'], val: d.zone || '2' }, { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? true }];
    return [...base, { k: 'rpe', label: 'Effort (RPE 1–10)', type: 'select', opts: ['4', '5', '6', '7', '8', '9'], val: d.rpe || '7' }, { k: 'notes', label: 'Notes', type: 'textarea', ph: 'Drills, how it felt…' }, { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? false }];
  },
  live(v) {
    const s = v.sport || 'strength';
    if (s === 'strength') { const rows = [0, 1, 2].map((i) => [v['n' + i], +v['s' + i] || 0, +v['r' + i] || 0, +v['kg' + i] || 0]).filter((r) => r[0] && r[1]); const tot = rows.reduce((a, [, x, y, z]) => a + x * y * z, 0); return `<span class="det">${ic('check', 10, 2.6)}computed in code</span><br>${rows.map(([n, x, y, z]) => `${esc(n)}: ${x} × ${y} × ${z} kg = <b>${J.num(x * y * z)} kg</b>`).join('<br>') || 'Add an exercise'}<br>Total volume <b>${J.num(tot)} kg</b>`; }
    if (['run', 'cycling', 'swim'].includes(s)) { const km = +v.km || 0, m = +v.dur || 0; if (!km || !m) return 'Enter distance and minutes'; if (s === 'swim') { const sec = m * 60 / (km / 100); return `Pace <b>${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')} /100 m</b>`; } return s === 'cycling' ? `Speed <b>${J.num(km / (m / 60), 1)} km/h</b>` : `Pace <b>${pace({ km, dur: m, sport: 'run' })}</b>`; }
    return `Load = ${v.dur || 0} min × RPE ${v.rpe} = <b>${(+v.dur || 0) * (+v.rpe || 0)} AU</b> (session RPE)`;
  },
  ok(v) {
    const s = v.sport || 'strength'; const w = W({ id: 'w' + J.uid(), day: +v.day, sport: s, title: v.title || SPORTS[s][0], dur: +v.dur || 45, done: v.done });
    if (s === 'strength') w.ex = [0, 1, 2].map((i) => [v['n' + i], +v['s' + i] || 0, +v['r' + i] || 0, +v['kg' + i] || 0, 0, 0]).filter((r) => r[0] && r[1]);
    else if (['run', 'cycling'].includes(s)) { w.km = +v.km || 0; w.zone = +v.zone; } else if (s === 'swim') { w.km = (+v.km || 0) / 1000; } else w.rpe = +v.rpe;
    J.fit.workouts.push(w); FS.tab = 'week'; FS.sel = w.id; J.S.page === 'fitness' ? J.refresh() : J.go('fitness');
    J.toast({ kind: 'ok', title: 'Workout saved', body: `${w.title} · ${DAYS[w.day]}${v.tpl ? ' · template saved' : ''}` });
  },
});
J.dlg('meal', {
  page: 'fitness', title: 'Log meal', sub: 'Type it like you’d say it, or pick from the database. Tandem only parses; the numbers come from code.',
  tool: 'log_meal(meal, items:[{food, grams}])', ok_label: 'Add to day',
  fields: (d) => [
    { k: 'meal', label: 'Meal', type: 'seg', opts: Object.keys(J.fit.meals), val: d.meal || 'Abend' },
    { k: 'text', label: 'Quick entry', val: d.text || '', ph: 'e.g. 250g Hähnchen, 120g Reis' },
    { type: 'row', items: [{ k: 'food', label: 'or food', type: 'select', opts: [['', '—'], ...Object.entries(FOOD).map(([k, x]) => [k, x[0]])] }, { k: 'g', label: 'Grams', type: 'number', val: 100 }] },
  ],
  live(v) { const items = parseFood(v.text || ''); if (v.food) items.push([v.food, +v.g || 0]); if (!items.length) return 'Nothing parsed yet'; const s = J.fit.sum(items); return `${items.map(([f, g]) => { const x = J.fit.item(f, g); return `${g} g ${FOOD[f][0]} → ${J.num(x.kcal)} kcal · P ${J.num(x.p, 1)} · C ${J.num(x.c, 1)} · F ${J.num(x.f, 1)}`; }).join('<br>')}<div class="hr" style="margin:6px 0"></div><b>${J.num(s.kcal)} kcal · ${J.num(s.p)} g protein</b> <span class="det">${ic('check', 10, 2.6)}code</span>`; },
  ok(v) { const items = parseFood(v.text || ''); if (v.food) items.push([v.food, +v.g || 0]); if (!items.length) return false; J.fit.meals[v.meal].push(...items); FS.tab = 'nutrition'; J.S.page === 'fitness' ? J.refresh() : J.go('fitness'); J.toast({ kind: 'ok', title: `${v.meal} logged`, body: `${J.num(J.fit.sum(items).kcal)} kcal added.` }); },
});
J.dlg('food', { page: 'fitness', title: 'Add food', sub: 'Values per 100 g, from the package label.', tool: 'add_food(name, kcal, protein, carbs, fat)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. Magerquark' }, { type: 'row', items: [{ k: 'k', label: 'kcal', type: 'number' }, { k: 'p', label: 'Protein', type: 'number' }, { k: 'c', label: 'Carbs', type: 'number' }, { k: 'f', label: 'Fat', type: 'number' }] }], ok(v) { if (!v.n) return false; FOOD['x' + J.uid()] = [v.n, +v.k, +v.p, +v.c, +v.f]; J.refresh(); J.toast({ kind: 'ok', title: 'Food added', body: v.n }); } });
J.dlg('template', { page: 'fitness', title: 'Save week as template', sub: 'Saves sports, days, exercises and targets, not the results.', tool: 'save_week_template(name, week="2026-W50")', fields: [{ k: 'n', label: 'Name', val: 'Week 50 · mixed', ph: '' }], ok(v) { J.fit.templates.unshift({ id: 'tp' + J.uid(), name: v.n || 'Template', d: `${J.fit.workouts.length} sessions · from Week 50`, used: 'New' }); FS.tab = 'plans'; J.refresh(); J.toast({ kind: 'ok', title: 'Template saved', body: v.n }); } });
J.dlg('goals', { page: 'fitness', title: 'Weekly goals', tool: 'set_weekly_goals(sessions, distance_km, volume_kg, active_min, protein_g)', fields: () => [{ type: 'row', items: [{ k: 'sessions', label: 'Sessions', type: 'number', val: J.fit.goals.sessions }, { k: 'km', label: 'Distance km', type: 'number', val: J.fit.goals.km }] }, { type: 'row', items: [{ k: 'vol', label: 'Volume kg', type: 'number', val: J.fit.goals.vol }, { k: 'min', label: 'Active min', type: 'number', val: J.fit.goals.min }, { k: 'protein', label: 'Protein g/day', type: 'number', val: J.fit.goals.protein }] }], ok(v) { Object.keys(v).forEach((k) => { J.fit.goals[k] = +v[k]; }); J.refresh(); J.toast({ kind: 'ok', title: 'Goals updated' }); } });

/* =================== HEALTH & SLEEP =================== */
J.health = {
  watch: true,
  sleep7: [7.1, 6.4, 8.2, 7.9, 6.2, 7.3, 7.7], sleepDays: ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'],
  stages: [['Deep', 101, '#6366F1'], ['REM', 120, '#0EA5E9'], ['Light', 241, '#94A3B8'], ['Awake', 18, '#F59E0B']],
  bed7: [24.6, 23.1, 23.6, 23.4, 23.0, 23.2, 23.3],
  weight: [79.2, 79.1, 79.3, 79.0, 78.9, 79.0, 78.8, 78.7, 78.8, 78.6, 78.5, 78.6, 78.4, 78.3],
  water: 7, waterGoal: 12, steps: 8412, mood: 4,
  supps: [['Creatine 5 g', true], ['Vitamin D3 2000 IE', true], ['Magnesium 300 mg', false], ['Omega-3', false]],
  guards: [
    { n: 'Short sleep', c: 'Sleep < 6.5 h', a: 'Swap an intense workout for Zone 2 and ask me', on: true },
    { n: 'Low readiness', c: 'Readiness < 70%', a: 'Protect deep work, no new meetings before 10:00', on: true },
    { n: 'HRV drop', c: 'HRV −15% vs 7-day average', a: 'Flag it in the Daily Brief', on: true },
    { n: 'Late bedtime', c: 'Bedtime after 00:30 two nights in a row', a: 'Reminder at 22:45', on: false },
  ],
  avg7() { const a = this.weight.slice(-7); return a.reduce((x, y) => x + y, 0) / a.length; },
};
const bars = (vals, labels, max, target, col) => { const w = 460, h = 130, bw = w / vals.length; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto">${vals.map((v, i) => `<rect x="${i * bw + 8}" y="${h - v / max * h}" width="${bw - 16}" height="${v / max * h}" rx="4" fill="${v < 6.5 ? 'var(--amber)' : col}" opacity="${i === vals.length - 1 ? 1 : .7}"/><text x="${i * bw + bw / 2}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${labels[i]}</text><text x="${i * bw + bw / 2}" y="${h - v / max * h - 5}" text-anchor="middle" font-size="9.5" fill="var(--sub)">${J.num(v, 1)}</text>`).join('')}<line x1="0" x2="${w}" y1="${h - target / max * h}" y2="${h - target / max * h}" stroke="var(--green)" stroke-dasharray="4 4"/></svg>`; };
const line = (vals) => { const w = 460, h = 120, mn = Math.min(...vals) - .2, mx = Math.max(...vals) + .2; const pts = vals.map((v, i) => [i / (vals.length - 1) * (w - 20) + 10, h - (v - mn) / (mx - mn) * (h - 16) - 8]); return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2"/>${pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === pts.length - 1 ? 4 : 2.5}" fill="var(--accent)"/>`).join('')}<text x="${pts[0][0]}" y="${h - 1}" font-size="9.5" fill="var(--muted)">26 Nov</text><text x="${w - 10}" y="${h - 1}" text-anchor="end" font-size="9.5" fill="var(--muted)">today</text></svg>`; };
const bedPlot = (vals) => { const w = 460, h = 110, lo = 22.5, hi = 25.5, y = (v) => (v - lo) / (hi - lo) * h; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto"><rect x="0" y="${y(22.75)}" width="${w}" height="${y(23.75) - y(22.75)}" fill="var(--green)" opacity=".12"/><text x="4" y="${y(22.75) + 11}" font-size="9.5" fill="var(--green)">target 23:15 ± 30 min</text>${vals.map((v, i) => { const x = i / (vals.length - 1) * (w - 40) + 20, ok = v >= 22.75 && v <= 23.75; return `<circle cx="${x}" cy="${y(v)}" r="6" fill="${ok ? 'var(--green)' : 'var(--amber)'}"/><text x="${x}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${J.health.sleepDays[i]}</text>`; }).join('')}</svg>`; };
J.page('health', {
  title: 'Health & Sleep', icon: 'heart', sub: () => J.health.watch ? 'Apple Watch via Apple Health · synced 14:02 · stored locally' : 'No watch connected · manual entry and file import',
  badge: () => ({ v: '84%' }),
  actions: () => `<div class="seg sm"><button class="${J.health.watch ? 'on' : ''}" data-act="h-mode" data-v="1">${ic('activity', 12)}Watch</button><button class="${J.health.watch ? '' : 'on'}" data-act="h-mode" data-v="0">${ic('pencil', 12)}Manual</button></div><button class="btn sm" data-dlg="himport">${ic('upload', 13)}Import</button><button class="btn sm p" data-dlg="weight">${ic('scale', 13)}Log weight</button>`,
  askPh: 'e.g. “how did I sleep this week?” or “log 2 glasses of water”',
  render() {
    const H = J.health, man = !H.watch, last = H.sleep7[6];
    J.setCtx({ activeView: 'health', selection: null, readiness: 84, sleepH: last, weight7d: +H.avg7().toFixed(1) });
    const streak = (() => { let s = 0; for (let i = H.bed7.length - 1; i >= 0 && H.bed7[i] >= 22.75 && H.bed7[i] <= 23.75; i--) s++; return s; })();
    const tot = H.stages.reduce((a, s) => a + s[1], 0);
    const kpi = (l, v, d, logk) => `<div class="kpi"><div class="row"><span class="lbl sp">${l}</span>${man ? `<span class="pill">manual</span>` : ''}</div><div class="v">${v}</div><div class="row"><span class="d sp">${d}</span>${man && logk ? `<button class="btn xs" data-dlg="${logk}">+ Log</button>` : ''}</div></div>`;
    return `${man ? `<div class="card" style="margin-bottom:12px;box-shadow:0 0 0 1px var(--amber)"><div class="row">${ic('activity', 16)}<b class="sp" style="font-size:13px">No fitness watch connected</b><button class="btn sm" data-dlg="himport">${ic('upload', 12)}Import a file</button><button class="btn sm a" data-go="apps">Connect a watch</button></div><div class="small sub" style="margin-top:6px">Log values by hand or import an export (Apple Health XML, Garmin FIT, CSV). Charts work the same either way.</div></div>` : ''}
    <div class="grid g5" style="margin-bottom:12px">${kpi('Sleep', '7h 42m', 'Deep 1h 41m · REM 2h 00m', 'hsleep')}${kpi('HRV', '68 ms', '+4 vs 7-day avg', 'hvital')}${kpi('Resting HR', '51 bpm', '−1 vs 7-day avg', 'hvital')}${kpi('Readiness', '84%', 'Good, train as planned', null)}${kpi('Steps', J.num(H.steps), `${J.num(10000 - H.steps)} to 10,000`, 'hvital')}</div>
    <div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('moon', 15)}Sleep · last 7 nights</h3><span class="tiny muted">last night 23:18 – 07:18</span></div>
        <div class="stage-bar">${H.stages.map(([n, m, c]) => `<div style="width:${m / tot * 100}%;background:${c}" title="${n} ${J.mins(m)}">${m / tot > .12 ? `${n} ${J.mins(m)}` : ''}</div>`).join('')}</div>
        <div style="margin-top:12px">${bars(H.sleep7, H.sleepDays, 9, 7.5, 'var(--indigo)')}</div><div class="legend"><span><i style="background:var(--green);height:2px"></i>target 7.5 h</span><span><i style="background:var(--amber)"></i>under 6.5 h</span></div></div>
      <div class="card"><div class="card-h"><h3>${ic('clock', 15)}Sleep consistency</h3><span class="pill g">${streak}-day streak</span></div>${bedPlot(H.bed7)}
        <div class="small sub" style="margin-top:6px">Bedtime target 23:15 ± 30 min. Amber nights are outside the window.</div></div>
    </div>
    <div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('scale', 15)}Body weight · 14 days</h3><button class="btn xs" data-dlg="weight">+ Log</button></div>${line(H.weight)}
        <div class="row small" style="margin-top:8px"><span class="sp">7-day average <b>${J.num(H.avg7(), 1)} kg</b> · −${J.num(H.weight[0] - H.weight[13], 1)} kg in 2 weeks</span><button class="btn xs" data-go="fitness" data-tab="nutrition">→ feeds TDEE ${J.num(J.fit.targets().kcal)} kcal</button></div></div>
      <div class="card"><div class="card-h"><h3>${ic('droplet', 15)}Today’s habits</h3><span class="tiny muted">each one is a tool the agent can call</span></div>
        <div class="row" style="margin-bottom:12px"><span class="sp"><span class="small med">Water</span> <span class="tiny muted">${J.num(H.water * .25, 2)} / ${J.num(H.waterGoal * .25, 1)} L</span><div class="water" style="margin-top:6px">${Array.from({ length: H.waterGoal }, (_, i) => `<i class="${i < H.water ? 'on' : ''}"></i>`).join('')}</div></span><button class="btn sm" data-act="h-water" data-v="-1">−</button><button class="btn sm a" data-act="h-water" data-v="1">+ 250 ml</button></div>
        <div class="small med" style="margin-bottom:6px">Supplements</div><div class="chips" style="margin-bottom:12px">${H.supps.map(([n, on], i) => `<button class="chip ${on ? 'on' : ''}" data-act="h-supp" data-i="${i}">${on ? ic('check', 11, 2.6) : ''}${esc(n)}</button>`).join('')}<button class="chip" data-dlg="supp">${ic('plus', 11)}Add</button></div>
        <div class="row"><span class="small med sp">Energy / mood</span><div class="mood">${[1, 2, 3, 4, 5].map((n) => `<button class="${H.mood === n ? 'on' : ''}" data-act="h-mood" data-v="${n}">${n}</button>`).join('')}</div></div></div>
    </div>
    <div class="card"><div class="card-h"><h3>${ic('shield', 15)}Recovery guardrails</h3><button class="btn xs" data-dlg="guard">${ic('plus', 11)}Guardrail</button></div>
      <table class="tbl"><tr><th>Guardrail</th><th>When</th><th>Tandem does</th><th>Today</th><th></th></tr>${H.guards.map((g, i) => `<tr><td><b>${esc(g.n)}</b></td><td class="sub">${esc(g.c)}</td><td class="sub">${esc(g.a)}</td><td>${g.on ? '<span class="pill g">clear</span>' : '<span class="pill">off</span>'}</td><td class="num"><button class="tog ${g.on ? 'on' : ''}" data-act="h-guard" data-i="${i}"></button></td></tr>`).join('')}</table></div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Data source</div><div class="col small" style="gap:7px">${J.health.watch ? `<div class="row">${J.tile('health', 16)}<span class="sp">Apple Health</span><span class="pill g">synced</span></div>` : `<div class="row">${ic('pencil', 14)}<span class="sp">Manual + import</span></div>`}<div class="row">${ic('lock', 13)}<span>Stored locally in ~/Tandem/Data/health.db</span></div><div class="row">${ic('dumbbell', 13)}<span>Weight → Fitness TDEE</span></div></div></div>`,
  ask(t) { const m = /(\d+)\s*(glas|glass)/i.exec(t); if (m) { J.health.water = Math.min(J.health.waterGoal, J.health.water + +m[1]); J.refresh(); return { html: `Logged ${m[1]} glasses. You’re at <b>${J.num(J.health.water * .25, 2)} L</b> of 3 L.`, steps: ['Updated habits'] }; } return { html: 'Average sleep this week: <b>7h 15m</b>. Two short nights (Fri 6.4 h, Mon 6.2 h); the guardrail kept Monday’s session light. Bedtime has been on target 6 nights in a row.', steps: ['Read 7 nights', 'Checked guardrails'] }; },
  prd: {
    goal: 'Recovery and daily health in one place. With a watch the data syncs automatically and is stored and charted locally; without one, manual entry and file import produce the same charts.',
    functions: ['Watch or manual mode (Apple Health, Garmin, Whoop/Oura via Connected Apps)', 'Sleep stages, 7-night chart with target, bedtime consistency + streak', 'HRV, resting HR, readiness, steps', 'Body weight trend; 7-day average feeds the Fitness calorie target', 'Habits: water, supplements, energy/mood (each a tool for voice)', 'Recovery guardrails that can move workouts or protect focus (always ask first)', 'Import: Apple Health export.xml, Garmin FIT, CSV'],
    data: ['Local SQLite health.db; nothing leaves the Mac', 'Daily summary line written to the Daily Brief'],
    notify: ['Guardrail fired → banner + proposed change', 'Water/supplement reminders (optional)'],
    context: ['readiness, last sleep, 7-day weight average'],
    decisions: ['Q6 → A + watch sync or manual import'],
  },
});
J.act['h-mode'] = (el) => { J.health.watch = el.dataset.v === '1'; J.refresh(); };
J.act['h-water'] = (el) => { J.health.water = Math.max(0, Math.min(J.health.waterGoal, J.health.water + +el.dataset.v)); J.refresh(); if (J.health.water === J.health.waterGoal) J.toast({ kind: 'ok', title: 'Water goal reached', body: '3 L today.' }); };
J.act['h-supp'] = (el) => { const s = J.health.supps[+el.dataset.i]; s[1] = !s[1]; J.refresh(); };
J.act['h-mood'] = (el) => { J.health.mood = +el.dataset.v; J.refresh(); };
J.act['h-guard'] = (el) => { const g = J.health.guards[+el.dataset.i]; g.on = !g.on; J.refresh(); };
J.dlg('weight', { page: 'health', title: 'Log weight', sub: 'Morning weight works best. The 7-day average updates your calorie target.', tool: 'log_weight(kg, date)', fields: [{ type: 'row', items: [{ k: 'kg', label: 'kg', type: 'number', step: '0.1', val: 78.2 }, { k: 'date', label: 'Date', type: 'date', val: '2026-12-09' }] }], live: (v) => { const a = [...J.health.weight.slice(-6), +v.kg || 0]; const avg = a.reduce((x, y) => x + y, 0) / 7; return `New 7-day average <b>${J.num(avg, 2)} kg</b> → target ${J.num(Math.round((10 * avg + 6.25 * J.fit.profile.h - 5 * J.fit.profile.age + 5) * J.fit.profile.act - 400))} kcal <span class="det">${ic('check', 10, 2.6)}code</span>`; }, ok(v) { J.health.weight.push(+v.kg); J.health.weight.shift(); J.refresh(); J.toast({ kind: 'ok', title: 'Weight logged', body: `${v.kg} kg · 7-day avg ${J.num(J.health.avg7(), 1)} kg` }); } });
J.dlg('supp', { page: 'health', title: 'Add supplement', tool: 'add_supplement(name, dose, time)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. Zink' }, { type: 'row', items: [{ k: 'd', label: 'Dose', ph: '25 mg' }, { k: 't', label: 'Time', type: 'select', opts: ['Morning', 'Midday', 'Evening'] }] }], ok(v) { if (!v.n) return false; J.health.supps.push([`${v.n} ${v.d}`.trim(), false]); J.refresh(); } });
J.dlg('hsleep', { page: 'health', title: 'Log sleep', tool: 'log_sleep(bedtime, wake_time, quality_1_5)', fields: [{ type: 'row', items: [{ k: 'b', label: 'Bedtime', type: 'time', val: '23:15' }, { k: 'w', label: 'Wake', type: 'time', val: '07:00' }] }, { k: 'q', label: 'Quality', type: 'seg', opts: ['1', '2', '3', '4', '5'], val: '4' }], live: (v) => { const [bh, bm] = (v.b || '0:0').split(':').map(Number), [wh, wm] = (v.w || '0:0').split(':').map(Number); let m = (wh * 60 + wm) - (bh * 60 + bm); if (m < 0) m += 1440; return `Time in bed <b>${J.mins(m)}</b>`; }, ok() { J.toast({ kind: 'ok', title: 'Sleep logged' }); } });
J.dlg('hvital', { page: 'health', title: 'Log vitals', tool: 'log_vitals(hrv_ms?, resting_hr?, steps?)', fields: [{ type: 'row', items: [{ k: 'hrv', label: 'HRV ms', type: 'number' }, { k: 'rhr', label: 'Resting HR', type: 'number' }, { k: 'steps', label: 'Steps', type: 'number' }] }], ok() { J.toast({ kind: 'ok', title: 'Vitals logged' }); } });
J.dlg('himport', { page: 'health', title: 'Import health data', sub: 'Files are parsed on your Mac. Duplicates are skipped by timestamp.', tool: 'import_health(file, format, mapping)', fields: [{ k: 'fmt', label: 'Format', type: 'seg', opts: ['Apple Health XML', 'Garmin FIT', 'CSV'], val: 'Apple Health XML' }, { k: 'file', type: 'file', ph: 'Drop export.xml, .fit or .csv here' }], live: (v) => v.fmt === 'CSV' ? 'Column mapping: <b>date</b> → date · <b>weight_kg</b> → weight · <b>sleep_h</b> → sleep · <b>steps</b> → steps' : `Found (preview): 312 nights of sleep · 1,204 workouts · 96 weight entries`, ok_label: 'Import', ok() { J.toast({ kind: 'ok', title: 'Import finished', body: '312 nights · 1,204 workouts · 96 weights · 0 duplicates' }); } });
J.dlg('guard', { page: 'health', title: 'New recovery guardrail', sub: 'Guardrails only propose changes. You approve them.', tool: 'add_guardrail(metric, operator, value, action)', fields: [{ type: 'row', items: [{ k: 'm', label: 'Metric', type: 'select', opts: ['Sleep h', 'Readiness %', 'HRV ms', 'Resting HR', 'Bedtime'] }, { k: 'op', label: 'Is', type: 'select', opts: ['<', '>', 'drops by %'] }, { k: 'v', label: 'Value', type: 'number', val: 6 }] }, { k: 'a', label: 'Then Tandem', type: 'select', opts: ['Proposes a lighter workout', 'Protects the morning (no meetings)', 'Mentions it in the Daily Brief', 'Sends me a reminder'] }], ok(v) { J.health.guards.push({ n: `${v.m} ${v.op} ${v.v}`, c: `${v.m} ${v.op} ${v.v}`, a: v.a, on: true }); J.refresh(); J.toast({ kind: 'guardrail', title: 'Guardrail added', body: `${v.m} ${v.op} ${v.v} → ${v.a}` }); } });
})();
