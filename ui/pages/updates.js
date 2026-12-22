// Updates (CONTRACTS §22): what happened, by area. An update changes nothing; its follow-up prepares one approval
// card (Prepared for you) or opens a page. Rows are `notification` entries with an `area`; the bell still lists all.
import { J } from '../core.js';
import { read, request } from '../brain.js';
import { AREAS, updateCardId } from '../updates-contract.js';

const { ic, esc } = J;
// Stage Mode palette & icons (design/stage-mode.html §11)
const AREA = {
  newsletter: ['Newsletter', '#8B5CF6', 'doc'],
  fitness: ['Fitness', '#6366F1', 'dumbbell'],
  health: ['Health', '#EC4899', 'heart'],
  finance: ['Finance', '#10B981', 'wallet'],
  agents: ['Agents', '#0EA5E9', 'bot'],
  system: ['System', '#F59E0B', 'refresh'],
};
const AREA_ORDER = ['newsletter', 'fitness', 'health', 'finance', 'agents', 'system'];
const UPDATE_SOURCES = [
  ['newsletter', 'Multi-page editions & Pre-Meeting-Dossiers'],
  ['system', 'Sync failed / login expired'],
  ['health', 'Morning recovery · Watch sync'],
  ['fitness', 'Sunday week review · Goal reached'],
  ['finance', '7-day renewals · Month in numbers'],
  ['agents', 'Finished or failed role-agent runs'],
];
const U = { area: 'all', busy: null, openId: null, pageId: null, paper: false, saveProj: 'Steve' };

