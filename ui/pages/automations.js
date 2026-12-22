// Automations v2 (CONTRACTS §23): category tabs, folder filter and search over your automations, Tandem's suggestions
// with a folder choice, the list grouped by category, and the run log. Writes go through the brain's automation.*
// commands, so the folder (sandbox scope) and the model are checked there, not here.
import { J } from '../core.js';
import { read, request } from '../brain.js';

const { ic, esc } = J;

const CATS = [['mail', 'Mail', 'inbox'], ['fitness', 'Fitness', 'dumbbell'], ['health', 'Health', 'heart'], ['finance', 'Finance', 'wallet'], ['projects', 'Projects', 'folder'], ['system', 'System', 'gear']];
const CAT = Object.fromEntries(CATS.map(([id, label, icon]) => [id, { label, icon }]));
const F = { cat: 'all', dir: '*', q: '', closed: [] }; // page filter state; dir '*' = all folders, '' = without folder
const SDIR = {}; // folder chosen per suggestion before Accept
let MODELS = null; // models.list, loaded once per page visit for the dialog
let LOADING = false;

// The dialog's model list comes from the brain; it is fetched once, and an open dialog is redrawn when it arrives.
function loadModels() {
  if (MODELS !== null || LOADING) return;
  LOADING = true;
  const done = (list) => {
    MODELS = list;
    LOADING = false;
    if (J.$('#modal.open [data-k="model"]')) J.dialog('automation', { ...J.dlgVals(), trig: J.dlgVals().trig, _nofocus: true });
  };
  request('models.list').then((m) => done(Array.isArray(m) ? m : [])).catch(() => done([]));
}

J.auto = {
  get list() { return read('automation'); },
  get sugg() { return read('automation_suggestion').filter((s) => !s.gone); },
  get log() { return read('automation_run'); },
};
const projects = () => read('project');
const dirName = (id) => (id ? projects().find((p) => p.id === id)?.name || id : 'No folder');
const dirOptions = (sel, none = 'No folder') => `<option value="" ${sel === '' ? 'selected' : ''}>${none}</option>` + projects().map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const catOf = (a) => (CAT[a.category] ? a.category : 'system');
const matches = (a) => (F.cat === 'all' || catOf(a) === F.cat) && (F.dir === '*' || (a.project || '') === F.dir)
  && (!F.q || `${a.n} ${a.tl} ${a.act}`.toLowerCase().includes(F.q.toLowerCase()));
const modelLabel = (m) => (m === 'code' ? 'Code only' : m ? m.split(':').slice(1).join(':') || m : 'Default model');

function row(a) {
  const c = CAT[catOf(a)];
  return `<div class="auto" data-auto="${esc(a.id)}"><span class="nk ${a.on ? '' : 'y'}" style="${a.on ? '' : 'opacity:.6'}">${ic(c.icon, 14)}</span>
    <div class="sp" style="min-width:0"><div class="row"><b style="font-size:13px">${esc(a.n)}</b></div><div class="trig" style="margin-top:3px">${esc(a.tl || a.tk)} ${ic('arrow', 11)} ${esc(a.act)}</div></div>
    <span class="pill" title="Folder">${ic('folder', 10)}${esc(dirName(a.project))}</span><span class="pill" title="Model">${esc(modelLabel(a.model))}</span>
    <span class="pill ${a.ap === 'Always ask' ? 'a' : ''}" title="Approval">${esc(a.ap)}</span>
    <span class="tiny muted auto-last">${esc(a.last)}</span>
    <button class="btn xs" data-act="auto-run" data-a="${esc(a.id)}">${ic('play', 10)}Run</button>
    <button class="tog ${a.on ? 'on' : ''}" data-act="auto-tog" data-a="${esc(a.id)}" aria-pressed="${a.on}" aria-label="${a.on ? 'Pause' : 'Resume'} ${esc(a.n)}"></button></div>`;
}

