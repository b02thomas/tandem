// Projects / Second Brain: real project folders (entities `project`, `project_file`, `recent_file`).
import { J } from '../core.js';
import { apply, read, refresh, request } from '../brain.js';
import { renderDocumentBlock, splitDocumentBlocks } from '../markdown.js';

const { ic, esc } = J;
const L = (de, en) => (J.lang() === 'de' ? de : en);
const projectsRoot = () => (J.profile?.projectsRoot || J.profile?.secondBrainRoot || '~/Tandem/Projekte').replace(/\/?$/, '');

const COLORS = [['#0F766E', '#14B8A6'], ['#4338CA', '#818CF8'], ['#9D174D', '#F472B6'], ['#B45309', '#FBBF24'], ['#15803D', '#4ADE80'], ['#1D4ED8', '#60A5FA'], ['#7C2D12', '#FB923C'], ['#6D28D9', '#C4B5FD']];
const PS = {
  proj: 'verein', file: 'AGENTS.md', view: 'file', docMode: 'read', docPrintA4: false, xlsxSheet: 0, zoom: 1,
  open: { 'context/': true, 'research/': true, 'deliverables/': true, 'assets/': true, 'skills/': true, 'skills/antwort-mitglied/': true, 'code/': true, 'sources/': false },
  edit: -1, editCaret: 'end', kbNav: false, blocks: null, blocksKey: '', optimistic: null,
};
let isSwitchingBlock = false;
let saveDebounce = null;
let slashState = { open: false, idx: 0, blockIdx: -1, filter: '' };
let blockMenuIdx = -1;

const SLASH_COMMANDS = [
  { id: 'h1', label: 'Heading 1', desc: 'Large document title', icon: 'H1', key: '#', prefix: '# ' },
  { id: 'h2', label: 'Heading 2', desc: 'Section heading', icon: 'H2', key: '##', prefix: '## ' },
  { id: 'h3', label: 'Heading 3', desc: 'Subsection heading', icon: 'H3', key: '###', prefix: '### ' },
  { id: 'task', label: 'Checklist', desc: 'Trackable to-do item', icon: '✓', key: '[]', prefix: '- [ ] ' },
  { id: 'ul', label: 'Bullet list', desc: 'Simple unordered item', icon: '•', key: '-', prefix: '- ' },
  { id: 'quote', label: 'Quote / Callout', desc: 'Highlighted note or rule', icon: '“', key: '>', prefix: '> ' },
  { id: 'code', label: 'Code block', desc: 'Monospace fenced snippet', icon: '{}', key: '```', prefix: '```\n\n```', caret: 0 },
  { id: 'hr', label: 'Divider', desc: 'Subtle horizontal rule', icon: '—', key: '---', prefix: '---' },
];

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

