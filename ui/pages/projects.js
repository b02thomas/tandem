// Projects / Second Brain: real project folders (entities `project`, `project_file`, `recent_file`).
import { J } from '../core.js';
import { apply, read, refresh, request } from '../brain.js';

const { ic, esc } = J;

const COLORS = [['#0F766E', '#14B8A6'], ['#4338CA', '#818CF8'], ['#9D174D', '#F472B6'], ['#B45309', '#FBBF24'], ['#15803D', '#4ADE80'], ['#1D4ED8', '#60A5FA'], ['#7C2D12', '#FB923C'], ['#6D28D9', '#C4B5FD']];
const PS = { proj: 'verein', file: 'AGENTS.md', view: 'file', open: { 'context/': true, 'skills/': true, 'skills/antwort-mitglied/': true, 'code/': true, 'sources/': false }, edit: -1 };
const PL = () => read('project');
const proj = () => PL().find((p) => p.id === PS.proj);
// The project's rows as the nested tree the views walk: folders hold their children in c, files keep their row id.
function tree(project = PS.proj) {
  const root = [], kids = new Map([['', root]]), parentOf = (p) => { const s = p.replace(/\/$/, ''); return s.slice(0, s.lastIndexOf('/') + 1); };
  const dir = (p) => { if (!kids.has(p)) { const node = { d: p.slice(parentOf(p).length), k: 'dir', c: [] }; kids.set(p, node.c); dir(parentOf(p)).push(node); nodes.set(p, node); } return kids.get(p); };
  const nodes = new Map();
  for (const r of read('project_file').filter((x) => x.project === project)) {
    if (r.k === 'dir') { dir(r.path); Object.assign(nodes.get(r.path), { id: r.id, lock: r.lock }); } else dir(parentOf(r.path)).push({ ...r, d: r.path.slice(parentOf(r.path).length) });
  }
  return root;
}
const addFile = (project, path, data) => apply({ entity: 'project_file', op: 'insert', data: { id: `${project}:${path}`, project, path, ...data } });
// A new project's folder layout (M5: the brain creates it on disk).
const scaffold = (id, n) => [['context/', { k: 'dir' }], ['context/overview.md', { k: 'md', t: `# ${n}\n\nProject overview. Add context so Tandem can ground replies.` }], ['sources/', { k: 'dir', lock: true }], ['skills/', { k: 'dir' }], ['code/', { k: 'dir' }], ['AGENTS.md', { k: 'md', t: `# ${n} · Agent Rules\n\n- Read \`context/\` first.` }]].map(([path, x]) => addFile(id, path, x));
Object.defineProperty(J, 'recent', { get: () => read('recent_file') });
const find = (items, path, pre = '') => { for (const it of items) { const full = pre + it.d; if (it.k === 'dir') { const r = find(it.c, path, full); if (r) return r; } else if (full === path) return it; } return null; };
const firstFile = (items, pre = '') => { const f = items.find((x) => x.k !== 'dir'); if (f) return pre + f.d; for (const it of items) if (it.k === 'dir') { const r = firstFile(it.c, pre + it.d); if (r) return r; } return ''; };
J.projects = {
  get list() { return PL(); }, S: PS,
  mono: (p, i, s = 22) => { const c = COLORS[i % COLORS.length]; return `<span style="width:${s}px;height:${s}px;border-radius:${Math.round(s * .28)}px;display:inline-flex;align-items:center;justify-content:center;font-size:${Math.round(s * .42)}px;font-weight:700;background:${c[0]}40;color:${c[1]};flex-shrink:0">${esc(p.mono)}</span>`; },
  addRaw(name) { const path = `sources/2026-12/${name}`; if (!read('project_file').some((x) => x.id === `fin:${path}`)) return addFile('fin', path, { k: 'pdf', lock: true, t: 'Filed by Tandem after your approval.' }); },
};
// The project's agent (§18): a spawned agent whose project is this one, else the name the project row carries.
const projectAgent = (p) => J.agents.find((a) => a.project === p.id) || (p.agent ? J.agents.find((a) => a.name === p.agent) : null);
const EXT = { md: 'MD', skill: 'SKILL', code: 'CODE', pdf: 'PDF' };
const LOCK = `<span style="color:var(--amber)">${ic('lock', 11)}</span>`;
function treeHtml(items, pre) {
  const dirs = items.filter((x) => x.k === 'dir'), files = items.filter((x) => x.k !== 'dir');
  const dh = dirs.map((it) => { const full = pre + it.d, open = !!PS.open[full]; return `<button class="tn dir" data-act="p-dir" data-dir="${esc(full)}"><span class="chev ${open ? 'open' : ''}">${ic('chev', 10, 2.4)}</span><span class="fi">${ic('folder', 14)}</span><span class="nm">${esc(it.d.replace(/\/$/, ''))}</span>${it.lock ? LOCK : `<span class="cnt">${it.c.length}</span>`}</button>${open && it.c.length ? `<div class="kids">${treeHtml(it.c, full)}</div>` : ''}`; }).join('');
  const fh = files.map((it) => { const full = pre + it.d; return `<button class="tn ${full === PS.file && PS.view === 'file' ? 'on' : ''}" data-act="p-file" data-file="${esc(full)}"><span style="width:10px"></span><span class="ext">${EXT[it.k]}</span><span class="nm">${esc(it.d)}</span>${it.lock ? LOCK : ''}</button>`; }).join('');
  return dh + (dirs.length && files.length ? '<div class="tsep"></div>' : '') + fh;
}
const blockHtml = (l) => { const e = esc(l).replace(/`([^`]+)`/g, '<code>$1</code>'); if (l.startsWith('# ')) return `<h1>${e.slice(2)}</h1>`; if (l.startsWith('## ')) return `<h2>${e.slice(3)}</h2>`; if (l.startsWith('- ')) return `<div class="li"><span>${e.slice(2)}</span></div>`; if (l.trim() === '') return '<div style="height:10px"></div>'; return `<div>${e}</div>`; };
function docPane(f) {
  if (!f) return '<div class="empty">Select a file.</div>';
  if (f.k === 'code') return `<div class="codev">${f.t.split('\n').map((l, i) => `<div><span class="n">${i + 1}</span><span>${esc(l).replace(/\b(def|return|from|import|print)\b/g, '<span class="k">$1</span>')}</span></div>`).join('')}</div>`;
  if (f.lock) return `<div class="doc"><div class="card" style="margin-bottom:16px"><div class="row amb">${ic('lock', 14)}<b style="font-size:12.5px">Immutable evidence</b></div><div class="small sub" style="margin-top:4px">Tandem and every agent can read and cite this file, never change it.</div></div><pre class="mono" style="font-size:12.5px;line-height:1.75;color:var(--sub);white-space:pre-wrap">${esc(f.t)}</pre></div>`;
  const lines = f.t.split('\n');
  return `<div class="doc">${lines.map((l, i) => i === PS.edit ? `<textarea class="bed" data-i="${i}" rows="1">${esc(l)}</textarea>` : `<div class="blk ${PS.hl && PS.hl.file === PS.file && PS.hl.line === i ? 'hl' : ''}" data-act="p-edit" data-i="${i}">${PS.hl && PS.hl.file === PS.file && PS.hl.line === i ? `<span class="hl-tag">Last change · ${esc(PS.hl.tag || 'edited')}</span>` : ''}${blockHtml(l)}</div>`).join('')}<div class="tiny muted" style="margin-top:22px">Click a line to edit it. Enter adds a line, Esc closes. Saved to disk as Markdown.</div></div>`;
}
function graphSvg() {
  const p = proj(); const n = [[400, 220, 'var(--text)', p.name, 16, null], [230, 110, 'var(--accent)', 'satzung.md', 10, 'context/satzung.md'], [570, 100, 'var(--accent)', 'mitglieder-faq.md', 10, 'context/mitglieder-faq.md'], [200, 330, 'var(--green)', 'antwort-mitglied', 9, 'skills/antwort-mitglied/SKILL.md'], [600, 330, 'var(--amber)', 'beitraege.py', 9, 'code/beitraege.py'], [400, 60, 'var(--accent)', 'vereinsfest-2027', 9, 'research/vereinsfest-2027.md'], [400, 395, '#888', 'protokoll (raw)', 9, 'sources/protokoll-2026-11.pdf'], [100, 215, 'var(--green)', 'AGENTS.md', 9, 'AGENTS.md'], [700, 215, '#EC4899', 'Inbox: Beitrag 2027', 9, null], [640, 40, '#10B981', 'Calendar: Vorstand', 9, null]];
  const e = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [1, 2], [1, 6], [3, 1], [8, 2], [8, 1], [9, 5], [9, 0]];
  return `<div class="graph"><svg viewBox="0 0 800 440">${e.map(([a, b]) => `<line x1="${n[a][0]}" y1="${n[a][1]}" x2="${n[b][0]}" y2="${n[b][1]}" stroke="var(--line2)"/>`).join('')}${n.map((x) => `<g ${x[5] ? `data-act="p-file" data-file="${esc(x[5])}" style="cursor:pointer"` : ''}><circle cx="${x[0]}" cy="${x[1]}" r="${x[4]}" fill="${x[2]}" opacity=".9"/><text x="${x[0]}" y="${x[1] + x[4] + 14}" text-anchor="middle" fill="var(--sub)" font-size="11" font-family="Martian Mono, monospace">${esc(x[3])}</text></g>`).join('')}</svg><div style="position:absolute;left:18px;top:14px" class="pill">Notes · skills · code · inbox · calendar links. Click a node to open it.</div></div>`;
}
J.page('projects', {
  title: 'Projects / Second Brain', icon: 'folder', flush: true, sub: () => esc(proj()?.name || 'Workspace projects'),
  badge: () => ({ v: PL().length }),
  onGo: (o) => {
    if (!proj()) { PS.proj = PL()[0]?.id; PS.file = firstFile(tree()); }
    if (o.p && PL().find((x) => x.id === o.p)) { PS.proj = o.p; PS.file = firstFile(tree()); PS.edit = -1; PS.view = 'file'; }
    PS.hl = null;
    if (o.file) { if (o.line != null) PS.hl = { file: o.file, line: +o.line, scrolled: false, tag: (J.recent.find((r) => r.p === PS.proj && r.file === o.file) || {}).why }; PS.file = o.file; PS.view = 'file'; const parts = o.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); }
    else if (proj() && !find(tree(), PS.file)) { PS.file = firstFile(tree()); }
  },
  actions: () => !proj() ? `<button class="btn sm p" data-dlg="project">${ic('plus', 13)}New project</button>` : `<div class="seg sm"><button class="${PS.view === 'file' ? 'on' : ''}" data-act="p-view" data-v="file">${ic('doc', 12)}Note</button><button class="${PS.view === 'graph' ? 'on' : ''}" data-act="p-view" data-v="graph">${ic('share', 12)}Graph</button></div><button class="btn sm" data-dlg="agent" data-project="${esc(PS.proj)}">${ic('bot', 13)}Spawn agent</button><button class="btn sm p" data-dlg="note">${ic('plus', 13)}New</button>`,
  askPh: 'Ask about this folder… e.g. “what’s still open for the Vereinsfest?”',
  render() {
    if (!proj()) {
      return `<div style="flex:1;display:flex;align-items:center;justify-content:center;padding:32px"><div class="card" style="max-width:380px;width:100%;text-align:center;padding:28px 24px;display:flex;flex-direction:column;align-items:center;gap:12px"><div style="width:42px;height:42px;border-radius:12px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center">${ic('folder', 20)}</div><h3 style="margin:0;font-size:15px">No projects yet</h3><p class="small sub" style="margin:0;line-height:1.5">Create a project folder with <span class="mono">context/</span>, <span class="mono">research/</span>, <span class="mono">sources/</span> and <span class="mono">AGENTS.md</span>.</p><button class="btn p" style="margin-top:4px" data-dlg="project">${ic('plus', 13)}New project</button></div></div>`;
    }
    const items = tree();
    if (!find(items, PS.file)) PS.file = firstFile(items);
    const f = find(items, PS.file), parts = (PS.file || '').split('/').filter(Boolean), i = PL().findIndex((p) => p.id === PS.proj);
    J.setCtx({ activeView: 'projects', selection: { type: 'file', project: proj().name, path: PS.file, label: PS.file } });
    return `<div class="ptree"><div class="ptree-h"><span class="row" style="gap:9px">${J.projects.mono(proj(), i, 22)}<b style="font-size:13.5px">${esc(proj().name)}</b></span><span class="row" style="gap:2px"><button class="ib sm" data-dlg="folder" title="New folder">${ic('folder', 14)}</button><button class="ib sm" data-dlg="note" title="New note, skill or code file">${ic('plus', 14)}</button></span></div><div class="ptree-b" data-keep="pt">${treeHtml(tree(), '')}</div></div>
      <div class="pdoc"><div class="pdoc-h"><div class="crumb"><span>${esc(proj().name)}</span>${parts.map((x, k) => `<span class="muted">/</span>${k === parts.length - 1 ? `<b>${esc(x)}</b>` : `<span>${esc(x)}</span>`}`).join('')}</div><span class="row" style="gap:6px">${f && f.k === 'md' && !f.lock ? `<button class="btn xs" data-act="p-ctx" title="Pin this file as the context a project agent reads first in every run">${ic('pin', 11)}Use as agent context</button>` : ''}<span class="pill ${f?.lock ? 'y' : 'g'}">${f?.lock ? `${ic('lock', 10)}Read-only` : `<span class="dot g"></span>Synced to disk`}</span></span></div>
      <div class="pane" data-keep="pp">${PS.view === 'graph' ? graphSvg() : docPane(f)}</div></div>`;
  },
  after(st) {
    const highlighted = st.querySelector('.blk.hl');
    if (highlighted && PS.hl && !PS.hl.scrolled) {
      PS.hl.scrolled = true;
      highlighted.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    const ta = st.querySelector('.bed'); if (!ta) return;
    const f = find(tree(), PS.file); const lines = f.t.split('\n');
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }; fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.addEventListener('input', fit);
    const commit = () => { lines.splice(+ta.dataset.i, 1, ...ta.value.split('\n')); f.t = lines.join('\n'); };
    const save = () => apply({ entity: 'project_file', op: 'update', id: f.id, data: { t: f.t } });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const i = +ta.dataset.i; commit(); const L = f.t.split('\n'); L.splice(i + 1, 0, ''); f.t = L.join('\n'); PS.edit = i + 1; save().then(() => J.renderStage(true)); } else if (e.key === 'Escape') { e.stopPropagation(); commit(); PS.edit = -1; save().then(() => J.renderStage(true)); } });
    ta.addEventListener('blur', () => { if (PS.edit === +ta.dataset.i) { commit(); PS.edit = -1; save().then(() => J.renderStage(true)); } });
  },
  context: () => { const p = proj(); if (!p) return ''; return `<div class="card"><div class="card-h" style="margin-bottom:6px"><span class="lbl">Triage keywords</span><button class="btn xs" data-dlg="kw">${ic('plus', 10)}Add</button></div><div class="chips">${p.kw.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div><div class="tiny muted" style="margin-top:7px;line-height:1.5">Scanned by code before any AI. A match routes the message here and drafts use this folder only.</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Project agent</div>${projectAgent(p) ? `<div class="row">${J.avatar(projectAgent(p), 22)}<b style="font-size:12.5px" class="sp">${esc(projectAgent(p).name)}</b><span class="pill g">sandboxed</span></div><div class="tiny muted" style="margin-top:6px;line-height:1.5">Reads this folder, writes only to <span class="mono">research/</span>. Network: default deny.</div>` : `<button class="btn sm a" data-dlg="agent" data-project="${esc(p.id)}" style="width:100%">${ic('bot', 13)}Spawn project agent</button>`}</div>
    ${p.id === 'verein' ? `<div class="card"><div class="lbl" style="margin-bottom:6px">Recent inbox matches</div><button class="row" style="width:100%" data-go="inbox" data-thread="t1"><span class="sp small">Beitrag 2027 · Markus</span><span class="score hi">82</span></button><div class="tiny muted" style="margin-top:3px">Draft ready · waiting for your approval</div></div>` : ''}
    <div class="card"><div class="lbl" style="margin-bottom:6px">Folder rules</div><div class="col tiny sub" style="gap:4px"><span><b>context/</b> summarized knowledge, agents read first</span><span><b>research/</b> agent output lands here</span><span><b>sources/</b> evidence, read-only for everyone</span><span><b>skills/</b> SKILL.md how-tos, loaded on demand</span><span><b>code/</b> scripts or a linked repo</span></div></div>`; },
  ask: () => ({ html: 'Open for the Vereinsfest 2027: <b>Zelt, Musik, Genehmigung</b>. Budget 1.800 €. Want me to put it on tonight’s Vorstand agenda?', steps: ['Read research/vereinsfest-2027.md', 'Checked Calendar · Wed 19:00'] }),
  prd: {
    goal: 'Your Orca-style project folders as the agent’s long-term knowledge. Each project is a real folder on disk with the same structure, so Obsidian, Git and every sandboxed agent see the same files.',
    functions: ['Projects listed in the sidebar with color monograms (Orca style)', 'Nested tree: folders first, a separator, then root files (AGENTS.md)', 'Slots: context/ (knowledge), research/ (agent output), sources/ (read-only evidence), skills/ (SKILL.md), code/ (scripts or a linked repo)', 'One editable view: click a line of the rendered Markdown to edit in place', 'Code viewer; Graph view of notes, skills, code, inbox and calendar links', 'Per-project triage keywords + project agent in its own sandbox', 'Dialogs: New project, New folder, New note/skill/code, Spawn agent, Add keyword'],
    data: ['Plain files under ~/Desktop/<Name>/Projekte/<name>/', 'AGENTS.md holds rules + keywords; the app indexes folders for BM25 matching'],
    notify: ['Filed items flash in the tree', '“Synced to disk” state per file'],
    context: ['selection: project, file path → “summarize this file” works'],
    decisions: ['Q8 → A: real folders + built-in Markdown/skill editor + code viewer', 'Feedback: single editable view (no source/preview split), no “Open in VS Code”, theme moved to Settings, separator between folders and files'],
  },
});
J.act['proj'] = (el) => { PS.proj = el.dataset.p; PS.file = firstFile(tree()); PS.view = 'file'; PS.edit = -1; J.refresh(); };
J.act['p-dir'] = (el) => { PS.open[el.dataset.dir] = !PS.open[el.dataset.dir]; J.renderStage(true); };
J.act['p-file'] = (el) => { PS.file = el.dataset.file; PS.view = 'file'; PS.edit = -1; const parts = PS.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); J.refresh(); };
J.act['p-view'] = (el) => { PS.view = el.dataset.v; J.refresh(); };
J.act['p-edit'] = (el) => { PS.edit = +el.dataset.i; J.renderStage(true); };
J.dlg('project', { page: 'projects', title: 'New project', sub: 'Creates a real folder with context, research, sources, skills, code and AGENTS.md.', tool: 'create_project(name, path, keywords[])', ok_label: 'Create', fields: () => [{ k: 'n', label: 'Name', ph: 'e.g. Hausbau' }, { k: 'path', label: 'Folder on disk', val: (J.profile?.projectsRoot || J.profile?.secondBrainRoot || '~/Desktop/Projekte').replace(/\/?$/, '/') }, { k: 'kw', label: 'Triage keywords', ph: 'comma separated' }], async ok(v) { if (!v.n) return false; const { id } = await apply({ entity: 'project', op: 'insert', data: { name: v.n, mono: v.n.slice(0, 2).toUpperCase(), kw: v.kw ? v.kw.split(',').map((x) => x.trim()) : [v.n], agent: null } }); await Promise.all(scaffold(id, v.n)); J.go('projects', { p: id }); J.toast({ kind: 'ok', title: 'Project created', body: `${v.n} · folder structure ready` }); } });
J.dlg('folder', { page: 'projects', title: 'New folder', tool: 'create_folder(project, path, kind)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. vorlagen' }, { k: 'in', label: 'Inside', type: 'select', opts: ['(root)', 'context/', 'research/', 'skills/', 'code/'] }, { k: 'kind', label: 'Holds', type: 'seg', opts: ['Markdown', 'Skills', 'Code'], val: 'Markdown' }], async ok(v) { if (!v.n) return false; const inside = v.in !== '(root)' && tree().some((x) => x.d === v.in) ? v.in : ''; await addFile(PS.proj, inside + v.n.replace(/\/?$/, '/'), { k: 'dir' }); J.refresh(); J.toast({ kind: 'ok', title: 'Folder created', body: `${proj().name}/${v.in === '(root)' ? '' : v.in}${v.n}/` }); } });
J.dlg('note', { page: 'projects', title: 'New note, skill or code file', tool: 'create_file(project, path, type, content?)', fields: [{ k: 'type', label: 'Type', type: 'seg', opts: [['md', 'Markdown note'], ['skill', 'Skill'], ['code', 'Code']], val: 'md' }, { k: 'n', label: 'File name', ph: 'e.g. antwort-austritt.md' }, { k: 'in', label: 'Folder', type: 'select', opts: ['context/', 'research/', 'skills/', 'code/', '(root)'] }], async ok(v) {
  const name = v.n || (v.type === 'skill' ? 'neuer-skill' : v.type === 'code' ? 'script.py' : 'notiz.md'); const path = v.in !== '(root)' && tree().some((x) => x.d === v.in) ? v.in : '';
  if (v.type === 'skill') { const slug = name.replace(/\.md$/, ''), dir = `skills/${slug}/`; if (!tree().some((x) => x.d === 'skills/')) await addFile(PS.proj, 'skills/', { k: 'dir' }); await addFile(PS.proj, dir, { k: 'dir' }); await addFile(PS.proj, dir + 'SKILL.md', { k: 'skill', t: `# ${slug}\n\nWhat this skill does.\n\n## Steps\n- ` }); PS.open['skills/'] = true; PS.open[dir] = true; PS.file = dir + 'SKILL.md'; }
  else { await addFile(PS.proj, path + name, { k: v.type, t: v.type === 'code' ? '# new file\n' : `# ${name.replace(/\.md$/, '')}\n\n` }); PS.open[path] = true; PS.file = path + name; }
  PS.view = 'file'; J.refresh(); J.toast({ kind: 'ok', title: 'File created', body: `${proj().name}/${PS.file}` }); } });
