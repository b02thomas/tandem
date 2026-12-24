// The pop-up for a new event: opened by dragging in the week, by every "+ Event" button and from a mail.
import { J } from '../core.js';
import {
  CATS, appName, calendarPicker, change, clash, conflicts, editSlot, fk, forget, iso, isExternal, keepFocus, lastTarget, loadCalendars, nextFree, nowHour,
  setLastTarget, slotFields, targets,
} from './calendar-data.js';

const { ic, esc } = J;
let P = null; // {v: {title, date, start, dur, cat, calendar, project, loc, notes}, more, onSaved, anchor}
export const popSlot = () => P?.v ?? null;
export const popHasText = () => !!P && [P.v.title, P.v.notes, P.v.loc].some((text) => text.trim());
export const projectNames = (current) => [...new Set([...(J.projects?.list || []).map((p) => p.name).filter(Boolean), current].filter(Boolean))];
export const projectSelect = (attrs, current) => `<select class="f w" ${attrs} aria-label="${J.t('Projekt', 'Project')}"><option value="">${J.t('Kein Projekt', 'No project')}</option>${projectNames(current).map((p) => `<option ${p === current ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`;

/** Opens it. Without a time it takes the next free one today (`date`: on that day). */
export function openPop({ date, start, dur, title = '', notes = '', cat = 'personal', anchor, onSaved } = {}) {
  if (popHasText() && !title && !notes) { // another time for what is being typed
    if (start != null && !P.saving) P.v = { ...P.v, date, start, dur: dur || P.v.dur };
    draw(); document.querySelector('#cp [data-cp="title"]').focus({ preventScroll: true });
    return;
  }
  closePop();
  const today = iso(new Date()), day = date || today, length = dur || (J.S.evLen || 60) / 60;
  const from = day === today ? Math.min(nowHour(), 24 - length) : J.S.workH0 ?? 9;
  const slot = { date: day, start: start ?? from, dur: length };
  P = { v: { ...slot, start: start ?? nextFree(slot) ?? Math.floor(from), title, notes, cat, calendar: lastTarget(), project: '', loc: '' }, more: !!notes, onSaved, anchor };
  const el = document.createElement('div');
  el.id = 'cp'; el.className = 'cp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', J.t('Neuer Termin', 'New event'));
  document.body.append(el);
  draw();
  el.querySelector('[data-cp="title"]').focus({ preventScroll: true });
  loadCalendars().then(() => P && draw());
}
export function closePop() {
  if (!P) return false;
  P = null; forget('cp:'); document.getElementById('cp')?.remove();
  J.released().then(() => J.S.page === 'calendar' && J.renderStage(true));
  return true;
}
function draw() {
  const el = document.getElementById('cp'), v = P.v, ext = isExternal(v.calendar), found = conflicts(v), free = found.length ? nextFree(v) : null;
  keepFocus();
  J.paint(el, `<div class="cp-h"><input class="cp-t" data-cp="title" ${fk('cp:title')} value="${esc(v.title)}" placeholder="${J.t('Titel hinzufügen', 'Add a title')}" aria-label="${J.t('Titel', 'Title')}"><button type="button" class="ib sm" data-cpx="close" aria-label="${J.t('Schließen', 'Close')}">${ic('x', 14)}</button></div>
    <div class="cp-b">
      <div class="cp-r">${ic('clock')}${slotFields('cp:', v, (k) => `data-cp="${k}"`)}</div>
      ${clash(found, free == null ? '' : `<button type="button" class="btn sm" data-cpx="free">${J.t('Nächste freie Zeit', 'Next free time')}</button>`)}
      <div class="cp-r">${ic('calendar')}<div>${calendarPicker(v.calendar, (id) => `data-cpx="cal" data-v="${esc(id)}"`)}<small>${ext ? J.t(`Erscheint in ${appName(v.calendar)}, sobald du freigibst.`, `Appears in ${appName(v.calendar)} once you approve.`) : J.t('Wird sofort gespeichert, nur in Tandem.', 'Saved at once, only in Tandem.')}${targets().length === 1 ? ` <button type="button" class="lnk" data-cpx="connect">${J.t('Google oder Outlook verbinden', 'Connect Google or Outlook')}</button>` : ''}</small></div></div>
      <div class="cp-r">${ic('target')}<div class="fl">${Object.entries(CATS).map(([k, [, , c]]) => `<button type="button" class="chipb" data-cpx="cat" data-v="${k}" aria-pressed="${v.cat === k}" style="--c:${c}"><i></i>${J.cal.catName(k)}</button>`).join('')}</div></div>
      ${P.more ? `<div class="cp-r">${ic('folder')}${projectSelect(`data-cp="project" ${fk('cp:project')}`, v.project)}</div>
        <div class="cp-r">${ic('pin')}<input class="f w" data-cp="loc" ${fk('cp:loc')} value="${esc(v.loc)}" placeholder="${J.t('Ort oder Link zum Gespräch', 'Place or meeting link')}" aria-label="${J.t('Ort oder Link', 'Place or link')}"></div>
        <div class="cp-r">${ic('doc')}<textarea class="f" data-cp="notes" ${fk('cp:notes')} placeholder="${J.t('Notiz, bleibt in Tandem', 'Note, stays in Tandem')}" aria-label="${J.t('Notiz', 'Note')}">${esc(v.notes)}</textarea></div>`
    : `<button type="button" class="btn ghost sm cp-more" data-cpx="more">${ic('plus', 12)}${J.t('Projekt, Ort, Notiz', 'Project, place, note')}</button>`}
    </div>
    <div class="cp-f"><button type="button" class="btn ${ext ? 'a' : 'p'} go" data-cpx="save">${ext ? J.t('Freigeben und eintragen', 'Approve and add') : J.t('Termin anlegen', 'Create event')}</button><button type="button" class="btn" data-cpx="close">${J.t('Abbrechen', 'Cancel')}</button></div>`);
  if (J.S.page === 'calendar') J.renderStage(true); // the dashed block follows the times
  place(el);
}
function place(el) {
  const at = document.querySelector('.ev-ghost') || P.anchor?.() || document.querySelector('.page-h [data-dlg="event"]');
  const a = at?.getBoundingClientRect() ?? { left: innerWidth / 2 - 200, right: innerWidth / 2 - 200, top: 120 };
  const w = el.offsetWidth, h = el.offsetHeight, fit = (v, size, max) => Math.max(12, Math.min(max - size - 12, v));
  const x = a.right + 10 + w > innerWidth - 12 ? a.left - w - 10 : a.right + 10;
  el.style.left = `${fit(x, w, innerWidth)}px`;
  el.style.top = `${fit(a.top - 14, h, innerHeight)}px`;
}
async function save() {
  if (P.saving) return; // one click, one event
  P.saving = true;
  const { v, onSaved } = P, ext = isExternal(v.calendar), title = v.title.trim() || J.t('Neuer Termin', 'New event');
  const event = { title, date: v.date, start: J.hhmm(v.start), duration_min: Math.round(v.dur * 60), category: v.cat, calendar: v.calendar };
  for (const [key, value] of [['project', v.project], ['location', v.loc.trim()], ['notes', v.notes.trim()]]) if (value) event[key] = value;
  const button = document.querySelector('#cp [data-cpx="save"]'); button.disabled = true;
  const answer = await change('create', null, event, ext ? J.t(`${title} wird in ${appName(v.calendar)} eingetragen`, `Adding ${title} to ${appName(v.calendar)}`) : J.t(`${title} gespeichert`, `${title} saved`));
  if (!answer) { if (P) { P.saving = false; draw(); } return; }
  setLastTarget(v.calendar);
  closePop();
  onSaved?.(answer, v);
}
const ACTIONS = {
  close: closePop, save,
  more: () => { P.more = true; draw(); document.querySelector('#cp [data-cp="project"]').focus(); },
  cat: (el) => { P.v.cat = el.dataset.v; draw(); },
  cal: (el) => { P.v.calendar = el.dataset.v; draw(); },
  free: () => { P.v.start = nextFree(P.v) ?? P.v.start; draw(); },
  connect: () => { closePop(); J.go('apps'); },
};
document.addEventListener('click', (e) => { const el = e.target.closest?.('#cp [data-cpx]'); if (el && P) ACTIONS[el.dataset.cpx](el); });
document.addEventListener('input', (e) => {
  const key = e.target.closest?.('#cp') && e.target.dataset.cp;
  if (P && ['title', 'loc', 'notes'].includes(key)) P.v[key] = e.target.value;
  if (P && key === 'title') { const b = document.querySelector('.ev-ghost b'); if (b) b.textContent = e.target.value || J.t('Neuer Termin', 'New event'); }
});
document.addEventListener('change', (e) => {
  const key = e.target.closest?.('#cp') && e.target.dataset.cp; if (!P || !key) return;
  if (key === 'project') P.v.project = e.target.value;
  if (['date', 'start', 'end'].includes(key)) { P.v = { ...P.v, ...editSlot(P.v, key, e.target.value) }; J.released().then(() => P && draw()); }
});
document.addEventListener('keydown', (e) => {
  if (!P || !e.target.closest?.('#cp')) return;
  if (e.key === 'Escape') { e.stopPropagation(); closePop(); }
  else if (e.key === 'Enter' && e.target.dataset.cp === 'title') { e.preventDefault(); save(); }
}, true);
// A click beside it closes it, unless something was typed that would be lost.
document.addEventListener('pointerdown', (e) => { if (P && !e.target.closest('#cp, .cal-undo') && !popHasText()) closePop(); }, true);
J.dlg('event', { open: () => openPop(J.calendarDay ? { date: J.calendarDay() } : {}) });