function groups(rows) {
  if (!rows.length) return '<div class="card empty small sub">No automation matches this filter.</div>';
  return CATS.filter(([id]) => rows.some((a) => catOf(a) === id)).map(([id, label, icon]) => {
    const list = rows.filter((a) => catOf(a) === id), open = !F.closed.includes(id), on = list.filter((a) => a.on).length;
    return `<div class="card auto-grp"><button type="button" class="auto-gh" data-act="auto-grp" data-c="${id}" aria-expanded="${open}"><span class="chev ${open ? 'open' : ''}">${ic('chev', 11, 2.4)}</span>${ic(icon, 15)}<b class="sp">${label}</b><span class="tiny muted">${on} running · ${list.length} total</span></button>${open ? list.map(row).join('') : ''}</div>`;
  }).join('');
}

function suggestions() {
  const sg = J.auto.sugg.filter((s) => F.cat === 'all' || (s.category || 'system') === F.cat);
  const de = J.lang() === 'de';
  if (!sg.length) return `<div class="card empty auto-none">${de ? 'Keine neuen Vorschläge. Tandem sucht einmal pro Nacht nach wiederkehrenden Aktionen.' : 'No new suggestions. Tandem looks for repeated actions once a night.'}</div>`;
  return `<div class="auto-sugg">${sg.map((raw) => { const s = J.suggText(raw); return `<div class="sugg" id="sg-${esc(s.id)}"><div class="row"><span class="nk">${ic('sparkles', 14)}</span><b style="font-size:13px" class="sp">${esc(s.title)}</b>${s.category ? `<span class="pill">${esc(CAT[s.category]?.label || s.category)}</span>` : ''}</div>
    <span class="small sub" style="line-height:1.5">${esc(s.why)}</span><div class="chips">${(s.ev || []).map((e) => `<span class="pill">${esc(e)}</span>`).join('')}</div>
    <div class="toolbox" style="padding:7px 9px"><span class="tiny"><b>${de ? 'Wenn' : 'When'}</b> ${esc(s.tl)} → <b>${de ? 'dann' : 'then'}</b> ${esc(s.act)}</span></div>
    <label class="fld">${de ? 'Läuft in Ordner' : 'Runs in folder'}<select data-sugg-dir="${esc(s.id)}" aria-label="Folder for ${esc(s.title)}">${dirOptions(SDIR[s.id] ?? s.project ?? '')}</select></label>
    <div class="row"><button class="btn sm p" data-act="sugg-ok" data-s="${esc(s.id)}">${de ? 'Übernehmen' : 'Accept'}</button><span class="sp"></span><button class="btn sm ghost" data-act="sugg-no" data-s="${esc(s.id)}">${de ? 'Verwerfen' : 'Dismiss'}</button></div></div>`; }).join('')}</div>`;
}

function runLog() {
  const log = J.auto.log;
  const body = log.length
    ? `<table class="tbl"><tr><th>When</th><th>Automation</th><th>Result</th><th class="num">Time</th><th>Detail</th></tr>${log.map((r) => `<tr><td class="sub">${esc(r.t)}</td><td><b>${esc(r.n)}</b></td><td><span class="pill ${r.st === 'ok' ? 'g' : r.st === 'waiting' || r.st === 'running' ? 'a' : r.st === 'failed' ? 'r' : ''}">${esc(r.st)}</span></td><td class="num mono">${esc(r.d)}</td><td class="sub">${esc(r.x)}</td></tr>`).join('')}</table>`
    : '<div class="auto-none small sub">No runs yet – every run appears here with its result and duration.</div>';
  return `<div class="card"><div class="card-h"><h3>${ic('clock', 15)}Run log</h3><span class="tiny muted">each run is limited to its folder</span></div>${body}</div>`;
}

function emptyState() {
  return `<div class="card auto-empty"><div class="card-h"><h3>${ic('zap', 15)}Your automations</h3></div>
    <div class="auto-empty-body"><span class="nk">${ic('zap', 18)}</span><b>No automations yet</b><span class="small sub">Create one or accept a suggestion from Tandem.</span>
    <button class="btn sm p" data-dlg="automation">${ic('plus', 13)}Automation</button></div></div>`;
}

