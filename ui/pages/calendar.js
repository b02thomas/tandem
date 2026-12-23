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
const CS = { open: null, view: 'week', wk: currentWeek, agDay: TODAY };
const AG_META_KEY = 'tandem.agenda.meta.v1';
const loadAgMeta = () => { try { return JSON.parse(localStorage.getItem(AG_META_KEY) || '{}') || {}; } catch { return {}; } };
const saveAgMeta = (m) => { try { localStorage.setItem(AG_META_KEY, JSON.stringify(m)); } catch {} };
const getAgMeta = (id) => loadAgMeta()[id] || {};
const setAgMeta = (id, patch) => { const all = loadAgMeta(); all[id] = { ...(all[id] || {}), ...patch }; saveAgMeta(all); };
const evProject = (e, meta) => meta.project ?? (e.hopTo?.find((h) => h.go === 'projects')?.l || '');
// Real projects only; a value already saved on the event stays selectable, so saving a note never clears it.
const projectOpts = (saved = '') => [...new Set(['', saved, ...(J.projects?.list || []).map((p) => p.name || p.id)])].filter((p, i) => p || !i);
const inW = (x) => x.rep || x.wk === CS.wk;
const wkDate = (i) => new Date(2026, 11, 7 + CS.wk * 7 + i);
const isoWk = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dLbl = (i) => { const d = wkDate(i); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const isToday = (i) => CS.wk === currentWeek && i === TODAY;
const wkSub = () => { const a = wkDate(0), b = wkDate(6); return `Week ${isoWk(a)} · ${a.getDate()}${a.getMonth() !== b.getMonth() ? ' ' + MON[a.getMonth()] : ''}–${b.getDate()} ${MON[b.getMonth()]} ${b.getFullYear()}${CS.wk === currentWeek ? ' · this week' : CS.wk === currentWeek + 1 ? ' · next week' : CS.wk === currentWeek - 1 ? ' · last week' : ''}`; };
const RH = 46; let H0 = 7, H1 = 22;
const calRange = () => { H0 = J.S.calH0 ?? 7; H1 = J.S.calH1 ?? 22; };
const srcName = { gcal: 'Google Calendar', googlecalendar: 'Google Calendar', ocal: 'Outlook Calendar', outlookcalendar: 'Outlook Calendar', acal: 'Apple Calendar', jarvis: 'Tandem plan', tandem: 'Tandem plan' };
const CAL_TARGET_KEY = 'tandem.cal.target.v1';
const CAL_TARGETS = [
  { id: 'jarvis', tile: 'tandem', name: 'Tandem (lokal)', sub: 'Sofort gespeichert · offline', external: false, tool: '' },
  { id: 'outlookcalendar', tile: 'outlookcalendar', name: 'Outlook Calendar', sub: 'Verbunden · Approval-Card', external: true, tool: 'OUTLOOK_CALENDAR_CREATE_EVENT' },
  { id: 'googlecalendar', tile: 'googlecalendar', name: 'Google Calendar', sub: 'Verbunden · Approval-Card', external: true, tool: 'GOOGLECALENDAR_CREATE_EVENT' },
  { id: 'acal', tile: 'acal', name: 'Apple Calendar', sub: 'Nur lesen (EventKit)', disabled: true },
];
const getCalTarget = () => {
  try {
    const v = localStorage.getItem(CAL_TARGET_KEY);
    return CAL_TARGETS.some((t) => t.id === v && !t.disabled) ? v : 'jarvis';
  } catch { return 'jarvis'; }
};
const setCalTarget = (v) => { try { localStorage.setItem(CAL_TARGET_KEY, v); } catch {} };
const targetMeta = (id) => CAL_TARGETS.find((t) => t.id === id) || CAL_TARGETS[0];
async function queueExternalEventCard(e, targetId, evId) {
  const tm = targetMeta(targetId);
  const when = `${DAYS[e.day]} ${dLbl(e.day)} · ${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}`;
  await apply({
    entity: 'card',
    op: 'insert',
    data: {
      src: targetId,
      goal: `Add to ${tm.name}`,
      kind: 'calendar',
      title: e.title,
      why: `Du hast „${e.title}“ für ${tm.name} angelegt (${when}). Nichts wird extern gesendet, bevor du freigibst.`,
      cta: `In ${tm.name} anlegen`,
      tool: `${tm.tool}("${evId}", "${e.title}", "${when}")`,
      status: 'open',
      file: `context/approvals/${evId}.md`,
      fields: {
        calendar: targetId,
        events: [{ day: e.day, title: e.title, dur: Math.round(e.dur * 60) }],
      },
    },
  });
}
const catPill = (c) => ({ fitness: 'g', focus: 'a', studium: 'a', finance: 'y', work: 'a', verein: '', personal: '' }[c] || '');
const nowFrac = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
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
const snapTime = (v) => Math.max(H0, Math.min(H1 - 0.25, Math.round(v * 4) / 4));
function closeCalPop() { document.getElementById('cal-pop')?.remove(); }
function openCalPop(day, start, dur, clientX, clientY) {
  closeCalPop();
  const initialTarget = getCalTarget();
  const pop = document.createElement('div');
  pop.id = 'cal-pop';
  pop.className = 'cal-pop';
  pop.innerHTML = `
    <div class="row"><span class="time-badge">${DAYS[day]}, ${dLbl(day)} · ${J.hhmm(start)}–${J.hhmm(start + dur)}</span><span class="sp"></span><button class="btn ghost sm" type="button" data-pop="cancel">×</button></div>
    <input data-pop="title" placeholder="Titel des Termins…" autocomplete="off">
    <select data-pop="target">${CAL_TARGETS.map((t) => `<option value="${t.id}" ${t.id === initialTarget ? 'selected' : ''} ${t.disabled ? 'disabled' : ''}>${esc(t.name)}${t.disabled ? ' · nur lesen' : t.external ? ' · Approval' : ' · lokal'}</option>`).join('')}</select>
    <div class="row" style="gap:6px">
      <select data-pop="cat">${Object.entries(CATS).map(([k, [n]]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select>
      <select data-pop="proj">${projectOpts().map((p) => `<option value="${esc(p)}">${p ? esc(p) : 'Projekt…'}</option>`).join('')}</select>
    </div>
    <input data-pop="notes" placeholder="Kurze Notiz (optional)" autocomplete="off">
    <div class="row" style="gap:6px">
      <button class="btn ${targetMeta(initialTarget).external ? 'a' : 'p'} sm" style="flex:1" type="button" data-pop="save">${targetMeta(initialTarget).external ? 'Freigabe anfordern' : 'Termin anlegen'}</button>
      <button class="btn sm" type="button" data-pop="cancel">Abbrechen</button>
    </div>`;
  const left = Math.min(window.innerWidth - 312, Math.max(12, clientX + 12));
  const top = Math.min(window.innerHeight - 280, Math.max(12, clientY - 20));
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  document.body.appendChild(pop);
  const titleEl = pop.querySelector('[data-pop="title"]');
  const targetEl = pop.querySelector('[data-pop="target"]');
  const saveBtn = pop.querySelector('[data-pop="save"]');
  targetEl.onchange = () => {
    const tm = targetMeta(targetEl.value);
    setCalTarget(tm.id);
    saveBtn.textContent = tm.external ? 'Freigabe anfordern' : 'Termin anlegen';
    saveBtn.className = `btn ${tm.external ? 'a' : 'p'} sm`;
  };
  setTimeout(() => titleEl?.focus(), 10);
  const save = async () => {
    const title = titleEl.value.trim() || 'Neuer Termin';
    const cat = pop.querySelector('[data-pop="cat"]').value || 'personal';
    const project = pop.querySelector('[data-pop="proj"]').value || '';
    const notes = pop.querySelector('[data-pop="notes"]').value.trim();
    const target = targetMeta(targetEl.value).id;
    setCalTarget(target);
    const evData = { src: target, hopTo: [], wk: CS.wk, title, day, start, dur, cat, att: 0 };
    const { id } = await apply({ entity: 'event', op: 'insert', data: evData });
    if (project || notes) setAgMeta(id, { project, notes });
    if (targetMeta(target).external) await queueExternalEventCard(evData, target, id);
    closeCalPop();
    CS.open = id;
    J.refresh();
    J.toast({ kind: 'ok', title: targetMeta(target).external ? 'Freigabe erstellt' : 'Event created', body: `${title} · ${targetMeta(target).name} · ${DAYS[day]} ${J.hhmm(start)}–${J.hhmm(start + dur)}` });
  };
  saveBtn.onclick = save;
  pop.querySelectorAll('[data-pop="cancel"]').forEach((b) => { b.onclick = closeCalPop; });
  titleEl.onkeydown = (k) => { if (k.key === 'Enter') save(); if (k.key === 'Escape') closeCalPop(); };
}
function bindWeekDrag(st) {
  st.querySelectorAll('.ev[data-e]').forEach((el) => {
    el.onpointerdown = (ev) => {
      if (ev.button !== 0) return;
      const id = el.dataset.e;
      const e = J.cal.events.find((x) => x.id === id);
      if (!e) return;
      const startY = ev.clientY, origStart = e.start;
      let moved = false, nextStart = origStart;
      const onMove = (mv) => {
        const dy = mv.clientY - startY;
        if (Math.abs(dy) > 5) moved = true;
        if (!moved) return;
        nextStart = Math.max(H0, Math.min(H1 - e.dur, snapTime(origStart + dy / RH)));
        el.classList.add('dragging');
        el.style.top = `${(nextStart - H0) * RH}px`;
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        el.classList.remove('dragging');
        if (!moved) return;
        if (Math.abs(nextStart - origStart) < 0.01) return;
        const label = `${DAYS[e.day]} ${J.hhmm(nextStart)}`;
        if (e.att) {
          el.style.top = `${(origStart - H0) * RH}px`;
          J.confirm({ title: `Move to ${label}?`, body: `“${esc(e.title)}” has ${e.att} attendee${e.att > 1 ? 's' : ''}. They get an update from your account. Nothing is sent without this approval.`, tool: `update_event("${e.id}", start="${label}", notify_attendees=true)`, ok_label: 'Approve & notify', ok() { applyShift(e, e.day, nextStart); J.toast({ kind: 'ok', title: 'Event moved', body: `${e.title} → ${label}. ${e.att} attendees notified.` }); } });
        } else {
          applyShift(e, e.day, nextStart);
          J.toast({ kind: 'ok', title: 'Event moved', body: `${e.title} → ${label}` });
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
  });
  st.querySelectorAll('.cal-daycol[data-day]').forEach((col) => {
    col.onpointerdown = (ev) => {
      if (ev.button !== 0 || ev.target.closest('.ev')) return;
      closeCalPop();
      const rect = col.getBoundingClientRect();
      const day = +col.dataset.day;
      const anchor = snapTime(H0 + (ev.clientY - rect.top) / RH);
      let s = anchor, e = Math.min(H1, anchor + 0.5), ghost = null;
      const ensureGhost = () => {
        if (!ghost) { ghost = document.createElement('div'); ghost.className = 'ev-ghost'; col.appendChild(ghost); }
        ghost.style.top = `${(s - H0) * RH}px`;
        ghost.style.height = `${Math.max(22, (e - s) * RH)}px`;
        ghost.textContent = `${J.hhmm(s)}–${J.hhmm(e)}`;
      };
      ensureGhost();
      const onMove = (mv) => {
        const cur = snapTime(H0 + (mv.clientY - rect.top) / RH);
        s = Math.min(anchor, cur);
        e = Math.max(anchor + 0.25, cur);
        if (e - s < 0.25) e = Math.min(H1, s + 0.5);
        ensureGhost();
      };
      const onUp = (up) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        ghost?.remove();
        openCalPop(day, s, Math.max(0.5, e - s), up.clientX, up.clientY);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
  });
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
  const meta = getAgMeta(e.id);
  const curProj = evProject(e, meta);
  const hi = e.hopIn ? `<button class="hopin" data-act="hop-in" data-e="${e.id}">${ic(e.hopIn.kind === 'map' ? 'pin' : e.hopIn.kind === 'call' ? 'chat' : 'video', 15)}${esc(e.hopIn.l)}</button>` : `<button class="hopto" data-dlg="event" data-edit="${e.id}">${ic('plus', 13)}Add a call link or place</button>`;
  return `<div class="sdrawer"><div class="sdh"><span style="width:4px;align-self:stretch;border-radius:2px;background:${J.cal.color(e.cat)}"></span><div class="sp"><b style="font-size:15px;letter-spacing:-.01em">${esc(e.title)}</b><div class="small sub" style="margin-top:3px">${DAYS[e.day]}, ${dLbl(e.day)} · ${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</div><div class="row tiny muted" style="margin-top:5px">${e.src === 'jarvis' ? ic('sparkles', 11) : J.tile(e.src, 13)}${srcName[e.src] || e.src} · ${J.cal.catName(e.cat)}</div></div><button class="ib sm" data-act="cal-close">${ic('x', 14)}</button></div>
    <div class="sdb">
      <div class="hop"><div class="row"><b style="font-size:12.5px" class="sp">${ic('hop', 14)} Hop field</b><span class="kbd">H</span></div>
        <div class="hrow"><span class="lbl">Hop in</span>${hi}</div>
        <div class="hrow"><span class="lbl">Hop to context</span>${e.hopTo.length ? e.hopTo.map((h, i) => `<button class="hopto" data-act="hop-to" data-e="${e.id}" data-i="${i}">${ic(h.go === 'inbox' ? 'inbox' : h.go === 'projects' ? 'folder' : h.go === 'finance' ? 'wallet' : 'dumbbell', 14)}<b style="font-size:12px">${esc(h.l)}</b><span class="sp">${esc(h.s)}</span></button>`).join('') : '<span class="tiny muted">No linked context yet. Tandem links threads and notes automatically when it finds a match.</span>'}</div>
        <div class="hrow"><span class="lbl">Quick hop time ${e.att ? `· asks before notifying ${e.att}` : ''}</span><div class="row" style="flex-wrap:wrap;gap:6px">${[['15', '+15m'], ['30', '+30m'], ['free', 'Next free'], ['tomorrow', 'Tomorrow']].map(([m, l]) => `<button class="btn sm" data-act="cal-shift" data-e="${e.id}" data-m="${m}">${l}</button>`).join('')}</div></div>
      </div>
      <div class="card" style="display:flex;flex-direction:column;gap:10px">
        <div class="row"><b style="font-size:12.5px" class="sp">Agenda-Details</b><button class="btn xs ${meta.done ? 'a' : ''}" data-act="ag-done" data-e="${e.id}">${meta.done ? '↩ Offen' : '✓ Erledigt'}</button></div>
        <div class="ag-fld"><label class="lbl" for="ag-notes">Notizen zum Termin</label><textarea id="ag-notes" placeholder="Notizen, offene Fragen, Ergebnisse…">${esc(meta.notes || '')}</textarea></div>
        <div class="ag-fld"><label class="lbl" for="ag-proj">Projekt zuordnen</label><select id="ag-proj">${projectOpts(curProj).map((p) => `<option value="${esc(p)}" ${p === curProj ? 'selected' : ''}>${p ? esc(p) : '— Kein Projekt —'}</option>`).join('')}</select></div>
        <div class="ag-fld"><label class="lbl" for="ag-follow">Folgetask (falls heute nicht geschafft)</label><div class="row"><input id="ag-follow" value="${esc(meta.followup || '')}" placeholder="z. B. Morgen 10:00 · abschließen"><button class="btn sm" type="button" data-act="ag-tomorrow" data-title="${esc(e.title)}">Morgen</button></div></div>
        <button class="btn sm p" data-act="ag-save" data-e="${e.id}">Agenda-Details speichern</button>
      </div>
      ${e.loc ? `<div class="row small">${ic('pin', 14)}<span>${esc(e.loc)}</span></div>` : ''}
      ${e.att ? `<div class="row small">${ic('users', 14)}<span>${e.att} attendee${e.att > 1 ? 's' : ''}</span></div>` : ''}
      ${e.guard ? `<div class="card small" style="padding:10px 12px">${ic('shield', 13)} ${esc(e.guard)}</div>` : ''}
      ${e.prep ? `<div class="card"><div class="card-h"><h3>${ic('sparkles', 14)}Prep by Tandem</h3><span class="tiny muted">from Verein/</span></div><ul style="padding-left:16px;font-size:12.5px;line-height:1.7;color:var(--sub)">${e.prep.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
      <div class="row"><button class="btn sm" data-dlg="event" data-edit="${e.id}">${ic('pencil', 12)}Edit</button><button class="btn sm ghost danger" data-act="cal-del" data-e="${e.id}">${ic('trash', 12)}Delete</button></div>
    </div></div>`;
}
function renderAgenda(selectedEv) {
  const allMeta = loadAgMeta();
  const wkEvents = J.cal.events.filter(inW);
  const day = CS.agDay ?? TODAY;
  const ev = wkEvents.filter((x) => x.day === day).sort((a, b) => a.start - b.start);
  const doneCount = ev.filter((x) => allMeta[x.id]?.done).length;
  const openCount = ev.length - doneCount;
  const nowH = nowFrac();
  const todayMode = isToday(day);
  let nextIdx = -1;
  if (todayMode && ev.length) {
    nextIdx = ev.findIndex((x) => !allMeta[x.id]?.done && x.start + x.dur > nowH);
    if (nextIdx === -1) nextIdx = ev.findIndex((x) => !allMeta[x.id]?.done);
  } else if (ev.length) {
    nextIdx = ev.findIndex((x) => !allMeta[x.id]?.done);
  }
  const nextEv = nextIdx >= 0 ? ev[nextIdx] : null;
  const fw = J.fit?.goals ? J.fit.weekStats() : null;
  const sleepH = J.daily?.last?.sleep_min != null ? (J.daily.last.sleep_min / 60).toFixed(1) : J.health?.sleep7?.at(-1);
  const pri = (J.inbox?.threads || []).filter((t) => (!J.S.sources || J.S.sources.includes(t.src)) && J.bucket(t.score) !== 'noise' && t.unread).sort((a, b) => b.score - a.score).slice(0, 3);
  const subs = J.fin?.subs || [];
  const subsTotal = subs.reduce((s, x) => s + (x.price || 0), 0);
  const dayLabel = `${DAYS[day]}, ${dLbl(day)}${todayMode ? ' · HEUTE' : ''}`;
  const brief = `<div class="ag-brief">
    ${J.avatar ? J.avatar(J.agents[0], 40) : ''}
    <div class="sp">
      <div class="lbl">${esc(dayLabel.toUpperCase())} · DEIN TAG</div>
      <b>${!wkEvents.length ? 'Noch keine Tagesdaten synchronisiert.' : openCount ? `${openCount} offene ${openCount === 1 ? 'Punkt' : 'Punkte'}${nextEv ? ` · nächster Block um ${J.hhmm(nextEv.start)}` : ''}.` : ev.length ? 'Alles für diesen Tag erledigt.' : 'Keine Termine an diesem Tag.'}</b>
      <div class="sub">${!wkEvents.length ? 'Verbinde Google/Outlook-Kalender oder lege deinen ersten Fokusblock an.' : `${ev.length} ${ev.length === 1 ? 'Termin' : 'Termine'} · ${pri.length} Prioritäts-Mails${fw ? ` · Training ${fw.done}/${fw.goal}` : ''}`}</div>
    </div>
    <button class="btn sm" data-dlg="event">+ Event</button>
    <button class="btn sm" data-dlg="workout">+ Workout</button>
    <button class="btn sm" data-dlg="meal">+ Meal</button>
    <button class="btn a sm" data-go="chat">Talk it through</button>
  </div>`;

  if (!wkEvents.length) {
    return `<div class="cal ${selectedEv ? 'has-drawer' : ''}"><div class="ag-wrap" data-keep="ag">${brief}
      <div class="tcard" style="max-width:740px">
        <div class="tcard-h">
          <div class="tcard-ic">${ic('calendar', 17)}</div>
          <div class="meta"><small>SETUP · KEINE LEEREN KACHELN</small><b>Agenda für heute aktivieren</b></div>
          <span class="pill y">Bereit</span>
        </div>
        <div class="tcard-grid-wrap">
          <div class="tcard-grid">
            <div class="tcard-cell"><span class="k">Kalender</span><span class="v">Sync / Lokal</span><span class="d">Importiert heutige Termine direkt in die Agenda.</span></div>
            <div class="tcard-cell"><span class="k">Fitness</span><span class="v">Wochenziel</span><span class="d">z. B. 4 Einheiten + Proteinziel setzen.</span></div>
            <div class="tcard-cell"><span class="k">Finance</span><span class="v">Fixkosten</span><span class="d">Abos & Rechnungen im Blick behalten.</span></div>
          </div>
        </div>
        <div class="row">
          <button class="tcard-cta" data-go="apps">Kalender verbinden</button>
          <button class="btn" data-dlg="event">Ersten Termin anlegen</button>
        </div>
        <div class="tcard-foot"><span>Lokal gespeichert · nur Lesezugriff bis du Aktionen freigibst</span><span>${J.cal.events.length ? 'Andere Woche' : '0 / 3 eingerichtet'}</span></div>
      </div></div>${selectedEv ? evDrawer(selectedEv) : ''}</div>`;
  }

  let insertedNow = false;
  const slotHtml = ev.map((x, idx) => {
    const meta = allMeta[x.id] || {};
    const done = !!meta.done;
    const isNow = todayMode && idx === nextIdx;
    const showNowSep = todayMode && !insertedNow && (isNow || x.start >= nowH);
    if (showNowSep) insertedNow = true;
    const proj = evProject(x, meta);
    const durMin = Math.round(x.dur * 60);
    const subParts = [`${durMin} Min`, srcName[x.src] || x.src];
    if (x.loc) subParts.push(x.loc);
    if (meta.notes) subParts.push('Notiz');
    if (meta.followup) subParts.push('Folgetask');
    return `${showNowSep ? `<div class="now-sep"><i></i>JETZT · ${J.hhmm(nowH)}</div>` : ''}
      <div class="ag-slot ${isNow ? 'now' : ''} ${done ? 'done' : ''}">
        <span class="t" data-act="cal-open" data-e="${x.id}" style="cursor:pointer">${J.hhmm(x.start)}</span>
        <div data-act="cal-open" data-e="${x.id}" style="cursor:pointer;min-width:0"><b>${esc(x.title)}</b><small>${esc(subParts.join(' · '))}</small>${meta.followup ? `<span class="f-badge">↳ Folgetask: ${esc(meta.followup)}</span>` : ''}</div>
        <div class="row" style="gap:6px">${proj ? `<span class="pill">${esc(proj)}</span>` : ''}<span class="pill ${catPill(x.cat)}">${esc(J.cal.catName(x.cat))}</span><button class="btn sm" type="button" data-act="ag-done" data-e="${x.id}" title="${done ? 'Wieder öffnen' : 'Abhaken'}">${done ? '↩' : '✓'}</button></div>
      </div>`;
  }).join('') || '<div class="small muted" style="padding:14px 8px">Keine Termine an diesem Tag.</div>';

  const dayTabs = `<div class="ag-days">${DAYS.map((d, i) => {
    const cnt = wkEvents.filter((x) => x.day === i).length;
    return `<button class="ag-day ${i === day ? 'on' : ''} ${isToday(i) ? 'today' : ''}" data-act="ag-day" data-d="${i}">${d}${cnt ? `<span class="cnt">${cnt}</span>` : ''}</button>`;
  }).join('')}</div>`;

  const fitPct = fw?.goal ? Math.min(100, Math.round((fw.done / fw.goal) * 100)) : 0;
  const sleepPct = sleepH != null ? Math.min(100, Math.round((Number(sleepH) / 8.5) * 100)) : 0;
  const subPct = subsTotal ? Math.min(100, Math.round((subsTotal / 400) * 100)) : 0;

  return `<div class="cal ${selectedEv ? 'has-drawer' : ''}"><div class="ag-wrap" data-keep="ag">${brief}${dayTabs}
    <div class="ag-main">
      <div class="tcard">
        <div class="tcard-h">
          <div class="tcard-ic">${ic('calendar', 17)}</div>
          <div class="meta"><small>AGENDA · ${esc(dayLabel.toUpperCase())}</small><b>${ev.length} ${ev.length === 1 ? 'Block' : 'Blöcke'} · ${doneCount} erledigt</b></div>
          <button class="btn sm" data-act="cal-view" data-v="week">Wochenansicht →</button>
        </div>
        <div class="tcard-grid-wrap"><div class="ag-list">${slotHtml}</div></div>
        <div class="row">
          ${nextEv ? `<button class="tcard-cta" data-act="cal-open" data-e="${nextEv.id}">Nächsten Block öffnen (${J.hhmm(nextEv.start)})</button>` : `<button class="tcard-cta" data-dlg="event">Neuen Fokusblock anlegen</button>`}
          <button class="btn" data-dlg="event">+ Block</button>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="tcard">
          <div class="tcard-h">
            <div class="meta"><small>TAGESSTATUS</small><b>Fitness · Health · Finance</b></div>
          </div>
          <div class="tcard-grid-wrap">
            <div class="tcard-grid">
              <div class="tcard-cell"><span class="k">Training</span><span class="v">${fw ? `${fw.done} / ${fw.goal}` : '—'}</span><div class="ag-bar"><i style="width:${fitPct}%;background:var(--green)"></i></div></div>
              <div class="tcard-cell"><span class="k">Schlaf</span><span class="v">${sleepH != null ? `${esc(String(sleepH))} h` : '—'}</span><div class="ag-bar"><i style="width:${sleepPct}%;background:var(--amber)"></i></div></div>
              <div class="tcard-cell"><span class="k">Abos/Mt</span><span class="v">${subsTotal ? `${Math.round(subsTotal)} €` : '—'}</span><div class="ag-bar"><i style="width:${subPct}%"></i></div></div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-h"><h3>Prioritäts-Inbox</h3><span class="pill y">${pri.length} offen</span></div>
          <div style="display:flex;flex-direction:column;gap:7px">
            ${pri.map((t) => `<button class="ag-item" data-go="inbox" data-thread="${esc(t.id)}"><div class="sp" style="min-width:0"><b>${esc(t.subj)}</b><small>${esc(t.from)} · Score ${t.score}</small></div><span class="btn sm">Öffnen</span></button>`).join('') || '<div class="tiny muted">Keine offenen Prioritäts-Mails.</div>'}
          </div>
        </div>
      </div>
    </div></div>${selectedEv ? evDrawer(selectedEv) : ''}</div>`;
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
    if (CS.view === 'agenda') return renderAgenda(e);
    const now = (() => { const d = new Date(); const h = d.getHours() + d.getMinutes() / 60; return h >= H0 && h <= H1 ? h : 15.33; })();
    const hours = []; for (let h = H0; h < H1; h++) hours.push(h);
    return `<div class="cal ${e ? 'has-drawer' : ''}"><div class="cal-h ${CS.anim || ''}"><div></div>${DAYS.map((d, i) => `<div class="${isToday(i) ? 'today' : ''}">${d}<b>${wkDate(i).getDate()}</b></div>`).join('')}</div>
      <div class="cal-b" data-keep="calb"><div class="cal-g ${CS.anim || ''}"><div>${hours.map((h) => `<div class="hlab">${String(h).padStart(2, '0')}:00</div>`).join('')}</div>
      ${DAYS.map((d, i) => `<div class="cal-daycol" data-day="${i}">${hours.map(() => '<div class="hcell"></div>').join('')}
        ${i < 5 ? offHours() : `<div class="offh" style="top:0;bottom:0"></div>`}${J.cal.events.filter((x) => x.day === i && inW(x) && x.start + x.dur > H0 && x.start < H1).map((x) => `<div class="ev ${x.id === CS.open ? 'on' : ''} ${x.cat === 'focus' ? 'focus' : ''}" data-act="cal-open" data-e="${x.id}" style="--c:${J.cal.color(x.cat)};top:${(x.start - H0) * RH}px;height:${Math.max(22, x.dur * RH - 3)}px;left:3px;right:3px"><b>${esc(x.title)}</b><span>${J.hhmm(x.start)}${x.hopIn ? ' · hop in' : ''}${x.att ? ` · ${x.att}👤` : ''}</span></div>`).join('')}
        ${isToday(i) ? `<div class="nowline" style="top:${(now - H0) * RH}px;left:0;right:0"></div>` : ''}</div>`).join('')}</div></div>
      ${e ? evDrawer(e) : ''}</div>`;
  },
  after: (st) => {
    CS.anim = '';
    const b = st.querySelector('.cal-b');
    if (b && !b._init && !J._calScrolled) { b.scrollTop = RH * 1.5; J._calScrolled = true; }
    if (CS.view === 'week') bindWeekDrag(st);
  },
  esc: () => { if (document.getElementById('cal-pop')) { closeCalPop(); return; } if (CS.open) { CS.open = null; J.refresh(); } },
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
J.act['ag-day'] = (el) => { CS.agDay = +el.dataset.d; J.refresh(); };
J.act['ag-done'] = (el) => {
  const id = el.dataset.e;
  const cur = getAgMeta(id);
  setAgMeta(id, { done: !cur.done });
  J.refresh();
};
J.act['ag-tomorrow'] = (el) => {
  const input = document.getElementById('ag-follow');
  if (input) { input.value = `Morgen · ${el.dataset.title || 'Termin'} abschließen`; input.focus(); }
};
J.act['ag-save'] = (el) => {
  const id = el.dataset.e;
  const notes = document.getElementById('ag-notes')?.value.trim() || '';
  const project = document.getElementById('ag-proj')?.value || '';
  const followup = document.getElementById('ag-follow')?.value.trim() || '';
  setAgMeta(id, { notes, project, followup });
  J.toast({ kind: 'ok', title: 'Agenda-Details gespeichert' });
  J.refresh();
};
J.act['cal-nav'] = (el) => { const d = +el.dataset.d; if (d === 0 && CS.wk === currentWeek) return; CS.anim = d < 0 || (d === 0 && CS.wk > currentWeek) ? 'wk-l' : 'wk-r'; CS.wk = d === 0 ? currentWeek : CS.wk + d; CS.open = null; J.refresh(); };
document.addEventListener('keydown', (e) => { if (J.S.page !== 'calendar' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('#modal.open, #palette.open')) return; const d = { ArrowLeft: -1, ArrowRight: 1, t: 0 }[e.key]; if (d === undefined) return; e.preventDefault(); J.act['cal-nav']({ dataset: { d } }); });
J.act['cal-shift'] = (el) => J.calShift(J.cal.events.find((x) => x.id === el.dataset.e), el.dataset.m);
J.act['cal-del'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e); J.confirm({ title: 'Delete event?', body: `“${esc(e.title)}” is removed from ${srcName[e.src]}.`, tool: `delete_event("${e.id}")`, ok_label: 'Delete', async ok() { await apply({ entity: 'event', op: 'delete', id: e.id }); CS.open = null; J.refresh(); J.toast({ kind: 'ok', title: 'Event deleted' }); } }); };
J.act['hop-in'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e); J.toast({ kind: 'ok', title: e.hopIn.l, body: e.hopIn.kind === 'map' ? 'Opening Maps with the route.' : e.hopIn.kind === 'call' ? 'Starting the call on your iPhone.' : 'Opening the meeting in your browser.' }); };
J.act['hop-to'] = (el) => { const e = J.cal.events.find((x) => x.id === el.dataset.e), h = e.hopTo[+el.dataset.i]; J.go(h.go, { p: h.p, file: h.file, thread: h.thread }); };
J.act['cal-target'] = (el) => {
  const id = el.dataset.t;
  if (!id || targetMeta(id).disabled) return;
  setCalTarget(id);
  const hidden = document.querySelector('#dlg [data-k="target"]');
  if (hidden) hidden.value = id;
  document.querySelectorAll('#dlg .cal-opt').forEach((b) => b.classList.toggle('on', b.dataset.t === id));
};
J.dlg('event', {
  page: 'calendar', title: (d) => d.edit ? 'Edit event' : 'New event', sub: 'Shows up in Calendar and Mission Control. Wähle, ob der Termin lokal oder in Outlook/Google landet.',
  tool: 'create_event(title, day, start, duration_min, category, calendar?, hop_in?, hop_to?, attendees?)', ok_label: 'Save event', gate: 'Externe Kalender-Einträge und Einladungen laufen über eine Approval-Card.',
  fields: (d) => { const e = d.edit ? J.cal.events.find((x) => x.id === d.edit) : null; const curTarget = e ? (CAL_TARGETS.some((t) => t.id === e.src) ? e.src : 'jarvis') : getCalTarget(); return [
    { k: 'title', label: 'Title', val: e?.title || '', ph: 'e.g. Zahnarzt' },
    { k: 'target', type: 'hidden', val: curTarget },
    { type: 'html', html: `<div class="fld"><span class="lbl">Ziel-Kalender</span><div class="cal-opts">${CAL_TARGETS.map((t) => `<button type="button" class="cal-opt ${t.id === curTarget ? 'on' : ''} ${t.disabled ? 'dis' : ''}" data-act="cal-target" data-t="${t.id}" ${t.disabled ? 'disabled' : ''}><b>${J.tile(t.tile, 15)}<span>${esc(t.name)}</span></b><small>${esc(t.sub)}</small></button>`).join('')}</div></div>` },
    { type: 'row', items: [{ k: 'day', label: 'Day', type: 'select', opts: DAYS.map((x, i) => [i, `${x} ${dLbl(i)}`]), val: e?.day ?? TODAY }, { k: 'start', label: 'Start', type: 'time', val: e ? J.hhmm(e.start) : '16:00' }, { k: 'dur', label: 'Minutes', type: 'number', val: e ? Math.round(e.dur * 60) : 60 }] },
    { type: 'row', items: [{ k: 'cat', label: 'Category', type: 'select', opts: Object.entries(CATS).map(([k, [n]]) => [k, n]), val: e?.cat || 'personal' }, { k: 'att', label: 'Attendees', type: 'number', val: e?.att || 0 }] },
    { k: 'hopin', label: 'Hop in · link or place', val: e?.hopIn?.l || '', ph: 'meet.google.com/… or an address' },
    { k: 'hopto', label: 'Hop to · project folder', type: 'select', opts: ['None', ...(J.projects?.list || []).map((p) => [p.id, p.name || p.id])], val: 'None' },
  ]; },
  async ok(v, d) {
    const [hh, mm] = (v.start || '16:00').split(':').map(Number); const start = hh + mm / 60;
    const old = d.edit ? J.cal.events.find((x) => x.id === d.edit) : null;
    const target = targetMeta(v.target || getCalTarget()).id;
    setCalTarget(target);
    const e = { title: v.title || 'Untitled', day: +v.day, start, dur: Math.max(.25, (+v.dur || 60) / 60), cat: v.cat, att: +v.att || 0, src: target };
    if (v.hopin) e.hopIn = { kind: /meet|zoom|http/.test(v.hopin) ? 'video' : 'map', l: /meet|zoom|http/.test(v.hopin) ? 'Join call' : 'Navigate · ' + v.hopin };
    if (v.hopto !== 'None') e.hopTo = [...(old?.hopTo || []), { l: (J.projects?.list.find((p) => p.id === v.hopto)?.name || v.hopto) + ' folder', s: 'Projects', go: 'projects', p: v.hopto }];
    const { id } = old ? await apply({ entity: 'event', op: 'update', id: old.id, data: e }) : await apply({ entity: 'event', op: 'insert', data: { hopTo: [], wk: CS.wk, ...e } });
    if (!old && targetMeta(target).external) await queueExternalEventCard(e, target, id);
    CS.open = id; if (J.S.page === 'calendar') J.refresh(); else J.go('calendar');
    J.toast({ kind: 'ok', title: d.edit ? 'Event updated' : targetMeta(target).external ? 'Freigabe erstellt' : 'Event created', body: `${e.title} · ${targetMeta(target).name} · ${DAYS[e.day]} ${J.hhmm(start)}` });
  },
});
