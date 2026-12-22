// Tasks page: one shared task list (entity `task`) used by the page, agent tools (`tasks.*`), briefing and suggestions.
import { J } from '../core.js';
import { apply, read, refresh, request } from '../brain.js';

const { ic, esc } = J;
const L = (de, en) => (J.lang() === 'de' ? de : en);
const locale = () => L('de-DE', 'en-GB');
const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const offsetIso = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return localIso(d); };
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

const TS = { view: 'open', proj: '*', q: '', sel: null, draft: '', draftDue: '', busy: new Set() };

const allTasks = () => read('task');
const projects = () => read('project');
const projById = (id) => projects().find((p) => p.id === id) || null;
const projIndex = (id) => projects().findIndex((p) => p.id === id);

const isOverdue = (t, today = localIso()) => t.status === 'open' && !!t.due && t.due < today;
const isToday = (t, today = localIso()) => t.status === 'open' && t.due === today;
const runFor = (t) => (t?.run ? (J.lanes || []).find((r) => r.id === t.run) || null : null);
const runActive = (run) => !!run && ['queued', 'running', 'waiting'].includes(run.status);

function fmtDue(iso) {
  if (!iso) return '';
  const today = localIso();
  if (iso === today) return L('Heute', 'Today');
  if (iso === offsetIso(1)) return L('Morgen', 'Tomorrow');
  if (iso === offsetIso(-1)) return L('Gestern', 'Yesterday');
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

function waitingDays(iso) {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!m) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - start) / 86400000));
}

