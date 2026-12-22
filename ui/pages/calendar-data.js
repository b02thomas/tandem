// What the calendar page, its pop-up and the Approval-Cards share: dates, calendars, and every change to an event.
// A change always goes through `calendar.change`. Tandem's own events are saved at once; for Google and Outlook the
// click is the approval and the card's five seconds are the time to take it back.
import { J } from '../core.js';
import { apply, on, read, refresh, request } from '../brain.js';
import { weekOf } from './week.js';

const { ic, esc } = J;

export const CATS = {
  work: ['Arbeit', 'Work', '#3B82F6'], fitness: ['Fitness', 'Fitness', '#10B981'], verein: ['Verein', 'Club', '#EC4899'],
  studium: ['Studium', 'Studies', '#818CF8'], finance: ['Finanzen', 'Finance', '#F59E0B'], personal: ['Privat', 'Personal', '#A1A1AA'],
  focus: ['Fokus', 'Deep work', '#14B8A6'],
};
J.cal = {
  color: (c) => (CATS[c] || CATS.personal)[2],
  catName: (c) => J.t(...(CATS[c] || CATS.personal)),
  get events() { return read('event'); },
};

/* ---------- dates and times: a date is YYYY-MM-DD, a time of day is hours as a number ---------- */
export const dateAt = (wk, day) => new Date(2026, 11, 7 + wk * 7 + day); // week 0 starts on 7 December 2026 (week.js)
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
export const placeOf = (s) => { const d = fromIso(s); return { wk: weekOf(d), day: (d.getDay() + 6) % 7 }; };
export const fmtDate = (s, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat(J.loc(), o).format(fromIso(s));
export const nowHour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
function parseTime(text) {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(String(text).trim());
  if (!m) return null;
  const h = +m[1] + (+m[2] || 0) / 60;
  return +(m[2] || 0) < 60 && h <= 24 ? h : null;
}
export const clock = (h) => J.hhmm(h >= 24 ? h - 24 : h);
export const span = (e) => (isAllDay(e) ? J.t('ganztägig', 'all day') : `${clock(e.start)} ${J.t('bis', 'to')} ${clock(e.start + e.dur)}`);
export const isAllDay = (e) => e.start === 0 && e.dur >= 24;
export const dateOf = (row, wk) => iso(dateAt(row.rep && wk != null ? wk : row.wk, row.day)); // a weekly event shows its date in the week on screen
const onDate = (row, date) => { const p = placeOf(date); return row.day === p.day && (row.rep || row.wk === p.wk); };

/* ---------- calendars ---------- */
const LOCAL = { id: 'tandem', app: 'tandem', name: 'Tandem', account: '' };
const APP_NAMES = { googlecalendar: 'Google', outlookcalendar: 'Outlook', apple_calendar: 'Apple' };
let calendars = [LOCAL];
export const targets = () => calendars;
export async function loadCalendars() {
  let next;
  try { next = await request('calendar.calendars'); } catch { return; } // keep what is known; Tandem's own calendar always works
  if (JSON.stringify(next) === JSON.stringify(calendars)) return;
  calendars = next;
  await J.released();
  if (J.S.page === 'calendar') J.refresh();
}
on('changed', ({ entity }) => { if (entity === 'connection') loadCalendars(); });
export function calendarOf(row) {
  const [app, account] = String(row.id).split(':');
  if (app === 'apple_calendar') return app;
  return account && row.src === app && (app === 'googlecalendar' || app === 'outlookcalendar') ? `${app}:${account}` : LOCAL.id;
}
const appOf = (calendar) => String(calendar).split(':')[0];
export const calTile = (calendar, size) => J.tile(appOf(calendar) === 'apple_calendar' ? 'acal' : appOf(calendar), size);
export const appName = (calendar) => APP_NAMES[appOf(calendar)] || 'Tandem';
export function calName(calendar) {
  const known = calendars.find((c) => c.id === calendar);
  return known ? [known.name, known.account].filter(Boolean).join(' · ') : calendar === LOCAL.id ? LOCAL.name : J.t(`${appName(calendar)} Kalender`, `${appName(calendar)} Calendar`);
}
export const isExternal = (calendar) => calendar !== LOCAL.id;
export const isWritable = (calendar) => calendars.some((c) => c.id === calendar);
// Every calendar there is something to see from, also one that can only be read or is disconnected at the moment.
export const shownCalendars = () => [...new Set([...calendars.map((c) => c.id), ...read('event').map(calendarOf)])];

const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: only for this session */ } };
let hidden = new Set(load('tandem.cal.hidden.v1', []));
export const isHidden = (calendar) => hidden.has(calendar);
export const toggleHidden = (calendar) => { hidden.has(calendar) ? hidden.delete(calendar) : hidden.add(calendar); save('tandem.cal.hidden.v1', [...hidden]); };
export const lastTarget = () => { const id = load('tandem.cal.last.v1', LOCAL.id); return isWritable(id) ? id : LOCAL.id; };
export const setLastTarget = (id) => save('tandem.cal.last.v1', id);

