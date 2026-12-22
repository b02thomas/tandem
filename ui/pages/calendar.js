// Calendar: the week and the agenda of one day, with the selected event and open Approval-Cards in the side pane.
import { J } from '../core.js';
import { read } from '../brain.js';
import { currentWeek, TODAY } from './week.js';
import {
  CATS, actionName, addDays, agentName, appName, calName, calTile, calendarCards, calendarOf, cardBody, cardCalendar, cardSlot, change, clash, clock, conflicts, dateAt, dateOf,
  decideCard, editSlot, eventOfCard, fk, fmtDate, forget, iso, isAllDay, isExternal, isHidden, isWritable, keepFocus, loadCalendars, moveOldDetails, nextFree,
  nowHour, placeOf, showUndo, shownCalendars, slotFields, span, targets, toggleHidden, typed,
} from './calendar-data.js';
import { closePop, openPop, popHasText, popSlot, projectSelect } from './calendar-popup.js';
import { outcomeBlock } from './ready.js';

const { ic, esc, $ } = J;
const RH = 46;
const CS = { open: null, card: null, view: 'week', wk: currentWeek, agDay: TODAY, anim: '' };
let draft = null; // {id, title, date, start, dur, loc}: a Google or Outlook event as it should be, until it is approved
let drag = null; // {id | '', kind: 'new' | 'move' | 'size', slot, moved}
let H0 = 7, H1 = 22;

/* ---------- what is on screen ---------- */
const week = () => Array.from({ length: 7 }, (_, day) => iso(dateAt(CS.wk, day)));
const eventOf = (id) => J.cal.events.find((e) => e.id === id);
const slotOf = (e) => ({ date: dateOf(e, CS.wk), start: e.start, dur: e.dur });
const drafted = (e) => (draft?.id === e.id ? { ...e, ...draft } : e);
/** The events of the week on screen: as they are, or as an open card, a draft or the mouse wants them. */
function blocks() {
  const days = week(), cards = calendarCards('open', 'pending').filter((c) => !isHidden(c.fields.event.calendar));
  const touched = new Map(cards.filter((c) => c.fields.event.action !== 'create').map((c) => [eventOfCard(c), c]));
  const rows = J.cal.events.filter((e) => !isHidden(calendarOf(e)) && (e.rep || e.wk === CS.wk || draft?.id === e.id || drag?.id === e.id)).map((e) => {
    const card = touched.get(e.id), slot = drag?.id === e.id ? drag.slot : draft?.id === e.id ? drafted({ ...e, ...slotOf(e) }) : slotOf(e);
    return { ...drafted(e), ...slot, cal: calendarOf(e), card: card?.id, leaving: card && (card.fields.event.action === 'delete' ? 'del' : 'move'), wait: draft?.id === e.id };
  }).filter((e) => e.leaving !== 'move' || (e.rep && !days.includes(cardSlot(touched.get(e.id)).date))); // a weekly one stays in the other weeks
  const wanted = cards.filter((c) => c.fields.event.action !== 'delete').map((c) => {
    const e = c.fields.event, old = eventOf(eventOfCard(c));
    return { ...old, ...cardSlot(c), id: `card:${c.id}`, title: e.title, cat: e.fields?.category || old?.cat || 'personal', cal: cardCalendar(c), card: c.id, wait: true, done: false };
  });
  return [...rows, ...wanted].map((e) => ({ ...e, col: days.indexOf(e.date) })).filter((e) => e.col >= 0);
}
/** Events at the same time share the column: {id: [lane, lanes]}. */
function lanes(list) {
  const out = new Map(); let group = [], end = -1;
  const flush = () => {
    const ends = [];
    for (const e of group) { let i = ends.findIndex((x) => x <= e.start + 0.001); if (i < 0) i = ends.length; ends[i] = e.start + e.dur; out.set(e.id, [i, 1]); }
    for (const e of group) out.get(e.id)[1] = ends.length;
    group = []; end = -1;
  };
  for (const e of [...list].sort((a, b) => a.start - b.start || b.dur - a.dur)) { if (group.length && e.start >= end - 0.001) flush(); group.push(e); end = Math.max(end, e.start + e.dur); }
  flush();
  return out;
}
const isToday = (i) => CS.wk === currentWeek && i === TODAY;
const isOn = (e) => e.id === CS.open || (!!e.card && e.card === CS.card);
const openAttrs = (e) => `role="button" tabindex="0" data-act="cal-open" data-e="${esc(e.id)}" ${e.card ? `data-c="${esc(e.card)}"` : ''}`;
const stateText = (e) => (e.leaving === 'del' ? J.t('soll gelöscht werden', 'to be deleted') : e.card ? J.t('Vorschlag', 'Proposed') : e.wait ? J.t('nicht freigegeben', 'not approved') : '');
const stateClass = (e) => [e.wait && 'wait', e.leaving === 'del' && 'going', e.done && 'done', isOn(e) && 'on'].filter(Boolean).join(' ');

