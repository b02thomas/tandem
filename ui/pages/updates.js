// Updates, Zeitung (Newspaper Reader) & Newsletter Einrichten (CONTRACTS §22 + Phase 8 M35).
// An update never changes anything; its follow-up prepares one approval card (Prepared for you) or opens a page.
import { J } from '../core.js';
import { read, request } from '../brain.js';
import { AREAS, updateCardId } from '../updates-contract.js';

const { ic, esc, t } = J;

const AREA_META = {
  newsletter: ['#8B5CF6', 'doc', () => 'Newsletter'],
  fitness: ['#6366F1', 'dumbbell', () => 'Fitness'],
  health: ['#EC4899', 'heart', () => t('Gesundheit', 'Health')],
  finance: ['#10B981', 'wallet', () => t('Finanzen', 'Finance')],
  agents: ['#0EA5E9', 'bot', () => t('Agenten', 'Agents')],
  system: ['#F59E0B', 'gear', () => 'System'],
};
const AREA_ORDER = ['newsletter', 'fitness', 'health', 'finance', 'agents', 'system'];
const UPDATE_SOURCES = () => [
  ['newsletter', t('Tagesausgaben & Pre-Meeting-Dossiers', 'Multi-page editions & pre-meeting dossiers')],
  ['system', t('Sync fehlgeschlagen / Anmeldung abgelaufen', 'Sync failed / sign-in expired')],
  ['health', t('Erholung am Morgen · Uhr-Abgleich', 'Morning recovery · watch sync')],
  ['fitness', t('Wochenrückblick · Ziel erreicht', 'Week review · goal reached')],
  ['finance', t('Abo-Verlängerungen · Monatsbilanz', 'Renewals · month summary')],
  ['agents', t('Fertige oder fehlgeschlagene Agenten-Läufe', 'Finished or failed agent runs')],
];

const U = {
  area: 'all',
  mode: 'list', // 'list' | 'reader' | 'setup'
  busy: null,
  expanded: '',
  openId: null,
  edition: null, // fallback edition when opened from newsletter.get / run_now
  pageIdx: 0, // 0 = Titelseite (when multi-page newsletter), 1..N = section pages
  paper: true,
  creating: false,
  cfg: null,
  cfgLoading: false,
  editions: [],
  checkingSrc: '',
  srcErr: '',
  secErr: '',
  openSecs: new Map(), // section id -> sources shown in Einrichten
  pics: new Map(), // photo address -> its width/height, 0 when it cannot be shown
  savedMap: new Map(), // editionId -> projectName
  saveMenuOpen: false,
};

const all = () => read('notification')
  .filter((n) => AREAS.includes(n.area))
  .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

export const rankUpdates = (rows) => rows
  .filter((n) => AREAS.includes(n.area) && !n.read)
  .sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area));