/* ---------- finding time ---------- */
export const conflicts = (slot, except) => read('event')
  .filter((r) => r.id !== except && onDate(r, slot.date) && !isAllDay(r) && r.start < slot.start + slot.dur && slot.start < r.start + r.dur)
  .sort((a, b) => a.start - b.start);
export function nextFree(slot, except, from = slot.start) {
  const w0 = J.S.workH0 ?? 9, w1 = J.S.workH1 ?? 18, day = placeOf(slot.date).day;
  const end = day < 5 && slot.start >= w0 && slot.start < w1 ? w1 : Math.max(J.S.calH1 ?? 22, slot.start + slot.dur); // work stays inside working hours
  for (let s = Math.ceil(from * 4) / 4; s + slot.dur <= end; s += 0.25) if (!conflicts({ ...slot, start: s }, except).length) return s;
  return null;
}

/* ---------- changing ---------- */
export const REASONS = {
  not_found: ['Diesen Termin gibt es nicht mehr.', 'This event no longer exists.'],
  no_change: ['Der Termin sieht schon so aus.', 'The event already looks like this.'],
  multi_day: ['Ein Termin über mehrere Tage lässt sich nur im Ursprungskalender verschieben.', 'An event over several days can only be moved in the calendar it comes from.'],
  all_day: ['Ein ganztägiger Termin lässt sich nur auf einen anderen Tag legen.', 'An all-day event can only move to another day.'],
  read_only: ['Dieser Kalender kann nur gelesen werden.', 'This calendar can only be read.'],
  not_connected: ['Der Kalender ist gerade nicht verbunden.', 'The calendar is not connected at the moment.'],
  not_allowed: ['Dieser Agent darf nur Tandems eigenen Kalender ändern.', 'This agent may only change Tandem’s own calendar.'],
};
const failed = (title, e) => J.toast({ kind: 'warn', title, body: REASONS[e?.code] ? J.t(...REASONS[e.code]) : e?.message || J.t('Bitte versuch es noch einmal.', 'Please try again.') });

