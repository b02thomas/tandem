// Rich Markdown renderer for the workspace Agent Chat.
// Pure, dependency-free, XSS-safe (every text/attribute value is HTML-escaped; links are scheme-filtered).
// Supports headings, paragraphs, **bold**, *italic*, ~~strike~~, `inline code`, fenced code blocks,
// nested ul/ol lists, blockquotes, horizontal rules, tables, Sources lines, and @mentions.

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const BULLET = /^(\s*)[-*+•]\s+(.*)$/;
const NUM = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
const isRule = (l) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);
const splitCells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const INLINE = [
  { re: /`([^`\n]+)`/y, make: (m) => ({ t: 'code', s: m[1] }) },
  { re: /\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/y, make: (m) => (SAFE_LINK.test(m[2]) ? { t: 'a', href: m[2], c: parseInline(m[1]) } : { t: 'text', s: m[1] }) },
  { re: /<(https?:\/\/[^>\s]+)>/y, make: (m) => ({ t: 'a', href: m[1], c: [{ t: 'text', s: m[1] }] }) },
  { re: /\*\*(?=\S)([^\n]*?\S)\*\*/y, make: (m) => ({ t: 'b', c: parseInline(m[1]) }) },
  { re: /__(?=\S)([^\n]*?\S)__(?!\w)/y, make: (m) => ({ t: 'b', c: parseInline(m[1]) }) },
  { re: /~~(?=\S)([^\n]*?\S)~~/y, make: (m) => ({ t: 's', c: parseInline(m[1]) }) },
  { re: /\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/y, make: (m) => ({ t: 'i', c: parseInline(m[1]) }) },
  { re: /(?<![\w])_(?=\S)([^_\n]*?\S)_(?![\w])/y, make: (m) => ({ t: 'i', c: parseInline(m[1]) }) },
  { re: /(?<![\w.])@([A-ZÄÖÜa-zäöü][\wäöü-]*(?: Coach)?)/y, make: (m) => ({ t: 'at', s: '@' + m[1] }) },
];
const OPENERS = /[`[<*_~@]/;

