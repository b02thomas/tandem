// Calendar: events (entity `event`) from Google, Apple and Tandem's own plan, with the Hop field.
import { J } from '../core.js';
import { apply, read } from '../brain.js';
import { DAYS, TODAY, currentWeek } from './week.js';

const { ic, esc, $ } = J;

const CATS = { work: ['Work', '#3B82F6'], fitness: ['Fitness', '#10B981'], verein: ['Verein', '#EC4899'], studium: ['Studium', '#818CF8'], finance: ['Finance', '#F59E0B'], personal: ['Personal', '#A1A1AA'], focus: ['Deep work', '#14B8A6'] };
J.cal = {
  color: (c) => (CATS[c] || CATS.personal)[1], catName: (c) => (CATS[c] || CATS.personal)[0],
  get events() { return read('event'); },
};
const CS = { open: null, view: 'week', wk: currentWeek };
const inW = (x) => x.rep || x.wk === CS.wk;
const wkDate = (i) => new Date(2026, 11, 7 + CS.wk * 7 + i);
const isoWk = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dLbl = (i) => { const d = wkDate(i); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const isToday = (i) => CS.wk === currentWeek && i === TODAY;
const wkSub = () => { const a = wkDate(0), b = wkDate(6); return `Week ${isoWk(a)} · ${a.getDate()}${a.getMonth() !== b.getMonth() ? ' ' + MON[a.getMonth()] : ''}–${b.getDate()} ${MON[b.getMonth()]} ${b.getFullYear()}${CS.wk === currentWeek ? ' · this week' : CS.wk === currentWeek + 1 ? ' · next week' : CS.wk === currentWeek - 1 ? ' · last week' : ''}`; };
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
async function applyShift(e, day, start) {
  const oldTop = (e.start - H0) * RH, oldDay = e.day;
  await apply({ entity: 'event', op: 'update', id: e.id, data: { day, start } }); J.refresh();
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
  return `<div class="sdrawer"><div class="sdh"><span style="width:4px;align-self:stretch;border-radius:2px;background:${J.cal.color(e.cat)}"></span><div class="sp"><b style="font-size:15px;letter-spacing:-.01em">${esc(e.title)}</b><div class="small sub" style="margin-top:3px">${DAYS[e.day]}, ${dLbl(e.day)} · ${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</div><div class="row tiny muted" style="margin-top:5px">${e.src === 'jarvis' ? ic('sparkles', 11) : J.tile(e.src, 13)}${srcName[e.src]} · ${J.cal.catName(e.cat)}</div></div><button class="ib sm" data-act="cal-close">${ic('x', 14)}</button></div>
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
  badge: () => ({ v: J.cal.events.filter((e) => e.day === TODAY && (e.rep || e.wk === currentWeek)).length }),
  onGo: (o) => { if (o.open) CS.open = o.open; },
  actions: () => `<div class="row" style="gap:4px"><button class="ib sm" data-act="cal-nav" data-d="-1" title="Previous week (←)">${ic('chevl', 14)}</button><button class="btn sm ${CS.wk === currentWeek ? '' : 'a'}" data-act="cal-nav" data-d="0" title="Back to this week (T)">Today</button><button class="ib sm" data-act="cal-nav" data-d="1" title="Next week (→)">${ic('chev', 14)}</button></div><div class="seg sm"><button class="${CS.view === 'week' ? 'on' : ''}" data-act="cal-view" data-v="week">Week</button><button class="${CS.view === 'agenda' ? 'on' : ''}" data-act="cal-view" data-v="agenda">Agenda</button></div><button class="btn sm p" data-dlg="event">${ic('plus', 13)}Event</button>`,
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
J.act['cal-nav'] = (el) => { const d = +el.dataset.d; if (d === 0 && CS.wk === currentWeek) return; CS.anim = d < 0 || (d === 0 && CS.wk > currentWeek) ? 'wk-l' : 'wk-r'; CS.wk = d === 0 ? currentWeek : CS.wk + d; CS.open = null; J.refresh(); };
document.addEventListener('keydown', (e) => { if (J.S.page !== 'calendar' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('#modal.open, #palette.open')) return; const d = { ArrowLeft: -1, ArrowRight: 1, t: 0 }[e.key]; if (d === undefined) return; e.preventDefault(); J.act['cal-nav']({ dataset: { d } }); });
J.act['cal-shift'] = (el) => J.calShift(J.cal.events.find((x) => x.id === el.dataset.e), el.dataset.m);
J.act['cal-del'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e); J.confirm({ title: 'Delete event?', body: `“${esc(e.title)}” is removed from ${srcName[e.src]}.`, tool: `delete_event("${e.id}")`, ok_label: 'Delete', async ok() { await apply({ entity: 'event', op: 'delete', id: e.id }); CS.open = null; J.refresh(); J.toast({ kind: 'ok', title: 'Event deleted' }); } }); };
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
  async ok(v, d) {
    const [hh, mm] = (v.start || '16:00').split(':').map(Number); const start = hh + mm / 60;
    const old = d.edit ? J.cal.events.find((x) => x.id === d.edit) : null;
    const e = { title: v.title || 'Untitled', day: +v.day, start, dur: Math.max(.25, (+v.dur || 60) / 60), cat: v.cat, att: +v.att || 0 };
    if (v.hopin) e.hopIn = { kind: /meet|zoom|http/.test(v.hopin) ? 'video' : 'map', l: /meet|zoom|http/.test(v.hopin) ? 'Join call' : 'Navigate · ' + v.hopin };
    if (v.hopto !== 'None') e.hopTo = [...(old?.hopTo || []), { l: v.hopto + ' folder', s: 'Projects', go: 'projects', p: v.hopto }];
    const { id } = old ? await apply({ entity: 'event', op: 'update', id: old.id, data: e }) : await apply({ entity: 'event', op: 'insert', data: { src: 'jarvis', hopTo: [], wk: CS.wk, ...e } });
    CS.open = id; if (J.S.page === 'calendar') J.refresh(); else J.go('calendar');
    J.toast({ kind: 'ok', title: d.edit ? 'Event updated' : 'Event created', body: `${e.title} · ${DAYS[e.day]} ${J.hhmm(start)}` });
  },
});