J.page('automations', {
  title: 'Automations', icon: 'zap', sub: 'Your rules and Tandem’s suggestions, by category and folder · every run is limited to its folder and logged',
  badge: () => { const n = J.auto.sugg.length; return n ? { v: n + ' new', hot: false } : null; },
  actions: () => `<button class="btn sm p" data-dlg="automation">${ic('plus', 13)}Automation</button>`,
  render() {
    J.setCtx({ activeView: 'automations', selection: null });
    loadModels();
    const all = J.auto.list, rows = all.filter(matches);
    const count = (id) => all.filter((a) => id === 'all' || catOf(a) === id).length;
    const tabs = [['all', 'All', ''], ...CATS].filter(([id]) => id === 'all' || count(id)).map(([id, label, icon]) => `<button type="button" data-act="auto-cat" data-c="${id}" class="${F.cat === id ? 'on' : ''}">${icon ? ic(icon, 12) : ''}${label} <span class="muted">${count(id)}</span></button>`).join('');
    return `<div class="auto-page">
      <div class="auto-bar"><div class="tabs" role="group" aria-label="Category">${tabs}</div>
        <div class="row auto-filter"><label class="row" style="gap:6px">${ic('folder', 14)}<select id="auto-dir" aria-label="Folder"><option value="*" ${F.dir === '*' ? 'selected' : ''}>All folders</option>${dirOptions(F.dir === '*' ? null : F.dir, 'Without folder')}</select></label>
        <input id="auto-q" type="search" placeholder="Search automations" value="${esc(F.q)}" aria-label="Search automations"></div></div>
      <div class="row"><span class="lbl sp">Suggested by Tandem · from patterns in your history</span><span class="tiny muted">Nothing runs until you accept.</span></div>
      ${suggestions()}
      ${all.length ? `<div class="row"><span class="lbl sp">Running now · ${all.filter((a) => a.on).length} of ${all.length}</span><span class="tiny muted">Each run reads its folder and writes only to its research/.</span></div><div id="auto-list" class="col" style="gap:12px">${groups(rows)}</div>` : emptyState()}
      ${runLog()}</div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">How automations run</div><div class="col tiny sub" style="gap:5px;line-height:1.5"><span>1. The folder is the sandbox: a run reads the project and writes only to its research/ folder. sources/ is never written.</span><span>2. The model you choose is used exactly. If it goes away, the run fails visibly instead of switching models.</span><span>3. Once a night Tandem looks for the same action repeated 3+ times and proposes a rule with the evidence.</span><span>4. Dismissed patterns are not suggested again.</span></div></div>`,
});

const rerender = () => J.refresh();
const fail = (title) => (error) => J.toast({ kind: 'warn', title, body: error?.message || String(error) });

J.act['auto-cat'] = (el) => { F.cat = el.dataset.c; rerender(); };
J.act['auto-grp'] = (el) => { const c = el.dataset.c; F.closed = F.closed.includes(c) ? F.closed.filter((x) => x !== c) : [...F.closed, c]; rerender(); J.$(`[data-act="auto-grp"][data-c="${c}"]`)?.focus(); };
document.addEventListener('input', (e) => { if (e.target?.id === 'auto-q') { F.q = e.target.value; const list = J.$('#auto-list'); if (list) list.innerHTML = groups(J.auto.list.filter(matches)); } });
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t?.id === 'auto-dir') { F.dir = t.value; rerender(); }
  else if (t?.dataset?.suggDir) SDIR[t.dataset.suggDir] = t.value;
});

J.act['sugg-ok'] = async (el) => {
  const raw = J.auto.sugg.find((x) => x.id === el.dataset.s); if (!raw) return;
  const s = J.suggText(raw);
  const project = SDIR[s.id] ?? s.project ?? '';
  try {
    await request('automation_suggestion.accept', { id: s.id, project: project || null });
    J.toast({ kind: 'ok', title: J.lang() === 'de' ? 'Automation erstellt' : 'Automation created', body: `${s.title} · ${dirName(project)}` });
    rerender();
  } catch (error) { fail('Could not accept')(error); }
};
J.act['sugg-no'] = async (el) => {
  try { await request('automation_suggestion.dismiss', { id: el.dataset.s }); J.toast({ kind: 'ok', title: 'Dismissed', body: 'Tandem won’t suggest this pattern again.' }); rerender(); }
  catch (error) { fail('Could not dismiss')(error); }
};
J.act['auto-tog'] = async (el) => {
  const a = J.auto.list.find((x) => x.id === el.dataset.a); if (!a) return;
  try { await request('automation.toggle', { id: a.id, on: !a.on }); rerender(); } catch (error) { fail('Could not switch')(error); }
};
J.act['auto-run'] = async (el) => {
  const a = J.auto.list.find((x) => x.id === el.dataset.a); if (!a) return;
  try { await request('automation.run_now', { id: a.id }); J.toast({ kind: 'ok', title: 'Run started', body: a.n }); rerender(); }
  catch (error) { fail('Run could not start')(error); }
};

