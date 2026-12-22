// The fake's calendar.* commands (the brain's calendar_service.py): Tandem's own events change at once, a change in
// Google or Outlook becomes a decided card and lands when the card's undo time is over.
import { weekOf } from '../pages/week.js';

const APPS = { gcal: ['googlecalendar', 'Google Calendar'], ocal: ['outlookcalendar', 'Outlook Calendar'] };
const LOCAL = { id: 'tandem', app: 'tandem', name: 'Tandem', account: '' };
const TITLES = { create: 'Neuer Termin', update: 'Termin ändern', delete: 'Termin löschen' };
const PRIVATE = ['category', 'project', 'notes', 'followup', 'done'];
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (h) => { const m = Math.round(h * 60) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const hours = (t) => { const [h, m] = t.split(':').map(Number); return h + m / 60; };
const place = (date) => { const [y, m, d] = date.split('-').map(Number), at = new Date(y, m - 1, d); return { wk: weekOf(at), day: (at.getDay() + 6) % 7 }; };
const dateOf = ({ wk, day }) => { const d = new Date(2026, 11, 7 + wk * 7 + day); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const when = (row) => ({ date: dateOf(row), start: hhmm(row.start), end: hhmm(row.start + row.dur), minutes: Math.round(row.dur * 60), all_day: row.start === 0 && row.dur >= 24 });
const calendarOf = (row) => { const [app, account] = row.id.split(':'); return app === 'apple_calendar' ? app : account && row.src === app ? `${app}:${account}` : LOCAL.id; };

export function calendarHandlers({ table, insert, changed, fail, decide }) {
  const calendars = () => [LOCAL, ...table('connection').filter((c) => APPS[c.id]).flatMap((c) => c.accts.filter((a) => a.on && !a.lost)
    .map((a) => ({ id: `${APPS[c.id][0]}:${a.connectedAccountId || 'ca_demo'}`, app: APPS[c.id][0], name: APPS[c.id][1], account: a.n })))];
  function merged(row, event) {
    const next = { cat: 'personal', dur: 1, start: 9, ...row };
    for (const [key, as] of [['title', 'title'], ['category', 'cat'], ['location', 'loc'], ['project', 'project'], ['notes', 'notes'], ['followup', 'followup'], ['done', 'done']]) if (key in event) next[as] = event[key];
    if (event.date) Object.assign(next, place(event.date), row?.rep ? { wk: row.wk } : {});
    if (event.start) next.start = hours(event.start);
    if (event.duration_min) next.dur = event.duration_min / 60;
    if (/^https?:/.test(event.location || '')) next.hopIn = { kind: 'video', l: 'Join meeting', url: event.location };
    return next;
  }
  function save(action, id, event, calendar) {
    const rows = table('event'), i = rows.findIndex((r) => r.id === id);
    if (action === 'delete') { rows.splice(i, 1); changed('event', id); return { status: 'saved', deleted: id }; }
    if (action === 'create') {
      const fresh = `ev_${Math.random().toString(36).slice(2, 10)}`;
      const row = insert('event', { ...merged(null, event), id: calendar === LOCAL.id ? fresh : `${calendar}:${fresh}`, src: calendar.split(':')[0], att: 0 }, 'you');
      return { status: 'saved', event: { id: row.id, title: row.title, ...when(row) } };
    }
    rows[i] = merged(rows[i], event);
    changed('event', id);
    return { status: 'saved', event: { id, title: rows[i].title, ...when(rows[i]) } };
  }
  return {
    'calendar.calendars': calendars,
    'calendar.change': ({ action, id, event = {} }) => {
      const row = action === 'create' ? null : table('event').find((r) => r.id === id) || fail('not_found', `No event ${id}`);
      if (action === 'create' && !(event.title && event.date)) fail('bad_args', 'A new event needs a title and a date');
      const calendar = row ? calendarOf(row) : event.calendar || LOCAL.id;
      const outside = action !== 'update' || Object.keys(event).some((k) => !PRIVATE.includes(k));
      if (calendar === 'apple_calendar' && outside) fail('read_only', 'Apple Calendar can only be read');
      if (calendar === LOCAL.id || !outside) return save(action, id, event, calendar);
      const target = calendars().find((c) => c.id === calendar) || fail('not_connected', `${calendar} is not connected`);
      const next = action === 'delete' ? null : merged(row, event), title = (next || row).title;
      const card = insert('card', {
        kind: 'calendar_change', src: target.app, app: target.app, agent: 'you', title: `${TITLES[action]}: ${title}`, why: '', cta: 'Freigeben', tool: 'calendar_change', status: 'open',
        fields: { event: { action, title, from: row && when(row), to: next && when(next), calendar, calendar_name: target.name, guests: row?.att || 0, weekly: !!row?.rep, fields: event, conflicts: [], twins: [] }, editable: [], args: { ...event, event_id: id } },
      }, 'you');
      decide(card.id);
      return { status: 'pending', card: card.id };
    },
    /** What an approved card does once its undo time is over. */
    finish(c) {
      if (c.kind !== 'calendar_change') return;
      const { event_id: id, ...args } = { ...c.fields.args, ...c.fields.edited_args };
      save(c.fields.event.action, id, args, args.calendar || c.fields.event.calendar);
    },
  };
}
