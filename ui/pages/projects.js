// Projects / Second Brain: real project folders (entities `project`, `project_file`, `recent_file`).
import { J } from '../core.js';
import { apply, read, refresh, request } from '../brain.js';
import { renderDocumentBlock, splitDocumentBlocks } from '../markdown.js';

const { ic, esc } = J;
const L = (de, en) => (J.lang() === 'de' ? de : en);
const projectsRoot = () => (J.profile?.projectsRoot || J.profile?.secondBrainRoot || '~/Tandem/Projekte').replace(/\/?$/, '');

const COLORS = [['#0F766E', '#14B8A6'], ['#4338CA', '#818CF8'], ['#9D174D', '#F472B6'], ['#B45309', '#FBBF24'], ['#15803D', '#4ADE80'], ['#1D4ED8', '#60A5FA'], ['#7C2D12', '#FB923C'], ['#6D28D9', '#C4B5FD']];
const PS = { proj: 'verein', file: 'AGENTS.md', view: 'file', docMode: 'read', docPrintA4: false, xlsxSheet: 0, zoom: 1, open: { 'context/': true, 'research/': true, 'deliverables/': true, 'assets/': true, 'skills/': true, 'skills/antwort-mitglied/': true, 'code/': true, 'sources/': false }, edit: -1 };
const docPreviewCache = new Map(); // `${project}|${path}` -> preview payload | { error }
const docPreviewPending = new Map();
const DOC_FILE_KINDS = new Set(['pdf', 'docx', 'xlsx', 'pptx']);
const docKey = (project, path) => `${project}|${path}`;
function loadDocPreview(project, path) {
  const key = docKey(project, path);
  if (docPreviewCache.has(key)) return Promise.resolve(docPreviewCache.get(key));
  if (docPreviewPending.has(key)) return docPreviewPending.get(key);
  const p = request('files.preview', { project, path })
    .then((res) => { docPreviewCache.set(key, res); return res; })
    .catch((err) => { const e = { error: err?.message || 'Vorschau konnte nicht geladen werden' }; docPreviewCache.set(key, e); return e; })
    .finally(() => docPreviewPending.delete(key));
  docPreviewPending.set(key, p);
  return p;
}
const assetCache = new Map(); // `${project}|${base}|${src}` -> { dataUrl, sizeLabel, name, path } | { error }
const assetPending = new Map();
const SAFE_DIRECT_IMG = /^(https?:\/\/|data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,)/i;
const assetKey = (project, path, base = '') => `${project}|${base}|${path}`;
const cachedAsset = (project, path, base = '') => assetCache.get(assetKey(project, path, base)) || assetCache.get(assetKey(project, path, '')) || null;

function loadProjectAsset(project, path, base = '') {
  const key = assetKey(project, path, base);
  if (assetCache.has(key)) return Promise.resolve(assetCache.get(key));
  if (assetPending.has(key)) return assetPending.get(key);
  const p = request('workspace.read_asset', { project, path, base })
    .then((res) => { assetCache.set(key, res); if (res?.path) assetCache.set(assetKey(project, res.path, ''), res); return res; })
    .catch((err) => { const e = { error: err?.message || 'Image could not be loaded' }; assetCache.set(key, e); return e; })
    .finally(() => assetPending.delete(key));
  assetPending.set(key, p);
  return p;
}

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
const projectImages = (project = PS.proj) => read('project_file').filter((x) => x.project === project && x.k === 'img');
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
const EXT = { md: 'MD', skill: 'SKILL', code: 'CODE', pdf: 'PDF', docx: 'DOCX', xlsx: 'XLSX', pptx: 'PPTX', img: 'IMG' };
const LOCK = `<span style="color:var(--amber)">${ic('lock', 11)}</span>`;
function treeHtml(items, pre) {
  const dirs = items.filter((x) => x.k === 'dir'), files = items.filter((x) => x.k !== 'dir');
  const dh = dirs.map((it) => { const full = pre + it.d, open = !!PS.open[full]; return `<button class="tn dir" data-act="p-dir" data-dir="${esc(full)}"><span class="chev ${open ? 'open' : ''}">${ic('chev', 10, 2.4)}</span><span class="fi">${ic('folder', 14)}</span><span class="nm">${esc(it.d.replace(/\/$/, ''))}</span><span class="cnt">${it.c.length}</span></button>${open && it.c.length ? `<div class="kids">${treeHtml(it.c, full)}</div>` : ''}`; }).join('');
  const fh = files.map((it) => { const full = pre + it.d; return `<button class="tn ${full === PS.file && PS.view === 'file' ? 'on' : ''}" data-act="p-file" data-file="${esc(full)}"><span style="width:10px"></span><span class="ext ${esc(it.k)}">${EXT[it.k] || 'FILE'}</span><span class="nm">${esc(it.d)}</span>${it.lock ? LOCK : ''}</button>`; }).join('');
  return dh + (dirs.length && files.length ? '<div class="tsep"></div>' : '') + fh;
}