/* ---------- week ---------- */
const offHours = (i) => {
  if (i > 4) return '<div class="offh" style="top:0;bottom:0"></div>';
  const a = Math.max(0, (J.S.workH0 ?? 9) - H0), b = Math.max(0, H1 - (J.S.workH1 ?? 18));
  return `${a ? `<div class="offh" style="top:0;height:${a * RH}px"></div>` : ''}${b ? `<div class="offh" style="bottom:0;height:${b * RH}px"></div>` : ''}`;
};
const box = (start, dur) => { const top = Math.max(H0, start), h = (Math.min(H1, start + dur) - top) * RH - 3; return [`top:${(top - H0) * RH}px;height:${Math.max(20, h)}px`, h]; };
function eventHtml(e, [lane, count]) {
  const [pos, h] = box(e.start, e.dur), short = h < 38, note = stateText(e);
  const movable = !e.card && isWritable(e.cal);
  return `<div class="ev ${short ? 'short' : ''} ${e.cat === 'focus' ? 'focus' : ''} ${stateClass(e)}" ${openAttrs(e)} aria-label="${esc(`${e.title}, ${fmtDate(e.date)}, ${span(e)}${note ? `, ${note}` : ''}`)}"
    style="--c:${J.cal.color(e.cat)};--lc:${h > 70 ? 3 : 1};${pos};left:calc(${lane / count * 100}% + 3px);width:calc(${100 / count}% - 6px)"><b>${esc(e.title)}</b><span class="ln">${clock(e.start)}${short ? '' : note ? ` · ${note}` : e.att ? ` · ${e.att} ${J.t(e.att === 1 ? 'Gast' : 'Gäste', e.att === 1 ? 'guest' : 'guests')}` : ''}</span>${movable ? '<i class="rz"></i>' : ''}</div>`;
}
function ghost(date) {
  const v = drag?.kind === 'new' ? drag.slot : popSlot();
  if (!v || v.date !== date || v.start >= H1 || v.start + v.dur <= H0) return '';
  return `<div class="ev-ghost" style="${box(v.start, v.dur)[0]}"><b>${esc(v.title || J.t('Neuer Termin', 'New event'))}</b><span>${span(v)}</span></div>`;
}
function weekHtml() {
  const all = blocks(), days = week(), whole = all.filter(isAllDay), now = nowHour();
  const hours = Array.from({ length: H1 - H0 }, (_, k) => H0 + k);
  return `<div class="cal wk"><div class="cal-h ${CS.anim}"><div></div>${days.map((d, i) => `<div class="${isToday(i) ? 'today' : ''}">${fmtDate(d, { weekday: 'short' })}<b>${+d.slice(8)}</b></div>`).join('')}</div>
    ${whole.length ? `<div class="cal-all"><div>${J.t('ganztägig', 'all day')}</div>${days.map((_, i) => `<div>${whole.filter((e) => e.col === i).map((e) => `<div class="eva ${stateClass(e)}" ${openAttrs(e)} style="--c:${J.cal.color(e.cat)}">${esc(e.title)}</div>`).join('')}</div>`).join('')}</div>` : ''}
    <div class="cal-b" data-keep="calb"><div class="cal-g ${CS.anim}"><div>${hours.map((h) => `<div class="hlab">${String(h).padStart(2, '0')}:00</div>`).join('')}</div>
      ${days.map((date, i) => { const list = all.filter((e) => e.col === i && !isAllDay(e) && e.start + e.dur > H0 && e.start < H1), place = lanes(list);
    return `<div class="cal-daycol" data-date="${date}">${'<div class="hcell"></div>'.repeat(hours.length)}${offHours(i)}${list.map((e) => eventHtml(e, place.get(e.id))).join('')}${ghost(date)}${isToday(i) && now >= H0 && now <= H1 ? `<div class="nowline" style="top:${(now - H0) * RH}px;left:0;right:0"></div>` : ''}</div>`; }).join('')}</div></div></div>`;
}