export function parseInline(text) {
  const out = [];
  let buf = '', i = 0;
  const flush = () => { if (buf) { out.push({ t: 'text', s: buf }); buf = ''; } };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length && /[\\`*_~[\]()<>#|-]/.test(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (OPENERS.test(ch)) {
      let hit = null;
      for (const r of INLINE) {
        r.re.lastIndex = i;
        const m = r.re.exec(text);
        if (m) { hit = [r.make(m), m[0].length]; break; }
      }
      if (hit) { flush(); out.push(hit[0]); i += hit[1]; continue; }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

const flatText = (spans) => spans.map((s) => (s.c ? flatText(s.c) : s.s)).join('');

// While streaming, an unclosed ** or ` at the end of the last line shouldn't flash raw markers.
function closeStreamingLine(line) {
  const ticks = (line.match(/`/g) ?? []).length;
  if (ticks % 2 === 1) {
    const at = line.lastIndexOf('`');
    if (at >= 0 && at < line.length - 1) return `${line}\``;
  }
  const stars = line.split('**').length - 1;
  if (stars % 2 === 1) {
    const at = line.lastIndexOf('**');
    if (at >= 0 && /\S/.test(line.slice(at + 2, at + 3))) return `${line}**`;
  }
  return line;
}

export function parseBlocks(text, { streaming = false } = {}) {
  const rawLines = String(text ?? '').replace(/\r/g, '').split('\n');
  if (streaming && rawLines.length) {
    const last = rawLines.length - 1;
    if (!/^\s*(`{3,}|~{3,})/.test(rawLines[last])) rawLines[last] = closeStreamingLine(rawLines[last]);
  }
  const lines = rawLines;
  const out = [];
  let i = 0, lead = false;
  const para = [];
  const endPara = () => {
    if (!para.length) return;
    out.push({ t: 'p', lead: !lead, c: parseInline(para.join(' ')) });
    lead = true;
    para.length = 0;
  };
  while (i < lines.length) {
    const line = lines[i], trimmed = line.trim();
    if (!trimmed) { endPara(); i++; continue; }
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      endPara();
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push({ t: 'code', lang: fence[2] || '', s: body.join('\n') });
      lead = true;
      continue;
    }
    const src = /^\**sources?\**\s*:\s*(.*)$/i.exec(trimmed);
    if (src) { endPara(); out.push({ t: 'src', c: parseInline(src[1]) }); i++; continue; }
    const head = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed);
    if (head) { endPara(); out.push({ t: 'h', level: head[1].length, c: parseInline(head[2]) }); lead = true; i++; continue; }
    if (isRule(line) && !BULLET.test(line)) { endPara(); out.push({ t: 'hr' }); i++; continue; }
    if (trimmed.startsWith('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      endPara();
      const headCells = splitCells(line), rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitCells(lines[i++]));
      out.push({ t: 'table', head: headCells.map(parseInline), rows: rows.map((r) => headCells.map((_, k) => parseInline(r[k] ?? ''))) });
      lead = true;
      continue;
    }
    if (/^\s*>/.test(line)) {
      endPara();
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ t: 'quote', c: parseBlocks(q.join('\n')).map((b) => (b.t === 'p' ? { ...b, lead: false } : b)) });
      lead = true;
      continue;
    }
    if (BULLET.test(line) || NUM.test(line)) {
      endPara();
      const ordered = !BULLET.test(line);
      const list = { t: ordered ? 'ol' : 'ul', start: ordered ? +NUM.exec(line)[2] : 1, items: [] };
      const base = (BULLET.exec(line) ?? NUM.exec(line))[1].length;
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          const next = lines[i + 1] ?? '';
          if (BULLET.test(next) || NUM.test(next)) { i++; continue; }
          break;
        }
        const bm = BULLET.exec(l), nm = NUM.exec(l), m = bm ?? nm;
        if (m) {
          const ind = m[1].length, body = bm ? bm[2] : nm[3];
          if (ind > base + 1 && list.items.length) {
            const parent = list.items[list.items.length - 1];
            (parent.sub ??= { t: nm ? 'ol' : 'ul', start: nm ? +nm[2] : 1, items: [] }).items.push({ c: parseInline(body) });
          } else if ((!!nm) === ordered) {
            list.items.push({ c: parseInline(body) });
          } else {
            break;
          }
          i++;
          continue;
        }
        if (/^\s{2,}\S/.test(l) && list.items.length) {
          const it = list.items[list.items.length - 1];
          it.c = parseInline(`${flatText(it.c)} ${l.trim()}`);
          i++;
          continue;
        }
        break;
      }
      out.push(list);
      lead = true;
      continue;
    }
    para.push(trimmed);
    i++;
  }
  endPara();
  return out;
}

function renderSpans(spans, { mentions = true } = {}) {
  return spans.map((sp) => {
    if (sp.t === 'text') return esc(sp.s);
    if (sp.t === 'code') return `<code>${esc(sp.s)}</code>`;
    if (sp.t === 'at') return mentions ? `<span class="at">${esc(sp.s)}</span>` : esc(sp.s);
    if (sp.t === 'a') return `<a href="${esc(sp.href)}" target="_blank" rel="noopener noreferrer">${renderSpans(sp.c, { mentions })}</a>`;
    const tag = sp.t === 'b' ? 'strong' : sp.t === 'i' ? 'em' : 'del';
    return `<${tag}>${renderSpans(sp.c, { mentions })}</${tag}>`;
  }).join('');
}

function renderList(blk, opts) {
  const startAttr = blk.t === 'ol' && blk.start !== 1 ? ` start="${blk.start}"` : '';
  const items = blk.items.map((it) => `<li>${renderSpans(it.c, opts)}${it.sub ? renderList(it.sub, opts) : ''}</li>`).join('');
  return `<${blk.t}${startAttr}>${items}</${blk.t}>`;
}

function renderBlock(blk, opts) {
  switch (blk.t) {
    case 'p': return `<p${blk.lead ? ' class="lead"' : ''}>${renderSpans(blk.c, opts)}</p>`;
    case 'h': {
      const tag = blk.level <= 2 ? 'h3' : 'h4';
      return `<${tag}>${renderSpans(blk.c, opts)}</${tag}>`;
    }
    case 'ul':
    case 'ol':
      return renderList(blk, opts);
    case 'quote':
      return `<blockquote>${blk.c.map((b) => renderBlock(b, opts)).join('')}</blockquote>`;
    case 'code':
      return `<pre${blk.lang ? ` data-lang="${esc(blk.lang)}"` : ''}><code>${esc(blk.s)}</code></pre>`;
    case 'hr':
      return '<hr>';
    case 'src':
      return `<p class="md-src"><span>Sources:</span> ${renderSpans(blk.c, opts)}</p>`;
    case 'table': {
      const th = blk.head.map((c) => `<th>${renderSpans(c, opts)}</th>`).join('');
      const rows = blk.rows.map((r) => `<tr>${r.map((c) => `<td>${renderSpans(c, opts)}</td>`).join('')}</tr>`).join('');
      return `<div class="md-table"><table><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div>`;
    }
    default:
      return '';
  }
}

export function renderMarkdownHtml(text, opts = {}) {
  const blocks = parseBlocks(text, opts);
  if (!blocks.length) return '';
  return blocks.map((b) => renderBlock(b, opts)).join('');
}

// ---------- Document blocks (for Projects: inline block editing, task checkboxes, embedded images) ----------
const IMG_LINE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/;
const TASK_ITEM = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/;
const SAFE_IMG_URL = /^(https?:\/\/|data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,)/i;

export function splitDocumentBlocks(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }
    const start = i;
    const line = lines[i], trimmed = line.trim();
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) i++;
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', startLine: start, endLine: i - 1, raw: lines.slice(start, i).join('\n') });
      continue;
    }
    if (IMG_LINE.test(trimmed)) {
      i++;
      blocks.push({ kind: 'img', startLine: start, endLine: start, raw: trimmed });
      continue;
    }
    if (/^#{1,6}\s+/.test(trimmed)) {
      i++;
      blocks.push({ kind: 'h', startLine: start, endLine: start, raw: line });
      continue;
    }
    if (isRule(line) && !BULLET.test(line)) {
      i++;
      blocks.push({ kind: 'hr', startLine: start, endLine: start, raw: line });
      continue;
    }
    if (trimmed.startsWith('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) i++;
      blocks.push({ kind: 'table', startLine: start, endLine: i - 1, raw: lines.slice(start, i).join('\n') });
      continue;
    }
    if (/^\s*>/.test(line)) {
      while (i < lines.length && /^\s*>/.test(lines[i])) i++;
      blocks.push({ kind: 'quote', startLine: start, endLine: i - 1, raw: lines.slice(start, i).join('\n') });
      continue;
    }
    if (BULLET.test(line) || NUM.test(line)) {
      const ordered = !BULLET.test(line);
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) break;
        const bm = BULLET.exec(l), nm = NUM.exec(l);
        if (bm && !ordered) { i++; continue; }
        if (nm && ordered) { i++; continue; }
        if (/^\s{2,}\S/.test(l)) { i++; continue; }
        break;
      }
      blocks.push({ kind: ordered ? 'ol' : 'ul', startLine: start, endLine: i - 1, raw: lines.slice(start, i).join('\n') });
      continue;
    }
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(`{3,}|~{3,})/.test(lines[i]) &&
      !IMG_LINE.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !(isRule(lines[i]) && !BULLET.test(lines[i])) &&
      !(/^\s*>/.test(lines[i])) &&
      !BULLET.test(lines[i]) &&
      !NUM.test(lines[i]) &&
      !(lines[i].trim().startsWith('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) i++;
    blocks.push({ kind: 'p', startLine: start, endLine: i - 1, raw: lines.slice(start, i).join('\n') });
  }
  return blocks;
}

export function renderDocumentBlock(blk, { index = 0, resolveImage = null, interactiveTasks = true } = {}) {
  const opts = { mentions: true };
  if (blk.kind === 'h') {
    const m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(blk.raw.trim());
    const lvl = Math.min(3, m ? m[1].length : 2);
    return `<h${lvl}>${renderSpans(parseInline(m ? m[2] : blk.raw), opts)}</h${lvl}>`;
  }
  if (blk.kind === 'img') {
    const m = IMG_LINE.exec(blk.raw.trim());
    const alt = m?.[1] || '', src = m?.[2] || '';
    const direct = SAFE_IMG_URL.test(src) ? src : (resolveImage ? resolveImage(src) : null);
    const caption = alt || src.split('/').pop() || 'Image';
    const media = direct
      ? `<img src="${esc(direct)}" alt="${esc(caption)}" loading="lazy">`
      : `<div class="md-fig-load" data-asset-slot="${esc(src)}">Loading image…</div>`;
    return `<figure class="md-fig" data-open-img="${esc(src)}" data-img-title="${esc(caption)}">
      <div class="img-stage">${media}<span class="zoom-chip">⤢ Zoom</span></div>
      <figcaption><span>${esc(caption)}</span><code>${esc(src)}</code></figcaption>
    </figure>`;
  }
  if (blk.kind === 'code') {
    const lines = blk.raw.split('\n');
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(lines[0] || '');
    const lang = fence?.[2] || 'code';
    const hasEnd = lines.length > 1 && lines[lines.length - 1].trim().startsWith(fence?.[1] || '```');
    const body = lines.slice(1, hasEnd ? -1 : undefined).join('\n');
    return `<div class="codeblock"><div class="codeblock-h"><span>${esc(lang)}</span></div><pre><code>${esc(body)}</code></pre></div>`;
  }
  if (blk.kind === 'hr') return '<hr>';
  if (blk.kind === 'quote') {
    const inner = blk.raw.split('\n').map((l) => l.replace(/^\s*>\s?/, '')).join('\n');
    return `<blockquote>${renderMarkdownHtml(inner, opts)}</blockquote>`;
  }
  if (blk.kind === 'table') {
    const lines = blk.raw.split('\n');
    const headCells = splitCells(lines[0] || '');
    const rows = lines.slice(2).map(splitCells);
    const th = headCells.map((c) => `<th>${renderSpans(parseInline(c), opts)}</th>`).join('');
    const tb = rows.map((r) => `<tr>${headCells.map((_, k) => `<td>${renderSpans(parseInline(r[k] ?? ''), opts)}</td>`).join('')}</tr>`).join('');
    return `<div class="md-table"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
  }
  if (blk.kind === 'ul' || blk.kind === 'ol') {
    const lines = blk.raw.split('\n');
    const hasTask = blk.kind === 'ul' && lines.some((l) => TASK_ITEM.test(l));
    if (hasTask) {
      const items = lines.map((l, li) => {
        const tm = TASK_ITEM.exec(l);
        if (tm) {
          const done = tm[2].toLowerCase() === 'x';
          const chk = interactiveTasks
            ? `<button type="button" class="p-chk ${done ? 'on' : ''}" data-act="p-task" data-blk="${index}" data-li="${li}" aria-pressed="${done}">${done ? '✓' : ''}</button>`
            : `<span class="p-chk ${done ? 'on' : ''}">${done ? '✓' : ''}</span>`;
          return `<li class="p-task ${done ? 'done' : ''}">${chk}<span>${renderSpans(parseInline(tm[3]), opts)}</span></li>`;
        }
        const bm = BULLET.exec(l);
        return `<li>${renderSpans(parseInline(bm ? bm[2] : l.trim()), opts)}</li>`;
      }).join('');
      return `<ul class="p-tasks">${items}</ul>`;
    }
    return renderMarkdownHtml(blk.raw, opts);
  }
  return `<p>${renderSpans(parseInline(blk.raw.split('\n').map((l) => l.trim()).join(' ')), opts)}</p>`;
}