const bars = new Map(); // {key: {el, timer}}
function hideUndo(key) { const bar = bars.get(key); clearTimeout(bar?.timer); bar?.el.remove(); bars.delete(key); }
/** A bar replaces the one with the same `key`. What waits for Google and a dropped draft have their own: nothing else takes them back. */
export function showUndo(text, undo, { ms = 7000, key = 'saved' } = {}) {
  hideUndo(key);
  const el = document.createElement('div');
  el.className = 'cal-undo'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(text)}</span><button type="button">${J.t('Rückgängig', 'Undo')}</button>`;
  el.querySelector('button').onclick = () => { hideUndo(key); undo(); };
  let stack = document.querySelector('.cal-undos');
  if (!stack) { stack = document.createElement('div'); stack.className = 'cal-undos'; document.body.append(stack); }
  stack.append(el);
  bars.set(key, { el, timer: setTimeout(() => hideUndo(key), ms) });
}

const mine = new Set(); // cards of this window's own clicks; one that comes back open has failed
on('card', ({ id, status }) => {
  if (!mine.has(id) || status === 'pending') return;
  mine.delete(id);
  if (status !== 'open') return;
  refresh('card').then(J.released).then(() => {
    J.refresh();
    const outcome = read('card').find((c) => c.id === id)?.fields?.outcome;
    failed(J.t('Der Kalender wurde nicht geändert', 'The calendar was not changed'), { code: outcome?.code, message: outcome?.reason });
  });
});

const asArgs = (row) => ({
  title: row.title, date: dateOf(row), start: J.hhmm(row.start), duration_min: Math.round(row.dur * 60), category: row.cat,
  location: row.loc || '', project: row.project || '', notes: row.notes || '', followup: row.followup || '', done: !!row.done,
});
/** One change by the owner. Resolves to the answer of `calendar.change`, or null when nothing was changed. */
export async function change(action, id, event, text) {
  const row = id ? read('event').find((r) => r.id === id) : null;
  let answer;
  try { answer = await request('calendar.change', { action, ...(id ? { id } : {}), ...(event ? { event } : {}) }); }
  catch (e) { await refresh('event').catch(() => {}); J.refresh(); if (e?.code !== 'no_change') failed(J.t('Das hat nicht geklappt', 'That did not work'), e); return null; }
  if (answer.status === 'pending') mine.add(answer.card);
  await refresh('event', 'card');
  await J.released();
  J.refresh();
  if (answer.status === 'pending') {
    showUndo(text, async () => {
      mine.delete(answer.card);
      try { await request('cards.undo', { id: answer.card }); await request('cards.decide', { id: answer.card, decision: 'dismiss' }); }
      catch (e) { failed(J.t('Zu spät zum Zurücknehmen', 'Too late to undo'), e); }
      await refresh('event', 'card'); J.refresh();
    }, { ms: 5000, key: answer.card });
  } else showUndo(text, () => takeBack(action, row, event, answer));
  return answer;
}
async function takeBack(action, row, event, answer) {
  try {
    if (action === 'create') await request('calendar.change', { action: 'delete', id: answer.event.id });
    else if (action === 'delete') await apply({ entity: 'event', op: 'insert', data: Object.fromEntries(Object.entries(row).filter(([, v]) => v != null)) });
    else { const old = asArgs(row); await request('calendar.change', { action: 'update', id: row.id, event: Object.fromEntries(Object.keys(event).map((k) => [k, old[k]])) }); }
  } catch (e) { failed(J.t('Das ließ sich nicht zurücknehmen', 'That could not be undone'), e); }
  await refresh('event'); J.refresh();
}

/* ---------- typing survives a repaint: the window repaints whenever an agent or a sync changes something ---------- */
const typing = {};
let typedDate = null; // a date field reports a change after every digit that makes a valid date; it counts when the field is left
export const typed = (key, stored) => typing[key] ?? stored ?? '';
export const forget = (prefix) => Object.keys(typing).forEach((k) => { if (k.startsWith(prefix)) delete typing[k]; });
document.addEventListener('input', (e) => { const k = e.target.dataset?.fk; if (k) typing[k] = e.target.value; }, true);
document.addEventListener('keydown', (e) => {
  const t = e.target; if (t.type !== 'date' || !t.dataset.fk || e.key === 'Tab' || e.key === 'Escape') return;
  if (e.key === 'Enter') { t.blur(); return; }
  typedDate = t; J.hold(5000);
}, true);
document.addEventListener('change', (e) => {
  const k = e.target.dataset?.fk; if (!k) return;
  if (J.painting || e.target === typedDate) { e.stopImmediatePropagation(); return; }
  delete typing[k];
}, true);
// A repaint puts typed text into the new field as if it was stored there, so leaving that field reports no change by itself.
document.addEventListener('focusout', (e) => {
  const t = e.target, k = t.dataset?.fk; if (!k || J.painting) return;
  if (t === typedDate) { typedDate = null; J.hold(0); }
  if (k in typing) t.dispatchEvent(new Event('change', { bubbles: true }));
}, true);
/** Call while building the HTML; puts the focus and the caret back once it is in the page. */
export function keepFocus() {
  const el = document.activeElement, key = el?.dataset?.fk;
  if (!key) return;
  let caret = null; try { caret = el.selectionStart; } catch { /* a date field has none */ }
  queueMicrotask(() => {
    if (el.isConnected) return;
    const next = document.querySelector(`[data-fk="${CSS.escape(key)}"]`);
    if (!next) return;
    next.focus({ preventScroll: true });
    if (caret != null) try { next.setSelectionRange(caret, caret); } catch { /* same */ }
  });
}
export const fk = (key) => `data-fk="${esc(key)}"`;

/* ---------- Approval-Cards ---------- */
const cardEdits = {}; // {card id: {date, start, duration_min, calendar}} until it is approved
const editing = new Set();
const editsOf = (c) => cardEdits[c.id] ?? c.fields.edited_args ?? {}; // after a restart: what the owner had approved before it failed
export const editedArgs = (id) => { const c = calendarCards('open').find((x) => x.id === id), e = c ? editsOf(c) : {}; return Object.keys(e).length ? { edited_args: e } : {}; };
export const calendarCards = (...states) => read('card').filter((c) => c.kind === 'calendar_change' && c.fields?.event && states.includes(c.status));
const slotOf = (when) => ({ date: when.date, start: parseTime(when.start), dur: when.minutes / 60 });
export function cardSlot(c) { // where the event would be, with the owner's edits
  const to = c.fields.event.to; if (!to) return null;
  const e = editsOf(c), slot = slotOf(to);
  return { date: e.date ?? slot.date, start: e.start ? parseTime(e.start) : slot.start, dur: e.duration_min ? e.duration_min / 60 : slot.dur };
}
export const cardCalendar = (c) => editsOf(c).calendar ?? c.fields.event.calendar;
export const eventOfCard = (c) => String(c.fields.args?.event_id || '').split('#')[0];
export const agentName = (c) => (c.agent === 'you' ? '' : J.agents.find((a) => a.id === c.agent)?.name || 'Tandem');
export const actionName = (c) => J.t(...({ create: ['Neuer Termin', 'New event'], update: c.fields.event.from && c.fields.event.to && JSON.stringify(c.fields.event.from) !== JSON.stringify(c.fields.event.to) ? ['Termin verschieben', 'Move event'] : ['Termin ändern', 'Change event'], delete: ['Termin löschen', 'Delete event'] }[c.fields.event.action]));

export function calendarPicker(chosen, attrs) {
  return `<div class="pickc">${targets().map((c) => `<button type="button" ${attrs(c.id)} aria-pressed="${c.id === chosen}" title="${esc([c.name, c.account].filter(Boolean).join(' · '))}">${calTile(c.id, 15)}<span>${esc(targets().filter((x) => x.app === c.app).length > 1 ? c.account || c.name : appName(c.id))}</span></button>`).join('')}</div>`;
}
export const slotFields = (key, slot, attrs, locked) => `<div class="fl"><input class="f dt" type="date" ${fk(key + 'date')} ${attrs('date')} value="${slot.date}" aria-label="${J.t('Tag', 'Day')}" ${locked === true ? 'disabled' : ''}>${isAllDay(slot) ? `<span>${J.t('ganztägig', 'all day')}</span>`
  : `<input class="f tm" ${fk(key + 'start')} ${attrs('start')} value="${esc(typed(key + 'start', clock(slot.start)))}" aria-label="${J.t('Beginn', 'Start')}" inputmode="numeric" ${locked ? 'disabled' : ''}><span>${J.t('bis', 'to')}</span><input class="f tm" ${fk(key + 'end')} ${attrs('end')} value="${esc(typed(key + 'end', clock(slot.start + slot.dur)))}" aria-label="${J.t('Ende', 'End')}" inputmode="numeric" ${locked ? 'disabled' : ''}>`}</div>`;
/** The slot after one of its fields was edited; null when the text is no time or ends before it starts. */
export function editSlot(slot, key, text) {
  if (key === 'date') return text ? { ...slot, date: text } : null;
  const h = parseTime(text); if (h == null) return null;
  if (key === 'start') return h < 24 ? { ...slot, start: h, dur: Math.min(slot.dur, 24 - h) } : null;
  const end = h === 0 ? 24 : h;
  return end > slot.start ? { ...slot, dur: end - slot.start } : null;
}
export const clash = (found, act) => (found.length ? `<div class="warn"><span>${J.t(`Überschneidet sich mit „${esc(found[0].title)}“ um ${clock(found[0].start)}${found.length > 1 ? ` und ${found.length - 1} weiteren` : ''}.`, `Overlaps “${esc(found[0].title)}” at ${clock(found[0].start)}${found.length > 1 ? ` and ${found.length - 1} more` : ''}.`)}</span>${act || ''}</div>` : '');

const FIELD_NAMES = { category: ['Kategorie', 'Category'], location: ['Ort', 'Place'], project: ['Projekt', 'Project'], notes: ['Notizen', 'Notes'], followup: ['Folgeaufgabe', 'Follow-up'], done: ['Erledigt', 'Done'] };
const guestLine = (c, e) => (e.guests ? `<div class="cc-n">${ic('users', 13)}<span>${J.t(`${e.guests} ${e.guests === 1 ? 'Gast bekommt' : 'Gäste bekommen'} eine Nachricht von ${appName(cardCalendar(c))}.`, `${e.guests} ${e.guests === 1 ? 'guest gets' : 'guests get'} a message from ${appName(cardCalendar(c))}.`)}</span></div>` : '');
/** What an Approval-Card for the calendar says; the same in the calendar's side panel and in "Prepared for you". */
export function cardBody(c) {
  keepFocus();
  const e = c.fields.event, slot = cardSlot(c), old = e.from && slotOf(e.from), can = c.fields.editable || [], ed = editing.has(c.id);
  const same = old && slot && old.date === slot.date && old.start === slot.start && old.dur === slot.dur;
  const when = (s, tag) => `<${tag} class="cc-w"><span>${fmtDate(s.date)}</span><span>${span(s)}</span></${tag}>`;
  const extra = Object.entries(e.fields || {}).filter(([k]) => FIELD_NAMES[k]);
  return `<div class="cc" data-cc="${esc(c.id)}"><div class="cc-box"><strong>${esc(e.title)}</strong>${old && !same ? when(old, 's') : ''}${slot ? when(slot, 'div') : ''}</div>
    ${ed && can.includes('calendar') ? calendarPicker(cardCalendar(c), (id) => `data-act="cc-cal" data-c="${esc(c.id)}" data-v="${esc(id)}"`) : `<div class="cc-n">${calTile(cardCalendar(c), 15)}<span>${esc(calName(cardCalendar(c)))}</span></div>`}
    ${ed ? slotFields(`card:${c.id}:`, slot, (k) => `data-cck="${k}"`) : ''}
    ${extra.length ? `<dl class="cc-f">${extra.map(([k, v]) => `<dt>${J.t(...FIELD_NAMES[k])}</dt><dd>${esc(k === 'category' ? J.cal.catName(v) : typeof v === 'boolean' ? (v ? J.t('ja', 'yes') : J.t('nein', 'no')) : v || J.t('leer', 'empty'))}</dd>`).join('')}</dl>` : ''}
    ${e.weekly ? `<div class="cc-n">${ic('refresh', 13)}<span>${J.t('Wiederholt sich jede Woche. Die Änderung gilt für alle Wochen.', 'Repeats every week. The change applies to all weeks.')}</span></div>` : ''}${guestLine(c, e)}
    ${slot && !same ? clash(conflicts(slot, eventOfCard(c))) : ''}
    ${e.twins?.length ? `<div class="warn"><span>${J.t('Zur selben Zeit steht schon ein Termin mit diesem Namen im Kalender.', 'An event with this name is already in the calendar at this time.')}</span></div>` : ''}
    ${can.length && c.status === 'open' ? `<button type="button" class="btn sm cc-e" data-act="cc-edit" data-c="${esc(c.id)}" aria-expanded="${ed}">${ic('pencil', 12)}${ed ? J.t('Fertig', 'Done') : can.includes('calendar') ? J.t('Zeit oder Kalender ändern', 'Change time or calendar') : J.t('Zeit ändern', 'Change time')}</button>` : ''}</div>`;
}
const editCard = (id, data) => { cardEdits[id] = { ...editedArgs(id).edited_args, ...data }; };
J.act['cc-edit'] = (el) => { const id = el.dataset.c; editing.has(id) ? editing.delete(id) : editing.add(id); J.refresh(); };
J.act['cc-cal'] = (el) => { editCard(el.dataset.c, { calendar: el.dataset.v }); J.refresh(); };
document.addEventListener('change', (e) => {
  const key = e.target.dataset?.cck; if (!key) return;
  const c = read('card').find((x) => x.id === e.target.closest('[data-cc]').dataset.cc), next = c && editSlot(cardSlot(c), key, e.target.value);
  if (next) editCard(c.id, { date: next.date, start: J.hhmm(next.start), duration_min: Math.round(next.dur * 60) });
  J.released().then(J.refresh);
});
export async function decideCard(id, decision) {
  const c = read('card').find((x) => x.id === id); if (c?.status !== 'open') return;
  try { await request('cards.decide', { id, decision, ...(decision === 'send' ? { edits: editedArgs(id) } : {}) }); }
  catch (e) { failed(J.t('Die Freigabe hat nicht geklappt', 'The approval did not work'), e); }
  if (decision === 'send') mine.add(id);
  editing.delete(id);
  await refresh('card'); J.refresh();
  if (read('card').find((x) => x.id === id)?.status !== 'pending') return;
  showUndo(J.t(`Freigegeben: ${c.fields.event.title}`, `Approved: ${c.fields.event.title}`), async () => {
    mine.delete(id);
    try { await request('cards.undo', { id }); } catch (e) { failed(J.t('Zu spät zum Zurücknehmen', 'Too late to undo'), e); }
    await refresh('card'); J.refresh();
  }, { ms: 5000, key: id });
}

/* ---------- agenda details of older versions lived in the browser; they move into the events once ---------- */
const OLD_META = 'tandem.agenda.meta.v1';
export async function moveOldDetails() {
  const all = load(OLD_META, null); if (!all) return;
  for (const [id, meta] of Object.entries(all)) {
    const row = read('event').find((r) => r.id === id); if (!row) continue; // perhaps not synced yet: keep it for the next time
    const event = Object.fromEntries(['project', 'notes', 'followup', 'done'].filter((k) => meta[k] && !row[k]).map((k) => [k, meta[k]]));
    try { if (Object.keys(event).length) await request('calendar.change', { action: 'update', id, event }); } catch (e) { if (e?.code !== 'no_change') continue; }
    delete all[id];
  }
  if (Object.keys(all).length) save(OLD_META, all); else localStorage.removeItem(OLD_META);
  await refresh('event');
}