/* ---------- agenda ---------- */
function agendaHtml() {
  const all = blocks(), days = week(), date = days[CS.agDay], today = isToday(CS.agDay), now = nowHour();
  const list = all.filter((e) => e.col === CS.agDay).sort((a, b) => a.start - b.start), own = list.filter((e) => !String(e.id).startsWith('card:'));
  const open = own.filter((e) => !e.done && !isAllDay(e)), next = open.find((e) => !today || e.start + e.dur > now);
  const tasks = read('task').filter((t) => t.status === 'open' && t.due === date).length, fit = J.fit?.goals ? J.fit.weekStats() : null;
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const facts = [count(own.length, J.t('Termin', 'event'), J.t('Termine', 'events')), tasks && count(tasks, J.t('Aufgabe', 'task'), J.t('Aufgaben', 'tasks')), fit && CS.wk === currentWeek && J.t(`Training ${fit.done} von ${fit.goal} diese Woche`, `Training ${fit.done} of ${fit.goal} this week`)].filter(Boolean);
  const mark = `<div class="now-sep"><i></i>${J.t('JETZT', 'NOW')} · ${clock(now)}</div>`;
  let marked = !today, rows = '';
  for (const e of list) {
    if (!marked && !isAllDay(e) && e.start > now) { marked = true; rows += mark; }
    const about = [isAllDay(e) ? J.t('ganztägig', 'all day') : `${Math.round(e.dur * 60)} min`, appName(e.cal), e.loc, e.notes && J.t('Notiz', 'Note'), e.followup && J.t(`Danach: ${e.followup}`, `Next: ${e.followup}`), stateText(e)].filter(Boolean);
    rows += `<div class="ag-slot ${e === next ? 'now' : ''} ${stateClass(e)}" ${openAttrs(e)}><span class="t">${isAllDay(e) ? '–' : clock(e.start)}</span><span class="ag-t"><b>${esc(e.title)}</b><small>${about.map(esc).join(' · ')}</small></span>
      <span class="ends">${e.project ? `<span class="pill pj">${esc(e.project)}</span>` : ''}<span class="pill ct" style="--c:${J.cal.color(e.cat)}">${J.cal.catName(e.cat)}</span>${e.card ? '' : `<button class="btn sm ck2" data-act="ag-done" data-e="${esc(e.id)}" aria-pressed="${!!e.done}" aria-label="${esc(e.done ? J.t(`${e.title} wieder öffnen`, `Reopen ${e.title}`) : J.t(`${e.title} erledigt`, `${e.title} done`))}">${ic(e.done ? 'undo' : 'check', 14, 2)}</button>`}</span></div>`;
  }
  if (!marked) rows += mark;
  const nothing = `<div class="none">${J.t('Für diesen Tag ist nichts geplant.', 'Nothing is planned for this day.')}<button class="btn sm" data-dlg="event">${J.t('Termin anlegen', 'Create event')}</button></div>`;
  return `<div class="cal"><div class="ag" data-keep="ag"><div class="ag-in">
    <div class="ag-brief"><div class="grow"><small>${fmtDate(date)}${today ? ` · ${J.t('Heute', 'Today')}` : ''}</small><b>${open.length ? `${J.t(count(open.length, 'offener Punkt', 'offene Punkte'), `${open.length} open`)}${next ? J.t(`, nächster um ${clock(next.start)}`, `, next at ${clock(next.start)}`) : ''}` : J.t('Nichts mehr offen', 'Nothing left to do')}</b><span class="sub">${facts.join(' · ')}</span></div>
      <div class="acts"><button class="btn sm" data-dlg="event">${ic('plus', 12)}${J.t('Termin', 'Event')}</button><button class="btn sm" data-dlg="workout">${ic('plus', 12)}Training</button><button class="btn sm a" data-go="chat">${J.t('Besprechen', 'Talk it through')}</button></div></div>
    <div class="ag-strip">${days.map((d, i) => `<button class="${isToday(i) ? 'td' : ''}" data-act="ag-day" data-d="${i}" aria-pressed="${i === CS.agDay}" aria-label="${fmtDate(d)}">${fmtDate(d, { weekday: 'short' })}<b>${+d.slice(8)}</b><span class="dots">${all.filter((e) => e.col === i).slice(0, 4).map((e) => `<i style="--c:${J.cal.color(e.cat)}"></i>`).join('')}</span></button>`).join('')}</div>
    <div class="tcard"><div class="tcard-h"><span class="tcard-ic">${ic('clock', 16)}</span><div class="meta"><small>${today ? J.t('Heute', 'Today') : fmtDate(date, { weekday: 'long' })} · ${count(list.length, J.t('Block', 'block'), J.t('Blöcke', 'blocks'))}</small><b>${J.t('Fokus-Timeline', 'Focus timeline')}</b></div></div>
      <div class="tcard-grid-wrap"><div class="ag-list">${list.length ? rows : nothing}</div></div></div></div></div></div>`;
}

