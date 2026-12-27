// Inbox: threads scored by code (entity `thread`), triage rules (entity `triage_rule`), thresholds in settings.
import { J } from '../core.js';
import { apply, read, refresh, request, setSettings, setting } from '../brain.js';
import { openPop } from './calendar-popup.js';

const { ic, esc, $ } = J;

Object.defineProperty(J, 'inbox', { get: () => ({ threads: read('thread'), rules: read('triage_rule'), th: setting('triage') }) });
const edits = {}; // draft text you are typing, per thread; stored when you send
J.bucket = (s) => s >= J.inbox.th.priority ? 'priority' : s >= J.inbox.th.reply ? 'reply' : s >= J.inbox.th.fyi ? 'fyi' : 'noise';
const BUCKETS = [['priority', 'Priority'], ['reply', 'Needs reply'], ['fyi', 'FYI'], ['noise', 'Noise'], ['all', 'All']];
const ROUTE = { finance: 'Finance & Admin' };
const projectNames = () => read('project').map((p) => p.name).filter(Boolean);
const routeLabel = (r) => {
  if (!r) return '';
  if (ROUTE[r]) return ROUTE[r];
  const p = read('project').find((x) => x.id === r || x.name.toLowerCase() === String(r).toLowerCase());
  return p ? `Projects · ${p.name}` : r;
};
J.inboxSrc = 'all';
const IB = {
  tab: 'all',
  sel: 't1',
  mailTheme: 'paper', // 'paper' | 'dimmed' (for Layout Sheet mode)
  viewOverride: {}, // threadId -> 'auto' | 'reader' | 'sheet'
  digestClosed: {}, // threadId -> boolean
  selectMode: false,
  selected: new Set(),
  lastIdx: null,
  loadingBody: new Set(),
  bodyChecked: new Set(),
};
const OUTLOOK_PREVIEW_LEN = 255;

function ensureMailBody(t) {
  if (!t || t.src !== 'outlook' || !t.acct) return;
  if (String(t.body || '').length > OUTLOOK_PREVIEW_LEN) return;
  const key = `${t.id}@${t.time || ''}`;
  if (IB.loadingBody.has(t.id) || IB.bodyChecked.has(key)) return;
  IB.loadingBody.add(t.id);
  request('mail.ensure_body', { id: t.id })
    .then(async (res) => {
      IB.loadingBody.delete(t.id);
      IB.bodyChecked.add(key);
      if (res?.updated) await refresh('thread');
      J.refresh();
    })
    .catch(() => {
      IB.loadingBody.delete(t.id);
      IB.bodyChecked.add(key);
      J.refresh();
    });
}
const looksLikeHtml = (s) => /<(?:!doctype|html|body|div|table|style|meta|head|p|br)(?=[\s/>])/i.test(String(s || ''));
const SKIPPED = /<!--|<(style|script|title|noscript)(?=[\s/>])/gi;
const BLOCKS = /^(?:br|p|div|tr|li|h[1-6]|blockquote|ul|ol|table|section|article|header|footer|pre|hr)$/;
// Read by hand, once from front to back: a page built from a mail with thousands of open tags would freeze the window.
function stripMailHtml(s) {
  const raw = String(s || '');
  if (!looksLikeHtml(raw)) return raw;
  let kept = '', at = 0;
  SKIPPED.lastIndex = 0;
  for (let open; (open = SKIPPED.exec(raw));) {
    kept += `${raw.slice(at, open.index)} `;
    const close = open[1] ? new RegExp(`</${open[1]}[^<>]*>`, 'gi') : /-->/g;
    close.lastIndex = SKIPPED.lastIndex;
    if (!close.exec(raw)) { at = raw.length; break; }
    at = SKIPPED.lastIndex = close.lastIndex;
  }
  const text = (kept + raw.slice(at)).replace(/<[a-z!/?][^<>]*>/gi, (tag) => {
    const name = (/^<\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1] || '').toLowerCase();
    return BLOCKS.test(name) ? '\n' : name === 'td' || name === 'th' ? ' ' : '';
  }).replace(/</g, '&lt;');
  return new DOMParser().parseFromString(text, 'text/html').body.textContent // only entities are left to read
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
J.mailText = stripMailHtml;
function collapseLiteralUrls(html) {
  // Collapse giant literal tracking URLs in text nodes (outside tag attributes) into compact domain chips.
  return String(html || '').replace(/(^|>)([^<]+)(?=<|$)/g, (_, prefix, text) => {
    const cleaned = text.replace(/https?:\/\/[^\s)<>"]{48,}/g, (url) => {
      let host = 'Link';
      try { host = new URL(url.replace(/&amp;/g, '&')).hostname.replace(/^www\./, ''); } catch {}
      return `↗ ${host}`;
    });
    return prefix + cleaned;
  });
}
const UNSUB_SIGNAL_RE = /\b(unsubscribe|abmelden|abbestellen|manage preferences|email preferences|opt[\s-]?out|list-unsubscribe|newsletter|werbung|marketing)\b/i;
const FOOTER_LINE_RE = /^(?:unsubscribe|abmelden|abbestellen|manage preferences|update preferences|view in browser|im browser ansehen|privacy policy|datenschutz|impressum|copyright\s*©|©\s*\d{4}|sent by|you(?:'re| are) receiving this|du erhältst diese|sie erhalten diese|to stop receiving|no longer wish to receive)/i;
const QUOTE_START_RE = /^(?:on\s+.{4,80}\s+wrote:|am\s+.{4,80}\s+schrieb\s+.+:|from:\s*.+|von:\s*.+|----+ ?original message ?----+|_{8,}|>)/i;
const URL_IN_TEXT_RE = /https?:\/\/[^\s)<>"]+/gi;

function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').replace(/&amp;/g, '&').trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch {}
  return '';
}

function linkHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Link'; }
}