J.act['auto-preset'] = (el) => {
  const inp = J.$('#dlg [data-k="detail"]');
  if (inp) { inp.value = el.dataset.v || ''; inp.focus(); }
};
const SCHEDULES = [['schedule', 'Schedule'], ['mail', 'New message'], ['calendar', 'Calendar'], ['health', 'Health metric'], ['heartbeat', 'Heartbeat']];
J.dlg('automation', { page: 'automations', title: 'New automation', sub: 'When something happens, Tandem does something in one folder. You choose the model and how much it may do alone.', tool: 'automation.create(name, trigger, action, approval, category, project, model)', ok_label: 'Create',
  fields: (d) => {
    loadModels();
    const t = d.trig || 'schedule';
    const models = MODELS || []; // no code-only runs until the brain registers code actions
    const presets = t === 'schedule'
      ? ['every day 08:00', 'every day 20:00', 'Mon 09:00', 'Fri 16:00', 'Sun 18:00']
      : t === 'heartbeat'
        ? ['every 15 min', 'every 30 min', 'every 1 hour']
        : [];
    return [{ k: 'name', label: 'Name', val: d.name || '', ph: 'e.g. Daily briefing or Friday finance check' },
      { k: 'trig', label: 'When', type: 'seg', rerender: true, val: t, opts: SCHEDULES },
      { k: 'detail', label: { schedule: 'Time (daily, weekday, or interval)', mail: 'Message matches', calendar: 'Calendar condition', health: 'Metric condition', heartbeat: 'Check every' }[t], val: d.detail || { schedule: 'every day 08:00', mail: 'keywords: Rechnung, Mahnung', calendar: 'event has attendees and no agenda', health: 'Readiness < 70%', heartbeat: 'every 30 min' }[t], ph: t === 'schedule' ? 'every day 08:00, Mon 09:00, every 30 min' : '' },
      ...(presets.length ? [{ type: 'html', html: `<div class="sched-presets" role="group" aria-label="Quick schedules">${presets.map((p) => `<button type="button" class="chip" data-act="auto-preset" data-v="${esc(p)}">${esc(p)}</button>`).join('')}</div>` }] : []),
      { k: 'act', label: 'Then', type: 'select', opts: ['Draft a reply', 'Summarize and post to Tandem DM', 'File into the project folder', 'Send me a reminder', 'Run a skill', 'Propose a calendar change'] },
      { type: 'row', items: [
        { k: 'category', label: 'Category', type: 'select', val: d.category || (F.cat === 'all' ? (t === 'mail' ? 'mail' : 'system') : F.cat), opts: CATS.map(([id, label]) => [id, label]) },
        { k: 'project', label: 'Folder', type: 'select', val: d.project ?? (F.dir === '*' ? '' : F.dir), opts: [['', 'No folder'], ...projects().map((p) => [p.id, p.name])] }] },
      { k: 'model', label: 'Model', type: 'searchable_select', val: d.model || models[0] || '', ph: 'Search models (e.g. sonnet, flash, gpt-6, codex)…', empty: LOADING || MODELS === null ? 'Loading models…' : 'No model available – sign in under Settings', opts: models.map((m) => [m, m]) },
      { k: 'ap', label: 'Approval', type: 'seg', opts: ['Always ask', 'Drafts only', 'No external effect'], val: 'Always ask' }];
  },
  async ok(v, d) {
    if (!v.model) { J.toast({ kind: 'warn', title: 'Choose a model', body: 'An automation runs with exactly one model.' }); return false; }
    try {
      await request('automation.create', { name: v.name || 'Automation', trigger: v.trig, detail: v.detail, action: v.act, approval: v.ap, category: v.category, project: v.project || null, model: v.model });
    } catch (error) { fail('Could not create the automation')(error); return false; }
    if (d.sid) await request('automation_suggestion.dismiss', { id: d.sid }).catch(() => {});
    J.S.page === 'automations' ? J.refresh() : J.go('automations');
    J.toast({ kind: 'ok', title: 'Automation created', body: v.name });
    return true;
  } });