/* ---------- side pane ---------- */
function cardHtml(c) {
  const from = agentName(c);
  return `<div class="apc" role="group" aria-label="${J.t('Freigabe', 'Approval')}"><small>${from ? J.t(`${esc(from)} bittet um Freigabe`, `${esc(from)} asks for approval`) : J.t('Wartet auf dich', 'Waiting for you')}</small><b>${actionName(c)}</b>${outcomeBlock(c)}${cardBody(c)}
    <button class="btn p" data-act="cc-ok" data-c="${esc(c.id)}">${c.fields.outcome?.state === 'unclear' ? J.t('Wiederholen', 'Repeat') : J.t('Freigeben', 'Approve')}</button><button class="btn" data-act="cc-no" data-c="${esc(c.id)}">${J.t('Ablehnen', 'Decline')}</button></div>`;
}
const shown = (id) => { const e = id && eventOf(id); return e ? { ...e, ...slotOf(e), ...(draft?.id === e.id ? draft : {}) } : null; };
const chosen = () => shown(CS.open);
const related = (e) => (e.hopTo || []).filter((h) => h.go); // Google puts a bare meeting link here; "Join meeting" shows that one
function panelHtml(e) {
  const cal = calendarOf(e), ext = isExternal(cal), can = isWritable(cal), key = `ev:${e.id}:`, days = J.cal.events.some((x) => x.id.startsWith(`${e.id}#`));
  const text = (k, value, attrs = '') => `<input class="f w" data-ek="${k}" ${fk(key + k)} value="${esc(typed(key + k, value))}" ${attrs}>`;
  const shift = [['15', '+15 min'], ['30', '+30 min'], ['tomorrow', J.t('+1 Tag', '+1 day')], ['free', J.t('Nächste Lücke', 'Next gap')]].filter(([m]) => m === 'tomorrow' || !isAllDay(e));
  const url = /^https?:\/\//.test(e.hopIn?.url || '') ? e.hopIn.url : '';
  return `<div class="pn" data-ev="${esc(e.id)}"><div class="pn-h" style="--c:${J.cal.color(e.cat)}"><i></i><input class="cp-t" data-ek="title" ${fk(key + 'title')} value="${esc(typed(key + 'title', e.title))}" aria-label="${J.t('Titel', 'Title')}" ${can ? '' : 'disabled'}><button class="ib sm" data-act="cal-close" aria-label="${J.t('Schließen', 'Close')}">${ic('x', 14)}</button></div>
    <div class="pn-s">${calTile(cal, 15)}<span>${esc(calName(cal))}${e.att ? ` · ${e.att} ${J.t(e.att === 1 ? 'Gast' : 'Gäste', e.att === 1 ? 'guest' : 'guests')}` : ''}</span></div>
    ${draft?.id === e.id ? `<div class="warn"><span>${J.t(`Noch nicht in ${appName(cal)} übernommen.`, `Not in ${appName(cal)} yet.`)}${e.att ? ` ${J.t(`${e.att} ${e.att === 1 ? 'Gast wird' : 'Gäste werden'} benachrichtigt.`, `${e.att} ${e.att === 1 ? 'guest is' : 'guests are'} notified.`)}` : ''}</span><span class="fl"><button class="btn a sm" data-act="cal-approve">${J.t('Freigeben und ändern', 'Approve and change')}</button><button class="btn sm" data-act="cal-revert">${J.t('Verwerfen', 'Discard')}</button></span></div>` : ''}
    ${url ? `<a class="btn a" href="${esc(url)}" data-act="hop-in" data-e="${esc(e.id)}">${ic('video', 15)}${J.t('Gespräch beitreten', 'Join meeting')}</a>` : ''}
    ${slotFields(key, e, (k) => `data-ek="${k}"`, !can || days)}
    ${can && !days ? `<div class="fl">${shift.map(([m, l]) => `<button class="btn sm" data-act="cal-shift" data-m="${m}">${l}</button>`).join('')}</div>` : ''}
    ${isAllDay(e) ? '' : clash(conflicts(e, e.id))}
    <label>${J.t('Ort oder Link', 'Place or link')}${text('location', e.loc, can ? '' : 'disabled')}</label>
    <label>${J.t('Kategorie', 'Category')}<select class="f w" data-ek="category" ${fk(key + 'category')}>${Object.keys(CATS).map((k) => `<option value="${k}" ${k === e.cat ? 'selected' : ''}>${J.cal.catName(k)}</option>`).join('')}</select></label>
    <label>${J.t('Projekt', 'Project')}${projectSelect(`data-ek="project" ${fk(key + 'project')}`, e.project || '')}</label>
    <label>${J.t('Notizen', 'Notes')}<textarea class="f" data-ek="notes" ${fk(key + 'notes')} placeholder="${J.t('Offene Fragen, Ergebnisse', 'Open questions, results')}">${esc(typed(key + 'notes', e.notes))}</textarea></label>
    <label>${J.t('Folgeaufgabe', 'Follow-up')}${text('followup', e.followup, `placeholder="${J.t('Falls heute nicht geschafft', 'If it is not finished today')}"`)}</label>
    ${related(e).length ? `<div class="col" style="gap:6px"><span class="lbl">${J.t('Gehört dazu', 'Related')}</span>${related(e).map((h, i) => `<button class="hopto" data-act="hop-to" data-e="${esc(e.id)}" data-i="${i}">${ic({ inbox: 'inbox', projects: 'folder', finance: 'wallet' }[h.go] || 'arrow', 14)}<b>${esc(h.l)}</b><span class="sp">${esc(h.s)}</span></button>`).join('')}</div>` : ''}
    ${e.prep?.length ? `<div class="pn-p"><span class="lbl">${J.t('Vorbereitet von Tandem', 'Prepared by Tandem')}</span><ul>${e.prep.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    ${e.rep ? `<small>${J.t('Wiederholt sich jede Woche. Änderungen gelten für alle Wochen.', 'Repeats every week. Changes apply to all weeks.')}</small>` : ''}
    ${!can ? `<small>${cal === 'apple_calendar' ? J.t('Der Apple Kalender kann nur gelesen werden.', 'Apple Calendar can only be read.') : J.t(`${appName(cal)} ist gerade nicht verbunden.`, `${appName(cal)} is not connected at the moment.`)}</small>` : days ? `<small>${J.t('Ein Termin über mehrere Tage lässt sich nur im Ursprungskalender verschieben.', 'An event over several days can only be moved in the calendar it comes from.')}</small>` : ''}
    ${ext ? `<small>${J.t('Kategorie, Projekt, Notizen und Folgeaufgabe bleiben in Tandem.', 'Category, project, notes and follow-up stay in Tandem.')}</small>` : ''}
    <div class="fl"><button class="btn sm" data-act="ag-done" data-e="${esc(e.id)}">${ic(e.done ? 'undo' : 'check', 13)}${e.done ? J.t('Wieder öffnen', 'Reopen') : J.t('Erledigt', 'Done')}</button>${can ? `<button class="btn sm danger" data-act="cal-del" data-e="${esc(e.id)}">${ic('trash', 13)}${J.t('Löschen', 'Delete')}</button>` : ''}</div></div>`;
}
function sideHtml() {
  keepFocus();
  const e = chosen(), cards = calendarCards('open').filter((c) => (CS.card ? c.id === CS.card : !e || eventOfCard(c) === e.id));
  const list = shownCalendars();
  return `${cards.map(cardHtml).join('')}${e ? panelHtml(e) : CS.card && cards.length ? '' : `<div class="card cals"><div class="lbl" style="margin-bottom:8px">${J.t('Kalender', 'Calendars')}</div><div class="col" style="gap:4px">${list.map((id) => `<div class="calrow">${calTile(id, 16)}<span class="sp">${esc(calName(id))}<small>${id === 'tandem' ? J.t('Training und eigene Termine', 'Training and your own events') : isWritable(id) ? J.t('Alle 15 Minuten aktualisiert', 'Updated every 15 minutes') : id === 'apple_calendar' ? J.t('Nur lesen', 'Read only') : J.t('Nicht verbunden', 'Not connected')}</small></span><button class="tog ${isHidden(id) ? '' : 'on'}" data-act="cal-show" data-v="${esc(id)}" role="switch" aria-checked="${!isHidden(id)}" aria-label="${esc(J.t(`${calName(id)} anzeigen`, `Show ${calName(id)}`))}"></button></div>`).join('')}</div>
    ${targets().length === 1 ? `<button class="btn sm" style="margin-top:10px" data-go="apps">${J.t('Google oder Outlook verbinden', 'Connect Google or Outlook')}</button>` : ''}
    <div class="hr"></div><div class="legend">${Object.entries(CATS).map(([k, [, , c]]) => `<span><i style="background:${c}"></i>${J.cal.catName(k)}</span>`).join('')}</div></div>`}`;
}

/* ---------- page ---------- */
const select = (id, card = null) => { if (draft && draft.id !== id) dropDraft(); if (CS.open && CS.open !== id) forget(`ev:${CS.open}:`); CS.open = id; CS.card = card; };
const seeing = (date) => { const p = placeOf(date); CS.wk = p.wk; CS.agDay = p.day; };
let moved = false;
J.page('calendar', {
  title: () => J.t('Kalender', 'Calendar'), icon: 'calendar', flush: true,
  sub: () => {
    const a = dateAt(CS.wk, 0), b = dateAt(CS.wk, 6), thu = dateAt(CS.wk, 3), nr = Math.ceil(((Date.UTC(thu.getFullYear(), thu.getMonth(), thu.getDate()) - Date.UTC(thu.getFullYear(), 0, 1)) / 864e5 + 1) / 7);
    const near = { '-1': J.t('letzte Woche', 'last week'), 0: J.t('diese Woche', 'this week'), 1: J.t('nächste Woche', 'next week') }[CS.wk - currentWeek];
    return `${J.t('KW', 'Week')} ${nr} · ${new Intl.DateTimeFormat(J.loc(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(a, b)}${near ? ` · ${near}` : ''}`;
  },
  badge: () => ({ v: J.cal.events.filter((e) => e.day === TODAY && (e.rep || e.wk === currentWeek)).length }),
  onGo: (o) => {
    loadCalendars();
    if (!moved) { moved = true; moveOldDetails(); }
    const e = o.open && eventOf(o.open), c = o.card && calendarCards('open').find((x) => x.id === o.card);
    if (e) { if (!e.rep) seeing(dateOf(e)); select(e.id); }
    if (c) { seeing((cardSlot(c) || c.fields.event.from).date); select(null, c.id); }
  },
  actions: () => `<div class="row" style="gap:4px"><button class="ib sm" data-act="cal-nav" data-d="-1" title="${J.t('Vorherige Woche (←)', 'Previous week (←)')}">${ic('chevl', 14)}</button><button class="btn sm ${CS.wk === currentWeek ? '' : 'a'}" data-act="cal-nav" data-d="0" title="${J.t('Zurück zu heute (T)', 'Back to today (T)')}">${J.t('Heute', 'Today')}</button><button class="ib sm" data-act="cal-nav" data-d="1" title="${J.t('Nächste Woche (→)', 'Next week (→)')}">${ic('chev', 14)}</button></div><div class="seg sm"><button class="${CS.view === 'week' ? 'on' : ''}" data-act="cal-view" data-v="week">${J.t('Woche', 'Week')}</button><button class="${CS.view === 'agenda' ? 'on' : ''}" data-act="cal-view" data-v="agenda">Agenda</button></div><button class="btn sm p" data-dlg="event">${ic('plus', 13)}${J.t('Termin', 'Event')}</button>`,
  askPh: () => J.t('Frag nach deiner Woche oder lass einen Termin vorbereiten …', 'Ask about your week or have an event prepared…'),
  needsRight: () => !!(CS.open && eventOf(CS.open)) || !!(CS.card && calendarCards('open').some((c) => c.id === CS.card)),
  render() {
    H0 = J.S.calH0 ?? 7; H1 = J.S.calH1 ?? 22;
    const e = chosen();
    J.setCtx({ activeView: 'calendar', selection: e ? { type: 'event', id: e.id, label: e.title, date: e.date, start: J.hhmm(e.start), attendees: e.att } : null });
    return CS.view === 'agenda' ? agendaHtml() : weekHtml();
  },
  after: (st) => {
    CS.anim = '';
    const b = st.querySelector('.cal-b');
    if (b && !J._calScrolled) { b.scrollTop = Math.max(0, Math.min(nowHour(), J.S.workH0 ?? 9) - H0 - 0.5) * RH; J._calScrolled = true; }
  },
  esc: () => { if (closePop() || !(CS.open || CS.card)) return; if (document.activeElement?.dataset.ek) document.activeElement.blur(); /* saves it */ const id = CS.open || `card:${CS.card}`; select(null); J.refresh(); document.querySelector(`#stage [data-e="${CSS.escape(id)}"]`)?.focus(); },
  context: sideHtml,
  prd: {
    goal: 'One week calendar for Google, Outlook, Apple (read only) and Tandem’s own events, that you and every agent can change.',
    functions: ['Week: drag to create, move across days and resize in 15-minute steps; overlaps side by side', 'Agenda: focus timeline of one day', 'Side pane: time, category, project, notes, follow-up, done', 'Open Approval-Cards of agents, shown dashed where the event would be'],
    data: ['`calendar.change` and `calendar.calendars`; Google and Outlook events are written there first, then in Tandem', 'Category, project, notes, follow-up and done stay on this Mac'],
    notify: ['Undo after every change; five seconds before anything goes to Google or Outlook'],
    context: ['selection: event id, title, date, start, attendees'],
    decisions: ['An agent’s change always waits for an Approval-Card, also in Tandem’s own calendar'],
  },
});
J.calendarDay = () => (J.S.page !== 'calendar' ? undefined : CS.view === 'agenda' ? week()[CS.agDay] : CS.wk === currentWeek ? undefined : week()[0]);

/* ---------- changing the selected event ---------- */
function dropDraft() {
  const old = draft, title = eventOf(old.id)?.title; draft = null;
  if (title) showUndo(J.t(`Änderung an ${title} verworfen`, `Change to ${title} discarded`), () => { select(old.id); draft = old; J.refresh(); }, { key: 'draft' });
}
let saving = null; // the change to a Tandem event that is on its way; the next one builds on it
const repaint = () => J.released().then(J.refresh);
/** `next`: {title, loc, date, start, dur}. In Tandem's calendar it is saved, elsewhere it waits as a draft for the approval. */
function reshape(e, next) {
  const row = eventOf(e.id), ext = isExternal(calendarOf(row));
  const wanted = { ...(draft?.id === e.id ? draft : {}), ...next }, was = { title: row.title, loc: row.loc || '', ...slotOf(row) };
  const event = {};
  for (const [key, arg, as] of [['title', 'title'], ['loc', 'location'], ['date', 'date'], ['start', 'start', J.hhmm], ['dur', 'duration_min', (d) => Math.round(d * 60)]]) if (key in wanted && wanted[key] !== was[key]) event[arg] = as ? as(wanted[key]) : wanted[key];
  if (!Object.keys(event).length) { draft = null; return repaint(); }
  if (next.date) seeing(next.date);
  if (ext) { select(e.id); draft = { ...wanted, id: e.id, event }; return repaint(); }
  const slot = { ...was, ...wanted };
  const mine = saving = change('update', e.id, event, `${slot.title}: ${fmtDate(slot.date, { weekday: 'short', day: 'numeric', month: 'short' })}, ${span(slot)}`).finally(() => { if (saving === mine) saving = null; });
  return mine;
}
/** What was typed counts at once, only the repaint waits: the click that ended the typing may already need it. */
function typedInto(id, key, value) {
  const e = shown(id); if (!e) return undefined;
  if (saving && !isExternal(calendarOf(e))) return saving.then(() => typedInto(id, key, value));
  if (key === 'title' || key === 'location') return key === 'title' && !value.trim() ? repaint() : reshape(e, { [key === 'title' ? 'title' : 'loc']: value.trim() });
  const slot = editSlot({ date: e.date, start: e.start, dur: e.dur }, key, value);
  return slot ? reshape(e, slot) : repaint();
}
document.addEventListener('change', (ev) => {
  const key = ev.target.dataset?.ek, e = key && chosen(); if (!e || ev.target.closest('[data-ev]').dataset.ev !== e.id) return;
  const value = ev.target.value;
  if (['date', 'start', 'end', 'title', 'location'].includes(key)) return typedInto(e.id, key, value);
  return change('update', e.id, { [key]: value }, J.t(`${e.title} gespeichert`, `${e.title} saved`));
});
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t.dataset?.act === 'cal-open') { e.preventDefault(); return J.act['cal-open'](t); }
  if (e.key === 'Enter' && t.dataset?.ek && t.tagName === 'INPUT') return t.blur();
  if (J.S.page !== 'calendar' || t.closest?.('input, textarea, select, #cp') || e.metaKey || e.ctrlKey || e.altKey || $('#modal.open, #palette.open')) return;
  const d = { ArrowLeft: -1, ArrowRight: 1, t: 0 }[e.key];
  if (d !== undefined) { e.preventDefault(); J.act['cal-nav']({ dataset: { d } }); }
});