function imageViewerHtml(f) {
  const cached = cachedAsset(PS.proj, f.path, '');
  const imgs = projectImages(PS.proj);
  const meta = cached?.sizeLabel ? `${f.path} · ${cached.sizeLabel}` : (f.t || f.path);
  const stageBody = cached?.dataUrl
    ? `<img src="${esc(cached.dataUrl)}" alt="${esc(f.d)}" style="transform:scale(${PS.zoom})">`
    : cached?.error
      ? `<div class="p-img-err">${esc(cached.error)}</div>`
      : `<div class="md-fig-load" data-asset-slot="${esc(f.path)}" data-asset-kind="viewer">Loading image…</div>`;
  const strip = imgs.length > 1
    ? `<div class="p-thumbs-wrap"><div class="lbl" style="margin-bottom:8px">Images in this project (${imgs.length})</div><div class="p-thumbs">${imgs.map((im) => {
      const c = cachedAsset(PS.proj, im.path, '');
      const thumb = c?.dataUrl
        ? `<img src="${esc(c.dataUrl)}" alt="${esc(im.path)}">`
        : `<div class="md-fig-load" data-asset-slot="${esc(im.path)}" data-asset-kind="thumb">…</div>`;
      return `<button class="p-thumb ${im.path === f.path ? 'on' : ''}" data-act="p-file" data-file="${esc(im.path)}"><div class="p-thumb-img">${thumb}</div><div class="p-thumb-meta"><span>${esc(im.path.split('/').pop())}</span><small>${esc(im.path.includes('/') ? im.path.slice(0, im.path.lastIndexOf('/') + 1) : '')}</small></div></button>`;
    }).join('')}</div></div>`
    : '';
  return `<div class="p-img-viewer">
    ${f.lock ? `<div class="card"><div class="row amb">${ic('lock', 14)}<b style="font-size:12.5px">Immutable evidence</b></div><div class="small sub" style="margin-top:4px">Tandem and every agent can read and cite this image, never change it.</div></div>` : ''}
    <div class="p-img-bar">
      <div class="p-img-info"><b>${esc(f.d)}</b><span class="tiny muted mono">${esc(meta)}</span></div>
      <div class="row" style="gap:5px">
        <button class="btn xs ${PS.zoom === 1 ? 'a' : ''}" data-act="p-zoom" data-z="1">Fit</button>
        <button class="btn xs ${PS.zoom === 1.25 ? 'a' : ''}" data-act="p-zoom" data-z="1.25">125%</button>
        <button class="btn xs ${PS.zoom === 1.5 ? 'a' : ''}" data-act="p-zoom" data-z="1.5">150%</button>
        <button class="btn xs" data-act="p-img-open" data-open-img="${esc(f.path)}" data-img-title="${esc(f.d)}">Lightbox</button>
      </div>
    </div>
    <div class="p-img-stage" data-act="p-img-open" data-open-img="${esc(f.path)}" data-img-title="${esc(f.d)}">${stageBody}</div>
    ${strip}
  </div>`;
}