function detectMailLayout(raw, plainText) {
  const s = String(raw || '');
  if (!looksLikeHtml(s)) return 'reader';
  if (s.length > 260_000) return 'sheet';
  const tdCount = (s.match(/<td[\s>]/gi) || []).length;
  const imgTags = s.match(/<img\b[^>]*>/gi) || [];
  const realImgs = imgTags.filter((tag) => !/(?:width|height)\s*=\s*["']?1["']?/i.test(tag)).length;
  const hasStyledCards = /background(?:-color)?\s*:\s*(?!transparent|inherit|initial|none|#fff\b|#ffffff\b|rgb\(255)/i.test(s)
    && (tdCount >= 4 || realImgs >= 1);
  if (tdCount >= 6 || realImgs >= 2 || hasStyledCards) return 'sheet';
  if (plainText.length < 30 && realImgs >= 1) return 'sheet';
  return 'reader';
}

function extractMailLinks(raw, plainText) {
  const seen = new Set();
  const out = [];
  const add = (href, label) => {
    const cleanHref = safeHttpUrl(href);
    if (!cleanHref) return;
    const host = linkHost(cleanHref);
    if (seen.has(cleanHref) || out.length >= 6) return;
    if (/unsubscribe|optout|opt-out|preferences|tracking|pixel|beacon/i.test(cleanHref) && out.length >= 1) return;
    seen.add(cleanHref);
    const cleanLabel = String(label || '').replace(/\s+/g, ' ').trim();
    out.push({
      href: cleanHref,
      host,
      label: cleanLabel && cleanLabel.length <= 96 && !/^https?:\/\//i.test(cleanLabel) ? cleanLabel : host,
    });
  };
  const s = String(raw || '');
  if (looksLikeHtml(s) && s.length <= 260_000) {
    const aRe = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = aRe.exec(s)) && out.length < 10) {
      const href = m[1] || m[2] || '';
      const txt = stripMailHtml(m[3] || '');
      add(href, txt);
    }
  }
  const plainMatches = String(plainText || '').match(URL_IN_TEXT_RE) || [];
  for (const u of plainMatches) add(u, '');
  return out;
}

function analyzeMail(t) {
  const raw = String(t?.body || t?.snip || '');
  const plain = stripMailHtml(raw);
  const rawLines = plain.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const bodyLines = [];
  const footerLines = [];
  const quoteLines = [];
  let inQuote = false;
  let inFooter = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!inQuote && i > 0 && QUOTE_START_RE.test(line)) inQuote = true;
    if (inQuote) { quoteLines.push(line); continue; }
    if (!inFooter && i >= Math.max(2, rawLines.length - 5) && FOOTER_LINE_RE.test(line)) inFooter = true;
    if (inFooter) footerLines.push(line);
    else bodyLines.push(line);
  }

  const coreText = bodyLines.join('\n');
  const coreLen = coreText.replace(/\s+/g, ' ').trim().length;
  const wordCount = coreText ? coreText.split(/\s+/).filter(Boolean).length : 0;
  const links = extractMailLinks(raw, plain);
  const hasUnsub = UNSUB_SIGNAL_RE.test(raw) || UNSUB_SIGNAL_RE.test(plain) || J.bucket(t?.score ?? 0) === 'noise';
  const autoLayout = detectMailLayout(raw, plain);
  // Short-mail rule: truly short emails (< 300 chars and <= 50 words, single message without quotes/rich layout) need no summary.
  const isVeryShort = coreLen < 300 && wordCount <= 50 && quoteLines.length === 0 && autoLayout === 'reader';

  // Deterministic 1–2 bullet digest (zero AI latency).
  const digestBullets = [];
  const sentences = coreText
    .replace(URL_IN_TEXT_RE, (u) => linkHost(u))
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter((x) => x.length >= 16);
  if (sentences[0]) digestBullets.push(sentences[0].slice(0, 170) + (sentences[0].length > 170 ? '…' : ''));
  const actionSent = sentences.slice(1).find((x) => /\?|€|\$|eur\b|usd\b|frist|deadline|termin|rechnung|invoice|bitte|please|confirm|bestätig/i.test(x));
  const second = actionSent || sentences[1];
  if (second && second !== sentences[0]) {
    digestBullets.push(second.slice(0, 170) + (second.length > 170 ? '…' : ''));
  }

  const senderEmail = (String(t?.from || '').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] || String(t?.from || '')).trim();
  const senderKey = senderEmail.toLowerCase();
  const sameSenderCount = senderKey
    ? J.inbox.threads.filter((x) => String(x.from || '').toLowerCase().includes(senderKey.includes('@') ? senderKey.split('@')[1] : senderKey)).length
    : 0;

  return {
    raw,
    plain,
    bodyLines,
    footerLines,
    quoteLines,
    coreLen,
    wordCount,
    links,
    hasUnsub,
    autoLayout,
    isVeryShort,
    digestBullets,
    senderEmail,
    sameSenderCount,
  };
}

function renderInlineTextWithLinks(line, knownLinks) {
  // Match known link labels or bare URLs cleanly into clickable anchors.
  const trimmed = line.trim();
  const exactLink = knownLinks.find((l) => l.label && l.label.toLowerCase() === trimmed.toLowerCase());
  if (exactLink) {
    return `<a class="mail-cta-pill" href="${esc(exactLink.href)}" target="_blank" rel="noopener noreferrer"><span>↗ ${esc(exactLink.label)}</span><span class="mail-cta-host">${esc(exactLink.host)}</span></a>`;
  }
  const parts = [];
  let last = 0;
  URL_IN_TEXT_RE.lastIndex = 0;
  let m;
  while ((m = URL_IN_TEXT_RE.exec(trimmed))) {
    if (m.index > last) parts.push(esc(trimmed.slice(last, m.index)));
    const href = safeHttpUrl(m[0]);
    if (href) {
      parts.push(`<a class="mail-inline-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">↗ ${esc(linkHost(href))}</a>`);
    } else {
      parts.push(esc(m[0]));
    }
    last = m.index + m[0].length;
  }
  if (last < trimmed.length) parts.push(esc(trimmed.slice(last)));
  return parts.join('');
}

function renderCleanReaderBody(t, info) {
  if (!info.bodyLines.length && !info.footerLines.length && !info.quoteLines.length) {
    return `<div class="mail-reader"><div class="mail-reader-prose"><p class="muted">${J.t('Kein Textinhalt in dieser E-Mail.', 'No text content in this email.')}</p></div></div>`;
  }
  // Group short consecutive single-line punch items smoothly while keeping normal paragraphs clean.
  const htmlBlocks = info.bodyLines.map((line, idx) => {
    const rendered = renderInlineTextWithLinks(line, info.links);
    if (rendered.startsWith('<a class="mail-cta-pill"')) return `<div class="mail-cta-row">${rendered}</div>`;
    return `<p class="${idx === 0 && line.length <= 90 ? 'lead' : ''}">${rendered}</p>`;
  }).join('');

  const quoteFold = info.quoteLines.length
    ? `<details class="mail-fold"><summary>··· ${J.t(`Zitierten Verlauf anzeigen (${info.quoteLines.length} Zeilen)`, `Show quoted history (${info.quoteLines.length} lines)`)}</summary><div class="mail-fold-body">${esc(info.quoteLines.join('\n'))}</div></details>`
    : '';
  const footerFold = info.footerLines.length
    ? `<details class="mail-fold"><summary>▸ ${J.t(`Newsletter-Footer & Hinweise (${info.footerLines.length} Zeilen)`, `Newsletter footer & notices (${info.footerLines.length} lines)`)}</summary><div class="mail-fold-body">${esc(info.footerLines.join('\n'))}</div></details>`
    : '';

  return `<div class="mail-reader"><div class="mail-reader-prose">${htmlBlocks}${quoteFold}${footerFold}</div></div>`;
}

function buildMailSrcdoc(body, theme) {
  const dimmed = theme === 'dimmed' || theme === 'dark';
  const baseTag = '<base target="_blank" rel="noopener noreferrer">';
  const baseStyle = dimmed
    ? '<style>*{box-sizing:border-box}html,body{background:#14161d;color:#e4e4e7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;margin:0;padding:20px 24px;overflow-x:hidden;overflow-wrap:anywhere;word-break:break-word;color-scheme:dark}a{color:#60a5fa}table{max-width:100%!important}img{max-width:100%!important;height:auto!important}</style>'
    : '<style>*{box-sizing:border-box}html,body{background:#faf9f6;color:#18181b;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;margin:0;padding:20px 24px;overflow-x:hidden;overflow-wrap:anywhere;word-break:break-word;color-scheme:light}a{color:#0062d6}table{max-width:100%!important}img{max-width:100%!important;height:auto!important}</style>';
  const raw = String(body || '');
  const content = looksLikeHtml(raw)
    ? collapseLiteralUrls(raw)
    : `<div style="white-space:pre-wrap;max-width:62ch">${collapseLiteralUrls(esc(raw))}</div>`;
  const inject = `${baseTag}${baseStyle}`;
  return /<head[\s>]/i.test(content) ? content.replace(/<head([^>]*)>/i, `<head$1>${inject}`) : `${inject}${content}`;
}