Object.assign(J.act, {
  'cal-open': (el) => { const id = el.dataset.e, card = calendarCards('open').some((c) => c.id === el.dataset.c) ? el.dataset.c : null; if (id.startsWith('card:')) { if (card) select(null, card); } else select(eventOf(id.split('#')[0]) ? id.split('#')[0] : id); J.refresh(); },
  'cal-close': () => { select(null); J.refresh(); },
  'cal-view': (el) => { CS.view = el.dataset.v; if (!popHasText()) closePop(); J.refresh(); },
  'cal-nav': (el) => {
    const d = +el.dataset.d; if (!d && CS.wk === currentWeek && CS.agDay === TODAY) return;
    CS.anim = d < 0 || (!d && CS.wk > currentWeek) ? 'wk-l' : d || CS.wk !== currentWeek ? 'wk-r' : '';
    CS.wk = d ? CS.wk + d : currentWeek; if (!d) CS.agDay = TODAY;
    select(null); J.refresh();
  },
  'cal-show': (el) => { toggleHidden(el.dataset.v); J.refresh(); },
  'cal-shift': async (el) => {
    const m = el.dataset.m; await saving;
    const e = chosen(); if (!e) return undefined;
    const slot = { date: e.date, start: e.start, dur: e.dur };
    if (m === 'tomorrow') return reshape(e, { ...slot, date: addDays(e.date, 1) });
    const start = m === 'free' ? nextFree(slot, e.id, e.start + 0.25) : e.start + m / 60;
    if (start == null || start + e.dur > 24) return J.toast({ kind: 'warn', title: J.t('An diesem Tag ist keine Lücke mehr frei', 'No free slot left on this day') });
    return reshape(e, { ...slot, start });
  },
  'cal-approve': async () => {
    if (!draft) return; // the last edit put everything back
    const wanted = draft, e = chosen(), app = appName(calendarOf(e)); draft = null;
    if (await change('update', wanted.id, wanted.event, J.t(`${e.title} wird in ${app} geändert`, `Changing ${e.title} in ${app}`))) { if (CS.open === wanted.id) select(null); } else draft ??= wanted;
    J.refresh();
  },
  'cal-revert': () => { draft = null; J.refresh(); },
  'cal-del': (el) => {
    const e = eventOf(el.dataset.e), app = appName(calendarOf(e)), ext = isExternal(calendarOf(e));
    J.confirm({
      title: J.t('Termin löschen?', 'Delete event?'), ok_label: J.t('Löschen', 'Delete'), tool: `calendar.delete("${e.id}")`,
      body: J.t(`„${esc(e.title)}“ wird aus ${app} entfernt.${ext && e.att ? ` ${e.att} Gäste werden benachrichtigt.` : ''}`, `“${esc(e.title)}” is removed from ${app}.${ext && e.att ? ` ${e.att} guests are notified.` : ''}`),
      async ok() { if (draft?.id === e.id) draft = null; if (await change('delete', e.id, null, ext ? J.t(`${e.title} wird in ${app} gelöscht`, `Deleting ${e.title} in ${app}`) : J.t(`${e.title} gelöscht`, `${e.title} deleted`))) { select(null); J.refresh(); } },
    });
  },
  'ag-day': (el) => { CS.agDay = +el.dataset.d; J.refresh(); },
  'ag-done': (el) => { const e = eventOf(el.dataset.e); return change('update', e.id, { done: !e.done }, e.done ? J.t(`${e.title} ist wieder offen`, `${e.title} is open again`) : J.t(`${e.title} erledigt`, `${e.title} done`)); },
  'hop-in': (el) => J.openLink(eventOf(el.dataset.e).hopIn.url),
  'hop-to': (el) => { const h = related(eventOf(el.dataset.e))[+el.dataset.i]; J.go(h.go, { p: h.p, file: h.file, thread: h.thread }); },
  'cc-ok': (el) => { CS.card = null; return decideCard(el.dataset.c, 'send'); },
  'cc-no': (el) => { CS.card = null; return decideCard(el.dataset.c, 'dismiss'); },
});