function officeViewerHtml(f) {
  const key = docKey(PS.proj, f.path);
  const pv = docPreviewCache.get(key);
  const lockBanner = f.lock ? `<div class="card" style="max-width:820px;margin:0 auto 14px"><div class="row amb">${ic('lock', 14)}<b style="font-size:12.5px">Immutable evidence (sources/)</b></div><div class="small sub" style="margin-top:4px">Tandem und alle Agenten können diese Datei lesen und zitieren, aber niemals verändern.</div></div>` : '';
  if (!pv) {
    loadDocPreview(PS.proj, f.path).then(() => { if (PS.file === f.path) J.renderStage(true); });
    return `${lockBanner}<div class="empty">Lade native Dokument-Vorschau für <b>${esc(f.d)}</b>…</div>`;
  }
  if (pv.error) {
    return `${lockBanner}<div class="doc"><div class="card"><b>${esc(f.d)}</b><div class="small sub" style="margin-top:6px">${esc(pv.error)}</div><button class="btn sm" style="margin-top:10px" data-act="p-open-mac">Auf Mac öffnen ↗</button></div></div>`;
  }
  const kind = (pv.kind || f.k || 'pdf').toLowerCase();
  if (kind === 'pptx') {
    const slides = Array.isArray(pv.slides) ? pv.slides : [];
    return `${lockBanner}<div class="slide-stack">${slides.length ? slides.map((s) => `<div class="slide-card">
      <div class="slide-stage">
        ${s.eyebrow ? `<div class="slide-eyebrow">${esc(s.eyebrow)}</div>` : ''}
        <div class="slide-title">${esc(s.title || `Folie ${s.index}`)}</div>
        ${(s.bullets || []).length ? `<ul class="slide-bullets">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        <span class="slide-num">${esc(String(s.index))} / ${esc(String(slides.length))}</span>
      </div>
      ${s.notes ? `<div class="slide-notes"><b>Sprechernotizen</b>${esc(s.notes)}</div>` : ''}
    </div>`).join('') : '<div class="empty">Keine Folieninhalte gefunden.</div>'}</div>`;
  }
  if (kind === 'xlsx') {
    const sheets = Array.isArray(pv.sheets) ? pv.sheets : [];
    const activeIdx = Math.min(PS.xlsxSheet || 0, Math.max(0, sheets.length - 1));
    const sheet = sheets[activeIdx] || { name: 'Tabelle', rows: [], formulas: {} };
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const fxEntries = Object.entries(sheet.formulas || {});
    const fxText = fxEntries.length ? fxEntries.slice(0, 3).map(([k, v]) => `${k} = ${v}`).join('  ·  ') : `${rows.length} Zeilen · ${sheet.name}`;
    return `${lockBanner}<div class="xlsx-wrap">
      ${sheets.length > 1 ? `<div class="xlsx-tabs">${sheets.map((sh, idx) => `<button class="chip ${idx === activeIdx ? 'on' : ''}" data-act="p-xlsx-sheet" data-i="${idx}">${esc(sh.name)}</button>`).join('')}</div>` : ''}
      <div class="fx-bar"><b>fx</b><span>${esc(fxText)}</span></div>
      <div class="xlsx-scroll"><table class="xlsx-tbl">${rows.map((r, ri) => `<tr>${r.map((cell) => ri === 0 ? `<th>${esc(cell)}</th>` : `<td class="${/^-?[\d.,€%\s]+$/.test(cell) ? 'num' : ''}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</table></div>
    </div>`;
  }
  const pages = Array.isArray(pv.pages) ? pv.pages : [{ page: 1, text: pv.text || f.t || '' }];
  return `${lockBanner}<div class="page-stack">${pages.map((pg) => `<div class="dark-doc-sheet ${PS.docPrintA4 ? 'print-a4' : ''}">
    <div class="sheet-eyebrow"><span>${esc(pv.projectName || proj()?.name || '')} · ${esc(kind.toUpperCase())}</span><span>Seite ${pg.page} / ${pages.length}</span></div>
    ${Array.isArray(pg.blocks) && pg.blocks.length
      ? pg.blocks.map((b) => b.type === 'heading' ? `<div class="sheet-blk-h">${esc(b.text)}</div>` : `<p class="sheet-blk-p">${esc(b.text)}</p>`).join('')
      : `<div class="sheet-body">${esc(pg.text || '')}</div>`}
    ${Array.isArray(pg.tables) && pg.tables.length ? pg.tables.map((t) => `<div class="xlsx-scroll" style="margin-top:12px"><table class="xlsx-tbl">${t.map((r, ri) => `<tr>${r.map((c) => ri === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`).join('') : ''}
    <div class="sheet-foot"><span>${esc(pv.name || f.d)}</span><span>Seite ${pg.page} von ${pages.length}</span></div>
  </div>`).join('')}</div>`;
}

function docPane(f) {
  if (!f) return '<div class="empty">Select a file.</div>';
  if (f.k === 'img') return imageViewerHtml(f);
  if (DOC_FILE_KINDS.has(f.k)) return officeViewerHtml(f);
  if (f.k === 'code') return `<div class="codev">${(f.t || '').split('\n').map((l, i) => `<div><span class="n">${i + 1}</span><span>${esc(l).replace(/\b(def|return|from|import|print)\b/g, '<span class="k">$1</span>')}</span></div>`).join('')}</div>`;
  if (f.lock) return `<div class="doc"><div class="card" style="margin-bottom:16px"><div class="row amb">${ic('lock', 14)}<b style="font-size:12.5px">Immutable evidence</b></div><div class="small sub" style="margin-top:4px">Tandem and every agent can read and cite this file, never change it.</div></div><pre class="mono" style="font-size:12.5px;line-height:1.75;color:var(--sub);white-space:pre-wrap">${esc(f.t)}</pre></div>`;

  const resolveImage = (src) => {
    const c = cachedAsset(PS.proj, src, PS.file);
    return c?.dataUrl || null;
  };
  const blocks = splitDocumentBlocks(f.t || '');
  if (PS.docMode === 'split') {
    return `<div class="doc-split">
      <div class="doc-split-ed"><textarea class="doc-raw" data-doc-split spellcheck="false">${esc(f.t || '')}</textarea></div>
      <div class="doc-split-pv"><div class="doc doc-md">${blocks.map((b, i) => `<div class="blk" data-i="${i}">${renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: false })}</div>`).join('')}</div></div>
    </div>`;
  }

  return `<div class="doc doc-md">${blocks.map((b, i) => {
    const isHl = PS.hl && PS.hl.file === PS.file && PS.hl.line >= b.startLine && PS.hl.line <= b.endLine;
    if (i === PS.edit) return `<textarea class="bed" data-i="${i}" rows="2">${esc(b.raw)}</textarea>`;
    const isImg = b.kind === 'img';
    const act = isImg ? '' : `data-act="p-edit"`;
    const rendered = renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: true });
    return `<div class="blk ${isImg ? 'blk-img' : ''} ${isHl ? 'hl' : ''}" ${act} data-i="${i}">${isHl ? `<span class="hl-tag">Last change · ${esc(PS.hl.tag || 'edited')}</span>` : ''}${rendered}</div>`;
  }).join('')}<div class="tiny muted" style="margin-top:22px">Click any block to edit (Esc or ⌘↵ saves). Switch to Split for full Markdown editing.</div></div>`;
}

function hydrateAssets(st) {
  const slots = [...st.querySelectorAll('[data-asset-slot]')];
  if (!slots.length) return;
  const project = PS.proj, file = PS.file;
  for (const slot of slots) {
    const src = slot.dataset.assetSlot;
    const kind = slot.dataset.assetKind || 'inline';
    if (!src || SAFE_DIRECT_IMG.test(src)) continue;
    loadProjectAsset(project, src, kind === 'inline' ? file : '').then((res) => {
      if (!slot.isConnected || PS.proj !== project || PS.file !== file) return;
      if (res?.dataUrl) {
        const img = document.createElement('img');
        img.src = res.dataUrl;
        img.alt = res.name || src;
        if (kind === 'viewer') img.style.transform = `scale(${PS.zoom})`;
        else img.loading = 'lazy';
        slot.replaceWith(img);
        if (kind === 'viewer' && res.sizeLabel) {
          const info = st.querySelector('.p-img-info .mono');
          if (info) info.textContent = `${res.path || src} · ${res.sizeLabel}`;
        }
      } else {
        slot.className = 'p-img-err';
        slot.textContent = res?.error || `Image not found: ${src}`;
      }
    });
  }
}

async function openImageLightbox(src, title) {
  let url = SAFE_DIRECT_IMG.test(src) ? src : cachedAsset(PS.proj, src, PS.file)?.dataUrl;
  let label = title || src.split('/').pop() || 'Image';
  if (!url) {
    const res = await loadProjectAsset(PS.proj, src, PS.file);
    if (!res?.dataUrl) { J.toast({ kind: 'warn', title: 'Image unavailable', body: res?.error || src }); return; }
    url = res.dataUrl;
    if (res.sizeLabel) label = `${label} · ${res.sizeLabel}`;
  }
  const dlg = document.createElement('dialog');
  dlg.className = 'p-lightbox';
  dlg.setAttribute('aria-label', label);
  dlg.innerHTML = `<div class="p-lb-h"><div><b>${esc(label)}</b><span class="tiny muted mono" style="display:block">${esc(src)}</span></div><form method="dialog"><button class="btn sm">Close</button></form></div>
    <div class="p-lb-b"><img src="${esc(url)}" alt="${esc(label)}"></div>`;
  dlg.addEventListener('close', () => dlg.remove(), { once: true });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(dlg);
  dlg.showModal();
}

J.page('projects', {
  title: 'Projekte', icon: 'folder', flush: true, sub: () => esc(proj()?.name || 'Workspace projects'),
  badge: () => ({ v: PL().length }),
  onGo: (o) => {
    if (!proj()) { PS.proj = PL()[0]?.id; PS.file = firstFile(tree()); }
    if (o.p && PL().find((x) => x.id === o.p)) { PS.proj = o.p; PS.file = firstFile(tree()); PS.edit = -1; PS.view = 'file'; PS.zoom = 1; }
    PS.hl = null;
    if (o.file) { if (o.line != null) PS.hl = { file: o.file, line: +o.line, scrolled: false, tag: (J.recent.find((r) => r.p === PS.proj && r.file === o.file) || {}).why }; PS.file = o.file; PS.view = 'file'; PS.zoom = 1; const parts = o.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); }
    else if (proj() && !find(tree(), PS.file)) { PS.file = firstFile(tree()); }
  },
  actions: () => !proj() ? `<button class="btn sm p" data-dlg="project">${ic('plus', 13)}New project</button>` : `<button class="btn sm" data-dlg="agent" data-project="${esc(PS.proj)}">${ic('bot', 13)}Spawn agent</button><button class="btn sm p" data-dlg="note">${ic('plus', 13)}New</button>`,
  askPh: 'Ask about this folder… e.g. “what’s still open for the Vereinsfest?”',
  render() {
    if (!proj()) {
      return `<div style="flex:1;display:flex;align-items:center;justify-content:center;padding:32px"><div class="card" style="max-width:380px;width:100%;text-align:center;padding:28px 24px;display:flex;flex-direction:column;align-items:center;gap:12px"><div style="width:42px;height:42px;border-radius:12px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center">${ic('folder', 20)}</div><h3 style="margin:0;font-size:15px">No projects yet</h3><p class="small sub" style="margin:0;line-height:1.5">Create a project folder with <span class="mono">context/</span>, <span class="mono">research/</span>, <span class="mono">sources/</span> and <span class="mono">AGENTS.md</span>.</p><button class="btn p" style="margin-top:4px" data-dlg="project">${ic('plus', 13)}New project</button></div></div>`;
    }
    const p = proj();
    const items = tree();
    if (!find(items, PS.file)) PS.file = firstFile(items);
    const f = find(items, PS.file), parts = (PS.file || '').split('/').filter(Boolean), i = PL().findIndex((x) => x.id === PS.proj);
    const isEditableMd = !!(f && (f.k === 'md' || f.k === 'skill') && !f.lock);
    const isOfficeDoc = !!(f && DOC_FILE_KINDS.has(f.k));
    const isPrintToggle = !!(f && (f.k === 'pdf' || f.k === 'docx'));
    const statusPill = p.missing
      ? `<span class="pill y" data-missing-pill>${ic('folder', 10)}${L('Ordner fehlt', 'Folder missing')}</span>`
      : f?.lock
        ? `<span class="pill y">${ic('lock', 10)}Read-only</span>`
        : `<span class="pill g"><span class="dot g"></span>Synced to disk</span>`;
    const missingBanner = p.missing
      ? `<div class="pmiss-banner" role="status">${ic('folder', 16)}<div class="sp"><b>${L('Ordner fehlt', 'Folder missing')}</b><p>${L(`Der Ordner „${esc(p.folder || p.name)}“ wurde unter <span class="mono">${esc(projectsRoot())}</span> nicht gefunden. Das Projekt bleibt mit seinen Daten erhalten.`, `The folder “${esc(p.folder || p.name)}” was not found under <span class="mono">${esc(projectsRoot())}</span>. Your project and its data are kept.`)}</p></div><button type="button" class="btn xs" data-act="p-resync">${ic('refresh', 11)}${L('Erneut prüfen', 'Check again')}</button></div>`
      : '';
    J.setCtx({ activeView: 'projects', selection: { type: 'file', project: p.name, path: PS.file, label: PS.file } });
    return `<div class="ptree"><div class="ptree-h"><span class="row" style="gap:9px;min-width:0">${J.projects.mono(p, i, 22)}<b style="font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</b></span><span class="row" style="gap:2px;flex-shrink:0"><button class="ib sm" data-dlg="rename-project" title="Rename project" aria-label="Rename project">${ic('pencil', 13)}</button><button class="ib sm" data-dlg="folder" title="New folder">${ic('folder', 14)}</button><button class="ib sm" data-dlg="note" title="New note, skill or code file">${ic('plus', 14)}</button></span></div><div class="ptree-b" data-keep="pt">${treeHtml(tree(), '')}</div></div>
      <div class="pdoc"><div class="pdoc-h"><div class="crumb"><span>${esc(p.name)}</span>${parts.map((x, k) => `<span class="muted">/</span>${k === parts.length - 1 ? `<b>${esc(x)}</b>` : `<span>${esc(x)}</span>`}`).join('')}</div><span class="row" style="gap:6px">${isEditableMd ? `<div class="seg p-mode"><button class="${PS.docMode === 'read' ? 'on' : ''}" data-act="p-docmode" data-v="read">Read</button><button class="${PS.docMode === 'split' ? 'on' : ''}" data-act="p-docmode" data-v="split">Split</button></div>` : ''}${isPrintToggle ? `<div class="seg p-mode"><button class="${!PS.docPrintA4 ? 'on' : ''}" data-act="p-docprint" data-v="dark">Tandem Dark</button><button class="${PS.docPrintA4 ? 'on' : ''}" data-act="p-docprint" data-v="a4">Druck-A4</button></div>` : ''}${isOfficeDoc ? `<button class="btn xs" data-act="p-open-mac">Auf Mac öffnen ↗</button>` : ''}${f && f.k === 'md' && !f.lock ? `<button class="btn xs" data-act="p-ctx" title="Pin this file as the context a project agent reads first in every run">${ic('pin', 11)}Use as agent context</button>` : ''}${statusPill}</span></div>
      ${missingBanner}
      <div class="pane" data-keep="pp">${docPane(f)}</div></div>`;
  },
  after(st) {
    hydrateAssets(st);
    st.querySelectorAll('.md-fig[data-open-img]').forEach((fig) => {
      fig.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        openImageLightbox(fig.dataset.openImg, fig.dataset.imgTitle);
      });
    });
    const highlighted = st.querySelector('.blk.hl');
    if (highlighted && PS.hl && !PS.hl.scrolled) {
      PS.hl.scrolled = true;
      highlighted.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    const splitEd = st.querySelector('[data-doc-split]');
    if (splitEd) {
      const f = find(tree(), PS.file);
      const pv = st.querySelector('.doc-split-pv .doc-md');
      const resolveImage = (src) => cachedAsset(PS.proj, src, PS.file)?.dataUrl || null;
      splitEd.addEventListener('input', () => {
        f.t = splitEd.value;
        if (pv) {
          pv.innerHTML = splitDocumentBlocks(f.t).map((b, i) => `<div class="blk" data-i="${i}">${renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: false })}</div>`).join('');
          hydrateAssets(st);
        }
      });
      const persistSplit = () => apply({ entity: 'project_file', op: 'update', id: f.id, data: { t: f.t } });
      splitEd.addEventListener('blur', persistSplit);
      splitEd.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); persistSplit().then(() => J.toast({ kind: 'ok', title: 'Saved', body: PS.file })); } });
      return;
    }
    const ta = st.querySelector('.bed'); if (!ta) return;
    const f = find(tree(), PS.file);
    const blocks = splitDocumentBlocks(f.t || '');
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(44, ta.scrollHeight) + 'px'; }; fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.addEventListener('input', fit);
    const commit = () => {
      const idx = +ta.dataset.i;
      if (blocks[idx]) blocks[idx].raw = ta.value;
      f.t = blocks.map((b) => b.raw).filter((r) => r.trim() !== '').join('\n\n');
    };
    const save = () => apply({ entity: 'project_file', op: 'update', id: f.id, data: { t: f.t } });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
        e.preventDefault(); e.stopPropagation(); commit(); PS.edit = -1; save().then(() => J.renderStage(true));
      }
    });
    ta.addEventListener('blur', () => { if (PS.edit === +ta.dataset.i) { commit(); PS.edit = -1; save().then(() => J.renderStage(true)); } });
  },
  context: () => { const p = proj(); if (!p) return ''; return `${p.missing ? `<div class="card" style="border-left:3px solid var(--amber)"><div class="row amb" style="margin-bottom:4px">${ic('folder', 13)}<b style="font-size:12.5px">${L('Ordner fehlt', 'Folder missing')}</b></div><div class="tiny sub" style="line-height:1.5">${L(`Erwartet unter <span class="mono">${esc(projectsRoot())}/${esc(p.folder || p.name)}</span>. Daten werden nicht gelöscht.`, `Expected at <span class="mono">${esc(projectsRoot())}/${esc(p.folder || p.name)}</span>. Your data is never deleted.`)}</div><button type="button" class="btn xs" style="margin-top:8px" data-act="p-resync">${ic('refresh', 11)}${L('Erneut prüfen', 'Check again')}</button></div>` : ''}<div class="card"><div class="card-h" style="margin-bottom:6px"><span class="lbl">Triage keywords</span><button class="btn xs" data-dlg="kw">${ic('plus', 10)}Add</button></div><div class="chips">${p.kw.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div><div class="tiny muted" style="margin-top:7px;line-height:1.5">Scanned by code before any AI. A match routes the message here and drafts use this folder only.</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Project agent</div>${projectAgent(p) ? `<div class="row">${J.avatar(projectAgent(p), 22)}<b style="font-size:12.5px" class="sp">${esc(projectAgent(p).name)}</b><span class="pill g">sandboxed</span></div><div class="tiny muted" style="margin-top:6px;line-height:1.5">Reads this folder, writes only to <span class="mono">research/</span>. Network: default deny.</div>` : `<button class="btn sm a" data-dlg="agent" data-project="${esc(p.id)}" style="width:100%">${ic('bot', 13)}Spawn project agent</button>`}</div>
    ${p.id === 'verein' ? `<div class="card"><div class="lbl" style="margin-bottom:6px">Recent inbox matches</div><button class="row" style="width:100%" data-go="inbox" data-thread="t1"><span class="sp small">Beitrag 2027 · Markus</span><span class="score hi">82</span></button><div class="tiny muted" style="margin-top:3px">Draft ready · waiting for your approval</div></div>` : ''}
    <div class="card"><div class="lbl" style="margin-bottom:6px">Folder rules</div><div class="col tiny sub" style="gap:4px"><span><b>context/</b> summarized knowledge, agents read first</span><span><b>research/</b> agent output lands here</span><span><b>sources/</b> evidence, read-only for everyone</span><span><b>skills/</b> SKILL.md how-tos, loaded on demand</span><span><b>code/</b> scripts or a linked repo</span></div></div>`; },
  ask: () => ({ html: 'Open for the Vereinsfest 2027: <b>Zelt, Musik, Genehmigung</b>. Budget 1.800 €. Want me to put it on tonight’s Vorstand agenda?', steps: ['Read research/vereinsfest-2027.md', 'Checked Calendar · Wed 19:00'] }),
  prd: {
    goal: 'Your Orca-style project folders as the agent’s long-term knowledge. Each project is a real folder on disk with the same structure, so Obsidian, Git and every sandboxed agent see the same files.',
    functions: ['Projects listed in the sidebar with color monograms (Orca style)', 'Nested tree: folders first, a separator, then root files (AGENTS.md)', 'Slots: context/ (knowledge), research/ (agent output), sources/ (read-only evidence), skills/ (SKILL.md), code/ (scripts or a linked repo)', 'Rich Markdown rendering with inline block editing, task checklists, tables, code blocks and embedded images', 'Image file viewer with zoom, lightbox and project thumbnail strip', 'Per-project triage keywords + project agent in its own sandbox', 'Dialogs: New project, New folder, New note/skill/code, Spawn agent, Add keyword'],
    data: ['Plain files under ~/Tandem/Projekte/<name>/', 'AGENTS.md holds rules + keywords; the app indexes folders for BM25 matching'],
    notify: ['Filed items flash in the tree', '“Synced to disk” state per file'],
    context: ['selection: project, file path → “summarize this file” works'],
    decisions: ['Q8 → A: real folders + built-in Markdown/skill editor + code viewer', 'Rich block Markdown + scoped project image viewer with lightbox'],
  },
});
J.act['proj'] = (el) => { PS.proj = el.dataset.p; PS.file = firstFile(tree()); PS.view = 'file'; PS.edit = -1; PS.zoom = 1; J.refresh(); };
J.act['p-dir'] = (el) => { PS.open[el.dataset.dir] = !PS.open[el.dataset.dir]; J.renderStage(true); };
J.act['p-file'] = (el) => { PS.file = el.dataset.file; PS.view = 'file'; PS.edit = -1; PS.zoom = 1; const parts = PS.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); J.refresh(); };
J.act['p-view'] = (el) => { PS.view = el.dataset.v; J.refresh(); };
J.act['p-docmode'] = (el) => { PS.docMode = el.dataset.v === 'split' ? 'split' : 'read'; PS.edit = -1; J.renderStage(true); };
J.act['p-docprint'] = (el) => { PS.docPrintA4 = el.dataset.v === 'a4'; J.renderStage(true); };
J.act['p-xlsx-sheet'] = (el) => { PS.xlsxSheet = Number(el.dataset.i) || 0; J.renderStage(true); };
J.act['p-open-mac'] = async () => {
  try {
    await request('files.open', { project: PS.proj, path: PS.file });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Öffnen fehlgeschlagen', body: e?.message || String(e) });
  }
};
J.act['p-zoom'] = (el) => { PS.zoom = Number(el.dataset.z) || 1; J.renderStage(true); };
J.act['p-img-open'] = (el) => { openImageLightbox(el.dataset.openImg || '', el.dataset.imgTitle || ''); };
J.act['p-task'] = (el) => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  const blocks = splitDocumentBlocks(f.t || '');
  const bi = Number(el.dataset.blk), li = Number(el.dataset.li);
  if (!blocks[bi]) return;
  const lines = blocks[bi].raw.split('\n');
  if (lines[li] == null) return;
  lines[li] = lines[li].replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, m, b) => `${a}${m === ' ' ? 'x' : ' '}${b}`);
  blocks[bi].raw = lines.join('\n');
  f.t = blocks.map((b) => b.raw).join('\n\n');
  apply({ entity: 'project_file', op: 'update', id: f.id, data: { t: f.t } }).then(() => J.renderStage(true));
};
J.act['p-edit'] = (el) => { PS.edit = +el.dataset.i; J.renderStage(true); };
J.act['p-resync'] = async () => {
  try {
    await request('projects.sync', {});
    await refresh('project', 'project_file');
    J.refresh();
  } catch (err) {
    J.toast({ kind: 'warn', title: L('Abgleich fehlgeschlagen', 'Sync failed'), body: err?.message || String(err) });
  }
};
J.dlg('project', {
  page: 'projects',
  title: () => L('Neues Projekt', 'New project'),
  sub: () => L(`Legt einen echten Ordner unter <span class="mono">${esc(projectsRoot())}/</span> mit <span class="mono">context/</span>, <span class="mono">research/</span>, <span class="mono">sources/</span>, <span class="mono">skills/</span>, <span class="mono">code/</span> und <span class="mono">AGENTS.md</span> an.`, `Creates a real folder under <span class="mono">${esc(projectsRoot())}/</span> with <span class="mono">context/</span>, <span class="mono">research/</span>, <span class="mono">sources/</span>, <span class="mono">skills/</span>, <span class="mono">code/</span> and <span class="mono">AGENTS.md</span>.`),
  tool: 'projects.create(name, keywords[])',
  ok_label: 'Create',
  fields: () => [
    { k: 'n', label: L('Name', 'Name'), ph: L('z. B. Hausbau', 'e.g. Hausbau') },
    { k: 'kw', label: L('Schlagwörter für Posteingang (optional)', 'Triage keywords (optional)'), ph: L('kommagetrennt', 'comma separated') },
  ],
  async ok(v) {
    const name = String(v.n || '').replace(/\s+/g, ' ').trim();
    if (!name) return false;
    const keywords = String(v.kw || '').split(',').map((x) => x.trim()).filter(Boolean);
    let res;
    try {
      res = await request('projects.create', { name, keywords });
    } catch (err) {
      J.toast({ kind: 'warn', title: L('Projekt konnte nicht angelegt werden', 'Could not create project'), body: err?.message || String(err) });
      return false;
    }
    await refresh('project', 'project_file');
    J.go('projects', { p: res.id });
    J.toast({ kind: 'ok', title: L('Projekt angelegt', 'Project created'), body: `${name} · ${L('Ordner auf der Festplatte erstellt', 'folder created on disk')}` });
  },
});
J.dlg('rename-project', { page: 'projects', title: 'Rename project', sub: 'Updates the display name and monogram for this project. Its files and triage keywords stay attached.', tool: 'rename_project(id, name)', ok_label: 'Save name', fields: () => [{ k: 'n', label: 'Project name', val: proj()?.name || '' }], async ok(v) { const name = (v.n || '').trim(); if (!name || !proj()) return false; const p = proj(); await apply({ entity: 'project', op: 'update', id: p.id, data: { name, mono: name.slice(0, 2).toUpperCase() } }); J.refresh(); J.toast({ kind: 'ok', title: 'Project renamed', body: `${p.name} → ${name}` }); } });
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