function sortTasks(list) {
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
    if (a.status === 'done') return String(b.done_at || b.created_at || '').localeCompare(String(a.done_at || a.created_at || ''));
    const ad = a.due || '9999-99-99', bd = b.due || '9999-99-99';
    if (ad !== bd) return ad.localeCompare(bd);
    if (Boolean(a.important) !== Boolean(b.important)) return a.important ? -1 : 1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

function visibleTasks() {
  const today = localIso();
  const q = TS.q.trim().toLowerCase();
  return sortTasks(allTasks().filter((t) => {
    if (TS.view === 'open' && t.status !== 'open') return false;
    if (TS.view === 'today' && !(isToday(t, today) || isOverdue(t, today))) return false;
    if (TS.view === 'important' && !(t.status === 'open' && t.important)) return false;
    if (TS.view === 'waiting' && !(t.status === 'open' && t.waiting)) return false;
    if (TS.view === 'done' && t.status !== 'done') return false;
    if (TS.proj !== '*' && (t.project || '') !== TS.proj) return false;
    if (q) {
      const pName = projById(t.project)?.name || '';
      const hay = `${t.title || ''} ${t.notes || ''} ${t.waiting || ''} ${t.src_label || ''} ${pName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }));
}

function runBadge(run) {
  if (!run) return '';
  if (runActive(run)) return `<span class="pill a">${ic('sparkles', 10)}${L('Tandem arbeitet…', 'Tandem working…')}</span>`;
  if (run.status === 'done') return `<span class="pill g">${ic('check', 10, 2.4)}${L('Vorbereitet', 'Prepared')}</span>`;
  if (run.status === 'failed' || run.status === 'blocked') return `<span class="pill r">${L('Fehlgeschlagen', 'Failed')}</span>`;
  return '';
}

function taskRow(t, today) {
  const p = projById(t.project);
  const pi = p ? projIndex(p.id) : -1;
  const over = isOverdue(t, today);
  const tod = isToday(t, today);
  const run = runFor(t);
  const selected = TS.sel === t.id;
  return `<div class="tk-row ${t.status === 'done' ? 'done' : ''} ${selected ? 'on' : ''}" data-task-row="${esc(t.id)}">
    <button type="button" class="chk ${t.status === 'done' ? 'on' : ''}" data-act="tk-toggle" data-id="${esc(t.id)}" aria-pressed="${t.status === 'done'}" aria-label="${esc(t.status === 'done' ? L('Wieder öffnen', 'Reopen') : L('Erledigen', 'Complete'))}: ${esc(t.title)}">${t.status === 'done' ? ic('check', 12, 2.8) : ''}</button>
    <button type="button" class="tk-body" data-act="tk-sel" data-id="${esc(t.id)}">
      <span class="tk-title">${esc(t.title)}</span>
      <span class="tk-meta">
        ${p ? `<span class="tk-proj">${J.projects ? J.projects.mono(p, pi, 15) : ''}<span>${esc(p.name)}</span></span>` : ''}
        ${t.due ? `<span class="pill ${over ? 'r' : tod ? 'y' : ''}">${over ? `${L('Überfällig', 'Overdue')} · ` : ''}${esc(fmtDue(t.due))}</span>` : ''}
        ${t.waiting ? `<span class="pill y">${ic('clock', 10)}${esc(t.waiting)}</span>` : ''}
        ${t.src_label ? `<span class="tk-src">${t.src ? J.tile(t.src, 13) : ic('inbox', 11)}<span>${esc(t.src_label)}</span></span>` : ''}
        ${runBadge(run)}
      </span>
    </button>
    <button type="button" class="ib sm tk-star ${t.important ? 'on' : ''}" data-act="tk-star" data-id="${esc(t.id)}" aria-pressed="${Boolean(t.important)}" title="${L('Wichtig', 'Important')}" aria-label="${L('Wichtig markieren', 'Toggle important')}">${ic('star', 14)}</button>
  </div>`;
}

function renderGroups(list) {
  const today = localIso();
  if (!list.length) {
    const emptyText = TS.q.trim()
      ? L('Keine Aufgabe passt zur Suche.', 'No task matches your search.')
      : TS.view === 'done'
        ? L('Noch keine erledigten Aufgaben.', 'No completed tasks yet.')
        : TS.view === 'waiting'
          ? L('Du wartest aktuell auf nichts.', 'Nothing waiting right now.')
          : TS.view === 'important'
            ? L('Keine als wichtig markierten Aufgaben.', 'No tasks marked as important.')
            : TS.view === 'today'
              ? L('Für heute steht nichts mehr an.', 'Nothing due today.')
              : L('Noch keine offenen Aufgaben. Trag oben eine ein oder lass Tandem Vorschläge machen.', 'No open tasks yet. Add one above or accept a suggestion from Tandem.');
    return `<div class="empty">${emptyText}</div>`;
  }
  if (TS.view !== 'open') return `<div class="tk-grp">${list.map((t) => taskRow(t, today)).join('')}</div>`;
  const buckets = [
    [L('Überfällig', 'Overdue'), list.filter((t) => isOverdue(t, today)), 'r'],
    [L('Heute', 'Today'), list.filter((t) => isToday(t, today)), 'y'],
    [L('Demnächst', 'Upcoming'), list.filter((t) => t.due && t.due > today), ''],
    [L('Ohne Datum', 'No date'), list.filter((t) => !t.due), ''],
  ].filter(([, items]) => items.length);
  return buckets.map(([label, items, tone]) => `
    <div class="tk-sec">
      <div class="tk-sec-h"><span class="lbl">${label}</span><span class="pill ${tone}">${items.length}</span></div>
      <div class="tk-grp">${items.map((t) => taskRow(t, today)).join('')}</div>
    </div>`).join('');
}

function renderDetail(t) {
  if (!t) {
    return `<div class="tk-detail-empty">
      <div class="tk-empty-ic">${ic('checkSq', 20)}</div>
      <b>${L('Aufgaben-Details', 'Task details')}</b>
      <p class="small sub">${L('Wähle links eine Aufgabe aus, um Termin, Projekt, Wartegrund oder Notizen zu bearbeiten — oder sie von Tandem vorbereiten zu lassen.', 'Select a task on the left to edit its due date, project, waiting status or notes — or ask Tandem to prepare it.')}</p>
    </div>`;
  }
  const p = projById(t.project);
  const run = runFor(t);
  const working = runActive(run) || TS.busy.has(t.id);
  const wDays = t.waiting ? waitingDays(t.waiting_since) : null;
  const projOpts = `<option value="" ${!t.project ? 'selected' : ''}>${L('Ohne Projekt', 'No project')}</option>`
    + projects().map((pr) => `<option value="${esc(pr.id)}" ${pr.id === t.project ? 'selected' : ''}>${esc(pr.name)}${pr.missing ? ` (${L('Ordner fehlt', 'folder missing')})` : ''}</option>`).join('');
  const runStatus = run ? {
    queued: ['m', L('In Warteschlange…', 'Queued…')],
    running: ['a', L('Tandem arbeitet…', 'Tandem is working…')],
    waiting: ['y', L('Wartet auf deine Freigabe', 'Waiting for your approval')],
    done: ['g', L('Vorbereitung fertig', 'Prepared')],
    failed: ['r', L('Fehlgeschlagen', 'Failed')],
    blocked: ['r', L('Blockiert', 'Blocked')],
    cancelled: ['m', L('Abgebrochen', 'Cancelled')],
  }[run.status] || ['m', run.status] : null;

  return `<div class="tk-detail-b" data-task-detail="${esc(t.id)}">
    <div class="row" style="align-items:flex-start;gap:10px">
      <button type="button" class="chk ${t.status === 'done' ? 'on' : ''}" style="margin-top:5px" data-act="tk-toggle" data-id="${esc(t.id)}" aria-pressed="${t.status === 'done'}" aria-label="${L('Status umschalten', 'Toggle status')}">${t.status === 'done' ? ic('check', 12, 2.8) : ''}</button>
      <input class="tk-d-title" data-tk-field="title" data-id="${esc(t.id)}" value="${esc(t.title)}" aria-label="${L('Titel', 'Title')}">
      <button type="button" class="ib sm tk-star ${t.important ? 'on' : ''}" data-act="tk-star" data-id="${esc(t.id)}" aria-pressed="${Boolean(t.important)}" title="${L('Wichtig', 'Important')}">${ic('star', 15)}</button>
    </div>

    <div class="tk-grid">
      <label class="fld">${L('Projekt', 'Project')}
        <select data-tk-field="project" data-id="${esc(t.id)}">${projOpts}</select>
      </label>
      <label class="fld">${L('Fällig', 'Due')}
        <input type="date" data-tk-field="due" data-id="${esc(t.id)}" value="${esc(t.due || '')}">
      </label>
    </div>
    <div class="chips" style="margin-top:-4px">
      <button type="button" class="chip ${t.due === offsetIso(0) ? 'on' : ''}" data-act="tk-due" data-id="${esc(t.id)}" data-v="${offsetIso(0)}">${L('Heute', 'Today')}</button>
      <button type="button" class="chip ${t.due === offsetIso(1) ? 'on' : ''}" data-act="tk-due" data-id="${esc(t.id)}" data-v="${offsetIso(1)}">${L('Morgen', 'Tomorrow')}</button>
      <button type="button" class="chip ${t.due === offsetIso(7) ? 'on' : ''}" data-act="tk-due" data-id="${esc(t.id)}" data-v="${offsetIso(7)}">${L('In 1 Woche', 'Next week')}</button>
      ${t.due ? `<button type="button" class="chip" data-act="tk-due" data-id="${esc(t.id)}" data-v="">${L('Kein Datum', 'Clear')}</button>` : ''}
    </div>

    <label class="fld">
      <span class="row" style="justify-content:space-between"><span>${L('Wartet auf', 'Waiting for')}</span>${wDays != null ? `<span class="tiny muted">${wDays === 0 ? L('seit heute', 'since today') : L(`seit ${wDays} Tagen`, `${wDays}d waiting`)}</span>` : ''}</span>
      <input type="text" data-tk-field="waiting" data-id="${esc(t.id)}" value="${esc(t.waiting || '')}" placeholder="${L('z. B. Rückmeldung vom Vorstand', 'e.g. reply from finance')}">
    </label>

    <label class="fld">${L('Notizen', 'Notes')}
      <textarea data-tk-field="notes" data-id="${esc(t.id)}" rows="4" placeholder="${L('Kontext, Links oder offene Punkte…', 'Context, links or open points…')}">${esc(t.notes || '')}</textarea>
    </label>

    ${p?.missing ? `<div class="tk-miss-note">${ic('folder', 13)}<span>${L(`Der Ordner für „${p.name}“ fehlt aktuell auf der Festplatte.`, `The folder for “${p.name}” is currently missing on disk.`)}</span></div>` : ''}

    ${(t.thread || t.src_label) ? `<div class="card flat tk-src-card">
      <div class="lbl" style="margin-bottom:5px">${L('Quelle', 'Source')}</div>
      <div class="row">
        ${t.src ? J.tile(t.src, 18) : ic('inbox', 15)}
        <span class="sp small" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.src_label || t.thread)}</span>
        ${t.thread ? `<button type="button" class="btn xs" data-go="inbox" data-thread="${esc(t.thread)}">${L('Öffnen', 'Open')}</button>` : ''}
      </div>
    </div>` : ''}

    <div class="card flat tk-prep">
      <div class="row" style="margin-bottom:4px">
        ${ic('sparkles', 14)}
        <b style="font-size:12.5px" class="sp">${L('Tandem vorbereiten lassen', 'Prepare with Tandem')}</b>
      </div>
      <p class="tiny sub" style="line-height:1.5;margin-bottom:10px">${L('Tandem erstellt einen ersten Entwurf. Nichts wird ohne deine Freigabe gesendet, bezahlt oder gelöscht.', 'Tandem prepares a first draft. Nothing is sent, paid or deleted without your approval.')}</p>
      <div class="row" style="flex-wrap:wrap;gap:6px">
        <button type="button" class="btn sm a" data-act="tk-prepare" data-id="${esc(t.id)}" ${working ? 'disabled' : ''}>${ic('sparkles', 12)}${working ? L('Tandem arbeitet…', 'Tandem working…') : L('Vorbereiten', 'Prepare')}</button>
        ${t.waiting ? `<button type="button" class="btn sm" data-act="tk-followup" data-id="${esc(t.id)}" ${working ? 'disabled' : ''}>${ic('reply', 12)}${L('Nachfrage entwerfen', 'Draft follow-up')}</button>` : ''}
      </div>
      ${runStatus ? `<div class="tk-run">
        <div class="row"><span class="dot ${runStatus[0]}"></span><b class="small sp">${esc(runStatus[1])}</b><button type="button" class="btn xs" data-go="${run.status === 'waiting' ? 'ready' : 'chat'}" ${run.status === 'waiting' ? '' : 'data-agent="main"'}>${run.status === 'waiting' ? L('Zur Freigabe', 'Review') : L('Im Chat öffnen', 'Open in Chat')}</button></div>
        ${run.note ? `<div class="tiny muted" style="margin-top:4px">${esc(run.note)}</div>` : ''}
      </div>` : ''}
    </div>

    <div class="tk-detail-foot">
      <span class="tiny muted">${t.done_at ? `${L('Erledigt', 'Done')} · ${esc(J.fmtMailTime(t.done_at))}` : `${L('Erstellt', 'Created')} · ${esc(J.fmtMailTime(t.created_at))}`}</span>
      <button type="button" class="btn xs danger" data-act="tk-del" data-id="${esc(t.id)}">${ic('trash', 12)}${L('Löschen', 'Delete')}</button>
    </div>
  </div>`;
}

async function addQuickTask(title, dueVal) {
  const clean = String(title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const due = dueVal || (TS.view === 'today' ? localIso() : '');
  const data = {
    id: J.uid() + J.uid().slice(0, 2),
    title: clean,
    status: 'open',
    created_at: nowIso(),
    ...(TS.proj !== '*' && TS.proj ? { project: TS.proj } : {}),
    ...(due ? { due } : {}),
    ...(TS.view === 'important' ? { important: true } : {}),
  };
  const { id } = await apply({ entity: 'task', op: 'insert', data });
  if (TS.view === 'done') TS.view = 'open';
  TS.sel = id;
  J.refresh();
  return id;
}

async function patchTask(id, patch) {
  const current = allTasks().find((x) => x.id === id);
  if (!current) return;
  const next = {};
  let changed = false;
  for (const [k, v] of Object.entries(patch)) {
    const val = v === '' ? null : v;
    if ((current[k] ?? null) !== val) {
      next[k] = val;
      changed = true;
    }
  }
  if (!changed) return;
  await apply({ entity: 'task', op: 'update', id, data: next });
  J.refresh();
}

J.tasks = {
  get list() { return allTasks(); },
  openCount: () => allTasks().filter((t) => t.status === 'open').length,
  overdueCount: () => allTasks().filter((t) => isOverdue(t)).length,
};

J.page('tasks', {
  title: () => L('Aufgaben', 'Tasks'),
  icon: 'checkSq',
  flush: true,
  sub: () => {
    const open = allTasks().filter((t) => t.status === 'open');
    const over = open.filter((t) => isOverdue(t)).length;
    const wait = open.filter((t) => t.waiting).length;
    const parts = [L(`${open.length} offen`, `${open.length} open`)];
    if (over) parts.push(L(`${over} überfällig`, `${over} overdue`));
    if (wait) parts.push(L(`${wait} wartend`, `${wait} waiting`));
    return parts.join(' · ');
  },
  badge: () => {
    const open = allTasks().filter((t) => t.status === 'open');
    if (!open.length) return null;
    return { v: open.length, hot: open.some((t) => isOverdue(t)) };
  },
  onGo: (o = {}) => {
    if (o.filter && ['open', 'today', 'important', 'waiting', 'done'].includes(o.filter)) TS.view = o.filter;
    if (o.project !== undefined) TS.proj = o.project;
    if (o.id && allTasks().some((t) => t.id === o.id)) {
      const target = allTasks().find((t) => t.id === o.id);
      if (target?.status === 'done' && TS.view !== 'done') TS.view = 'done';
      if (target?.status === 'open' && TS.view === 'done') TS.view = 'open';
      TS.sel = o.id;
    }
  },
  actions: () => `<button class="btn sm p" data-dlg="task">${ic('plus', 13)}${L('Aufgabe', 'Task')}</button>`,
  askPh: 'Frag zu deinen Aufgaben… z. B. „was ist heute am wichtigsten?“',
  render() {
    const all = allTasks();
    const today = localIso();
    const list = visibleTasks();
    if (!TS.sel || !all.some((t) => t.id === TS.sel)) TS.sel = list[0]?.id || null;
    const sel = all.find((t) => t.id === TS.sel) || null;
    J.setCtx({ activeView: 'tasks', selection: sel ? { type: 'task', id: sel.id, label: sel.title } : null });

    const counts = {
      open: all.filter((t) => t.status === 'open').length,
      today: all.filter((t) => isToday(t, today) || isOverdue(t, today)).length,
      important: all.filter((t) => t.status === 'open' && t.important).length,
      waiting: all.filter((t) => t.status === 'open' && t.waiting).length,
      done: all.filter((t) => t.status === 'done').length,
    };
    const tabs = [
      ['open', L('Offen', 'Open')],
      ['today', L('Heute', 'Today')],
      ['important', L('Wichtig', 'Important')],
      ['waiting', L('Wartet', 'Waiting')],
      ['done', L('Erledigt', 'Done')],
    ];
    const projOpts = `<option value="*" ${TS.proj === '*' ? 'selected' : ''}>${L('Alle Projekte', 'All projects')}</option>`
      + `<option value="" ${TS.proj === '' ? 'selected' : ''}>${L('Ohne Projekt', 'No project')}</option>`
      + projects().map((p) => `<option value="${esc(p.id)}" ${TS.proj === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');

    return `<div class="tk-shell">
      <div class="tk-main">
        <div class="tk-bar">
          <div class="seg sm" role="tablist" aria-label="${L('Aufgabenfilter', 'Task filter')}">
            ${tabs.map(([id, label]) => `<button type="button" role="tab" aria-selected="${TS.view === id}" class="${TS.view === id ? 'on' : ''}" data-act="tk-view" data-v="${id}">${label}${counts[id] ? ` <span class="muted">${counts[id]}</span>` : ''}</button>`).join('')}
          </div>
          <div class="tk-filters">
            <select id="tk-proj-filter" aria-label="${L('Nach Projekt filtern', 'Filter by project')}">${projOpts}</select>
            <input id="tk-search" type="search" value="${esc(TS.q)}" placeholder="${L('Suchen…', 'Search…')}" aria-label="${L('Aufgaben durchsuchen', 'Search tasks')}">
          </div>
        </div>
        <form class="tk-quick" id="tk-quick-form" autocomplete="off">
          <span class="muted">${ic('plus', 15)}</span>
          <input id="tk-quick-in" type="text" value="${esc(TS.draft)}" placeholder="${L('Neue Aufgabe schnell eingeben… (Enter)', 'Quick-add a task… (Enter)')}" aria-label="${L('Neue Aufgabe', 'New task')}">
          <input id="tk-quick-due" type="date" value="${esc(TS.draftDue)}" aria-label="${L('Fällig am', 'Due date')}" title="${L('Fälligkeit (optional)', 'Due date (optional)')}">
          <button type="submit" class="btn xs p">${L('Hinzufügen', 'Add')}</button>
        </form>
        <div class="tk-list" data-keep="tk-list">${renderGroups(list)}</div>
      </div>
      <aside class="tk-detail" data-keep="tk-detail" aria-label="${L('Aufgaben-Details', 'Task details')}">${renderDetail(sel)}</aside>
    </div>`;
  },
  after(st) {
    const form = st.querySelector('#tk-quick-form');
    if (form) {
      const inp = form.querySelector('#tk-quick-in');
      const due = form.querySelector('#tk-quick-due');
      inp?.addEventListener('input', () => { TS.draft = inp.value; });
      due?.addEventListener('change', () => { TS.draftDue = due.value; });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = inp?.value || TS.draft;
        const dueVal = due?.value || TS.draftDue;
        if (!String(title || '').trim()) return;
        TS.draft = '';
        TS.draftDue = '';
        const id = await addQuickTask(title, dueVal);
        if (id) setTimeout(() => document.getElementById('tk-quick-in')?.focus(), 10);
      });
    }
    const qIn = st.querySelector('#tk-search');
    if (qIn) {
      qIn.addEventListener('input', () => {
        TS.q = qIn.value;
        const listEl = st.querySelector('.tk-list');
        if (listEl) listEl.innerHTML = renderGroups(visibleTasks());
      });
    }
    const projSel = st.querySelector('#tk-proj-filter');
    if (projSel) {
      projSel.addEventListener('change', () => { TS.proj = projSel.value; J.renderStage(true); });
    }
    st.querySelectorAll('[data-tk-field]').forEach((el) => {
      const save = () => {
        const id = el.dataset.id, field = el.dataset.tkField;
        const val = el.value.trim();
        if (field === 'title' && !val) return;
        const cur = allTasks().find((x) => x.id === id);
        if (field === 'waiting') {
          const patch = { waiting: val || null };
          if (val && !cur?.waiting_since) patch.waiting_since = localIso();
          if (!val) patch.waiting_since = null;
          patchTask(id, patch);
          return;
        }
        patchTask(id, { [field]: field === 'notes' ? el.value : val });
      };
      if (el.tagName === 'SELECT' || el.type === 'date') el.addEventListener('change', save);
      else {
        el.addEventListener('blur', save);
        if (el.tagName === 'INPUT') el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
      }
    });
  },
  context: () => {
    const open = allTasks().filter((t) => t.status === 'open');
    const over = open.filter((t) => isOverdue(t)).length;
    const wait = open.filter((t) => t.waiting).length;
    const prep = open.filter((t) => t.run).length;
    return `<div class="card"><div class="lbl" style="margin-bottom:8px">${L('Aufgaben im Überblick', 'Tasks at a glance')}</div>
      <div class="col small" style="gap:6px">
        <div class="row"><span class="dot a"></span>${L(`${open.length} offen`, `${open.length} open`)}</div>
        <div class="row"><span class="dot ${over ? 'r' : 'm'}"></span>${L(`${over} überfällig`, `${over} overdue`)}</div>
        <div class="row"><span class="dot y"></span>${L(`${wait} wartend`, `${wait} waiting`)}</div>
        <div class="row"><span class="dot g"></span>${L(`${prep} mit Tandem verknüpft`, `${prep} linked to Tandem`)}</div>
      </div></div>`;
  },
  ask: () => {
    const open = allTasks().filter((t) => t.status === 'open');
    const over = open.filter((t) => isOverdue(t));
    const top = over[0] || open.find((t) => t.important) || open[0];
    return {
      html: top
        ? L(`Du hast <b>${open.length} offene Aufgaben</b>${over.length ? ` (${over.length} überfällig)` : ''}. Als Nächstes bietet sich <b>${esc(top.title)}</b> an.`,
          `You have <b>${open.length} open tasks</b>${over.length ? ` (${over.length} overdue)` : ''}. Next up: <b>${esc(top.title)}</b>.`)
        : L('Aktuell sind alle Aufgaben erledigt.', 'All tasks are done right now.'),
      steps: [L('Aufgabenliste gelesen', 'Read task list')],
    };
  },
  prd: {
    goal: 'One task list shared by the UI, agent tools (tasks.*), daily briefing and Mission Control suggestions.',
    functions: ['Filter by Open, Today, Important, Waiting, Done, Project and search', 'Inline quick-add at the top of the list', 'Right-hand detail pane with due date, project, waiting status, notes and source link', 'One-click Prepare with Tandem (tasks.prepare) showing live run progress'],
    data: ['Entity `task` in SQLite (migration 011_tasks.sql)'],
  },
});

J.act['tk-view'] = (el) => { TS.view = el.dataset.v; J.renderStage(true); };
J.act['tk-sel'] = (el) => { TS.sel = el.dataset.id; J.renderStage(true); };
J.act['tk-toggle'] = async (el) => {
  const id = el.dataset.id;
  const t = allTasks().find((x) => x.id === id);
  if (!t) return;
  const done = t.status !== 'done';
  await apply({ entity: 'task', op: 'update', id, data: { status: done ? 'done' : 'open', done_at: done ? nowIso() : null } });
  J.refresh();
};
J.act['tk-star'] = async (el) => {
  const id = el.dataset.id;
  const t = allTasks().find((x) => x.id === id);
  if (!t) return;
  await apply({ entity: 'task', op: 'update', id, data: { important: !t.important } });
  J.refresh();
};
J.act['tk-due'] = (el) => patchTask(el.dataset.id, { due: el.dataset.v || null });
J.act['tk-del'] = async (el) => {
  const id = el.dataset.id;
  await apply({ entity: 'task', op: 'delete', id });
  if (TS.sel === id) TS.sel = null;
  J.refresh();
};
async function startPrepare(id, followUp) {
  if (!id || TS.busy.has(id)) return;
  TS.busy.add(id);
  J.renderStage(true);
  try {
    await request('tasks.prepare', followUp ? { id, followUp: true } : { id });
    await refresh('task', 'run');
    J.refresh();
  } catch (err) {
    J.toast({ kind: 'warn', title: L('Vorbereitung fehlgeschlagen', 'Could not prepare task'), body: err?.message || String(err) });
  } finally {
    TS.busy.delete(id);
    if (J.S.page === 'tasks') J.renderStage(true);
  }
}
J.act['tk-prepare'] = (el) => startPrepare(el.dataset.id, false);
J.act['tk-followup'] = (el) => startPrepare(el.dataset.id, true);

J.dlg('task', {
  page: 'tasks',
  title: () => L('Neue Aufgabe', 'New task'),
  sub: () => L('Wird direkt in deiner Aufgabenliste gespeichert und ist für alle Agenten sichtbar.', 'Saved in your shared task list and visible to your agents.'),
  tool: 'tasks.create(title, due?, project?, notes?)',
  ok_label: 'Save',
  fields: () => [
    { k: 'title', label: L('Titel', 'Title'), ph: L('z. B. Steuerbelege Q4 prüfen', 'e.g. Review Q4 receipts') },
    { type: 'row', items: [
      { k: 'project', label: L('Projekt', 'Project'), type: 'select', opts: [['', L('Ohne Projekt', 'No project')], ...projects().map((p) => [p.id, p.name])], val: TS.proj === '*' ? '' : TS.proj },
      { k: 'due', label: L('Fällig', 'Due'), type: 'date' },
    ] },
    { k: 'waiting', label: L('Wartet auf (optional)', 'Waiting for (optional)'), ph: L('z. B. Antwort vom Vorstand', 'e.g. reply from Alex') },
    { k: 'notes', label: L('Notizen', 'Notes'), type: 'textarea', ph: L('Kontext oder Details…', 'Context or details…') },
    { k: 'important', label: L('Als wichtig markieren', 'Mark as important'), type: 'toggle', val: false },
  ],
  async ok(v) {
    const title = String(v.title || '').replace(/\s+/g, ' ').trim();
    if (!title) return false;
    const waiting = String(v.waiting || '').trim();
    const data = {
      id: J.uid() + J.uid().slice(0, 2),
      title,
      status: 'open',
      created_at: nowIso(),
      ...(v.project ? { project: v.project } : {}),
      ...(v.due ? { due: v.due } : {}),
      ...(v.important ? { important: true } : {}),
      ...(waiting ? { waiting, waiting_since: localIso() } : {}),
      ...(v.notes?.trim() ? { notes: v.notes.trim() } : {}),
    };
    const { id } = await apply({ entity: 'task', op: 'insert', data });
    TS.sel = id;
    if (TS.view === 'done') TS.view = 'open';
    J.go('tasks', { id });
  },
});