/* ---------- mouse: create, move, resize ---------- */
let dragged = false; // the click that ends a drag opens nothing
addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
const snap = (h) => Math.round(h * 4) / 4;
const hourAt = (col, y) => H0 + (y - col.getBoundingClientRect().top) / RH;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
document.addEventListener('pointerdown', (ev) => {
  const col = ev.target.closest?.('#stage .cal-daycol');
  if (!col || ev.button || ev.pointerType === 'touch') return; // a finger scrolls; it creates with "+ Event" and moves in the pane
  const el = ev.target.closest('.ev'), e = el && eventOf(el.dataset.e);
  if (el && (!e || el.dataset.c || !isWritable(calendarOf(e)) || !el.querySelector('.rz') || J.cal.events.some((x) => x.id.startsWith(`${e.id}#`)))) return;
  const shown = e && (draft?.id === e.id ? { ...slotOf(e), ...draft } : slotOf(e));
  const from = e ? { date: shown.date, start: shown.start, dur: shown.dur } : { date: col.dataset.date, start: clamp(Math.floor(hourAt(col, ev.clientY) * 4) / 4, H0, H1 - 0.25), dur: 0.25 };
  drag = { id: e?.id || '', kind: !e ? 'new' : ev.target.classList.contains('rz') ? 'size' : 'move', slot: from, moved: false };
  const at = hourAt(col, ev.clientY), x0 = ev.clientX, y0 = ev.clientY;
  const move = (m) => {
    if (!drag.moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
    const grid = $('#stage .cal-b'), here = document.querySelector(`#stage .cal-daycol[data-date="${drag.slot.date}"]`); if (!here) return;
    const r = grid.getBoundingClientRect(); if (m.clientY > r.bottom - 24) grid.scrollTop += 12; else if (m.clientY < r.top + 24) grid.scrollTop -= 12;
    const h = hourAt(here, m.clientY), next = { ...from };
    if (drag.kind === 'new') { const cur = clamp(snap(h), H0, H1); next.start = Math.min(from.start, cur); next.dur = Math.max(0.25, Math.abs(cur - from.start)); }
    else if (drag.kind === 'size') next.dur = clamp(snap(from.dur + h - at), 0.25, 24 - from.start);
    else { next.start = clamp(snap(from.start + h - at), Math.min(H0, from.start), Math.max(H1 - from.dur, H0)); next.date = document.elementFromPoint(m.clientX, m.clientY)?.closest('#stage .cal-daycol')?.dataset.date || drag.slot.date; }
    const same = drag.moved && ['date', 'start', 'dur'].every((k) => next[k] === drag.slot[k]);
    drag.moved = true; drag.slot = next;
    if (!same) J.renderStage(true);
  };
  const stop = (up) => {
    for (const [type, fn] of listeners) removeEventListener(type, fn);
    const d = drag; drag = null;
    if (up.type !== 'pointerup') return d.moved && J.refresh();
    if (d.kind === 'new') return openPop({ ...d.slot, dur: d.moved ? d.slot.dur : undefined });
    if (!d.moved) return undefined; // a click: cal-open answers it
    dragged = true; setTimeout(() => { dragged = false; });
    return reshape(e, d.slot);
  };
  const listeners = [['pointermove', move], ['pointerup', stop], ['pointercancel', stop], ['blur', stop]];
  for (const [type, fn] of listeners) addEventListener(type, fn);
});