function estimateFrameHeight(info) {
  const lines = Math.max(4, info.bodyLines.length + Math.min(8, info.footerLines.length));
  const chars = Math.max(120, info.plain.length);
  const est = Math.round(140 + lines * 26 + Math.min(chars, 4000) * 0.08);
  return Math.max(240, Math.min(680, est));
}

function renderMailViewer(t) {
  const pref = J.S.mailView || 'smart_adaptive'; // 'smart_adaptive' (Nr. 6) | 'adaptive' (Nr. 5) | 'digest' (Nr. 3)
  const info = analyzeMail(t);
  const canMailAct = ['gmail', 'outlook'].includes(t.src);
  const override = IB.viewOverride[t.id] || 'auto';
  const activeLayout = override === 'auto' ? info.autoLayout : override;
  const sheetTheme = IB.mailTheme === 'dimmed' ? 'dimmed' : 'paper';

  // Nr. 6 (smart_adaptive): show summary ONLY when mail is NOT very short; Nr. 3 (digest): always show if bullets exist; Nr. 5 (adaptive): never show summary.
  const showSummary = pref === 'digest'
    ? info.digestBullets.length > 0
    : (pref === 'smart_adaptive' && !info.isVeryShort && info.digestBullets.length > 0);
  const digestOpen = !IB.digestClosed[t.id];
  const showActionZone = showSummary || (info.hasUnsub && canMailAct) || (pref === 'digest' && (info.links.length > 0 || t.attach));

  const muteBtn = canMailAct && info.hasUnsub
    ? `<button class="btn xs danger" data-act="ib-mute" data-t="${esc(t.id)}" title="${J.t('Per RFC 8058 abmelden, alte Mails in Spam verschieben und Absender dauerhaft blockieren', 'Unsubscribe via RFC 8058, move past mails to Spam and block sender')}">${J.t('⊘ Abmelden & Blockieren', '⊘ Unsubscribe & Block')}${info.sameSenderCount > 1 ? ` (${info.sameSenderCount})` : ''}</button>`
    : '';
  const topLinks = info.links.slice(0, 2).map((l) => `<a class="btn xs mail-link-btn" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer">↗ ${esc(l.host)}</a>`).join('');

  const digestZone = showActionZone ? `
    <div class="mail-digest ${info.hasUnsub ? 'spam-tint' : ''}" data-mail-digest>
      <div class="mail-digest-head">
        ${showSummary ? `<span class="pill v">✦ ${J.t('Kurzfassung', 'Summary')}</span>` : ''}
        ${info.hasUnsub ? `<span class="pill y">${J.t('Newsletter / Werbung erkannt', 'Newsletter / bulk detected')}${info.sameSenderCount > 1 ? ` · ${info.sameSenderCount} Mails` : ''}</span>` : ''}
        ${t.route ? `<span class="pill a">→ ${esc(routeLabel(t.route))}</span>` : ''}
        ${showSummary ? `<button class="btn xs ghost" style="margin-left:auto" data-act="ib-digest-tog" data-t="${esc(t.id)}">${digestOpen ? J.t('Kompakt ▴', 'Compact ▴') : J.t('Anzeigen ▾', 'Show ▾')}</button>` : ''}
      </div>
      ${showSummary && digestOpen ? `<ul class="mail-digest-bullets">${info.digestBullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
      ${(topLinks || t.attach || muteBtn) ? `<div class="mail-digest-actions">${topLinks}${t.attach ? `<span class="chip">${ic('doc', 11)}${esc(t.attach)}</span>` : ''}<span class="sp"></span>${muteBtn}</div>` : ''}
    </div>` : '';

  const loadingFull = IB.loadingBody.has(t.id);
  const engineLabel = activeLayout === 'sheet'
    ? J.t('Layout Sheet', 'Layout Sheet')
    : J.t('Clean Reader', 'Clean Reader');
  const engineBar = `
    <div class="mail-engine-bar">
      <div class="row" style="gap:7px">
        <span class="mail-engine-tag">⚡ ${override === 'auto' ? `Auto · ${engineLabel}` : engineLabel}</span>
        ${loadingFull
          ? `<span class="tiny muted">${J.t('Volltext wird geladen…', 'Loading full email…')}</span>`
          : (pref === 'smart_adaptive' && info.isVeryShort ? `<span class="tiny muted">${J.t('Kurze Mail · direkt lesbar', 'Short mail · direct view')}</span>` : '')}
      </div>
      <div class="row" style="gap:6px">
        ${activeLayout === 'sheet' ? `<div class="seg sm"><button class="${sheetTheme === 'paper' ? 'on' : ''}" data-act="ib-mail-theme" data-v="paper">${J.t('Papier', 'Paper')}</button><button class="${sheetTheme === 'dimmed' ? 'on' : ''}" data-act="ib-mail-theme" data-v="dimmed">${J.t('Gedimmt', 'Dimmed')}</button></div>` : ''}
        <div class="seg sm">
          <button class="${override === 'auto' ? 'on' : ''}" data-act="ib-view-mode" data-t="${esc(t.id)}" data-v="auto">Auto</button>
          <button class="${override === 'reader' ? 'on' : ''}" data-act="ib-view-mode" data-t="${esc(t.id)}" data-v="reader">Reader</button>
          <button class="${override === 'sheet' ? 'on' : ''}" data-act="ib-view-mode" data-t="${esc(t.id)}" data-v="sheet">Sheet</button>
        </div>
      </div>
    </div>`;

  const bodyHtml = activeLayout === 'sheet'
    ? `<iframe class="mail-frame ${sheetTheme === 'dimmed' ? 'dark' : ''}" style="min-height:${estimateFrameHeight(info)}px" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" aria-label="${esc(t.subj || 'Email content')}" srcdoc="${esc(buildMailSrcdoc(info.raw, sheetTheme))}"></iframe>`
    : renderCleanReaderBody(t, info);

  const attachRow = t.attach && !showActionZone
    ? `<div class="row" style="padding:10px 16px;border-top:1px solid var(--line)"><span class="chip">${ic('doc', 12)}${esc(t.attach)}</span></div>`
    : '';

  return `<div class="mail-unified" data-mail-view="${esc(pref)}" data-mail-layout="${esc(activeLayout)}">${digestZone}${engineBar}${bodyHtml}${attachRow}</div>`;
}

/* =================== INBOX =================== */
// What a tab shows, in order. Range selection uses the row numbers, so it needs the very same list.
const inTab = (all) => all.filter((t) => IB.tab === 'all' || J.bucket(t.score) === IB.tab).sort(J.newestFirst);
const visible = () => J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && (J.inboxSrc === 'all' || t.src === J.inboxSrc));
J.page('inbox', {
  title: 'Inbox', icon: 'inbox', flush: true,
  sub: () => `Unified · ${J.S.sources.length} sources · scored by code before any AI`,
  badge: () => null,
  onGo: (o) => { if (o.src) J.inboxSrc = o.src; if (o.thread) { const t = J.inbox.threads.find((x) => x.id === o.thread); if (t) { IB.sel = t.id; IB.tab = J.bucket(t.score); J.inboxSrc = 'all'; } } },
  actions: () => `<button class="btn sm ${IB.selectMode ? 'sel-active' : ''}" data-act="ib-select-mode">${ic('check', 13)}${IB.selectMode ? 'Fertig' : 'Auswählen'}</button><button class="btn sm" data-act="ib-sync">${ic('refresh', 13)}Sync Mail</button><button class="btn sm" data-act="ib-older" title="Lädt einen weiteren Batch älterer E-Mails (schonend ohne Rate-Limit)">${ic('clock', 13)}Ältere laden</button><button class="btn sm" data-dlg="rules">${ic('filter', 13)}Triage rules</button>`,
  askPh: 'Ask about the inbox… e.g. “summarize unread” or “why is this priority?”',
  render() {
    const all = visible(); const list = inTab(all);
    for (const id of [...IB.selected]) if (!J.inbox.threads.some((x) => x.id === id)) IB.selected.delete(id);
    if (!list.find((t) => t.id === IB.sel) && list[0]) IB.sel = list[0].id;
    const t = list.find((x) => x.id === IB.sel);
    if (!IB.selectMode && t) ensureMailBody(t);
    const selList = J.inbox.threads.filter((x) => IB.selected.has(x.id) && ['gmail', 'outlook'].includes(x.src));
    const deletableList = list.filter((x) => ['gmail', 'outlook'].includes(x.src));
    const allChk = deletableList.length > 0 && deletableList.every((x) => IB.selected.has(x.id));
    const noiseCount = all.filter((x) => ['gmail', 'outlook'].includes(x.src) && J.bucket(x.score) === 'noise').length;
    J.setCtx({ activeView: 'inbox', selection: t ? { type: 'thread', id: t.id, label: t.subj, score: t.score, route: t.route } : null });
    return `<div class="ilist"><div class="ilist-h"><div class="seg sm" style="width:100%">${BUCKETS.map(([k, l]) => { const n = k === 'all' ? all.length : all.filter((x) => J.bucket(x.score) === k).length; return `<button class="${IB.tab === k ? 'on' : ''}" data-act="ib-tab" data-v="${k}" style="flex:1;justify-content:center">${l}<span class="tiny muted">${n}</span></button>`; }).join('')}</div>
      <div class="chips"><button class="chip ${J.inboxSrc === 'all' ? 'on' : ''}" data-act="ib-src" data-v="all">All</button>${J.S.sources.map((s) => `<button class="chip ${J.inboxSrc === s ? 'on' : ''}" data-act="ib-src" data-v="${s}">${J.tile(s, 14)}${J.APPS[s].name}</button>`).join('')}</div></div>
      ${IB.selectMode ? `<div class="sel-strip" style="flex-wrap:wrap"><button class="ib-cb ${allChk ? 'on' : ''}" data-act="ib-sel-all" aria-label="Alle markieren">${allChk ? ic('check', 10, 3) : ''}</button><span>${selList.length ? `<b>${selList.length}</b> markiert` : 'Alle'}</span>${noiseCount ? `<button class="btn xs ghost" data-act="ib-sel-noise">Noise (${noiseCount})</button>` : ''}<span style="margin-left:auto;display:flex;gap:5px;align-items:center">${selList.length ? `<button class="btn xs ghost" data-act="ib-sel-clear">Leeren</button><button class="btn xs danger-solid" data-act="ib-trash-batch">${ic('trash', 12)}Löschen (${selList.length})</button>` : ''}</span></div>` : ''}
      <div class="ilist-b" data-keep="il">${list.map((x, idx) => { const canDel = ['gmail', 'outlook'].includes(x.src); const chk = IB.selected.has(x.id); return `<button class="th ${!IB.selectMode && x.id === IB.sel ? 'on' : ''} ${chk ? 'checked' : ''} ${x.unread ? 'unread' : ''}" data-act="ib-sel" data-t="${esc(x.id)}" data-idx="${idx}">${IB.selectMode && canDel ? `<span class="ib-cb ${chk ? 'on' : ''}" aria-hidden="true">${chk ? ic('check', 10, 3) : ''}</span>` : ''}${J.tile(x.src, 26)}<div style="min-width:0;flex:1"><div class="t1"><b>${esc(x.from)}</b><span class="tiny muted" title="${esc(J.fmtMailTime(x.time, { full: true }))}">${esc(J.fmtMailTime(x.time))}</span></div><div class="t2">${esc(x.subj)}</div><div class="t3">${esc(stripMailHtml(x.snip).slice(0, 140))}</div><div class="row" style="margin-top:6px;gap:5px"><span class="score ${x.score >= 70 ? 'hi' : x.score < 0 ? 'lo' : ''}">${x.score}</span>${x.route ? `<span class="pill">${esc(routeLabel(x.route))}</span>` : ''}${x.draft && !x.sent ? '<span class="pill a">Draft</span>' : ''}${x.sent ? '<span class="pill g">Sent</span>' : ''}</div></div></button>`; }).join('') || '<div class="empty">Nothing here. Noise is never deleted, only filtered.</div>'}</div></div>
      <div class="idetail" data-keep="id">${IB.selectMode && selList.length ? bulkDetail(selList) : (t ? detail(t) : '<div class="empty">Select a thread</div>')}</div>`;
  },
  context: () => {
    const t = J.inbox.threads.find((x) => x.id === IB.sel); if (!t) return '';
    const why = Array.isArray(t.why) ? t.why : [];
    const whyRows = why.map((entry) => {
      if (Array.isArray(entry)) {
        const [l, w] = entry;
        return `<div><span class="sub">${esc(l)}</span><span class="${w >= 0 ? 'pos' : 'neg'}">${w >= 0 ? '+' : ''}${w}</span></div>`;
      }
      return `<div><span class="sub">${esc(String(entry))}</span></div>`;
    }).join('');
    return `<div class="card"><div class="lbl" style="margin-bottom:8px">Why this score · deterministic</div><div class="sbreak">${whyRows}<div class="hr" style="margin:4px 0"></div><div><b>Total</b><b class="mono">${t.score} → ${BUCKETS.find((b) => b[0] === J.bucket(t.score))[1]}</b></div></div></div>`;
  },
  ask: (q) => {
    const t = J.inbox.threads.find((x) => x.id === IB.sel);
    const ctx = t ? `E-Mail „${t.subj}“ von ${t.from} (${t.src}): ` : 'Posteingang: ';
    J.go('chat', { agent: 'main' });
    request('chat.send', { agent: 'main', text: `${ctx}${q}` }).catch(() => {});
    return false;
  },
  prd: {
    goal: 'One inbox for every connected messaging app. Code scores each thread before any AI runs, routes it to the right category or project folder, and drafts replies from that folder’s context. Nothing is sent or deleted without your approval.',
    functions: ['Sources are added/removed in Settings → Inbox sources (Gmail, Outlook, Slack, WhatsApp, GitHub, Telegram, Linear…)', 'Deterministic triage: keyword/sender/header rules + BM25 match against project folders + optional local Bayes from your clicks', 'Buckets by score thresholds: Priority ≥70 · Needs reply ≥40 · FYI ≥0 · Noise <0', 'Cross-routing: invoices → Finance & Admin, meeting requests → Calendar proposal', 'Folder-grounded draft (e.g. Verein/context/), editable, with cited files and the skill used', 'Approve & Send is the only send path; edits become style notes for the drafting agent'],
    data: ['Threads cached locally (SQLite or JSON), bodies never leave the Mac except to the chosen model', 'Rules in ~/Tandem/Data/triage-rules.json; per-project keywords live in the project’s AGENTS.md'],
    notify: ['Banner only for Priority', 'Approve & Send → card lifts, “Sent” state, toast', 'Edited draft → “Style note saved” toast'],
    context: ['selection: thread id, subject, score, route'],
    decisions: ['Q3 → B + code-first triage', 'Tandem only sends after your approval; drafts are editable'],
    open: ['Do we learn priority from clicks (Bayes) in v1 or v2?'],
  },
});
J.act['ib-file'] = async el => {
  el.disabled = true;
  try {
    const res = await request('connectors.file_mail', { id: el.dataset.t, folder: el.dataset.folder });
    const shortPath = String(res?.path || '').replace(/^.*\/(Data\/Mail\/)/, '$1');
    const pretty = shortPath.length > 48 ? shortPath.slice(0, 34) + '…' + shortPath.slice(-10) : shortPath;
    if (res?.removedFromInbox) {
      await refresh('thread', 'card');
      J.refresh();
      J.toast({ kind: 'ok', title: `Nach „${res.folderName || el.dataset.folder}“ verschoben`, body: `${pretty} · aus dem Posteingang entfernt.` });
    } else if (res?.moveError) {
      J.toast({ kind: 'warn', title: 'Lokal gespeichert, aber Verschieben fehlgeschlagen', body: res.moveError });
    } else {
      J.toast({ kind: 'ok', title: 'Lokal gespeichert', body: pretty });
    }
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Konnte E-Mail nicht speichern', body: e.message || String(e) });
  } finally {
    el.disabled = false;
  }
};
function bulkDetail(items) {
  const gCnt = items.filter((x) => x.src === 'gmail').length;
  const oCnt = items.filter((x) => x.src === 'outlook').length;
  return `<div class="bulk-panel">
    <div>
      <h2 style="font-size:18px;margin:0 0 4px">${items.length} E-Mails ausgewählt</h2>
      <div class="small sub">${[gCnt ? `${gCnt} Gmail` : '', oCnt ? `${oCnt} Outlook` : ''].filter(Boolean).join(' · ')} · werden in den Papierkorb / Gelöschte Elemente verschoben. Bereits gelöschte Mails werden lokal bereinigt.</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto">
      ${items.map((x) => `<div class="bulk-mini-row">${J.tile(x.src, 20)}<span class="sp"><b>${esc(x.from)}</b> — ${esc(x.subj)}</span><button class="btn xs ghost" data-act="ib-sel-rm" data-t="${esc(x.id)}">✕</button></div>`).join('')}
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn sm danger-solid" data-act="ib-trash-batch">${ic('trash', 12)}${items.length} in Papierkorb verschieben</button>
      <button class="btn sm ghost" data-act="ib-sel-clear">Auswahl aufheben</button>
    </div>
  </div>`;
}
J.act['ib-trash'] = async (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t);
  if (!t) return;
  el.disabled = true;
  try {
    const res = await request('connectors.trash_mail', { id: t.id, confirmed: true });
    await refresh('thread', 'card');
    J.refresh();
    const prov = J.APPS[t.src]?.name || t.src;
    J.toast({ kind: 'ok', title: res?.alreadyTrashed ? 'Lokal bereinigt' : 'In Papierkorb verschoben', body: res?.alreadyTrashed ? `Lag bereits im ${prov}-Papierkorb und wurde aus Tandem entfernt.` : `${prov} & Tandem aktualisiert.` });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Löschen fehlgeschlagen', body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['ib-select-mode'] = () => {
  IB.selectMode = !IB.selectMode;
  if (!IB.selectMode) IB.selected.clear();
  IB.lastIdx = null;
  J.renderStage(true);
  J.refresh();
};
J.act['ib-sel-all'] = () => {
  const list = visible().filter((t) => (IB.tab === 'all' || J.bucket(t.score) === IB.tab) && ['gmail', 'outlook'].includes(t.src));
  const allChk = list.length > 0 && list.every((x) => IB.selected.has(x.id));
  for (const x of list) { if (allChk) IB.selected.delete(x.id); else IB.selected.add(x.id); }
  J.refresh();
};
J.act['ib-sel-noise'] = () => {
  IB.selected = new Set(visible().filter((x) => ['gmail', 'outlook'].includes(x.src) && J.bucket(x.score) === 'noise').map((x) => x.id));
  J.refresh();
};
J.act['ib-sel-clear'] = () => { IB.selected.clear(); IB.lastIdx = null; J.refresh(); };
J.act['ib-sel-rm'] = (el) => { IB.selected.delete(el.dataset.t); J.refresh(); };
J.act['ib-trash-batch'] = async (el) => {
  const ids = [...IB.selected];
  if (!ids.length) return;
  el.disabled = true;
  try {
    const res = await request('connectors.trash_mail_batch', { ids, confirmed: true });
    for (const r of res?.results || []) { if (r.ok) IB.selected.delete(r.id); }
    if (!IB.selected.size) IB.selectMode = false;
    await refresh('thread', 'card');
    J.refresh();
    const okCount = Number(res?.trashed || 0) + Number(res?.alreadyTrashed || 0);
    const failCount = (res?.failed || []).length;
    J.toast({
      kind: failCount ? 'warn' : 'ok',
      title: failCount ? `${okCount} von ${ids.length} verschoben` : `${okCount} in Papierkorb verschoben`,
      body: [
        res?.alreadyTrashed ? `${res.alreadyTrashed} bereits gelöscht (lokal bereinigt)` : '',
        failCount ? `${failCount} fehlgeschlagen: ${res.failed[0]?.error || 'Fehler'}` : '',
      ].filter(Boolean).join(' · ') || 'Gmail/Outlook & Tandem aktualisiert.',
    });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Löschen fehlgeschlagen', body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['ib-mail-theme'] = (el) => {
  IB.mailTheme = el?.dataset?.v ? el.dataset.v : (IB.mailTheme === 'dimmed' ? 'paper' : 'dimmed');
  J.renderStage(true);
};
J.act['ib-view-mode'] = (el) => {
  const tid = el.dataset.t;
  const v = el.dataset.v || 'auto';
  if (tid) IB.viewOverride[tid] = v;
  J.renderStage(true);
};
J.act['ib-digest-tog'] = (el) => {
  const tid = el.dataset.t;
  if (tid) IB.digestClosed[tid] = !IB.digestClosed[tid];
  J.renderStage(true);
};
J.act['ib-mute'] = async (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t);
  if (!t) return;
  el.disabled = true;
  try {
    const res = await request('connectors.mute_sender', { id: t.id, confirmed: true, unsubscribe: true, mode: 'spam' });
    await refresh('thread', 'card');
    await setSettings({});
    J.refresh();
    const parts = [];
    if (res?.unsubscribed) parts.push(J.t('per RFC 8058 abgemeldet', 'unsubscribed via RFC 8058'));
    if (res?.swept) parts.push(J.t(`${res.swept} Mail(s) in Spam verschoben`, `${res.swept} mail(s) moved to Spam`));
    parts.push(J.t('Absender dauerhaft blockiert', 'sender blocked'));
    J.toast({ kind: 'ok', title: J.t('Absender stummgeschaltet', 'Sender muted'), body: `${res?.sender || t.from} · ${parts.join(' · ')}` });
  } catch (e) {
    J.toast({ kind: 'warn', title: J.t('Stummschalten fehlgeschlagen', 'Could not mute sender'), body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['ib-file-proj'] = async el => {
  const sel = $('#ib-proj-sel');
  const project = sel?.value;
  if (!project) return;
  el.disabled = true;
  try {
    const res = await request('connectors.file_mail', { id: el.dataset.t, project, subfolder: 'sources' });
    const label = res?.file ? `${res.project}/${res.file}` : (res?.path || project);
    if (res?.removedFromInbox) {
      await refresh('thread', 'card');
      J.refresh();
      J.toast({ kind: 'ok', title: `In Projekt „${res.folderName || project}“ verschoben`, body: `${label} · aus dem Posteingang entfernt.` });
    } else if (res?.moveError) {
      J.toast({ kind: 'warn', title: 'Im Projekt gespeichert, aber Verschieben fehlgeschlagen', body: res.moveError });
    } else {
      J.toast({ kind: 'ok', title: 'Saved to project folder', body: label });
    }
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Could not save to project', body: e.message || String(e) });
  } finally {
    el.disabled = false;
  }
};
function detail(t) {
  const b = J.bucket(t.score);
  const projects = read('project');
  const canFile = ['gmail', 'outlook'].includes(t.src);
  const linkedCard = read('card').find((c) => c.thread === t.id && c.status === 'open' && (c.draft || c.tool !== 'mail_reply')); // without a text yet, it can be asked for here
  return `<div><div class="row" style="gap:10px;margin-bottom:6px">${J.tile(t.src, 28)}<div class="sp"><b style="font-size:13px">${esc(t.from)}</b><div class="tiny muted">${J.APPS[t.src].name}${t.acct ? ' · ' + esc(t.acct) : ''} · ${esc(J.fmtMailTime(t.time, { full: true }))}</div></div><span class="pill ${b === 'priority' ? 'a' : b === 'noise' ? '' : 'y'}">${BUCKETS.find((x) => x[0] === b)[1]}</span><span class="score ${t.score >= 70 ? 'hi' : ''}">score ${t.score}</span></div>
    <h2 style="font-size:19px;letter-spacing:-.02em;margin:10px 0 2px">${esc(t.subj)}</h2>
    ${t.route ? `<div class="row small sub" style="margin-top:6px">${ic('hop', 13)}Routed to <button class="chip" data-act="ib-route" data-r="${esc(t.route)}">${esc(routeLabel(t.route))}</button></div>` : ''}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap">
      ${linkedCard ? `<button class="btn sm a" data-go="ready" data-card="${esc(linkedCard.id)}">${ic('sparkles', 12)}In Prepared öffnen</button>` : `<button class="btn sm a" data-act="ib-draft-ctx" data-t="${esc(t.id)}">${ic('sparkles', 12)}Mit Kontext entwerfen</button>`}
      <button class="btn sm" data-act="ib-chat" data-t="${esc(t.id)}">${ic('chat', 12)}Mit Tandem besprechen</button>
      <button class="btn sm" data-act="ib-cal" data-t="${esc(t.id)}">${ic('calendar', 12)}${J.t('Termin anlegen', 'Create event')}</button>
      ${canFile ? `<button class="btn sm" data-act="ib-file" data-t="${esc(t.id)}" data-folder="${t.route === 'finance' ? 'Finance' : 'Archive'}">${ic('archive', 12)}Save in ${t.route === 'finance' ? 'Finance' : 'Archive'}</button>${projects.length ? `<select id="ib-proj-sel" class="inp" style="height:30px;padding:0 8px;width:auto;min-width:140px;font-size:12px" aria-label="Choose project">${projects.map((p) => `<option value="${esc(p.id)}" ${p.id === t.route ? 'selected' : ''}>${esc(p.name)} / sources</option>`).join('')}</select><button class="btn sm" data-act="ib-file-proj" data-t="${esc(t.id)}">${ic('folder', 12)}Save to project</button>` : ''}<button class="btn sm ghost danger" data-act="ib-mute" data-t="${esc(t.id)}" title="${J.t('Absender abmelden, Mails in Spam verschieben und künftig blockieren', 'Unsubscribe, move mails to Spam and block future messages')}">${J.t('Spam & Block', 'Spam & Block')}</button><button class="btn sm ghost danger" data-act="ib-trash" data-t="${esc(t.id)}" title="In Gmail/Outlook in den Papierkorb verschieben">${ic('trash', 12)}Löschen</button>` : ''}
    </div>
    ${renderMailViewer(t)}
    ${t.cal ? `<div class="card" style="box-shadow:0 0 0 1px var(--accent)"><div class="card-h"><h3>${ic('calendar', 14)}${J.t('Termin in dieser Mail', 'Event in this mail')}</h3></div><div class="small" style="margin-bottom:10px">${esc(t.cal)}</div><div class="row"><button class="btn sm" data-go="calendar">${J.t('Kalender öffnen', 'Open calendar')}</button></div></div>` : ''}
    ${t.fin ? `<div class="card"><div class="card-h"><h3>${ic('receipt', 14)}Finance & Admin</h3><span class="pill y">Needs review</span></div><div class="small" style="margin-bottom:10px">${esc(t.fin)}</div><button class="btn sm" data-go="finance">Review in Finance ${ic('arrow', 11)}</button></div>` : ''}
    ${t.draft && !J.isLive ? (t.sent ? `<div class="card"><div class="row grn">${ic('check', 15, 2.4)}<b>Sent via ${J.APPS[t.src].name} at ${t.sent}</b></div>${t.styleNote ? `<div class="small sub" style="margin-top:6px">${ic('brain', 12)} Style note saved for the drafting agent: “${esc(t.styleNote)}”</div>` : ''}</div>`
      : `<div class="card draft" id="draft"><div class="card-h"><h3>${ic('sparkles', 14)}Draft reply</h3><span class="tiny muted">${t.skill ? `skill: ${esc(t.skill)}` : 'Tandem'}</span></div>
      <textarea data-in="draft" data-t="${t.id}">${esc(edits[t.id] ?? t.edit ?? t.draft)}</textarea>
      ${t.cites ? `<div class="chips" style="margin-top:8px"><span class="tiny muted">Grounded in</span>${t.cites.map((c) => `<button class="chip mono" style="font-size:10.5px" data-go="projects" data-p="${t.route}" data-file="${c.split('/').slice(1).join('/')}">${ic('doc', 11)}${esc(c)}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn a" data-act="ib-send" data-t="${t.id}">${ic('send', 13)}Approve & Send</button><button class="btn" data-act="ib-regen">${ic('refresh', 13)}Regenerate</button><span class="sp"></span><button class="btn ghost danger" data-act="ib-discard" data-t="${t.id}">Discard</button></div>
      <div class="tiny muted" style="margin-top:8px">${ic('shield', 11)} Tandem never sends on its own. Your edits teach the drafting agent your style.</div></div>`) : ''}`;
}
J.act['ib-sync'] = async (el) => {
  const conns = read('connection').filter((c) => ['gmail', 'outlook'].includes(c.id));
  const targets = [];
  for (const c of conns) {
    for (const a of c.accts || []) {
      if (a?.on && !a?.lost && a?.connectedAccountId) targets.push({ toolkit: c.id, account: a.connectedAccountId, label: a.d || c.id });
    }
  }
  if (!targets.length) {
    J.toast({ kind: 'warn', title: 'Keine Mail-Konten aktiv', body: 'Verbinde Gmail oder Outlook unter Connected Apps.' });
    return;
  }
  el.disabled = true;
  let total = 0;
  const errs = [];
  try {
    for (const t of targets) {
      try {
        const res = t.toolkit === 'gmail'
          ? await request('gmail.sync', { account: t.account, mirror: true })
          : await request('connectors.sync', { toolkit: t.toolkit, account: t.account, mirror: true });
        total += Number(res?.changed || 0);
      } catch (e) {
        errs.push(`${t.label}: ${e?.message || e}`);
      }
    }
    IB.bodyChecked.clear();
    await refresh('thread', 'card');
    J.refresh();
    if (errs.length) J.toast({ kind: 'warn', title: 'Mail-Sync mit Hinweis', body: errs.join(' · ') });
    else J.toast({ kind: 'ok', title: 'Mail synchronisiert', body: total ? `${total} E-Mails neu oder geändert.` : 'Posteingang ist aktuell.' });
  } finally {
    el.disabled = false;
  }
};
J.act['ib-older'] = async (el) => {
  const conns = read('connection').filter((c) => ['gmail', 'outlook'].includes(c.id));
  const targets = [];
  for (const c of conns) {
    if (J.inboxSrc !== 'all' && J.inboxSrc !== c.id) continue;
    for (const a of c.accts || []) {
      if (a?.on && !a?.lost && a?.connectedAccountId) targets.push({ toolkit: c.id, account: a.connectedAccountId, label: a.d || c.id });
    }
  }
  if (!targets.length) { J.toast({ kind: 'warn', title: 'Keine Mail-Konten aktiv' }); return; }
  el.disabled = true;
  let total = 0;
  const errs = [];
  try {
    for (const t of targets) {
      try {
        const res = await request('connectors.load_older', { toolkit: t.toolkit, account: t.account });
        total += Number(res?.changed || 0);
      } catch (e) {
        errs.push(`${t.label}: ${e?.message || e}`);
      }
    }
    await refresh('thread', 'card');
    J.refresh();
    if (errs.length) J.toast({ kind: 'warn', title: 'Ältere Mails mit Hinweis', body: errs.join(' · ') });
    else J.toast({ kind: 'ok', title: 'Ältere Mails geladen', body: total ? `${total} ältere E-Mail(s) hinzugefügt.` : 'Keine weiteren älteren E-Mails in diesem Batch.' });
  } finally {
    el.disabled = false;
  }
};
J.act['ib-draft-ctx'] = async (el) => {
  const tid = el.dataset.t;
  if (!tid) return;
  el.disabled = true;
  try {
    const res = await request('mail.draft_with_context', { id: tid });
    await refresh('card');
    if (res?.kept) J.toast({ kind: 'warn', title: 'Dein Text bleibt', body: 'Die Karte hat schon einen Text. Es wurde nichts überschrieben.' });
    else J.toast({ kind: 'ok', title: 'Kontext-Entwurf erstellt', body: res?.cites?.length ? `Mit Kontext aus ${res.cites.join(', ')}.` : 'Bereit in Prepared for you.' });
    J.go('ready', { card: res?.cardId });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Entwurf fehlgeschlagen', body: e?.message || String(e) });
  } finally {
    el.disabled = false;
  }
};
J.act['ib-chat'] = async (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t);
  if (!t) return;
  J.go('chat', { agent: 'main' });
  try {
    await request('chat.send', { agent: 'main', text: `Bitte hilf mir bei dieser E-Mail von ${t.from} („${t.subj}“):\n${(t.snip || t.body || '').slice(0, 400)}` });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Konnte nicht an Tandem senden', body: e?.message || String(e) });
  }
};
J.act['ib-tab'] = (el) => { IB.tab = el.dataset.v; J.renderStage(true); J.refresh(); };
J.act['ib-src'] = (el) => { J.inboxSrc = el.dataset.v; J.refresh(); };
J.act['ib-sel'] = async (el, ev) => {
  const id = el.dataset.t;
  if (IB.selectMode) {
    const list = inTab(visible());
    const idx = Number(el.dataset.idx);
    if (ev?.shiftKey && Number.isInteger(idx) && IB.lastIdx !== null) {
      for (let i = Math.min(IB.lastIdx, idx); i <= Math.max(IB.lastIdx, idx); i++) {
        if (list[i] && ['gmail', 'outlook'].includes(list[i].src)) IB.selected.add(list[i].id);
      }
    } else if (['gmail', 'outlook'].includes(list[idx]?.src)) {
      if (IB.selected.has(id)) IB.selected.delete(id); else IB.selected.add(id);
    }
    if (Number.isInteger(idx)) IB.lastIdx = idx;
    J.refresh();
    return;
  }
  IB.sel = id;
  const t = J.inbox.threads.find((x) => x.id === IB.sel);
  if (t?.unread) await apply({ entity: 'thread', op: 'update', id: t.id, data: { unread: false } });
  J.refresh();
};
J.act['ib-route'] = (el) => { const r = el.dataset.r; if (r === 'calendar') J.go('calendar'); else if (r === 'finance') J.go('finance'); else J.go('projects', { p: r }); };
J.inp['draft'] = (el) => { edits[el.dataset.t] = el.value; };
// Approve & Send. The motion layer animates the card and then calls J.inboxSend as well.
J.inboxSend = async (id) => {
  const t = J.inbox.threads.find((x) => x.id === id), edit = edits[id] ?? t.edit;
  const styleNote = edit && edit !== t.draft ? (edit.length < t.draft.length ? 'You prefer shorter replies here' : 'You add more detail for this sender') : t.styleNote;
  await apply({ entity: 'thread', op: 'update', id, data: { sent: new Date().toTimeString().slice(0, 5), edit, styleNote } });
  delete edits[id];
  J.refresh();
  J.toast({ kind: 'ok', title: 'Sent', body: `Reply to ${t.from} sent via ${J.APPS[t.src].name}.` });
  if (styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: styleNote + '. Used in future drafts.' }), 700);
};
J.act['ib-send'] = (el) => {
  const id = el.dataset.t;
  $('#draft').classList.add('sent');
  J.fly(el, `.th[data-t="${id}"]`, 'Sent ✓');
  setTimeout(() => J.inboxSend(id), 600);
};
J.act['ib-regen'] = () => J.toast({ kind: 'ok', title: 'Regenerating', body: 'New draft from the same folder context.' });
J.act['ib-discard'] = async (el) => { await apply({ entity: 'thread', op: 'update', id: el.dataset.t, data: { draft: null } }); J.refresh(); J.toast({ kind: 'ok', title: 'Draft discarded' }); };
J.act['ib-cal'] = (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t), text = stripMailHtml(t.body).replace(/\s*\n\s*/g, '\n').trim();
  openPop({
    title: t.subj, notes: [t.cal, text.slice(0, 1500)].filter(Boolean).join('\n\n'), cat: 'work', anchor: () => el,
    onSaved: async () => { if (t.cal) { await apply({ entity: 'thread', op: 'update', id: t.id, data: { cal: null } }); J.refresh(); } },
  });
};
J.dlg('compose', {
  page: 'inbox', title: 'Compose', sub: 'Write yourself or let Tandem draft from a project folder. Sending always needs your approval.',
  tool: 'draft_message(channel, to, subject, body, project?)', ok_label: 'Save draft', gate: 'Drafts only. Sending is a separate, approved step.',
  fields: () => [
    { type: 'row', items: [{ k: 'via', label: 'Send via', type: 'select', opts: J.S.sources.map((s) => [s, J.APPS[s].name]) }, { k: 'project', label: 'Ground in folder', type: 'select', opts: ['None', ...projectNames()] }] },
    { k: 'to', label: 'To', ph: 'name, email or channel' }, { k: 'subj', label: 'Subject', ph: '' },
    { k: 'body', label: 'Message', type: 'textarea', ph: 'Write, or leave empty and let Tandem draft' },
  ],
  ok(v) { J.toast({ kind: 'ok', title: 'Draft saved', body: `Waiting for your approval · ${J.APPS[v.via].name}` }); },
});
const mailAutoCfg = () => ({
  enabled: true,
  minScore: 70,
  requireProject: false,
  includeFinance: false,
  llmDraft: true,
  ...(setting('mailAutoPrepare') || {}),
});
J.dlg('rules', {
  page: 'inbox', title: 'Triage rules', wide: true, sub: 'Code scores every message before any AI runs: your rules, then a local BM25 match against project folders, then optional learning from your clicks.',
  tool: 'add_triage_rule(keyword, where, weight, route)', ok_label: 'Save rules',
  fields: () => [
    { type: 'html', html: () => `<table class="tbl"><tr><th>Keyword / signal</th><th>Where</th><th class="num">Weight</th><th>Route to</th><th></th></tr>${J.inbox.rules.map((r, i) => `<tr><td><b>${esc(r.kw)}</b></td><td class="sub">${esc(r.where)}</td><td class="num mono" style="color:${r.w >= 0 ? 'var(--green)' : 'var(--red)'}">${r.w > 0 ? '+' : ''}${r.w}</td><td>${esc(r.route)}</td><td><button class="ib sm" data-act="rule-del" data-i="${i}">${ic('trash', 13)}</button></td></tr>`).join('')}</table>` },
    { type: 'row', items: [{ k: 'kw', label: 'New keyword', ph: 'e.g. Mahnung' }, { k: 'where', label: 'Where', type: 'select', opts: ['subject or body', 'subject', 'sender', 'header'] }, { k: 'w', label: 'Weight', type: 'select', opts: [['40', '+40 priority'], ['20', '+20 relevant'], ['-40', '−40 noise']] }, { k: 'route', label: 'Route', type: 'select', opts: ['—', ...projectNames(), 'Finance & Admin', 'Calendar'] }] },
    { type: 'html', html: '<button class="btn sm" data-act="rule-add">' + J.ic('plus', 12) + 'Add rule</button>' },
    { type: 'html', html: () => {
      const cfg = mailAutoCfg();
      return `<div class="card" style="padding:12px;margin-top:4px">
        <div class="row" style="margin-bottom:8px"><b style="font-size:12.5px" class="sp">Prepared for you · Auto-Entwurf</b><button type="button" class="tog ${cfg.enabled ? 'on' : ''}" data-act="mp-tog" data-k="enabled" aria-label="Auto-Prepare umschalten"></button></div>
        <div class="col" style="gap:7px;font-size:12px;${cfg.enabled ? '' : 'opacity:.5'}">
          <div class="row"><span class="sp sub">Ab diesem Score immer eine Karte vorbereiten</span><select class="inp" style="height:28px;width:auto;font-size:12px" data-in="mp-score">${[[40, '≥ 40 · Needs reply'], [55, '≥ 55 · Relevanter'], [70, '≥ 70 · Priority (Standard)'], [85, '≥ 85 · Nur sehr wichtig']].map(([v, l]) => `<option value="${v}" ${Number(cfg.minScore) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="row"><span class="sp sub">Nur E-Mails mit erkanntem Projekt</span><button type="button" class="tog ${cfg.requireProject ? 'on' : ''}" data-act="mp-tog" data-k="requireProject"></button></div>
          <div class="row"><span class="sp sub">Rechnungen/Belege automatisch als Ablage-Karte</span><button type="button" class="tog ${cfg.includeFinance ? 'on' : ''}" data-act="mp-tog" data-k="includeFinance"></button></div>
          <div class="row"><span class="sp sub">Antworten mit KI entwerfen<br><span class="tiny">Das Chat-Modell liest neue persönliche Mails. Erwartet jemand eine Antwort, liegt sie als Karte bereit. Gesendet wird erst, wenn du freigibst.</span></span><button type="button" class="tog ${cfg.llmDraft ? 'on' : ''}" data-act="mp-tog" data-k="llmDraft"></button></div>
        </div>
      </div>`;
    } },
    { type: 'html', html: () => `<div class="grid g3">${[['Rules (code)', 'Keyword, sender and header rules', true], ['Folder match (BM25)', 'Local search over each project’s context/', true], ['Learn from clicks', 'Naive Bayes on what you open and archive', false]].map(([a, b, on]) => `<div class="card" style="padding:11px"><div class="row"><b style="font-size:12px" class="sp">${a}</b><span class="tog ${on ? 'on' : ''}" data-act="tog-only"></span></div><div class="tiny muted" style="margin-top:4px">${b}</div></div>`).join('')}</div>` },
    { type: 'html', html: () => `<div class="small sub">Thresholds: Priority ≥ <b>${J.inbox.th.priority}</b> · Needs reply ≥ <b>${J.inbox.th.reply}</b> · FYI ≥ <b>${J.inbox.th.fyi}</b> · below is Noise (filtered, never deleted)</div>` },
  ],
  ok() { J.toast({ kind: 'ok', title: 'Rules saved', body: `${J.inbox.threads.length} threads re-scored locally in 3 ms.` }); },
});
J.act['mp-tog'] = async (el) => {
  const k = el.dataset.k;
  const cfg = mailAutoCfg();
  cfg[k] = !cfg[k];
  await setSettings({ mailAutoPrepare: cfg });
  J.dialog('rules', { _nofocus: 1 });
};
J.inp['mp-score'] = async (el) => {
  const cfg = mailAutoCfg();
  cfg.minScore = Number(el.value) || 70;
  await setSettings({ mailAutoPrepare: cfg });
};
J.act['rule-del'] = async (el) => { await apply({ entity: 'triage_rule', op: 'delete', id: J.inbox.rules[+el.dataset.i].id }); J.dialog('rules', { _nofocus: 1 }); };
J.act['rule-add'] = async () => { const v = J.dlgVals(); if (!v.kw) return; await apply({ entity: 'triage_rule', op: 'insert', data: { kw: v.kw, where: v.where, w: +v.w, route: v.route } }); J.dialog('rules', { _nofocus: 1 }); };