/* ---------- Fluid Live-Preview Markdown Block Editor (1-to-1 with design/tandem-projects-editor-v2.html) ---------- */
const TASK_RE = /^(\s*[-*+]\s+\[)([ xX])(\]\s*)(.*)$/;
const BULLET_RE = /^(\s*[-*+]\s+)(.*)$/;
const HEAD_RE = /^(#{1,6})\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;

function expandEditableBlocks(text) {
  const rawBlocks = splitDocumentBlocks(text || '');
  const out = [];
  for (const b of rawBlocks) {
    // Expand flat bullet/task lists into individually navigable & editable line blocks
    if (b.kind === 'ul') {
      const lines = b.raw.split('\n');
      const allFlat = lines.every((l) => TASK_RE.test(l) || BULLET_RE.test(l));
      if (allFlat && lines.length > 1) {
        lines.forEach((l, off) => {
          out.push({ kind: 'ul', startLine: b.startLine + off, endLine: b.startLine + off, raw: l });
        });
        continue;
      }
    }
    out.push({ ...b });
  }
  return out.length ? out : [{ kind: 'p', startLine: 0, endLine: 0, raw: '' }];
}

function blockVisualKind(raw, fallbackKind = 'p') {
  const s = String(raw || '');
  const trimmed = s.trim();
  if (/^#\s/.test(s) || trimmed === '#') return 'h1';
  if (/^##\s/.test(s) || trimmed === '##') return 'h2';
  if (/^#{3,6}\s/.test(s) || /^#{3,6}$/.test(trimmed)) return 'h3';
  if (fallbackKind === 'code' || /^\s*(`{3,}|~{3,})/.test(s)) return 'code';
  if (fallbackKind === 'table' || (trimmed.startsWith('|') && s.includes('\n|'))) return 'table';
  if (fallbackKind === 'quote' || /^\s*>/.test(s)) return 'quote';
  if (fallbackKind === 'hr' || /^\s*([-*_])(\s*\1){2,}\s*$/.test(s)) return 'hr';
  if (fallbackKind === 'img') return 'img';
  if (TASK_RE.test(s)) return 'task';
  if (BULLET_RE.test(s) || fallbackKind === 'ul') return 'ul';
  if (fallbackKind === 'ol' || /^\s*\d+[.)]\s/.test(s)) return 'ol';
  return 'p';
}

function decomposeBlockForEdit(b) {
  const raw = String(b?.raw ?? '');
  const bkind = blockVisualKind(raw, b?.kind);
  if (bkind === 'h1' || bkind === 'h2' || bkind === 'h3') {
    const m = HEAD_RE.exec(raw);
    const hashes = m ? m[1] : (bkind === 'h1' ? '#' : bkind === 'h2' ? '##' : '###');
    const body = m ? m[2] : raw.replace(/^#{1,6}\s*/, '');
    return {
      bkind,
      prefixLabel: hashes,
      editText: body,
      ph: bkind === 'h1' ? 'Heading 1' : bkind === 'h2' ? 'Heading 2' : 'Heading 3',
      recombine: (val) => (/^#{1,6}\s/.test(val) ? val : `${hashes} ${val}`),
    };
  }
  if (bkind === 'task' && !raw.includes('\n')) {
    const m = TASK_RE.exec(raw);
    const checked = m ? m[2].toLowerCase() === 'x' : false;
    const body = m ? m[4] : '';
    return {
      bkind: 'task',
      isTask: true,
      checked,
      editText: body,
      ph: 'To-do item…',
      recombine: (val) => (TASK_RE.test(val) ? val : `- [${checked ? 'x' : ' '}] ${val}`),
    };
  }
  if (bkind === 'ul' && !raw.includes('\n')) {
    const m = BULLET_RE.exec(raw);
    const body = m ? m[2] : raw.replace(/^\s*[-*+]\s*/, '');
    return {
      bkind: 'ul',
      prefixLabel: '•',
      editText: body,
      ph: 'List item',
      recombine: (val) => (BULLET_RE.test(val) || TASK_RE.test(val) ? val : `- ${val}`),
    };
  }
  if (bkind === 'quote' && !raw.includes('\n')) {
    const m = QUOTE_RE.exec(raw);
    const body = m ? m[1] : raw;
    return {
      bkind: 'quote',
      editText: body,
      ph: 'Write a note or rule…',
      recombine: (val) => (/^\s*>/.test(val) ? val : `> ${val}`),
    };
  }
  if (bkind === 'code') {
    const lines = raw.split('\n');
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(lines[0] || '');
    const lang = fence?.[2] || '';
    const hasEnd = lines.length > 1 && lines[lines.length - 1].trim().startsWith(fence?.[1] || '```');
    const body = fence ? lines.slice(1, hasEnd ? -1 : undefined).join('\n') : raw;
    return {
      bkind: 'code',
      isCode: true,
      lang,
      editText: body,
      ph: 'Write code…',
      recombine: (val) => (/^\s*```/.test(val) ? val : `\`\`\`${lang}\n${val}\n\`\`\``),
    };
  }
  return {
    bkind,
    editText: raw,
    ph: L("Schreiben oder '/' für Blöcke…", "Type '/' for commands, or start writing…"),
    recombine: (val) => val,
  };
}

const fileText = (f) => (f && PS.optimistic && PS.optimistic.id === f.id ? PS.optimistic.t : (f?.t || ''));

function activeBlocksFor(f) {
  const key = docKey(PS.proj, PS.file);
  if (PS.edit >= 0 && PS.blocks && PS.blocksKey === key) return PS.blocks;
  return expandEditableBlocks(fileText(f));
}

function ensureDraftBlocks(f) {
  const key = docKey(PS.proj, PS.file);
  if (!PS.blocks || PS.blocksKey !== key) {
    PS.blocks = expandEditableBlocks(fileText(f));
    PS.blocksKey = key;
  }
  return PS.blocks;
}

function clearEditState() {
  PS.edit = -1;
  PS.blocks = null;
  PS.blocksKey = '';
  PS.kbNav = false;
  closeEditorOverlays();
}

function serializeBlocks(blocks) {
  const kept = blocks.filter((b) => String(b.raw || '').trim() !== '');
  const out = [];
  for (let i = 0; i < kept.length; i++) {
    const cur = kept[i], prev = kept[i - 1];
    const curK = blockVisualKind(cur.raw, cur.kind);
    const prevK = prev ? blockVisualKind(prev.raw, prev.kind) : '';
    const tightList = prev && ((curK === 'ul' && prevK === 'ul') || (curK === 'task' && prevK === 'task'));
    if (i > 0) out.push(tightList ? '\n' : '\n\n');
    out.push(cur.raw);
  }
  return out.join('');
}

function setSyncPill(state) {
  const pill = document.querySelector('[data-doc-status]');
  if (!pill) return;
  const labelEl = pill.querySelector('.p-sync-lbl');
  const dotEl = pill.querySelector('.dot');
  if (!labelEl || !dotEl) return;
  const nextText = state === 'editing' ? L('Bearbeite…', 'Editing…') : 'Synced to disk';
  if (pill.dataset.syncState === state) return;
  pill.dataset.syncState = state;
  pill.classList.add('swapping');
  setTimeout(() => {
    pill.classList.toggle('g', state !== 'editing');
    pill.classList.toggle('a', state === 'editing');
    dotEl.className = `dot ${state === 'editing' ? 'a' : 'g'}`;
    labelEl.textContent = nextText;
    pill.classList.remove('swapping');
  }, 85);
}

function persistFile(f, { immediate = false } = {}) {
  if (!f || f.lock) return Promise.resolve();
  const nextText = f.t;
  PS.optimistic = { id: f.id, t: nextText };
  clearTimeout(saveDebounce);
  const runApply = () => apply({ entity: 'project_file', op: 'update', id: f.id, data: { t: nextText } }).then(() => {
    if (PS.optimistic && PS.optimistic.id === f.id && PS.optimistic.t === nextText) PS.optimistic = null;
    setSyncPill('saved');
  });
  if (immediate) return runApply();
  setSyncPill('editing');
  return new Promise((resolve) => {
    saveDebounce = setTimeout(() => { runApply().then(resolve); }, 420);
  });
}

function findEditableNeighbor(blocks, fromIdx, dir) {
  for (let i = fromIdx + dir; i >= 0 && i < blocks.length; i += dir) {
    if (blocks[i].kind !== 'img' && blocks[i].kind !== 'hr') return i;
  }
  return -1;
}

function isOnVisualEdgeLine(ta, edge) {
  const pos = edge === 'first' ? ta.selectionStart : ta.selectionEnd;
  if (edge === 'first' && pos === 0) return true;
  if (edge === 'last' && pos === ta.value.length) return true;
  const cs = getComputedStyle(ta);
  const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.6);
  if (!ta.value.includes('\n') && ta.scrollHeight <= lh * 1.55) return true;
  if (edge === 'first' && ta.value.slice(0, pos).includes('\n')) return false;
  if (edge === 'last' && ta.value.slice(pos).includes('\n')) return false;
  const mirror = document.createElement('div');
  mirror.style.cssText = `position:fixed;left:-9999px;top:-9999px;visibility:hidden;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:break-word;box-sizing:border-box;width:${ta.clientWidth}px;font:${cs.font};letter-spacing:${cs.letterSpacing};line-height:${cs.lineHeight};padding:${cs.padding};`;
  document.body.append(mirror);
  mirror.textContent = ta.value.slice(0, pos) || '\u200b';
  const beforeH = mirror.offsetHeight;
  mirror.textContent = ta.value || '\u200b';
  const totalH = mirror.offsetHeight;
  mirror.remove();
  if (edge === 'first') return beforeH <= lh * 1.45;
  return totalH - beforeH <= lh * 0.65;
}

function estimateClickOffset(blkEl, e, editText) {
  if (!e || typeof e.clientX !== 'number') return 'end';
  try {
    let node = null, offset = 0;
    if (document.caretPositionFromPoint) {
      const cp = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (cp) { node = cp.offsetNode; offset = cp.offset; }
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    }
    if (node && blkEl.contains(node)) {
      const range = document.createRange();
      range.setStart(blkEl, 0);
      range.setEnd(node, offset);
      return Math.min(editText.length, range.toString().length);
    }
  } catch {}
  return 'end';
}

/* ---------- Singleton Floating Overlays (Slash Menu, Formatting Bar, Block Menu) ---------- */
function ensureOverlay(id, cls, role) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.className = cls;
    if (role) el.setAttribute('role', role);
    document.body.append(el);
  }
  return el;
}

function filteredSlashCommands() {
  if (!slashState.filter) return SLASH_COMMANDS;
  const q = slashState.filter.toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.label.toLowerCase().includes(q) || c.id.includes(q) || c.desc.toLowerCase().includes(q));
}

function renderSlashPop() {
  const pop = ensureOverlay('p-slash-pop', 'p-slash', 'listbox');
  const items = filteredSlashCommands();
  if (!items.length) {
    pop.innerHTML = `<div class="p-slash-h">${L('Kein Block gefunden', 'No matching blocks')}</div>`;
    return;
  }
  if (slashState.idx >= items.length) slashState.idx = 0;
  pop.innerHTML = `<div class="p-slash-h">${L('Block einfügen', 'Insert block')}</div>` + items.map((c, i) => `
    <button type="button" class="p-slash-it ${i === slashState.idx ? 'on' : ''}" data-p-slash="${c.id}">
      <span class="p-slash-ic">${esc(c.icon)}</span>
      <span class="p-slash-m"><b>${esc(c.label)}</b><small>${esc(c.desc)}</small></span>
      <span class="p-slash-k">${esc(c.key)}</span>
    </button>
  `).join('');
}

function openSlashPop(anchorEl, blockIdx) {
  slashState.open = true;
  slashState.blockIdx = blockIdx;
  slashState.idx = 0;
  const pop = ensureOverlay('p-slash-pop', 'p-slash', 'listbox');
  const r = anchorEl.getBoundingClientRect();
  pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 262, r.left))}px`;
  pop.style.top = `${Math.max(12, Math.min(window.innerHeight - 310, r.bottom + 6))}px`;
  renderSlashPop();
  pop.classList.add('open');
}

function closeSlashPop() {
  slashState.open = false;
  slashState.filter = '';
  const pop = document.getElementById('p-slash-pop');
  if (pop) pop.classList.remove('open');
}

function showFmtPop(ta) {
  const bar = ensureOverlay('p-fmt-bar', 'p-fmt', 'toolbar');
  if (!bar.dataset.ready) {
    bar.dataset.ready = '1';
    bar.innerHTML = `
      <button type="button" class="p-fmt-b" data-p-fmt="bold" title="Bold (⌘B)"><b>B</b></button>
      <button type="button" class="p-fmt-b" data-p-fmt="italic" title="Italic (⌘I)"><i>I</i></button>
      <button type="button" class="p-fmt-b" data-p-fmt="strike" title="Strikethrough"><s>S</s></button>
      <span class="p-fmt-sep"></span>
      <button type="button" class="p-fmt-b mono" data-p-fmt="code" title="Inline code (⌘E)">&lt;/&gt;</button>
      <button type="button" class="p-fmt-b" data-p-fmt="link" title="Link">Link</button>`;
  }
  const r = ta.getBoundingClientRect();
  bar.style.left = `${Math.max(110, Math.min(window.innerWidth - 110, r.left + Math.min(r.width * 0.45, 190)))}px`;
  bar.style.top = `${Math.max(12, r.top - 38)}px`;
  bar.classList.add('open');
}

function hideFmtPop() {
  const bar = document.getElementById('p-fmt-bar');
  if (bar) bar.classList.remove('open');
}

function openBlockMenu(btn, idx) {
  blockMenuIdx = idx;
  const menu = ensureOverlay('p-blk-menu', 'p-bmenu', 'menu');
  menu.innerHTML = `
    <button type="button" class="p-bm-it" data-p-bm="up">${L('Nach oben', 'Move up')}</button>
    <button type="button" class="p-bm-it" data-p-bm="down">${L('Nach unten', 'Move down')}</button>
    <button type="button" class="p-bm-it" data-p-bm="dup">${L('Duplizieren', 'Duplicate')}</button>
    <div class="p-bm-sep"></div>
    <button type="button" class="p-bm-it" data-p-bm="turn-h1">${L('Überschrift 1', 'Turn into Heading 1')}</button>
    <button type="button" class="p-bm-it" data-p-bm="turn-h2">${L('Überschrift 2', 'Turn into Heading 2')}</button>
    <button type="button" class="p-bm-it" data-p-bm="turn-task">${L('Checkliste', 'Turn into Checklist')}</button>
    <button type="button" class="p-bm-it" data-p-bm="turn-quote">${L('Zitat', 'Turn into Quote')}</button>
    <button type="button" class="p-bm-it" data-p-bm="turn-p">${L('Text', 'Turn into Text')}</button>
    <div class="p-bm-sep"></div>
    <button type="button" class="p-bm-it danger" data-p-bm="del">${L('Block löschen', 'Delete block')}</button>`;
  const r = btn.getBoundingClientRect();
  menu.style.left = `${Math.max(12, Math.min(window.innerWidth - 204, r.left))}px`;
  menu.style.top = `${Math.max(12, Math.min(window.innerHeight - 310, r.bottom + 6))}px`;
  menu.classList.add('open');
}

function closeBlockMenu() {
  blockMenuIdx = -1;
  const menu = document.getElementById('p-blk-menu');
  if (menu) menu.classList.remove('open');
}

function closeEditorOverlays() {
  closeSlashPop();
  hideFmtPop();
  closeBlockMenu();
}

function wrapTaSelection(ta, type) {
  if (!ta) return;
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.slice(s, e) || 'text';
  const wraps = { bold: ['**', '**'], italic: ['*', '*'], strike: ['~~', '~~'], code: ['`', '`'], link: ['[', '](https://)'] };
  const [pre, suf] = wraps[type] || ['', ''];
  ta.value = ta.value.slice(0, s) + pre + sel + suf + ta.value.slice(e);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.focus();
  ta.setSelectionRange(s + pre.length, s + pre.length + sel.length);
  hideFmtPop();
}

function switchToBlock(f, nextIdx, { caret = 'end', kbNav = false } = {}) {
  const blocks = ensureDraftBlocks(f);
  if (nextIdx < 0 || nextIdx >= blocks.length) return;
  isSwitchingBlock = true;
  closeEditorOverlays();
  PS.edit = nextIdx;
  PS.editCaret = caret;
  PS.kbNav = kbNav;
  J.renderStage(true);
  isSwitchingBlock = false;
}

function applySlashCommand(cmdId) {
  const cmd = SLASH_COMMANDS.find((c) => c.id === cmdId);
  const f = find(tree(), PS.file);
  const idx = slashState.blockIdx;
  closeSlashPop();
  if (!cmd || !f || idx < 0) return;
  const blocks = ensureDraftBlocks(f);
  if (!blocks[idx]) return;
  if (cmd.id === 'hr') {
    blocks[idx] = { kind: 'hr', startLine: 0, endLine: 0, raw: '---' };
    blocks.splice(idx + 1, 0, { kind: 'p', startLine: 0, endLine: 0, raw: '' });
    f.t = serializeBlocks(blocks);
    persistFile(f);
    switchToBlock(f, idx + 1, { caret: 0, kbNav: true });
    return;
  }
  blocks[idx].raw = cmd.prefix;
  blocks[idx].kind = cmd.id === 'code' ? 'code' : cmd.id === 'quote' ? 'quote' : (cmd.id === 'ul' || cmd.id === 'task') ? 'ul' : cmd.id.startsWith('h') ? 'h' : 'p';
  f.t = serializeBlocks(blocks);
  persistFile(f);
  switchToBlock(f, idx, { caret: cmd.caret ?? 0, kbNav: true });
}

// Global delegated handlers for floating overlays (registered once)
if (!window.__tandemProjEditorBound) {
  window.__tandemProjEditorBound = true;
  document.addEventListener('mousedown', (e) => {
    const slashBtn = e.target.closest('[data-p-slash]');
    if (slashBtn) { e.preventDefault(); applySlashCommand(slashBtn.dataset.pSlash); return; }
    const fmtBtn = e.target.closest('[data-p-fmt]');
    if (fmtBtn) {
      e.preventDefault();
      const ta = document.querySelector('#stage textarea.bed');
      wrapTaSelection(ta, fmtBtn.dataset.pFmt);
      return;
    }
    const bmBtn = e.target.closest('[data-p-bm]');
    if (bmBtn) {
      e.preventDefault();
      const act = bmBtn.dataset.pBm;
      const i = blockMenuIdx;
      const f = find(tree(), PS.file);
      closeBlockMenu();
      if (!f || f.lock || i < 0) return;
      const blocks = ensureDraftBlocks(f);
      if (!blocks[i]) return;
      const stripPrefix = (s) => s.replace(/^(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+)/, '');
      if (act === 'up' && i > 0) {
        [blocks[i - 1], blocks[i]] = [blocks[i], blocks[i - 1]];
        f.t = serializeBlocks(blocks);
        persistFile(f, { immediate: true });
        switchToBlock(f, i - 1, { caret: 'end' });
      } else if (act === 'down' && i < blocks.length - 1) {
        [blocks[i + 1], blocks[i]] = [blocks[i], blocks[i + 1]];
        f.t = serializeBlocks(blocks);
        persistFile(f, { immediate: true });
        switchToBlock(f, i + 1, { caret: 'end' });
      } else if (act === 'dup') {
        blocks.splice(i + 1, 0, { ...blocks[i] });
        f.t = serializeBlocks(blocks);
        persistFile(f, { immediate: true });
        switchToBlock(f, i + 1, { caret: 'end' });
      } else if (act === 'del') {
        blocks.splice(i, 1);
        f.t = serializeBlocks(blocks);
        clearEditState();
        persistFile(f, { immediate: true }).then(() => J.renderStage(true));
      } else if (act.startsWith('turn-')) {
        const k = act.slice(5);
        const body = stripPrefix(blocks[i].raw);
        const pref = { h1: '# ', h2: '## ', task: '- [ ] ', quote: '> ', p: '' }[k] ?? '';
        blocks[i].raw = pref + body;
        blocks[i].kind = k === 'h1' || k === 'h2' ? 'h' : k === 'task' ? 'ul' : k;
        f.t = serializeBlocks(blocks);
        persistFile(f, { immediate: true });
        switchToBlock(f, i, { caret: body.length });
      }
      return;
    }
    if (!e.target.closest('#p-blk-menu') && !e.target.closest('[data-act="p-blk-menu"]')) closeBlockMenu();
    if (!e.target.closest('#p-slash-pop') && !e.target.closest('textarea.bed')) closeSlashPop();
    if (!e.target.closest('#p-fmt-bar') && !e.target.closest('textarea.bed')) hideFmtPop();
  });
}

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
  if (PS.docMode === 'split') {
    const txt = fileText(f);
    const blocks = splitDocumentBlocks(txt);
    return `<div class="doc-split">
      <div class="doc-split-ed"><textarea class="doc-raw" data-doc-split spellcheck="false">${esc(txt)}</textarea></div>
      <div class="doc-split-pv"><div class="doc doc-md">${blocks.map((b, i) => `<div class="blk" data-i="${i}">${renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: false })}</div>`).join('')}</div></div>
    </div>`;
  }

  const blocks = activeBlocksFor(f);
  const gutterHtml = (i) => `<span class="blk-gutter" aria-hidden="true"><button type="button" class="blk-gbtn" data-act="p-blk-add" data-i="${i}" title="${L('Block darunter einfügen', 'Insert block below')}">${ic('plus', 12)}</button><button type="button" class="blk-gbtn" data-act="p-blk-menu" data-i="${i}" title="${L('Block-Aktionen', 'Block actions')}"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg></button></span>`;

  return `<div class="doc doc-md ${PS.kbNav ? 'kb-nav' : ''}" data-doc-canvas="1">${blocks.map((b, i) => {
    const isHl = PS.hl && PS.hl.file === PS.file && PS.hl.line >= b.startLine && PS.hl.line <= b.endLine;
    const bkind = blockVisualKind(b.raw, b.kind);
    if (i === PS.edit) {
      const dec = decomposeBlockForEdit(b);
      if (dec.isCode) {
        return `<div class="blk editing" data-i="${i}" data-bkind="code">${gutterHtml(i)}<div class="codeblock"><div class="codeblock-h"><span>${esc(dec.lang || 'code')}</span><span>⌘↵ or ↓</span></div><textarea class="bed bed-code" data-i="${i}" rows="1" spellcheck="false" placeholder="${esc(dec.ph)}">${esc(dec.editText)}</textarea></div></div>`;
      }
      const lead = dec.isTask
        ? `<button type="button" class="p-chk ${dec.checked ? 'on' : ''}" data-act="p-task-inline" data-i="${i}" aria-pressed="${dec.checked}">${dec.checked ? '✓' : ''}</button>`
        : dec.prefixLabel
          ? `<span class="bed-prefix" aria-hidden="true">${esc(dec.prefixLabel)}</span>`
          : '';
      return `<div class="blk editing" data-i="${i}" data-bkind="${dec.bkind}">${gutterHtml(i)}<div class="bed-wrap">${lead}<textarea class="bed" data-i="${i}" rows="1" placeholder="${esc(dec.ph)}">${esc(dec.editText)}</textarea></div></div>`;
    }
    const isImg = b.kind === 'img';
    const act = isImg ? '' : `data-act="p-edit"`;
    const rendered = b.raw.trim()
      ? renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: true })
      : `<p class="blk-empty">${L("Klicken oder '/' tippen…", "Click or type '/'…")}</p>`;
    return `<div class="blk ${isImg ? 'blk-img' : ''} ${isHl ? 'hl' : ''}" ${act} data-i="${i}" data-bkind="${bkind}">${isImg ? '' : gutterHtml(i)}${isHl ? `<span class="hl-tag">Last change · ${esc(PS.hl.tag || 'edited')}</span>` : ''}${rendered}</div>`;
  }).join('')}<div class="doc-tail" data-act="p-append" aria-hidden="true"></div><div class="doc-hint tiny muted"><span>${L('↑↓ navigieren · ↵ neuer Block · ⌫ zusammenführen · / Befehle · Esc fertig', '↑↓ navigate blocks · ↵ split · ⌫ merge · / commands · Esc done')}</span></div></div>`;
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
    clearEditState();
    if (!proj()) { PS.proj = PL()[0]?.id; PS.file = firstFile(tree()); }
    if (o.p && PL().find((x) => x.id === o.p)) { PS.proj = o.p; PS.file = firstFile(tree()); PS.view = 'file'; PS.zoom = 1; }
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
        : `<span class="pill g p-sync-pill" data-doc-status data-sync-state="saved"><span class="dot g"></span><span class="p-sync-lbl">Synced to disk</span></span>`;
    const missingBanner = p.missing
      ? `<div class="pmiss-banner" role="status">${ic('folder', 16)}<div class="sp"><b>${L('Ordner fehlt', 'Folder missing')}</b><p>${L(`Der Ordner „${esc(p.folder || p.name)}“ wurde unter <span class="mono">${esc(projectsRoot())}</span> nicht gefunden. Das Projekt bleibt mit seinen Daten erhalten.`, `The folder “${esc(p.folder || p.name)}” was not found under <span class="mono">${esc(projectsRoot())}</span>. Your project and its data are kept.`)}</p></div><button type="button" class="btn xs" data-act="p-resync">${ic('refresh', 11)}${L('Erneut prüfen', 'Check again')}</button></div>`
      : '';
    J.setCtx({ activeView: 'projects', selection: { type: 'file', project: p.name, path: PS.file, label: PS.file } });
    return `<div class="ptree"><div class="ptree-h"><span class="row" style="gap:9px;min-width:0">${J.projects.mono(p, i, 22)}<b style="font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</b></span><span class="row" style="gap:2px;flex-shrink:0"><button class="ib sm" data-dlg="rename-project" title="Rename project" aria-label="Rename project">${ic('pencil', 13)}</button><button class="ib sm" data-dlg="folder" title="New folder">${ic('folder', 14)}</button><button class="ib sm" data-dlg="note" title="New note, skill or code file">${ic('plus', 14)}</button></span></div><div class="ptree-b" data-keep="pt">${treeHtml(tree(), '')}</div></div>
      <div class="pdoc"><div class="pdoc-h"><div class="crumb"><span>${esc(p.name)}</span>${parts.map((x, k) => `<span class="muted">/</span>${k === parts.length - 1 ? `<b>${esc(x)}</b>` : `<span>${esc(x)}</span>`}`).join('')}</div><span class="row" style="gap:6px">${isEditableMd ? `<div class="seg p-mode p-mode-slide" data-mode="${PS.docMode}"><span class="p-mode-thumb" aria-hidden="true"></span><button class="${PS.docMode === 'read' ? 'on' : ''}" data-act="p-docmode" data-v="read">Read</button><button class="${PS.docMode === 'split' ? 'on' : ''}" data-act="p-docmode" data-v="split">Split</button></div>` : ''}${isPrintToggle ? `<div class="seg p-mode"><button class="${!PS.docPrintA4 ? 'on' : ''}" data-act="p-docprint" data-v="dark">Tandem Dark</button><button class="${PS.docPrintA4 ? 'on' : ''}" data-act="p-docprint" data-v="a4">Druck-A4</button></div>` : ''}${isOfficeDoc ? `<button class="btn xs" data-act="p-open-mac">Auf Mac öffnen ↗</button>` : ''}${f && f.k === 'md' && !f.lock ? `<button class="btn xs" data-act="p-ctx" title="Pin this file as the context a project agent reads first in every run">${ic('pin', 11)}Use as agent context</button>` : ''}${statusPill}</span></div>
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
        persistFile(f);
        if (pv) {
          pv.innerHTML = splitDocumentBlocks(f.t).map((b, i) => `<div class="blk" data-i="${i}">${renderDocumentBlock(b, { index: i, resolveImage, interactiveTasks: false })}</div>`).join('');
          hydrateAssets(st);
        }
      });
      const persistSplit = () => persistFile(f, { immediate: true });
      splitEd.addEventListener('blur', persistSplit);
      splitEd.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); persistSplit().then(() => J.toast({ kind: 'ok', title: 'Saved', body: PS.file })); } });
      return;
    }

    const ta = st.querySelector('textarea.bed');
    if (!ta) return;
    const f = find(tree(), PS.file);
    if (!f) return;
    const blocks = ensureDraftBlocks(f);
    const idx = +ta.dataset.i;
    const blkWrap = ta.closest('.blk');
    const dec = decomposeBlockForEdit(blocks[idx]);

    const fit = () => {
      ta.style.height = 'auto';
      ta.style.height = Math.max(24, ta.scrollHeight) + 'px';
    };
    fit();
    ta.focus({ preventScroll: true });
    const len = ta.value.length;
    const pos = PS.editCaret === 'start' ? 0 : typeof PS.editCaret === 'number' ? Math.max(0, Math.min(len, PS.editCaret)) : len;
    ta.setSelectionRange(pos, pos);
    ta.scrollIntoView({ block: 'nearest' });

    const syncDraft = () => {
      if (blocks[idx]) blocks[idx].raw = dec.recombine(ta.value);
      f.t = serializeBlocks(blocks);
    };

    const finishEditing = () => {
      syncDraft();
      const pending = persistFile(f, { immediate: true });
      clearEditState();
      J.renderStage(true);
      return pending;
    };

    ta.addEventListener('input', () => {
      // Live Markdown shortcuts on plain paragraphs (exact 1-to-1 with HTML prototype)
      if (dec.bkind === 'p') {
        const shortcuts = [
          [/^#\s$/, '# ', 'h'],
          [/^##\s$/, '## ', 'h'],
          [/^###\s$/, '### ', 'h'],
          [/^[-*]\s$/, '- ', 'ul'],
          [/^(\[\]|\[ \]|-\s\[\s?\])\s$/, '- [ ] ', 'ul'],
          [/^>\s$/, '> ', 'quote'],
          [/^```$/, '```\n\n```', 'code'],
        ];
        for (const [re, rawPrefix, kind] of shortcuts) {
          if (re.test(ta.value)) {
            blocks[idx] = { kind, startLine: 0, endLine: 0, raw: rawPrefix };
            f.t = serializeBlocks(blocks);
            persistFile(f);
            switchToBlock(f, idx, { caret: 0, kbNav: true });
            return;
          }
        }
        if (ta.value.trim() === '---') {
          blocks[idx] = { kind: 'hr', startLine: 0, endLine: 0, raw: '---' };
          blocks.splice(idx + 1, 0, { kind: 'p', startLine: 0, endLine: 0, raw: '' });
          f.t = serializeBlocks(blocks);
          persistFile(f);
          switchToBlock(f, idx + 1, { caret: 0, kbNav: true });
          return;
        }
      }

      syncDraft();
      fit();
      persistFile(f);

      if (dec.bkind !== 'code' && dec.bkind !== 'table' && ta.value.startsWith('/') && !ta.value.includes('\n')) {
        slashState.filter = ta.value.slice(1);
        openSlashPop(ta, idx);
      } else if (slashState.open) {
        closeSlashPop();
      }
    });

    const checkSelection = () => {
      if (dec.bkind === 'code' || dec.bkind === 'table') return hideFmtPop();
      if (ta.selectionEnd > ta.selectionStart) showFmtPop(ta);
      else hideFmtPop();
    };
    ta.addEventListener('mouseup', () => setTimeout(checkSelection, 10));
    ta.addEventListener('keyup', checkSelection);

    ta.addEventListener('keydown', (e) => {
      // Slash menu navigation
      if (slashState.open) {
        const items = filteredSlashCommands();
        if (e.key === 'ArrowDown') { e.preventDefault(); slashState.idx = (slashState.idx + 1) % Math.max(1, items.length); renderSlashPop(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); slashState.idx = (slashState.idx - 1 + Math.max(1, items.length)) % Math.max(1, items.length); renderSlashPop(); return; }
        if (e.key === 'Enter') { e.preventDefault(); if (items[slashState.idx]) applySlashCommand(items[slashState.idx].id); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSlashPop(); return; }
      }

      // Inline formatting shortcuts (⌘B, ⌘I, ⌘E)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && ['b', 'i', 'e'].includes(e.key.toLowerCase())) {
        if (dec.bkind !== 'code' && dec.bkind !== 'table') {
          e.preventDefault();
          wrapTaSelection(ta, { b: 'bold', i: 'italic', e: 'code' }[e.key.toLowerCase()]);
          return;
        }
      }

      // Escape or ⌘↵ saves and exits edit mode cleanly
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
        e.preventDefault();
        e.stopPropagation();
        finishEditing();
        return;
      }

      // ArrowUp at first visual line -> seamlessly focus previous editable block
      if (e.key === 'ArrowUp' && !e.shiftKey && !e.metaKey && !e.ctrlKey && isOnVisualEdgeLine(ta, 'first')) {
        const prevIdx = findEditableNeighbor(blocks, idx, -1);
        if (prevIdx >= 0) {
          e.preventDefault();
          const col = ta.selectionStart;
          syncDraft();
          persistFile(f);
          switchToBlock(f, prevIdx, { caret: col, kbNav: true });
        }
        return;
      }

      // ArrowDown at last visual line -> seamlessly focus next editable block
      if (e.key === 'ArrowDown' && !e.shiftKey && !e.metaKey && !e.ctrlKey && isOnVisualEdgeLine(ta, 'last')) {
        const nextIdx = findEditableNeighbor(blocks, idx, 1);
        if (nextIdx >= 0) {
          e.preventDefault();
          const col = ta.selectionStart;
          syncDraft();
          persistFile(f);
          switchToBlock(f, nextIdx, { caret: col, kbNav: true });
        }
        return;
      }

      // ArrowLeft at start -> jump to end of previous block
      if (e.key === 'ArrowLeft' && !e.shiftKey && !e.metaKey && !e.ctrlKey && ta.selectionStart === 0 && ta.selectionEnd === 0) {
        const prevIdx = findEditableNeighbor(blocks, idx, -1);
        if (prevIdx >= 0) {
          e.preventDefault();
          syncDraft();
          persistFile(f);
          switchToBlock(f, prevIdx, { caret: 'end', kbNav: true });
        }
        return;
      }

      // ArrowRight at end -> jump to start of next block
      if (e.key === 'ArrowRight' && !e.shiftKey && !e.metaKey && !e.ctrlKey && ta.selectionStart === ta.value.length && ta.selectionEnd === ta.value.length) {
        const nextIdx = findEditableNeighbor(blocks, idx, 1);
        if (nextIdx >= 0) {
          e.preventDefault();
          syncDraft();
          persistFile(f);
          switchToBlock(f, nextIdx, { caret: 0, kbNav: true });
        }
        return;
      }

      // Enter -> split block into new block below (lists/tasks continue cleanly; empty item exits to paragraph)
      if (e.key === 'Enter' && !e.shiftKey) {
        if (dec.bkind === 'code' || dec.bkind === 'table') return;
        e.preventDefault();
        if ((dec.bkind === 'ul' || dec.bkind === 'task' || dec.bkind === 'quote') && !ta.value.trim()) {
          blocks[idx] = { kind: 'p', startLine: 0, endLine: 0, raw: '' };
          f.t = serializeBlocks(blocks);
          persistFile(f);
          switchToBlock(f, idx, { caret: 0, kbNav: true });
          return;
        }
        const before = ta.value.slice(0, ta.selectionStart);
        const after = ta.value.slice(ta.selectionEnd);
        blocks[idx].raw = dec.recombine(before);
        const nextRaw = dec.bkind === 'task' ? `- [ ] ${after}` : dec.bkind === 'ul' ? `- ${after}` : after;
        const nextKind = (dec.bkind === 'task' || dec.bkind === 'ul') ? 'ul' : 'p';
        blocks.splice(idx + 1, 0, { kind: nextKind, startLine: 0, endLine: 0, raw: nextRaw });
        f.t = serializeBlocks(blocks);
        persistFile(f);
        switchToBlock(f, idx + 1, { caret: 0, kbNav: true });
        return;
      }

      // Backspace at offset 0 -> unwrap heading/list/task/quote back to paragraph, or merge upward
      if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
        if (dec.bkind !== 'p' && dec.bkind !== 'table') {
          e.preventDefault();
          blocks[idx] = { kind: 'p', startLine: 0, endLine: 0, raw: ta.value };
          f.t = serializeBlocks(blocks);
          persistFile(f);
          switchToBlock(f, idx, { caret: 0, kbNav: true });
          return;
        }
        const prevIdx = findEditableNeighbor(blocks, idx, -1);
        if (prevIdx >= 0) {
          e.preventDefault();
          const prev = blocks[prevIdx];
          const prevDec = decomposeBlockForEdit(prev);
          if (prevDec.bkind === 'code' || prevDec.bkind === 'table') {
            if (!ta.value.trim()) {
              blocks.splice(idx, 1);
              f.t = serializeBlocks(blocks);
              persistFile(f);
            }
            switchToBlock(f, prevIdx, { caret: 'end', kbNav: true });
            return;
          }
          const joinPos = prevDec.editText.length;
          prev.raw = prevDec.recombine(prevDec.editText + ta.value);
          blocks.splice(idx, 1);
          f.t = serializeBlocks(blocks);
          persistFile(f);
          switchToBlock(f, prevIdx, { caret: joinPos, kbNav: true });
        }
      }
    });

    ta.addEventListener('blur', (e) => {
      if (isSwitchingBlock) return;
      if (PS.edit !== idx) return;
      const rel = e.relatedTarget;
      if (rel && rel.closest && rel.closest('#p-slash-pop, #p-fmt-bar, #p-blk-menu, .blk-gutter, [data-act="p-task-inline"]')) return;
      setTimeout(() => {
        if (isSwitchingBlock || PS.edit !== idx) return;
        const active = document.activeElement;
        if (active && active.closest && active.closest('#stage textarea.bed, #p-slash-pop, #p-fmt-bar, #p-blk-menu')) return;
        finishEditing();
      }, 90);
    });
  },
  context: () => { const p = proj(); if (!p) return ''; return `${p.missing ? `<div class="card" style="border-left:3px solid var(--amber)"><div class="row amb" style="margin-bottom:4px">${ic('folder', 13)}<b style="font-size:12.5px">${L('Ordner fehlt', 'Folder missing')}</b></div><div class="tiny sub" style="line-height:1.5">${L(`Erwartet unter <span class="mono">${esc(projectsRoot())}/${esc(p.folder || p.name)}</span>. Daten werden nicht gelöscht.`, `Expected at <span class="mono">${esc(projectsRoot())}/${esc(p.folder || p.name)}</span>. Your data is never deleted.`)}</div><button type="button" class="btn xs" style="margin-top:8px" data-act="p-resync">${ic('refresh', 11)}${L('Erneut prüfen', 'Check again')}</button></div>` : ''}<div class="card"><div class="card-h" style="margin-bottom:6px"><span class="lbl">Triage keywords</span><button class="btn xs" data-dlg="kw">${ic('plus', 10)}Add</button></div><div class="chips">${p.kw.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div><div class="tiny muted" style="margin-top:7px;line-height:1.5">Scanned by code before any AI. A match routes the message here and drafts use this folder only.</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Project agent</div>${projectAgent(p) ? `<div class="row">${J.avatar(projectAgent(p), 22)}<b style="font-size:12.5px" class="sp">${esc(projectAgent(p).name)}</b><span class="pill g">sandboxed</span></div><div class="tiny muted" style="margin-top:6px;line-height:1.5">Reads this folder, writes only to <span class="mono">research/</span>. Network: default deny.</div>` : `<button class="btn sm a" data-dlg="agent" data-project="${esc(p.id)}" style="width:100%">${ic('bot', 13)}Spawn project agent</button>`}</div>
    ${p.id === 'verein' ? `<div class="card"><div class="lbl" style="margin-bottom:6px">Recent inbox matches</div><button class="row" style="width:100%" data-go="inbox" data-thread="t1"><span class="sp small">Beitrag 2027 · Markus</span><span class="score hi">82</span></button><div class="tiny muted" style="margin-top:3px">Draft ready · waiting for your approval</div></div>` : ''}
    <div class="card"><div class="lbl" style="margin-bottom:6px">Folder rules</div><div class="col tiny sub" style="gap:4px"><span><b>context/</b> summarized knowledge, agents read first</span><span><b>research/</b> agent output lands here</span><span><b>sources/</b> evidence, read-only for everyone</span><span><b>skills/</b> SKILL.md how-tos, loaded on demand</span><span><b>code/</b> scripts or a linked repo</span></div></div>`; },
  ask: () => ({ html: 'Open for the Vereinsfest 2027: <b>Zelt, Musik, Genehmigung</b>. Budget 1.800 €. Want me to put it on tonight’s Vorstand agenda?', steps: ['Read research/vereinsfest-2027.md', 'Checked Calendar · Wed 19:00'] }),
  prd: {
    goal: 'Your Orca-style project folders as the agent’s long-term knowledge. Each project is a real folder on disk with the same structure, so Obsidian, Git and every sandboxed agent see the same files.',
    functions: ['Projects listed in the sidebar with color monograms (Orca style)', 'Nested tree: folders first, a separator, then root files (AGENTS.md)', 'Slots: context/ (knowledge), research/ (agent output), sources/ (read-only evidence), skills/ (SKILL.md), code/ (scripts or a linked repo)', 'Rich Markdown rendering with fluid inline block editing, keyboard cross-block navigation, slash commands, task checklists, tables, code blocks and embedded images', 'Image file viewer with zoom, lightbox and project thumbnail strip', 'Per-project triage keywords + project agent in its own sandbox', 'Dialogs: New project, New folder, New note/skill/code, Spawn agent, Add keyword'],
    data: ['Plain files under ~/Tandem/Projekte/<name>/', 'AGENTS.md holds rules + keywords; the app indexes folders for BM25 matching'],
    notify: ['Filed items flash in the tree', '“Synced to disk” state per file'],
    context: ['selection: project, file path → “summarize this file” works'],
    decisions: ['Q8 → A: real folders + built-in Markdown/skill editor + code viewer', 'Rich block Markdown + scoped project image viewer with lightbox'],
  },
});
J.act['proj'] = (el) => { clearEditState(); PS.proj = el.dataset.p; PS.file = firstFile(tree()); PS.view = 'file'; PS.zoom = 1; J.refresh(); };
J.act['p-dir'] = (el) => { PS.open[el.dataset.dir] = !PS.open[el.dataset.dir]; J.renderStage(true); };
J.act['p-file'] = (el) => { clearEditState(); PS.file = el.dataset.file; PS.view = 'file'; PS.zoom = 1; const parts = PS.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); J.refresh(); };
J.act['p-view'] = (el) => { PS.view = el.dataset.v; J.refresh(); };
J.act['p-docmode'] = (el) => { clearEditState(); PS.docMode = el.dataset.v === 'split' ? 'split' : 'read'; J.renderStage(true); };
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
  const blocks = expandEditableBlocks(fileText(f));
  const bi = Number(el.dataset.blk), li = Number(el.dataset.li);
  if (!blocks[bi]) return;
  const lines = blocks[bi].raw.split('\n');
  if (lines[li] == null) return;
  lines[li] = lines[li].replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, m, b) => `${a}${m === ' ' ? 'x' : ' '}${b}`);
  blocks[bi].raw = lines.join('\n');
  f.t = serializeBlocks(blocks);
  clearEditState();
  persistFile(f, { immediate: true }).then(() => J.renderStage(true));
};
J.act['p-task-inline'] = (el) => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  const i = +el.dataset.i;
  const blocks = ensureDraftBlocks(f);
  if (!blocks[i]) return;
  blocks[i].raw = blocks[i].raw.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, m, b) => `${a}${m === ' ' ? 'x' : ' '}${b}`);
  f.t = serializeBlocks(blocks);
  persistFile(f, { immediate: true });
  switchToBlock(f, i, { caret: 'end', kbNav: false });
};
J.act['p-edit'] = (el, e) => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  const targetIdx = +el.dataset.i;
  const blocks = ensureDraftBlocks(f);
  if (!blocks[targetIdx]) return;
  const dec = decomposeBlockForEdit(blocks[targetIdx]);
  const caret = estimateClickOffset(el, e, dec.editText);
  switchToBlock(f, targetIdx, { caret, kbNav: false });
};
J.act['p-append'] = () => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  const blocks = ensureDraftBlocks(f);
  const last = blocks[blocks.length - 1];
  if (!last || last.kind !== 'p' || last.raw.trim() !== '') {
    blocks.push({ kind: 'p', startLine: 0, endLine: 0, raw: '' });
  }
  switchToBlock(f, blocks.length - 1, { caret: 'end', kbNav: false });
};
J.act['p-blk-add'] = (el) => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  const i = +el.dataset.i;
  const blocks = ensureDraftBlocks(f);
  blocks.splice(i + 1, 0, { kind: 'p', startLine: 0, endLine: 0, raw: '/' });
  switchToBlock(f, i + 1, { caret: 1, kbNav: false });
  const ta = document.querySelector(`#stage textarea.bed[data-i="${i + 1}"]`);
  if (ta) { slashState.filter = ''; openSlashPop(ta, i + 1); }
};
J.act['p-blk-menu'] = (el) => {
  const f = find(tree(), PS.file);
  if (!f || f.lock) return;
  openBlockMenu(el, +el.dataset.i);
};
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
  clearEditState();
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