const cardOf = (n) => read('card').find((c) => c.id === updateCardId(n.id));
const plainPreview = (text) => String(text || '')
  .replace(/```[\s\S]*?```/g, '[code]')
  .replace(/[*_`#>~]+/g, '')
  .replace(/\s+/g, ' ')
  .trim();

function plate(kind, w = 44, h = 28) {
  let o = '';
  const k = ['ai', 'depot', 'world'].includes(kind) ? kind : (
    kind && (kind.charCodeAt(0) % 3 === 1) ? 'depot' : (kind && (kind.charCodeAt(0) % 3 === 2) ? 'world' : 'ai')
  );
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w) * 2 - 1;
      const v = (((y + 0.5) / h) * 2 - 1) * (h / w);
      let d = 0;
      if (k === 'ai') {
        const r = Math.hypot(u, v) / 0.52;
        if (r < 1) {
          const z = Math.sqrt(1 - r * r);
          d = 0.18 + 0.8 * Math.max(0, -u * 0.9 - v * 1.1 + z * 0.8);
        } else {
          d = 0.1 * Math.max(0, 1.5 - r);
        }
      } else if (k === 'depot') {
        const line = 0.16 - (0.3 * (u + 1)) / 2 + 0.09 * Math.sin(u * 5.2) + 0.05 * Math.sin(u * 11);
        d = v > line ? 0.22 + 0.7 * Math.max(0, 1 - (v - line) * 2.6) : 0.05;
      } else {
        const rail = Math.abs(u) - (v + 0.62) * 0.62;
        d = v < -0.18
          ? 0.08 + 0.16 * (1 - Math.min(1, Math.hypot(u - 0.3, v + 0.4) * 2.4))
          : Math.abs(rail) < 0.055
            ? 0.95
            : Math.abs(u) < (v + 0.62) * 0.82 && Math.sin(18 / (v + 0.62)) > 0.35
              ? 0.62
              : 0.2;
      }
      const r = Math.min(0.49, Math.max(0, d) * 0.5);
      if (r > 0.03) o += `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="${r.toFixed(2)}"/>`;
    }
  }
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" fill="currentColor" aria-hidden="true">${o}</svg>`;
}

function projectNames() {
  return read('project').map((p) => p.name).filter(Boolean);
}

async function loadNewsletter(force = false) {
  if (U.cfgLoading || (U.cfg && !force)) return;
  U.cfgLoading = true;
  try {
    const res = await request('newsletter.get', {});
    U.cfg = res?.config || null;
    U.editions = Array.isArray(res?.editions) ? res.editions : [];
  } catch {
    if (!U.cfg) {
      U.cfg = {
        title: t('Die Morgenausgabe', 'The morning edition'),
        time: '08:00',
        days: [1, 1, 1, 1, 1, 1, 0],
        catchUp: true,
        sections: [
          { id: 'ai', name: 'KI & Agenten', enabled: true },
          { id: 'depot', name: 'Aktien & Depot', enabled: true },
          { id: 'world', name: 'Welt & Wirtschaft', enabled: true },
        ],
        sources: [],
        watchlist: [],
      };
    }
  } finally {
    U.cfgLoading = false;
    if (J.S.page === 'updates') J.refresh();
  }
}

async function saveNewsletter(patch) {
  try {
    const next = await request('newsletter.configure', patch);
    if (next && typeof next === 'object') U.cfg = next;
    J.refresh();
  } catch (e) {
    J.toast({ kind: 'warn', title: t('Nicht gespeichert', 'Not saved'), body: e?.message || String(e) });
  }
}

function latestNewsletterEntry() {
  const fromNotif = all().find((n) => n.edition && n.edition.kind !== 'dossier' && Array.isArray(n.edition.pages));
  if (fromNotif) return { notifId: fromNotif.id, edition: fromNotif.edition };
  const fromStore = (U.editions || []).find((e) => e && e.kind !== 'dossier' && Array.isArray(e.pages));
  if (fromStore) return { notifId: null, edition: fromStore };
  return null;
}

function activeEdition() {
  if (U.openId) {
    const found = all().find((n) => n.id === U.openId);
    if (found?.edition) return found.edition;
  }
  return U.edition;
}

function hasFrontPage(ed) {
  return !!(ed && ed.kind !== 'dossier' && Array.isArray(ed.pages) && ed.pages.length > 1);
}

function maxPageIdx(ed) {
  if (!ed || !Array.isArray(ed.pages) || !ed.pages.length) return 0;
  return hasFrontPage(ed) ? ed.pages.length : ed.pages.length - 1;
}

/* ---------- Shared row renderer (used on Updates and Mission Control Top 3) ---------- */
function updateRow(n, compact = false, preview = false) {
  const [color, icon, labelFn] = AREA_META[n.area] || AREA_META.system;
  const label = labelFn();
  const made = n.action?.kind === 'card' && cardOf(n);
  const follow = !n.action ? '' : made
    ? `<button class="btn sm done" data-go="ready" data-card="${esc(made.id)}" data-upd-card="${esc(n.id)}">${ic('check', 12)}Card prepared</button>`
    : `<button class="btn sm" data-act="upd-act" data-u="${esc(n.id)}" ${U.busy === n.id ? 'disabled' : ''}>${esc(n.action.label || t('Öffnen', 'Open'))}</button>`;
  const attr = preview ? `data-upd-preview="${esc(n.id)}"` : `data-upd="${esc(n.id)}"`;
  const body = plainPreview(n.body);
  if (compact) {
    return `<div class="upd-card compact upd ${n.read ? 'is-read' : ''}" ${attr} style="--upd-c:${color}">
      <div class="upd-ic">${ic(icon, 14)}</div>
      <div class="upd-main">
        <span class="upd-meta">${esc(label)}${n.time ? ' · ' + esc(J.fmtMailTime(n.time)) : ''}</span>
        <b>${esc(n.title)}</b>
        ${body ? `<div class="upd-body">${esc(body)}</div>` : ''}
      </div>
      ${preview ? '' : follow}</div>`;
  }
  const hasEdition = !!(n.edition && Array.isArray(n.edition.pages) && n.edition.pages.length);
  const open = U.expanded === n.id;
  const openBtn = hasEdition
    ? `<button class="btn sm p" data-act="upd-open-ed" data-u="${esc(n.id)}">${ic('doc', 12)}${n.edition.kind === 'dossier' ? t('Dossier öffnen', 'Open dossier') : t('Ausgabe lesen', 'Read edition')}</button>`
    : '';
  const readBtn = n.read ? '' : `<button class="btn sm ghost" data-act="upd-read" data-u="${esc(n.id)}" title="${t('Als gelesen markieren', 'Mark as read')}">${t('Gelesen', 'Mark read')}</button>`;
  const bullets = Array.isArray(n.bullets) && n.bullets.length
    ? `<ul class="upd-bullets">${n.bullets.slice(0, 3).map((b) => `<li><b>${esc(b.headline || b)}</b>${b.sourceLabel ? `<span>${esc(b.sourceLabel)}</span>` : ''}</li>`).join('')}</ul>`
    : '';
  return `<div class="nu-item upd ${n.read ? 'is-read read' : ''}" ${attr} style="--upd-c:${color}">
    <div class="n-row">
      <button class="hit" data-act="upd-expand" data-u="${esc(n.id)}" aria-expanded="${open}">
        <span class="n-gl" style="--c:${color}">${ic(icon, 15)}</span>
        <span class="grow">
          <b>${esc(n.title)}</b>
          ${body ? `<small>${esc(body)}</small>` : `<small>${esc(label)}</small>`}
        </span>
      </button>
      <span class="nu-row-acts">
        ${openBtn}${follow}${readBtn}
        ${n.time ? `<time>${esc(J.fmtMailTime(n.time))}</time>` : ''}
        <button class="ib sm" data-act="upd-rm" data-u="${esc(n.id)}" title="${t('Entfernen', 'Remove')}" aria-label="${t('Entfernen', 'Remove')}">${ic('x', 13)}</button>
      </span>
    </div>
    ${open ? `<div class="nu-more">
      ${body ? `<p>${esc(body)}</p>` : ''}
      ${bullets}
      <div class="row" style="margin-top:10px">
        ${openBtn}${follow}
        <button class="btn sm ghost" data-act="upd-rm" data-u="${esc(n.id)}">${t('Entfernen', 'Remove')}</button>
      </div>
    </div>` : ''}
  </div>`;
}
J.updateRow = updateRow;
J.topUpdates = () => rankUpdates(all()).slice(0, 3);

/* ---------- 1 · Updates list view (with Edition Lead Card on top) ---------- */
function renderLeadCard() {
  const entry = latestNewsletterEntry();
  if (!entry) {
    return `<section class="nu-lead nu-lead-empty">
      <div class="txt">
        <h2>${esc(U.cfg?.title || t('Die Morgenausgabe', 'The morning edition'))}</h2>
        <p class="meta">${t('Noch keine Ausgabe vorhanden. Richte deine Ressorts und Quellen ein oder erstelle jetzt deine erste Ausgabe.', 'No edition yet. Set up your sections and sources or create your first edition now.')}</p>
        <div class="acts" style="margin-top:14px">
          <button class="btn" data-act="upd-run-now" ${U.creating ? 'disabled' : ''}>${U.creating ? t('Wird erstellt …', 'Creating …') : t('Ausgabe jetzt erstellen', 'Create edition now')}</button>
          <button class="btn ghost-paper" data-act="upd-setup">${t('Einrichten', 'Set up')}</button>
        </div>
      </div>
      <div class="plate" aria-hidden="true">${plate('ai', 22, 26)}</div>
    </section>`;
  }
  const ed = entry.edition;
  const pages = (ed.pages || []).filter((p) => p.lead);
  const metaParts = [ed.dateLabel, ed.editionNo, ed.empty ? t('Quellen nicht erreichbar', 'Sources unreachable') : `${pages.length} ${t('Ressorts', 'sections')}`].filter(Boolean);
  const openAttr = entry.notifId ? `data-u="${esc(entry.notifId)}"` : '';
  return `<section class="nu-lead" data-nl-lead>
    <div class="txt">
      <h2>${esc(ed.title || t('Die Morgenausgabe', 'The morning edition'))}</h2>
      <p class="meta">${esc(metaParts.join(' · '))}</p>
      ${pages.length ? `<ol>${pages.slice(0, 4).map((p) => {
        const realIdx = (ed.pages || []).findIndex((x) => x.id === p.id);
        const targetIdx = hasFrontPage(ed) ? realIdx + 1 : realIdx;
        return `<li><button data-act="upd-open-lead" ${openAttr} data-idx="${targetIdx}"><span>${esc(p.tab)}</span><b>${esc(p.lead.headline)}</b></button></li>`;
      }).join('')}</ol>` : `<p class="meta" style="margin:14px 0 16px">${t('Heute waren keine Quellen erreichbar. Die Zeitung bleibt leer, statt erfundene Meldungen zu zeigen.', 'No sources were reachable today. The paper stays empty instead of showing made-up stories.')}</p>`}
      <div class="acts">
        <button class="btn" data-act="upd-open-lead" ${openAttr} data-idx="0">${t('Ausgabe lesen', 'Read edition')}</button>
        <button class="btn ghost-paper" data-act="upd-setup">${t('Einrichten', 'Set up')}</button>
        <span>${t('Oder sag: „Lies mir die Zeitung vor“', 'Or say: “Read me the newspaper”')}</span>
      </div>
    </div>
    <div class="plate" aria-hidden="true">${plate(pages[0]?.id || 'ai', 22, 30)}</div>
  </section>`;
}

function renderUpdatesList() {
  if (!U.cfg && !U.cfgLoading) loadNewsletter();
  const rows = all().filter((n) => U.area === 'all' || n.area === U.area);
  const tabs = `<div class="nu-filters"><div class="seg">${[['all', t('Alle', 'All')], ...AREA_ORDER.map((a) => [a, AREA_META[a][2]()])].map(([k, l]) => `<button class="${U.area === k ? 'on' : ''}" data-act="upd-area" data-v="${k}">${l}</button>`).join('')}</div></div>`;
  const lead = U.area === 'all' || U.area === 'newsletter' ? renderLeadCard() : '';
  const body = rows.length
    ? `<div class="ufeed nu-list" data-updates>${rows.map((n) => updateRow(n)).join('')}</div>`
    : `<div class="empty ufeed" data-empty="updates">${ic('bell', 26)}<b>${U.area === 'all' ? t('Hier ist gerade nichts', 'Nothing here right now') : t(`Keine Updates in ${AREA_META[U.area][2]()}`, `No updates in ${AREA_META[U.area][2]()}`)}</b><span class="sub small">${t('Neue Updates, Tagesausgaben und fertige Läufe erscheinen automatisch hier.', 'New updates, daily editions and finished runs appear here automatically.')}</span></div>`;
  return `<div class="n-col">${lead}${tabs}${body}</div>`;
}

/* ---------- 2 · Zeitung (Newspaper Reader) ---------- */
function storyActions(ed, story, big = false) {
  const srcUrl = story.url && story.url !== '#' ? story.url : '';
  const srcLabel = story.sourceLabel || (srcUrl ? (() => { try { return new URL(srcUrl).hostname.replace(/^www\./, ''); } catch { return srcUrl; } })() : '');
  const savedProj = U.savedMap.get(ed.id);
  const headline = story.headline || '';
  return `<div class="src">
    ${srcUrl ? `<a href="${esc(srcUrl)}" target="_blank" rel="noreferrer">${esc(srcLabel || t('Quelle', 'Source'))} ${ic('ext', 12)}</a>` : (srcLabel ? `<span class="nz-src-txt">${esc(srcLabel)}</span>` : '')}
    <button class="nz-a" data-act="nz-deep" data-h="${esc(headline)}" ${big ? '' : `aria-label="${t('Im Chat vertiefen', 'Discuss in chat')}" title="${t('Im Chat vertiefen', 'Discuss in chat')}"`}>${ic('chat', 14)}${big ? t('Im Chat vertiefen', 'Discuss in chat') : ''}</button>
    <button class="nz-a ${savedProj ? 'on' : ''}" data-act="nz-save-menu" ${big ? '' : `aria-label="${savedProj ? t('Gespeichert in', 'Saved to') + ' ' + esc(savedProj) : t('Im Projekt speichern', 'Save to project')}" title="${savedProj ? t('Gespeichert in', 'Saved to') + ' ' + esc(savedProj) : t('Im Projekt speichern', 'Save to project')}"`}>${ic(savedProj ? 'check' : 'folder', 14)}${big ? (savedProj ? `${t('Gespeichert in', 'Saved to')} ${esc(savedProj)}` : t('Im Projekt speichern', 'Save to project')) : ''}</button>
  </div>`;
}

const storyText = (s) => (s.paragraphs?.length ? s.paragraphs : [s.text]).filter(Boolean);
const paragraphs = (s) => `<div class="body">${storyText(s).map((p) => `<p>${esc(p)}</p>`).join('')}</div>`;
const keywordTag = (s) => (s.keyword ? `<span class="nz-kw" title="${t('Passt zu deinem Stichwort', 'Matches your keyword')}">${esc(s.keyword)}</span>` : '');
const summaryBox = (s) => (s.summary ? `<div class="nz-you nz-short"><b>${t('Kurz gesagt', 'In short')}</b><span>${esc(s.summary)}</span></div>` : '');

/* Photo of a story, or the dot pattern named by `kind`. `own` keeps the photo's own shape, so charts are not cut off. */
function picture(s, { kind, page = 0, caption = false, own = false }) {
  const ratio = U.pics.get(s.imageUrl);
  const show = s.imageUrl && ratio !== 0;
  const go = page ? `data-act="nz-page" data-idx="${page}"` : '';
  if (!show) return kind ? `<figure class="nz-pic dots" ${go}><div>${plate(kind, 64, 27)}</div></figure>` : '';
  return `<figure class="nz-pic" ${go} data-kind="${esc(kind || '')}" ${own ? `data-own ${ratio ? `style="--ar:${ratio}"` : ''}` : ''}>
    <div><img src="${esc(s.imageUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div>
    ${caption ? `<figcaption>${t('Bild', 'Photo')}: ${esc(s.sourceLabel || '')}</figcaption>` : ''}
  </figure>`;
}
// Photos load on their own: remember their shape, and replace those that fail or are too small to look sharp.
function onPicture(e) {
  const fig = e.target.tagName === 'IMG' && e.target.closest('.nz-pic');
  if (!fig) return;
  const { naturalWidth: w, naturalHeight: h } = e.target;
  const ok = e.type === 'load' && w >= 300;
  const ratio = ok ? Math.max(1.3, Math.min(1.9, w / h)).toFixed(3) : 0;
  U.pics.set(e.target.getAttribute('src'), ratio);
  if (ok) { if ('own' in fig.dataset) fig.style.setProperty('--ar', ratio); return; }
  if (!fig.dataset.kind) { fig.remove(); return; }
  fig.classList.add('dots');
  fig.innerHTML = `<div>${plate(fig.dataset.kind, 64, 27)}</div>`;
}
document.addEventListener('load', onPicture, true);
document.addEventListener('error', onPicture, true);

function renderFrontPage(ed) {
  const pages = ed.pages || [];
  const mast = `<header class="nz-mast"><h2>${esc(ed.title || t('Die Morgenausgabe', 'The morning edition'))}</h2><p><span>${esc(ed.dateLabel || '')}</span><span>${esc(ed.editionNo || '')}</span><span>${pages.length} ${t('Ressorts', 'sections')}</span></p></header>`;
  if (U.creating) {
    return `${mast}<div class="nz-msg"><h3>${t('Deine Ausgabe entsteht gerade', 'Your edition is being created')}</h3><p>${t('Quellen werden gelesen und nach Ressorts sortiert …', 'Reading sources and sorting stories by section …')}</p></div><div class="nz-load" aria-hidden="true"><i class="h"></i><i></i><i></i><i style="width:64%"></i></div>`;
  }
  const nonEmpty = pages.map((p, idx) => ({ p, idx })).filter(({ p }) => p.lead);
  if (!nonEmpty.length || ed.empty) {
    return `${mast}<div class="nz-msg">
      <h3>${t('Heute keine neuen Meldungen', 'No new stories today')}</h3>
      <p>${t('Keine deiner Quellen hat geantwortet. Deshalb bleibt die Zeitung leer, statt alte oder erfundene Meldungen zu zeigen.', 'None of your sources answered. The paper stays empty instead of showing old or made-up stories.')}</p>
      <ul>${pages.map((p) => `<li>${esc(p.tab)}<span>${p.unreachableSources?.length ? t('nicht erreichbar', 'unreachable') : t('keine neuen Meldungen', 'no new stories')}</span></li>`).join('')}</ul>
      <div class="row" style="justify-content:center;gap:10px">
        <button class="btn" data-act="upd-run-now">${t('Erneut versuchen', 'Try again')}</button>
        <button class="btn" data-act="upd-setup">${t('Quellen prüfen', 'Check sources')}</button>
      </div>
    </div>`;
  }
  const [first, ...rest] = nonEmpty;
  // Rows of two and three cards that always fill up
  const wide = rest.length % 3 === 1 ? 4 : rest.length % 3 === 2 ? 2 : 0;
  const isWide = (k) => (wide === 4 ? k < 2 || k >= rest.length - 2 : k < wide);
  const ress = (p) => `<span class="ress">${esc(p.tab)}${keywordTag(p.lead)}</span>`;
  const head = (cls, { p, idx }) => `<h3 class="${cls}"><button data-act="nz-page" data-idx="${idx + 1}">${esc(p.lead.headline)}</button></h3>`;
  return `${mast}
    <article class="nz-big">
      ${picture(first.p.lead, { kind: first.p.id, page: first.idx + 1, caption: true })}
      ${ress(first.p)}${head('xxl', first)}
      ${summaryBox(first.p.lead)}${paragraphs(first.p.lead)}
      ${storyActions(ed, first.p.lead, true)}
    </article>
    ${rest.length ? `<div class="nz-cards">${rest.map((x, k) => `<article class="${rest.length === 1 ? 'one' : isWide(k) ? '' : 't'}">
      ${picture(x.p.lead, { kind: x.p.id, page: x.idx + 1 })}
      ${ress(x.p)}${head(isWide(k) ? 'l' : 'm', x)}
      <p class="small-b nz-clamp">${x.p.lead.summary ? `<b>${t('Kurz gesagt', 'In short')}:</b> ${esc(x.p.lead.summary)}` : esc(storyText(x.p.lead).join(' '))}</p>
    </article>`).join('')}</div>` : ''}`;
}

function renderSectionPage(ed, p) {
  const items = Array.isArray(p.items) ? p.items : [];
  const watch = Array.isArray(p.watchlist) && p.watchlist.length
    ? p.watchlist.map((sym) => ({ sym, val: null }))
    : Array.isArray(p.tickers) ? p.tickers : [];
  const count = (p.lead ? 1 : 0) + items.length;
  const header = `<header class="nz-sec"><h2>${esc(p.tab)}</h2><span>${count ? `${count} ${count === 1 ? t('Meldung', 'story') : t('Meldungen', 'stories')}` : t('Keine Meldungen', 'No stories')}</span></header>`;
  if (!p.lead || p.empty) {
    return `${header}<div class="nz-msg">
      <h3>${t('Keine neuen Meldungen in diesem Ressort', 'No new stories in this section')}</h3>
      <p>${p.unreachableSources?.length ? t('Mindestens eine Quelle war nicht erreichbar. Es werden keine Ersatz-Schlagzeilen erfunden.', 'At least one source was unreachable. No placeholder headlines are invented.') : t('Die Quellen dieses Ressorts haben heute nichts Neues geliefert.', 'The sources in this section had nothing new today.')}</p>
      ${p.unreachableSources?.length ? `<ul>${p.unreachableSources.map((s) => `<li>${esc(s.label || s.url)}<span>${esc(s.error || t('nicht erreichbar', 'unreachable'))}</span></li>`).join('')}</ul>` : ''}
      <button class="btn" data-act="upd-setup">${t('Quellen prüfen', 'Check sources')}</button>
    </div>`;
  }
  const watchCard = watch.length ? `<article>
    <h3 class="s">${t('Deine Watchlist', 'Your watchlist')}</h3>
    <table class="nz-watch"><tbody>${watch.map((w) => `<tr><th scope="row">${esc(w.sym || w)}</th><td>${w.val ? esc(w.val) : t('kein Kurs', 'no price')}</td></tr>`).join('')}</tbody></table>
  </article>` : '';
  const story = (s) => `<article>${picture(s, { caption: true, own: true })}${keywordTag(s)}<h3 class="m">${esc(s.headline)}</h3>
    ${storyText(s).map((x) => `<p class="small-b">${esc(x)}</p>`).join('')}${storyActions(ed, s, false)}</article>`;
  const below = watchCard ? items : items.slice(1);
  return `${header}
    <article class="nz-sl">
      <div>
        ${keywordTag(p.lead)}<h3 class="xl">${esc(p.lead.headline)}</h3>
        ${summaryBox(p.lead)}${paragraphs(p.lead)}
        ${p.lead.takeaway ? `<div class="nz-you"><b>${t('Was das für dich heißt', 'What this means for you')}</b><span>${esc(p.lead.takeaway)}</span></div>` : ''}
        ${storyActions(ed, p.lead, true)}
      </div>
      <div class="media">${picture(p.lead, { kind: p.id, caption: true, own: true })}${watchCard || (items[0] ? story(items[0]) : '')}</div>
    </article>
    ${below.length ? `<div class="nz-more" style="--c:${below.length === 4 ? 2 : Math.min(3, below.length)}">${below.map(story).join('')}</div>` : ''}`;
}

function renderReader() {
  const ed = activeEdition();
  if (!ed) {
    U.mode = 'list';
    return renderUpdatesList();
  }
  const multi = hasFrontPage(ed);
  const pages = ed.pages || [];
  const max = maxPageIdx(ed);
  if (U.pageIdx > max) U.pageIdx = 0;
  const content = (multi && U.pageIdx === 0)
    ? renderFrontPage(ed)
    : renderSectionPage(ed, pages[multi ? U.pageIdx - 1 : U.pageIdx] || pages[0]);
  const tabs = multi
    ? [t('Titelseite', 'Front page'), ...pages.map((p) => p.tab)]
    : pages.map((p) => p.tab);
  return `<div class="nz-wrap">
    <div class="nz ${U.paper ? 'paper' : ''}" data-keep="nz" id="nz" tabindex="-1">
      <div class="nz-in">${content}</div>
    </div>
    ${tabs.length > 1 && !U.creating ? `<nav class="nz-pager" aria-label="${t('Seiten der Ausgabe', 'Edition pages')}">
      <button class="btn sm" data-act="nz-step" data-v="-1" ${U.pageIdx <= 0 ? 'disabled' : ''}>${t('Vorherige', 'Previous')}</button>
      <div class="mid">${tabs.map((lbl, idx) => `<button data-act="nz-page" data-idx="${idx}" ${idx === U.pageIdx ? 'aria-current="page"' : ''}>${esc(lbl)}</button>`).join('')}</div>
      <button class="btn sm" data-act="nz-step" data-v="1" ${U.pageIdx >= max ? 'disabled' : ''}>${t('Nächste', 'Next')}</button>
    </nav>` : ''}
  </div>`;
}

/* ---------- 3 · Einrichten (Newsletter Setup with custom Ressorts!) ---------- */
function renderSetup() {
  if (!U.cfg) {
    loadNewsletter(true);
    return `<div class="n-col"><p class="n-hint">${t('Lade Newsletter-Einstellungen …', 'Loading newsletter settings …')}</p></div>`;
  }
  const cfg = U.cfg;
  const secs = Array.isArray(cfg.sections) && cfg.sections.length
    ? cfg.sections
    : [{ id: 'ai', name: 'KI & Agenten', enabled: true }, { id: 'depot', name: 'Aktien & Depot', enabled: true }, { id: 'world', name: 'Welt & Wirtschaft', enabled: true }];
  const srcs = Array.isArray(cfg.sources) ? cfg.sources : [];
  const days = Array.isArray(cfg.days) && cfg.days.length === 7 ? cfg.days : [1, 1, 1, 1, 1, 1, 0];
  const watch = Array.isArray(cfg.watchlist) ? cfg.watchlist : [];
  const keywords = Array.isArray(cfg.keywords) ? cfg.keywords : [];
  const time = cfg.time || '08:00';
  const eveningTime = cfg.eveningTime || '20:00';
  const morningOn = cfg.morningEnabled !== false;
  const eveningOn = cfg.eveningEnabled !== false;
  const customEds = Array.isArray(cfg.customEditions) ? cfg.customEditions : [];
  const DAYS = J.lang() === 'en' ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const srcCountLabel = (n) => t(`${n} ${n === 1 ? 'Quelle' : 'Quellen'}`, `${n} ${n === 1 ? 'source' : 'sources'}`);
  const activeSecs = secs.filter((s) => s.enabled !== false);
  const nextIssue = (U.editions?.length || 0) + 1;

  return `<div class="ns">
    <div>
      <section data-nl-sections data-nl-sources>
        <h2>${t('Ressorts und Quellen', 'Sections and sources')}</h2>
        <p class="hint">${t('Die Reihenfolge gilt auch in der Zeitung und beim Vorlesen. Klicke auf ein Ressort, um seine Quellen zu sehen.', 'The order also applies in the paper and when reading aloud. Click a section to see its sources.')}</p>
        <div class="n-list">
          ${secs.map((sec, i) => {
            const own = srcs.map((s, n) => [s, n]).filter(([s]) => s.section === sec.id);
            const broken = own.filter(([s]) => s.status === 'error').length;
            const open = U.openSecs.get(sec.id) ?? broken > 0;
            return `<div class="ns-sec" data-nl-sec="${esc(sec.id)}"><div class="n-row">
              <button class="ns-open" data-act="nl-sec-open" data-s="${esc(sec.id)}" aria-expanded="${open}">${ic('chev', 14)}<span><b>${esc(sec.name)}</b><small>${srcCountLabel(own.length)}${broken ? ` <span class="t-warn">${t(`${broken} nicht erreichbar`, `${broken} unreachable`)}</span>` : ''}</small></span></button>
              <button class="btn sm ghost" data-act="nl-sec-up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="${esc(sec.name)}: ${t('nach oben', 'move up')}">${t('Nach oben', 'Move up')}</button>
              <button class="tog ${sec.enabled !== false ? 'on' : ''}" data-act="nl-sec-tog" data-i="${i}" role="switch" aria-checked="${sec.enabled !== false}" aria-label="${esc(sec.name)}"></button>
              ${secs.length > 1 ? `<button class="ib sm" data-act="nl-sec-rm" data-i="${i}" title="${t('Ressort entfernen', 'Remove section')}" aria-label="${t('Ressort entfernen', 'Remove section')}: ${esc(sec.name)}">${ic('trash', 14)}</button>` : ''}
            </div>
            ${open ? `<div class="ns-srcs">${own.map(([s, i]) => {
            const bad = s.status === 'error';
            const checking = U.checkingSrc === (s.id || s.url);
            const statusHtml = bad
              ? `<span class="t-warn">${esc(s.error || t('Nicht erreichbar', 'Unreachable'))}</span><button class="btn sm" data-act="nl-src-retry" data-i="${i}" ${checking ? 'disabled' : ''}>${checking ? t('Prüfe …', 'Checking …') : t('Erneut prüfen', 'Check again')}</button>`
              : `<span class="when">${s.lastChecked ? t(`${s.storyCount ?? 0} Meldungen, geprüft ${s.lastChecked}`, `${s.storyCount ?? 0} stories, checked ${s.lastChecked}`) : t('Wird bei der nächsten Ausgabe gelesen', 'Read for the next edition')}</span>`;
            return `<div class="n-row" data-nl-src="${esc(s.id || i)}">
              <span class="grow"><b>${esc(s.label || s.url)}</b><small>${esc(s.url)}</small></span>
              <select class="inp ns-sec-sel" data-in="nl-src-sec" data-i="${i}" aria-label="${t('Ressort für Quelle', 'Section for source')}">
                ${secs.map((sec) => `<option value="${esc(sec.id)}" ${s.section === sec.id ? 'selected' : ''}>${esc(sec.name)}</option>`).join('')}
              </select>
              <button class="ib sm" data-act="nl-src-rm" data-i="${i}" title="${t('Quelle entfernen', 'Remove source')}" aria-label="${t('Quelle entfernen', 'Remove source')}: ${esc(s.label || s.url)}">${ic('trash', 14)}</button>
              <div class="ns-state">${statusHtml}</div>
            </div>`;
            }).join('') || `<p class="n-hint">${t('Noch keine Quelle in diesem Ressort.', 'No source in this section yet.')}</p>`}</div>` : ''}
            </div>`;
          }).join('')}
        </div>
        <form class="ns-add" data-nl-form="sec" novalidate>
          <input class="n-field" name="name" id="nl-sec-in" aria-label="${t('Name des neuen Ressorts', 'Name of the new section')}" placeholder="${t('Neues Ressort hinzufügen, z. B. Radsport oder Politik', 'Add a new section, e.g. Cycling or Politics')}">
          <button class="btn" type="submit">${ic('plus', 13)}${t('Ressort hinzufügen', 'Add section')}</button>
        </form>
        ${U.secErr ? `<p class="n-err" role="alert">${esc(U.secErr)}</p>` : ''}
        <form class="ns-add" data-nl-form="src" novalidate>
          <input class="n-field" name="u" id="nl-src-in" aria-label="${t('Adresse der neuen Quelle', 'Address of the new source')}" placeholder="${t('Adresse einer Website oder eines RSS-Feeds', 'Address of a website or RSS feed')}">
          <select class="inp ns-sec-sel" name="sec" aria-label="${t('Ressort wählen', 'Choose section')}">
            ${secs.map((sec) => `<option value="${esc(sec.id)}">${esc(sec.name)}</option>`).join('')}
          </select>
          <button class="btn" type="submit">${t('Hinzufügen', 'Add')}</button>
        </form>
        ${U.srcErr ? `<p class="n-err" role="alert">${esc(U.srcErr)}</p>` : ''}
      </section>

      <section data-nl-keywords>
        <h2>${t('Stichwörter', 'Keywords')}</h2>
        <p class="hint">${t('Meldungen mit diesen Wörtern stehen in ihrem Ressort oben und sind markiert. Alle anderen Meldungen bleiben.', 'Stories with these words move to the top of their section and are marked. All other stories stay.')}</p>
        ${keywords.length ? `<div class="ns-chips">${keywords.map((w, i) => `<span>${esc(w)}<button type="button" data-act="nl-unkw" data-i="${i}" aria-label="${esc(w)} ${t('entfernen', 'remove')}">${ic('x', 12)}</button></span>`).join('')}</div>` : ''}
        <form class="ns-add" data-nl-form="keyword" novalidate>
          <input class="n-field" name="w" id="nl-kw-in" maxlength="40" aria-label="${t('Stichwort hinzufügen', 'Add a keyword')}" placeholder="${t('z. B. Batterie oder ein Vereinsname', 'e.g. battery or the name of a club')}">
          <button class="btn" type="submit">${t('Hinzufügen', 'Add')}</button>
        </form>
      </section>

      <section>
        <h2>${t('Zusammenfassung', 'Summary')}</h2>
        <div class="n-list"><div class="n-row">
          <span class="grow"><b>${t('„Kurz gesagt“ bei jeder Hauptmeldung', '“In short” for every main story')}</b><small class="ns-wrap">${t('Dein Chat-Modell schreibt 2 bis 3 deutsche Sätze dazu. Der Originaltext bleibt darunter stehen. Eine Anfrage an das Modell pro Ausgabe.', 'Your chat model adds 2 to 3 German sentences. The original text stays below. One request to the model per edition.')}</small></span>
          <button class="tog ${cfg.summaries ? 'on' : ''}" data-act="nl-sum" role="switch" aria-checked="${cfg.summaries === true}" aria-label="${t('Zusammenfassung schreiben', 'Write a summary')}"></button>
        </div></div>
      </section>

      <section>
        <h2>${t('Zeitplan', 'Schedule')}</h2>
        <div class="n-list">
          <div class="n-row">
            <span class="grow"><b>${t('Morgenausgabe', 'Morning edition')}</b><small>${t('Deine Ressorts & Watchlist zum Start in den Tag', 'Your sections & watchlist to start the day')}</small></span>
            <input class="n-field" style="width:84px;text-align:center" inputmode="numeric" maxlength="5" value="${esc(time)}" data-in="nl-time" ${morningOn ? '' : 'disabled'} aria-label="${t('Uhrzeit Morgenausgabe', 'Morning edition time')}">
            <button class="tog ${morningOn ? 'on' : ''}" data-act="nl-morning-tog" role="switch" aria-checked="${morningOn}" aria-label="${t('Morgenausgabe aktivieren', 'Enable morning edition')}"></button>
          </div>
          <div class="n-row">
            <span class="grow"><b>${t('Abendausgabe', 'Evening edition')}</b><small>${t('Tagesrückblick, Projekte, Agenten-Läufe, offene Loops & News', 'Daily recap, projects, agent runs, open loops & news')}</small></span>
            <input class="n-field" style="width:84px;text-align:center" inputmode="numeric" maxlength="5" value="${esc(eveningTime)}" data-in="nl-evening-time" ${eveningOn ? '' : 'disabled'} aria-label="${t('Uhrzeit Abendausgabe', 'Evening edition time')}">
            <button class="tog ${eveningOn ? 'on' : ''}" data-act="nl-evening-tog" role="switch" aria-checked="${eveningOn}" aria-label="${t('Abendausgabe aktivieren', 'Enable evening edition')}"></button>
          </div>
          ${customEds.map((ed, i) => {
            const on = ed.enabled !== false;
            return `<div class="n-row" data-nl-ed="${esc(ed.id)}">
              <span class="grow"><b>${esc(ed.name)}</b><small>${t('Eigene geplante Ausgabe', 'Custom scheduled edition')}</small></span>
              <input class="n-field" style="width:84px;text-align:center" inputmode="numeric" maxlength="5" value="${esc(ed.time || '12:30')}" data-in="nl-custom-time" data-i="${i}" ${on ? '' : 'disabled'} aria-label="${esc(ed.name)} ${t('Uhrzeit', 'time')}">
              <button class="tog ${on ? 'on' : ''}" data-act="nl-custom-tog" data-i="${i}" role="switch" aria-checked="${on}" aria-label="${esc(ed.name)}"></button>
              <button class="ib sm" data-act="nl-custom-rm" data-i="${i}" title="${t('Ausgabe entfernen', 'Remove edition')}" aria-label="${t('Ausgabe entfernen', 'Remove edition')}: ${esc(ed.name)}">${ic('trash', 14)}</button>
            </div>`;
          }).join('')}
          <div class="n-row">
            <span class="grow"><b>${t('An diesen Tagen', 'On these days')}</b></span>
            <div class="ns-days">${DAYS.map((d, i) => `<button type="button" data-act="nl-day" data-i="${i}" aria-pressed="${!!days[i]}">${d}</button>`).join('')}</div>
          </div>
          <div class="n-row">
            <span class="grow"><b>${t('Verpasste Ausgabe nachholen', 'Catch up on a missed edition')}</b><small>${t('Wenn der Mac um diese Zeit aus war', 'If the Mac was off at that time')}</small></span>
            <button class="tog ${cfg.catchUp !== false ? 'on' : ''}" data-act="nl-catch" role="switch" aria-checked="${cfg.catchUp !== false}" aria-label="${t('Verpasste Ausgabe nachholen', 'Catch up on a missed edition')}"></button>
          </div>
        </div>
        <form class="ns-add" data-nl-form="edition" novalidate>
          <input class="n-field" name="name" id="nl-ed-name" aria-label="${t('Name der eigenen Ausgabe', 'Custom edition name')}" placeholder="${t('Eigene Ausgabe, z. B. Mittagsbericht', 'Custom edition, e.g. Midday briefing')}">
          <input class="n-field" name="time" id="nl-ed-time" style="width:84px;text-align:center" inputmode="numeric" maxlength="5" value="12:30" aria-label="${t('Uhrzeit der eigenen Ausgabe', 'Custom edition time')}">
          <button class="btn" type="submit">${ic('plus', 13)}${t('Hinzufügen', 'Add')}</button>
        </form>
        ${U.edErr ? `<p class="n-err" role="alert">${esc(U.edErr)}</p>` : ''}
      </section>

      <section>
        <h2>Watchlist</h2>
        <p class="hint">${t('Steht im Ressort Aktien & Depot.', 'Shown in Stocks & portfolio.')}</p>
        <div class="ns-chips">${watch.map((w, i) => `<span>${esc(w)}<button type="button" data-act="nl-unwatch" data-i="${i}" aria-label="${esc(w)} ${t('entfernen', 'remove')}">${ic('x', 12)}</button></span>`).join('')}</div>
        <form class="ns-add" data-nl-form="watch" novalidate>
          <input class="n-field" name="w" id="nl-watch-in" aria-label="${t('Wert hinzufügen', 'Add a stock')}" placeholder="${t('Name oder Kürzel', 'Name or symbol')}">
          <button class="btn" type="submit">${t('Hinzufügen', 'Add')}</button>
        </form>
      </section>
    </div>

    <aside class="ns-prev" aria-label="${t('Vorschau', 'Preview')}">
      <h3>${esc(cfg.title || t('Die Morgenausgabe', 'The morning edition'))}</h3>
      <ol>
        ${activeSecs.map((sec) => {
          const okCount = srcs.filter((s) => s.section === sec.id && s.status !== 'error').length;
          return `<li>${esc(sec.name)}<small>${srcCountLabel(okCount)} ${t('erreichbar', 'reachable')}</small></li>`;
        }).join('') || `<li>${t('Kein Ressort gewählt', 'No section selected')}</li>`}
      </ol>
      <p>${[
        morningOn ? t(`Morgens um ${time} Uhr`, `Morning at ${time}`) : '',
        ...customEds.filter((e) => e.enabled !== false).map((e) => `${e.name} ${e.time}`),
        eveningOn ? t(`Abends um ${eveningTime} Uhr`, `Evening at ${eveningTime}`) : '',
      ].filter(Boolean).join(' · ') || t('Keine automatische Ausgabe aktiv', 'No automatic edition active')}</p>
    </aside>
  </div>`;
}

/* ---------- Actions ---------- */
J.act['upd-area'] = (el) => { U.area = el.dataset.v; U.mode = 'list'; U.openId = null; J.refresh(); };
J.act['upd-expand'] = (el) => {
  const id = el.dataset.u;
  U.expanded = U.expanded === id ? '' : id;
  J.refresh();
};
J.act['upd-read'] = (el) => request('updates.read', { id: el.dataset.u })
  .catch((e) => J.toast({ kind: 'warn', title: t('Nicht markiert', 'Not marked'), body: e.message || String(e) }));
J.act['upd-read-all'] = () => request('updates.read_all', { area: U.area === 'all' ? null : U.area })
  .catch((e) => J.toast({ kind: 'warn', title: t('Nicht markiert', 'Not marked'), body: e.message || String(e) }));
J.act['upd-rm'] = (el) => request('updates.remove', { id: el.dataset.u })
  .catch((e) => J.toast({ kind: 'warn', title: t('Entfernen fehlgeschlagen', 'Remove failed'), body: e.message || String(e) }));
J.act['upd-cleanup'] = () => request('updates.cleanup', {})
  .then((r) => J.toast({ kind: 'ok', title: t('Updates aufgeräumt', 'Updates cleared'), body: t(`${r?.removed || 0} gelesene Einträge entfernt.`, `${r?.removed || 0} read entries removed.`) }))
  .catch((e) => J.toast({ kind: 'warn', title: t('Aufräumen fehlgeschlagen', 'Cleanup failed'), body: e.message || String(e) }));

J.act['upd-open-ed'] = (el) => {
  const n = all().find((x) => x.id === el.dataset.u);
  if (n?.edition) {
    U.openId = n.id;
    U.edition = n.edition;
    U.pageIdx = 0;
    U.mode = 'reader';
    request('updates.read', { id: n.id }).catch(() => {});
    J.refresh();
  }
};
J.act['upd-open-lead'] = (el) => {
  const entry = latestNewsletterEntry();
  if (!entry) return;
  U.openId = el.dataset.u || entry.notifId;
  U.edition = entry.edition;
  U.pageIdx = Number(el.dataset.idx || 0);
  U.mode = 'reader';
  if (U.openId) request('updates.read', { id: U.openId }).catch(() => {});
  J.refresh();
};
J.act['upd-close-ed'] = () => { U.mode = 'list'; U.openId = null; J.refresh(); };
J.act['upd-setup'] = () => { U.mode = 'setup'; U.srcErr = ''; U.secErr = ''; loadNewsletter(true); J.refresh(); };
J.act['upd-setup-back'] = () => {
  if (activeEdition()) U.mode = 'reader';
  else U.mode = 'list';
  J.refresh();
};
J.act['upd-ed-paper'] = (el) => { U.paper = el.dataset.v === 'paper'; J.refresh(); };
function showPage() {
  J.refresh();
  const z = document.getElementById('nz');
  if (z) z.scrollTop = 0;
  document.querySelector('.nz-pager [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
J.act['nz-page'] = (el) => {
  U.pageIdx = Number(el.dataset.idx || 0);
  showPage();
};
J.act['nz-step'] = (el) => {
  const ed = activeEdition();
  if (!ed) return;
  const max = maxPageIdx(ed);
  U.pageIdx = Math.max(0, Math.min(max, U.pageIdx + Number(el.dataset.v || 0)));
  showPage();
};
J.act['nz-deep'] = (el) => {
  const h = (el.dataset.h || '').trim();
  const prompt = t(`Erklär mir mehr dazu: „${h}“`, `Tell me more about this: “${h}”`);
  J.go('chat', { agent: 'main' });
  request('chat.send', { agent: 'main', text: prompt }).catch(() => {});
};
J.act['nz-save-menu'] = (el) => {
  const ed = activeEdition();
  if (!ed) return;
  const projects = projectNames();
  J.pop(el, `<div class="pop-l">${t('In welches Projekt?', 'Which project?')}</div>${projects.map((p) => `<button class="pi" data-act="nz-save-pick" data-proj="${esc(p)}">${ic('folder', 14)}<span class="sp">${esc(p)}</span></button>`).join('') || `<div class="pop-l">${t('Noch kein Projekt. Lege zuerst eines unter Projekte an.', 'No project yet. Create one under Projects first.')}</div>`}`);
};
J.act['nz-save-pick'] = async (el) => {
  J.popClose();
  const ed = activeEdition();
  const proj = el.dataset.proj;
  if (!ed || !proj) return;
  try {
    const out = await request('newsletter.save_context', { editionId: ed.id, project: proj });
    U.savedMap.set(ed.id, proj);
    J.toast({ kind: 'ok', title: t(`In „${proj}“ gespeichert`, `Saved to “${proj}”`), body: out?.path || `Projekte/${proj}/context/` });
    J.refresh();
  } catch (e) {
    J.toast({ kind: 'warn', title: t('Speichern fehlgeschlagen', 'Save failed'), body: e?.message || String(e) });
  }
};
J.act['upd-run-now'] = async (el) => {
  if (U.creating) return;
  const editionType = el?.dataset?.edtype === 'evening' ? 'evening' : 'morning';
  U.creating = true;
  if (!activeEdition()) {
    U.edition = { id: 'pending', kind: 'newsletter', title: editionType === 'evening' ? t('Die Abendausgabe', 'The evening edition') : (U.cfg?.title || t('Die Morgenausgabe', 'The morning edition')), dateLabel: '', editionNo: '', pages: [{ id: 'ai', tab: '' }, { id: 'depot', tab: '' }] };
  }
  U.mode = 'reader';
  U.pageIdx = 0;
  J.refresh();
  try {
    const ed = await request('newsletter.run_now', { editionType, fetchLive: true });
    U.edition = ed;
    U.openId = null;
    U.pageIdx = 0;
    loadNewsletter(true);
    J.toast({ kind: 'ok', title: editionType === 'evening' ? t('Abendausgabe erstellt', 'Evening edition created') : t('Morgenausgabe erstellt', 'Morning edition created'), body: ed?.title || '' });
  } catch (e) {
    J.toast({ kind: 'warn', title: t('Ausgabe fehlgeschlagen', 'Edition failed'), body: e?.message || String(e) });
  } finally {
    U.creating = false;
    J.refresh();
  }
};

/* Setup mutations */
J.act['nl-sec-up'] = (el) => {
  const i = Number(el.dataset.i);
  const secs = [...(U.cfg?.sections || [])];
  if (i <= 0 || i >= secs.length) return;
  [secs[i - 1], secs[i]] = [secs[i], secs[i - 1]];
  U.cfg = { ...U.cfg, sections: secs };
  saveNewsletter({ sections: secs });
};
J.act['nl-sec-tog'] = (el) => {
  const i = Number(el.dataset.i);
  const secs = (U.cfg?.sections || []).map((s, idx) => (idx === i ? { ...s, enabled: s.enabled === false } : s));
  U.cfg = { ...U.cfg, sections: secs };
  saveNewsletter({ sections: secs });
};
J.act['nl-sec-rm'] = (el) => {
  const i = Number(el.dataset.i);
  const secs = [...(U.cfg?.sections || [])];
  if (secs.length <= 1 || i < 0 || i >= secs.length) return;
  const [removed] = secs.splice(i, 1);
  U.cfg = { ...U.cfg, sections: secs };
  saveNewsletter({ sections: secs });
  J.toast({ kind: 'ok', title: t(`Ressort „${removed.name}“ entfernt`, `Section “${removed.name}” removed`) });
};
J.act['nl-src-rm'] = (el) => {
  const i = Number(el.dataset.i);
  const srcs = [...(U.cfg?.sources || [])];
  if (i < 0 || i >= srcs.length) return;
  const [removed] = srcs.splice(i, 1);
  U.cfg = { ...U.cfg, sources: srcs };
  saveNewsletter({ sources: srcs });
  J.toast({ kind: 'ok', title: t('Quelle entfernt', 'Source removed'), body: removed.label || removed.url });
};
J.act['nl-src-retry'] = async (el) => {
  const i = Number(el.dataset.i);
  const src = (U.cfg?.sources || [])[i];
  if (!src) return;
  U.checkingSrc = src.id || src.url;
  U.openSecs.set(src.section, true);
  J.refresh();
  try {
    const res = await request('newsletter.check_source', { id: src.id, url: src.url });
    if (res?.source) {
      const { lastChecked, storyCount, status, error } = res.source;
      const sources = (U.cfg?.sources || []).map(current =>
        current.id === src.id && current.url === src.url
          ? { ...current, lastChecked, storyCount, status, error }
          : current);
      U.cfg = { ...U.cfg, sources };
    }
    J.toast({
      kind: res?.ok ? 'ok' : 'warn',
      title: res?.ok ? t('Quelle antwortet wieder', 'Source answers again') : t('Quelle nicht erreichbar', 'Source unreachable'),
      body: res?.ok ? t(`${res.source?.storyCount ?? 0} Meldungen gefunden`, `${res.source?.storyCount ?? 0} stories found`) : (res?.error || ''),
    });
  } catch (e) {
    J.toast({ kind: 'warn', title: t('Prüfung fehlgeschlagen', 'Check failed'), body: e?.message || String(e) });
  } finally {
    U.checkingSrc = '';
    J.refresh();
  }
};
J.inp['nl-src-sec'] = (el) => {
  const i = Number(el.dataset.i);
  const srcs = (U.cfg?.sources || []).map((s, idx) => (idx === i ? { ...s, section: el.value } : s));
  U.cfg = { ...U.cfg, sources: srcs };
  saveNewsletter({ sources: srcs });
};
J.inp['nl-time'] = (el) => {
  const ok = /^([01]?\d|2[0-3]):[0-5]\d$/.test(el.value.trim());
  el.setAttribute('aria-invalid', String(!ok));
  if (!ok) return;
  const val = el.value.trim();
  U.cfg = { ...U.cfg, time: val, schedule: `every day ${val}` };
  saveNewsletter({ time: val });
};
J.inp['nl-evening-time'] = (el) => {
  const ok = /^([01]?\d|2[0-3]):[0-5]\d$/.test(el.value.trim());
  el.setAttribute('aria-invalid', String(!ok));
  if (!ok) return;
  const val = el.value.trim();
  U.cfg = { ...U.cfg, eveningTime: val };
  saveNewsletter({ eveningTime: val });
};
J.act['nl-morning-tog'] = () => {
  const next = U.cfg?.morningEnabled === false;
  U.cfg = { ...U.cfg, morningEnabled: next };
  saveNewsletter({ morningEnabled: next });
};
J.act['nl-evening-tog'] = () => {
  const next = U.cfg?.eveningEnabled === false;
  U.cfg = { ...U.cfg, eveningEnabled: next };
  saveNewsletter({ eveningEnabled: next });
};
J.inp['nl-custom-time'] = (el) => {
  const ok = /^([01]?\d|2[0-3]):[0-5]\d$/.test(el.value.trim());
  el.setAttribute('aria-invalid', String(!ok));
  if (!ok) return;
  const i = Number(el.dataset.i);
  const eds = [...(Array.isArray(U.cfg?.customEditions) ? U.cfg.customEditions : [])];
  if (!eds[i]) return;
  eds[i] = { ...eds[i], time: el.value.trim() };
  U.cfg = { ...U.cfg, customEditions: eds };
  saveNewsletter({ customEditions: eds });
};
J.act['nl-custom-tog'] = (el) => {
  const i = Number(el.dataset.i);
  const eds = [...(Array.isArray(U.cfg?.customEditions) ? U.cfg.customEditions : [])];
  if (!eds[i]) return;
  eds[i] = { ...eds[i], enabled: eds[i].enabled === false };
  U.cfg = { ...U.cfg, customEditions: eds };
  saveNewsletter({ customEditions: eds });
};
J.act['nl-custom-rm'] = (el) => {
  const i = Number(el.dataset.i);
  const eds = [...(Array.isArray(U.cfg?.customEditions) ? U.cfg.customEditions : [])];
  if (i < 0 || i >= eds.length) return;
  const [rm] = eds.splice(i, 1);
  U.cfg = { ...U.cfg, customEditions: eds };
  saveNewsletter({ customEditions: eds });
  J.toast({ kind: 'ok', title: t(`Ausgabe „${rm.name}“ entfernt`, `Edition “${rm.name}” removed`) });
};
J.act['nl-day'] = (el) => {
  const i = Number(el.dataset.i);
  const days = [...(Array.isArray(U.cfg?.days) && U.cfg.days.length === 7 ? U.cfg.days : [1, 1, 1, 1, 1, 1, 0])];
  days[i] = days[i] ? 0 : 1;
  U.cfg = { ...U.cfg, days };
  saveNewsletter({ days });
};
J.act['nl-catch'] = () => {
  const next = U.cfg?.catchUp === false;
  U.cfg = { ...U.cfg, catchUp: next };
  saveNewsletter({ catchUp: next });
};
J.act['nl-unwatch'] = (el) => {
  const i = Number(el.dataset.i);
  const watch = [...(U.cfg?.watchlist || [])];
  if (i < 0 || i >= watch.length) return;
  const [w] = watch.splice(i, 1);
  U.cfg = { ...U.cfg, watchlist: watch };
  saveNewsletter({ watchlist: watch });
  J.toast({ kind: 'ok', title: t(`${w} entfernt`, `${w} removed`) });
};

J.act['nl-unkw'] = (el) => {
  const keywords = (U.cfg?.keywords || []).filter((_, i) => i !== Number(el.dataset.i));
  U.cfg = { ...U.cfg, keywords };
  saveNewsletter({ keywords });
};
J.act['nl-sum'] = () => {
  const summaries = U.cfg?.summaries !== true;
  U.cfg = { ...U.cfg, summaries };
  saveNewsletter({ summaries });
};
J.act['nl-sec-open'] = (el) => {
  U.openSecs.set(el.dataset.s, el.getAttribute('aria-expanded') !== 'true');
  J.refresh();
};

J.act['upd-act'] = async (el) => {
  U.busy = el.dataset.u;
  J.refresh();
  try {
    const out = await request('updates.act', { id: el.dataset.u });
    if (out.go) J.go(out.go, out.agent ? { agent: out.agent } : {});
    else J.toast({ kind: 'ok', title: t('Karte vorbereitet', 'Card prepared'), body: t('Sie wartet unter Vorbereitet. Nichts passiert vor deiner Freigabe.', 'It waits under Prepared for you. Nothing runs before you approve it.') });
  } catch (e) {
    J.toast({ kind: 'warn', title: t('Aktion fehlgeschlagen', 'Follow-up failed'), body: e.message || String(e) });
  }
  U.busy = null;
  J.refresh();
};

/* Form submit handlers for Einrichten (delegated on document) */
document.addEventListener('submit', (e) => {
  const form = e.target.closest?.('[data-nl-form]');
  if (!form || J.S.page !== 'updates') return;
  e.preventDefault();
  const kind = form.dataset.nlForm;
  if (kind === 'edition') {
    const name = String(form.elements.name?.value || '').trim();
    const rawTime = String(form.elements.time?.value || '12:30').trim();
    if (!name) {
      U.edErr = t('Bitte einen Namen eingeben, z. B. Mittagsbericht.', 'Please enter a name, e.g. Midday briefing.');
      J.refresh();
      return;
    }
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(rawTime)) {
      U.edErr = t('Bitte eine gültige Uhrzeit eingeben (HH:MM).', 'Please enter a valid time (HH:MM).');
      J.refresh();
      return;
    }
    U.edErr = '';
    const eds = [...(Array.isArray(U.cfg?.customEditions) ? U.cfg.customEditions : [])];
    const [hh, mm] = rawTime.split(':');
    const time = `${hh.padStart(2, '0')}:${mm}`;
    eds.push({ id: `custom-${J.uid()}`, name, time, enabled: true });
    U.cfg = { ...U.cfg, customEditions: eds };
    saveNewsletter({ customEditions: eds });
    J.toast({ kind: 'ok', title: t(`Ausgabe „${name}“ um ${time} hinzugefügt`, `Edition “${name}” added at ${time}`) });
    return;
  }
  if (kind === 'sec') {
    const name = String(form.elements.name?.value || '').trim();
    const secs = [...(U.cfg?.sections || [])];
    if (!name) {
      U.secErr = t('Bitte einen Namen für das Ressort eingeben.', 'Please enter a name for the section.');
      J.refresh();
      return;
    }
    if (secs.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      U.secErr = t('Dieses Ressort gibt es schon.', 'This section already exists.');
      J.refresh();
      return;
    }
    U.secErr = '';
    const slug = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ressort';
    let id = slug;
    let n = 2;
    while (secs.some((s) => s.id === id)) { id = `${slug}-${n++}`; }
    secs.push({ id, name, enabled: true, kicker: name.toUpperCase() });
    U.cfg = { ...U.cfg, sections: secs };
    saveNewsletter({ sections: secs });
    J.toast({ kind: 'ok', title: t(`Ressort „${name}“ hinzugefügt`, `Section “${name}” added`) });
    return;
  }
  if (kind === 'src') {
    const raw = String(form.elements.u?.value || '').trim();
    const cleaned = raw.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const sec = String(form.elements.sec?.value || U.cfg?.sections?.[0]?.id || 'ai');
    if (!/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(cleaned)) {
      U.srcErr = t('Das ist keine gültige Adresse. Beispiel: zeitung.de/feed', 'That is not a valid address. Example: paper.com/feed');
      J.refresh();
      return;
    }
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${cleaned}`;
    const srcs = [...(U.cfg?.sources || [])];
    if (srcs.some((s) => String(s.url).replace(/^https?:\/\//i, '').replace(/\/$/, '') === cleaned)) {
      U.srcErr = t('Diese Quelle ist schon dabei.', 'This source is already on the list.');
      J.refresh();
      return;
    }
    U.srcErr = '';
    U.openSecs.set(sec, true);
    const host = cleaned.split('/')[0];
    srcs.push({ id: 'src-' + J.uid(), kind: 'RSS', section: sec, label: host, url, status: 'new' });
    U.cfg = { ...U.cfg, sources: srcs };
    saveNewsletter({ sources: srcs });
    J.toast({ kind: 'ok', title: t('Quelle hinzugefügt', 'Source added'), body: host });
    return;
  }
  if (kind === 'keyword') {
    const w = String(form.elements.w?.value || '').trim();
    const keywords = [...(U.cfg?.keywords || [])];
    form.reset();
    if (!w || keywords.some((k) => k.toLowerCase() === w.toLowerCase())) return;
    keywords.push(w);
    U.cfg = { ...U.cfg, keywords };
    saveNewsletter({ keywords });
    return;
  }
  if (kind === 'watch') {
    const w = String(form.elements.w?.value || '').trim();
    if (!w) return;
    const watch = [...(U.cfg?.watchlist || [])];
    if (!watch.includes(w)) {
      watch.push(w);
      U.cfg = { ...U.cfg, watchlist: watch };
      saveNewsletter({ watchlist: watch });
    }
  }
});

/* Arrow key paging inside Zeitung reader */
document.addEventListener('keydown', (e) => {
  if (J.S.page !== 'updates' || U.mode !== 'reader') return;
  if (/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowRight') J.act['nz-step']({ dataset: { v: '1' } });
  else if (e.key === 'ArrowLeft') J.act['nz-step']({ dataset: { v: '-1' } });
});

/* ---------- Page registration ---------- */
J.page('updates', {
  title: () => 'Updates',
  icon: 'bell',
  flush: () => U.mode === 'reader',
  sub: () => {
    const n = all().filter((x) => !x.read).length;
    return t(`${n} ungelesen`, `${n} unread`);
  },
  badge: () => {
    const n = all().filter((x) => !x.read).length;
    return n ? { v: n, hot: false } : null;
  },
  onGo: (o) => {
    if (o?.mode === 'setup') { U.mode = 'setup'; loadNewsletter(true); }
    else if (o?.mode === 'reader') { U.mode = 'reader'; loadNewsletter(); }
    else { U.mode = 'list'; loadNewsletter(); }
  },
  header() {
    if (U.mode === 'reader') {
      const ed = activeEdition();
      return `<div class="pt">
        <button class="btn sm" data-act="upd-close-ed">${t('Zurück', 'Back')}</button>
        <div style="min-width:0"><h1>${esc(ed?.title || t('Die Morgenausgabe', 'The morning edition'))}</h1></div>
      </div>
      <div class="pa">
        <div class="seg sm">
          <button class="${U.paper ? 'on' : ''}" data-act="upd-ed-paper" data-v="paper">${t('Papier', 'Paper')}</button>
          <button class="${!U.paper ? 'on' : ''}" data-act="upd-ed-paper" data-v="dark">${t('Dunkel', 'Dark')}</button>
        </div>
        <button class="btn sm" data-act="upd-setup">${t('Einrichten', 'Set up')}</button>
      </div>`;
    }
    if (U.mode === 'setup') {
      return `<div class="pt">
        <button class="btn sm" data-act="upd-setup-back">${t('Zurück', 'Back')}</button>
        <div style="min-width:0"><h1>${t('Newsletter einrichten', 'Set up the newsletter')}</h1></div>
      </div>
      <div class="pa">
        <button class="btn sm" data-act="upd-run-now" data-edtype="evening" ${U.creating ? 'disabled' : ''}>${t('Abendausgabe erstellen', 'Create evening edition')}</button>
        <button class="btn sm p" data-act="upd-run-now" data-edtype="morning" ${U.creating ? 'disabled' : ''}>${U.creating ? t('Wird erstellt …', 'Creating …') : t('Morgenausgabe erstellen', 'Create morning edition')}</button>
      </div>`;
    }
    return null;
  },
  actions: () => {
    const unread = all().filter((n) => !n.read && (U.area === 'all' || n.area === U.area)).length;
    const hasRead = all().some((n) => n.read);
    return `<button class="btn sm" data-act="upd-setup">${ic('gear', 13)}${t('Einrichten', 'Set up')}</button><button class="btn sm" data-act="upd-cleanup" ${hasRead ? '' : 'disabled'}>${ic('trash', 13)}${t('Aufräumen', 'Clear read')}</button><button class="btn sm" data-act="upd-read-all" ${unread ? '' : 'disabled'}>${ic('check', 13)}${t('Alle als gelesen', 'Mark all read')}</button>`;
  },
  askPh: () => (U.mode === 'setup'
    ? t('Zum Beispiel: Füge eine Quelle zu Radsport hinzu', 'For example: add a source about cycling')
    : t('Zum Beispiel: Lies mir die Zeitung vor', 'For example: read me the newspaper')),
  ask(q) {
    if (/(lies|vorlesen|read).*(zeitung|ausgabe|vor|newspaper|edition|to me)/i.test(q)) {
      J.go('chat', { agent: 'main' });
      request('chat.send', { agent: 'main', text: q }).catch(() => {});
      return false;
    }
    return null;
  },
  render() {
    J.setCtx({ activeView: 'updates', mode: U.mode, area: U.area, selection: U.mode === 'reader' ? { type: 'edition', id: activeEdition()?.id || null } : null });
    if (U.mode === 'reader') return renderReader();
    if (U.mode === 'setup') return renderSetup();
    return renderUpdatesList();
  },
  context() {
    const top = J.topUpdates();
    return `<div class="card upd-top3" data-updates-top3>
      <div class="card-h"><h3>Mission Control · Top 3</h3><span class="tiny muted">${t('Vorschau', 'preview')}</span></div>
      ${top.length
        ? `<div class="col" style="gap:8px">${top.map((n) => updateRow(n, true, true)).join('')}</div>`
        : `<div class="tiny muted" style="padding:6px 0">${t('Alles gelesen · keine offenen Updates für Mission Control.', 'All caught up · no unread updates waiting for Mission Control.')}</div>`}
      <div class="tiny muted" style="margin-top:10px;line-height:1.5">${t('Sortiert nach Bereich (System → Gesundheit → Fitness → Finanzen → Agenten).', 'Ranked by area priority (System → Health → Fitness → Finance → Agents).')}</div>
    </div>
    <div class="card upd-sources">
      <div class="lbl" style="margin-bottom:8px">${t('Was hier erscheint', 'What creates updates')}</div>
      <div class="col" style="gap:7px">${UPDATE_SOURCES().map(([area, desc]) => {
        const [color, , labelFn] = AREA_META[area];
        return `<div class="upd-src-row"><span class="dot" style="background:${color}"></span><b>${esc(labelFn())}</b><span class="tiny muted">${esc(desc)}</span></div>`;
      }).join('')}</div>
    </div>`;
  },
});