J.dlg('kw', { page: 'projects', title: 'Add triage keyword', tool: 'add_keyword(project, keyword, weight)', fields: [{ k: 'k', label: 'Keyword', ph: 'e.g. Mahnung' }, { k: 'w', label: 'Weight', type: 'seg', opts: [['40', '+40 priority'], ['20', '+20 relevant'], ['-40', '−40 noise']], val: '20' }], async ok(v) { if (!v.k) return false; const p = proj(); await apply({ entity: 'project', op: 'update', id: p.id, data: { kw: [...p.kw, v.k] } }); await apply({ entity: 'triage_rule', op: 'insert', data: { kw: v.k, where: 'subject or body', w: +v.w, route: p.name } }); J.refresh(); J.toast({ kind: 'ok', title: 'Keyword added', body: `“${v.k}” ${+v.w > 0 ? '+' : ''}${v.w} → ${proj().name}` }); } });
// T19.8: pin the open file as an agent's context (agents.set_context), or spawn a project agent that starts with it.
J.act['p-ctx'] = () => {
  const agents = J.agents.filter((a) => a.project === PS.proj && a.harness);
  if (!agents.length) return J.dialog('agent', { project: PS.proj, context: PS.file });
  J.dialog('agent-context', { path: PS.file });
};
J.dlg('agent-context', {
  page: 'projects', title: 'Use as agent context', tool: 'agents.set_context(id, path)', ok_label: 'Pin as context',
  sub: (d) => `The agent reads <span class="mono">${esc(d.path)}</span> first in every run. It stays read-only for the agent.`,
  fields: () => [{ k: 'agent', label: 'Agent', type: 'select', opts: [...J.agents.filter((a) => a.project === PS.proj && a.harness).map((a) => [a.id, a.name]), ['__new', 'Spawn a new project agent…']] }],
  async ok(v, d) {
    if (v.agent === '__new') { setTimeout(() => J.dialog('agent', { project: PS.proj, context: d.path }), 0); return; }
    let r;
    try { r = await request('agents.set_context', { id: v.agent, path: d.path }); } catch (error) { J.toast({ kind: 'warn', title: 'Could not pin the file', body: error?.message || String(error) }); return false; }
    await refresh('agent', 'card');
    J.toast({ kind: 'ok', title: r.card ? 'Approval needed' : 'Context pinned', body: r.card ? 'The file is outside the project: approve access in Prepared for you.' : `${d.path} opens every run of ${(J.agents.find((a) => a.id === v.agent) || {}).name || v.agent}.` });
  },
});