const all = () => read('notification').filter((n) => AREAS.includes(n.area)).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
// The same rule as brain `rank_updates`: unread only, by area, then newest first (the sort above is stable).
export const rankUpdates = (rows) => rows.filter((n) => AREAS.includes(n.area) && !n.read).sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area));
const cardOf = (n) => read('card').find((c) => c.id === updateCardId(n.id));
const plainPreview = (text) => String(text || '').replace(/```[\s\S]*?```/g, '[code]').replace(/[*_`#>~]+/g, '').replace(/\s+/g, ' ').trim();

function updateRow(n, compact = false, preview = false) {
  const [label, color, icon] = AREA[n.area] || AREA.system;
  const made = n.action?.kind === 'card' && cardOf(n);
  const follow = !n.action ? '' : made
    ? `<button class="btn sm done" data-go="ready" data-card="${esc(made.id)}" data-upd-card="${esc(n.id)}">${ic('check', 12)}Card prepared</button>`
    : `<button class="btn sm" data-act="upd-act" data-u="${esc(n.id)}" ${U.busy === n.id ? 'disabled' : ''}>${esc(n.action.label || 'Open')}</button>`;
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
  const bullets = Array.isArray(n.bullets) && n.bullets.length
    ? `<ul class="upd-bullets">${n.bullets.slice(0, 3).map((b) => `<li><b>${esc(b.headline || b)}</b>${b.sourceLabel ? `<span>${esc(b.sourceLabel)}</span>` : ''}</li>`).join('')}</ul>`
    : '';
  const hasEdition = !!(n.edition && Array.isArray(n.edition.pages) && n.edition.pages.length);
  const openBtn = hasEdition
    ? `<button class="btn sm p" data-act="upd-open-ed" data-u="${esc(n.id)}">${ic('doc', 12)}${n.edition.kind === 'dossier' ? 'Dossier öffnen' : `Zeitung öffnen (${n.edition.pages.length} Seiten)`}</button>`
    : '';
  const actions = `${openBtn}${follow}${n.read ? '' : `<button class="btn sm" data-act="upd-read" data-u="${esc(n.id)}" title="Mark as read">Mark read</button>`}`;
  return `<div class="upd-card upd ${n.read ? 'is-read' : ''} ${hasEdition ? 'is-nl' : ''}" ${attr} ${hasEdition ? `data-open-ed="${esc(n.id)}"` : ''} style="--upd-c:${color}">
    <div class="upd-ic">${ic(icon, 16)}</div>
    <div class="upd-main">
      <div class="upd-top"><b>${esc(n.title)}</b><span class="upd-meta">${esc(label)}${n.time ? ' · ' + esc(J.fmtMailTime(n.time)) : ''}</span><button class="ib sm" data-act="upd-rm" data-u="${esc(n.id)}" title="Entfernen">${ic('x', 13)}</button></div>
      ${body ? `<div class="upd-body">${esc(body)}</div>` : ''}
      ${bullets}
      ${actions ? `<div class="upd-acts">${actions}</div>` : ''}
    </div></div>`;
}
J.updateRow = updateRow;
J.topUpdates = () => rankUpdates(all()).slice(0, 3);

J.act['upd-area'] = (el) => { U.area = el.dataset.v; U.openId = null; J.refresh(); };
J.act['upd-read'] = (el) => request('updates.read', { id: el.dataset.u }).catch((e) => J.toast({ kind: 'warn', title: 'Not marked', body: e.message || String(e) }));
J.act['upd-read-all'] = () => request('updates.read_all', { area: U.area === 'all' ? null : U.area }).catch((e) => J.toast({ kind: 'warn', title: 'Not marked', body: e.message || String(e) }));
J.act['upd-rm'] = (el) => request('updates.remove', { id: el.dataset.u }).catch((e) => J.toast({ kind: 'warn', title: 'Remove failed', body: e.message || String(e) }));
J.act['upd-cleanup'] = () => request('updates.cleanup', {}).then((r) => J.toast({ kind: 'ok', title: 'Updates aufgeräumt', body: `${r?.removed || 0} gelesene/alte Einträge entfernt.` })).catch((e) => J.toast({ kind: 'warn', title: 'Cleanup failed', body: e.message || String(e) }));
J.act['upd-open-ed'] = (el) => { const n = all().find((x) => x.id === el.dataset.u); if (n?.edition) { U.openId = n.id; U.pageId = n.edition.pages[0]?.id || null; request('updates.read', { id: n.id }).catch(() => {}); J.refresh(); } };
J.act['upd-close-ed'] = () => { U.openId = null; J.refresh(); };
J.act['upd-ed-page'] = (el) => { U.pageId = el.dataset.p; J.refresh(); };
J.act['upd-ed-paper'] = (el) => { U.paper = el.dataset.v === 'paper'; J.refresh(); };
J.act['upd-save-ctx'] = async () => {
  const n = all().find((x) => x.id === U.openId);
  const sel = document.getElementById('upd-ctx-proj');
  const proj = sel ? sel.value : U.saveProj;
  U.saveProj = proj;
  if (!n?.edition) return;
  try {
    const out = await request('newsletter.save_context', { editionId: n.edition.id, project: proj });
    J.toast({ kind: 'ok', title: 'Als Kontext gespeichert', body: out?.path || `Projekte/${proj}/context/` });
  } catch (e) { J.toast({ kind: 'warn', title: 'Speichern fehlgeschlagen', body: e.message || String(e) }); }
};
J.act['upd-act'] = async (el) => {
  U.busy = el.dataset.u; J.refresh();
  try {
    const out = await request('updates.act', { id: el.dataset.u });
    if (out.go) J.go(out.go, out.agent ? { agent: out.agent } : {});
    else J.toast({ kind: 'ok', title: 'Card prepared', body: 'It waits under Prepared for you. Nothing runs before you approve it.' });
  } catch (e) { J.toast({ kind: 'warn', title: 'Follow-up failed', body: e.message || String(e) }); }
  U.busy = null; J.refresh();
};

J.page('updates', {
  title: 'Updates', icon: 'bell', sub: 'What happened across your areas · info only, nothing waits for you here',
  badge: () => { const n = all().filter((x) => !x.read).length; return n ? { v: n, hot: false } : null; },
  actions: () => {
    const unread = all().filter((n) => !n.read && (U.area === 'all' || n.area === U.area)).length;
    return `<button class="btn sm" data-act="upd-cleanup">${ic('trash', 13)}Aufräumen</button><button class="btn sm" data-act="upd-read-all" ${unread ? '' : 'disabled'}>${ic('check', 13)}Mark all read</button>`;
  },
  render() {
    J.setCtx({ activeView: 'updates', area: U.area, selection: null });
    if (U.openId) {
      const n = all().find((x) => x.id === U.openId);
      const ed = n?.edition;
      if (ed && Array.isArray(ed.pages) && ed.pages.length) {
        const pg = ed.pages.find((p) => p.id === U.pageId) || ed.pages[0];
        const pIdx = ed.pages.findIndex((p) => p.id === pg.id);
        const lead = pg.lead || {};
        const projects = read('project').map((p) => p.name).filter(Boolean);
        const opts = projects.length ? projects : ['Steve', 'BMV Weichs', 'Arbeit', 'Finanzen'];
        if (!opts.includes(U.saveProj)) U.saveProj = opts[0];
        return `<div class="np-wrap">
          <div class="np-bar">
            <button class="btn xs" data-act="upd-close-ed">← Alle Updates</button>
            <span class="pill">${esc(ed.editionNo || 'Ausgabe')}</span>
            <div class="seg"><button class="${!U.paper ? 'on' : ''}" data-act="upd-ed-paper" data-v="dark">Tandem Dark</button><button class="${U.paper ? 'on' : ''}" data-act="upd-ed-paper" data-v="paper">Zeitungspapier</button></div>
            <span class="sp"></span>
            <div class="row" style="gap:6px">
              <select class="inp" id="upd-ctx-proj" style="height:26px;padding:0 8px;font-size:11.5px;width:auto">${opts.map((p) => `<option value="${esc(p)}" ${U.saveProj === p ? 'selected' : ''}>Projekte/${esc(p)}/context/</option>`).join('')}</select>
              <button class="btn xs" data-act="upd-save-ctx">${ic('folder', 11)}Als Kontext speichern</button>
            </div>
          </div>
          ${ed.pages.length > 1 ? `<div class="np-pages">${ed.pages.map((p) => `<button class="np-page-btn ${p.id === pg.id ? 'on' : ''}" data-act="upd-ed-page" data-p="${esc(p.id)}"><span class="mono">${esc(p.num || '')}</span>${esc(p.tab || '')}</button>`).join('')}</div>` : ''}
          <article class="np-sheet ${U.paper ? 'paper' : ''}">
            <header class="np-masthead">
              <div class="np-meta-strip"><span>${esc(ed.editionNo || 'AUSGABE')}</span><span>${esc(ed.dateLabel || '')}</span><span>${esc(pg.tab || '')}</span></div>
              <h1 class="np-title">${esc(ed.title || n.title)}</h1>
              <p class="np-sub">${ed.kind === 'dossier' ? 'Automatische Vorbereitung aus Kalender, Mails &amp; Projektordner — zusammengestellt von Tandem' : 'Dein persönliches Briefing aus kuratierten RSS-Feeds, Depot-Watchlist &amp; Google News — zusammengestellt von Tandem'}</p>
            </header>
            ${Array.isArray(pg.tickers) && pg.tickers.length ? `<div class="np-ticker">${pg.tickers.map((t) => `<div class="np-ticker-card"><div class="tk-sym">${esc(t.sym)}</div><div class="tk-val">${esc(t.val)}</div><div class="tk-chg ${t.up ? 'up' : 'dn'}">${esc(t.chg)}</div></div>`).join('')}</div>` : ''}
            <section class="np-lead">
              <span class="np-kicker">${esc(lead.kicker || pg.kicker || '')}</span>
              <h2>${esc(lead.headline || '')}</h2>
              ${lead.byline ? `<div class="np-byline">${esc(lead.byline)}</div>` : ''}
              ${lead.imageUrl ? `<figure class="np-figure"><img src="${esc(lead.imageUrl)}" alt="" style="display:block;width:100%;max-height:260px;object-fit:cover"></figure>` : ''}
              <div class="np-lead-cols">${(lead.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('')}</div>
              ${lead.takeaway ? `<div class="np-quote"><b>Einordnung:</b> ${esc(lead.takeaway)}</div>` : ''}
            </section>
            ${Array.isArray(pg.items) && pg.items.length ? `<section class="np-cols">${pg.items.map((it) => `<div class="np-art"><span class="np-kicker">${esc(it.kicker || 'MELDUNG')}</span><h3>${esc(it.headline || '')}</h3><p>${esc(it.text || '')}</p>${it.url && it.url !== '#' ? `<a class="nl-src" href="${esc(it.url)}" target="_blank" rel="noreferrer">${ic('ext', 11)}${esc(it.sourceLabel || 'Quelle')}</a>` : `<span class="tiny muted">${esc(it.sourceLabel || '')}</span>`}</div>`).join('')}</section>` : ''}
            ${ed.pages.length > 1 ? `<div class="np-pager"><button class="btn sm" ${pIdx <= 0 ? 'disabled' : `data-act="upd-ed-page" data-p="${esc(ed.pages[pIdx - 1].id)}"`}>← ${pIdx > 0 ? esc(ed.pages[pIdx - 1].tab) : 'Anfang'}</button><span class="tiny muted mono">${esc(pg.num || '')} / ${ed.pages.length}</span><button class="btn sm" ${pIdx >= ed.pages.length - 1 ? 'disabled' : `data-act="upd-ed-page" data-p="${esc(ed.pages[pIdx + 1].id)}"`}>${pIdx < ed.pages.length - 1 ? esc(ed.pages[pIdx + 1].tab) : 'Ende'} →</button></div>` : ''}
          </article>
        </div>`;
      }
      U.openId = null;
    }
    const tabs = `<div class="seg">${[['all', 'All'], ...AREA_ORDER.map((a) => [a, AREA[a][0]])].map(([k, l]) => `<button class="${U.area === k ? 'on' : ''}" data-act="upd-area" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="upd-note">${ic('shield', 12)}<span>Updates never change anything. A follow-up always becomes an approval card.</span></div>`;
    const rows = all().filter((n) => U.area === 'all' || n.area === U.area);
    if (!rows.length) return `${tabs}<div class="empty ufeed" data-empty="updates">${ic('bell', 26)}<b>No updates${U.area === 'all' ? '' : ' in ' + AREA[U.area][0]}</b><span class="sub small">Syncs, newsletters, dossiers, weekly reviews and finished agent runs appear here.</span></div>`;
    return `${tabs}<div class="ufeed" data-updates>${rows.map((n) => updateRow(n)).join('')}</div>`;
  },
  context() {
    const top = J.topUpdates();
    return `<div class="card upd-top3" data-updates-top3>
      <div class="card-h"><h3>Mission Control · Top 3</h3><span class="tiny muted">preview</span></div>
      ${top.length
        ? `<div class="col" style="gap:8px">${top.map((n) => updateRow(n, true, true)).join('')}</div>`
        : '<div class="tiny muted" style="padding:6px 0">All caught up · no unread updates waiting for Mission Control.</div>'}
      <div class="tiny muted" style="margin-top:10px;line-height:1.5">Ranked by area priority (System → Health → Fitness → Finance → Agents) and age.</div>
    </div>
    <div class="card upd-sources">
      <div class="lbl" style="margin-bottom:8px">What creates updates</div>
      <div class="col" style="gap:7px">${UPDATE_SOURCES.map(([area, desc]) => {
        const [label, color] = AREA[area];
        return `<div class="upd-src-row"><span class="dot" style="background:${color}"></span><b>${esc(label)}</b><span class="tiny muted">${esc(desc)}</span></div>`;
      }).join('')}</div>
    </div>`;
  },
});
