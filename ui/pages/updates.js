// Updates (CONTRACTS §22): what happened, by area. An update changes nothing; its follow-up prepares one approval
// card (Prepared for you) or opens a page. Rows are `notification` entries with an `area`; the bell still lists all.
import { J } from '../core.js';
import { read, request } from '../brain.js';
import { AREAS, updateCardId } from '../updates-contract.js';

const { ic, esc } = J;
// Stage Mode palette & icons (design/stage-mode.html §11)
const AREA = {
  fitness: ['Fitness', '#6366F1', 'dumbbell'],
  health: ['Health', '#EC4899', 'heart'],
  finance: ['Finance', '#10B981', 'wallet'],
  agents: ['Agents', '#0EA5E9', 'bot'],
  system: ['System', '#F59E0B', 'refresh'],
};
const AREA_ORDER = ['fitness', 'health', 'finance', 'agents', 'system'];
const UPDATE_SOURCES = [
  ['system', 'Sync failed / login expired'],
  ['health', 'Morning recovery · Watch sync'],
  ['fitness', 'Sunday week review · Goal reached'],
  ['finance', '7-day renewals · Month in numbers'],
  ['agents', 'Finished or failed role-agent runs'],
];
const U = { area: 'all', busy: null };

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
        <span class="upd-meta">${esc(label)}${n.time ? ' · ' + esc(n.time) : ''}</span>
        <b>${esc(n.title)}</b>
        ${body ? `<div class="upd-body">${esc(body)}</div>` : ''}
      </div>
      ${preview ? '' : follow}</div>`;
  }
  const actions = `${follow}${n.read ? '' : `<button class="btn sm" data-act="upd-read" data-u="${esc(n.id)}" title="Mark as read">Mark read</button>`}`;
  return `<div class="upd-card upd ${n.read ? 'is-read' : ''}" ${attr} style="--upd-c:${color}">
    <div class="upd-ic">${ic(icon, 16)}</div>
    <div class="upd-main">
      <div class="upd-top"><b>${esc(n.title)}</b><span class="upd-meta">${esc(label)}${n.time ? ' · ' + esc(n.time) : ''}</span></div>
      ${body ? `<div class="upd-body">${esc(body)}</div>` : ''}
      ${actions ? `<div class="upd-acts">${actions}</div>` : ''}
    </div></div>`;
}
J.updateRow = updateRow;
J.topUpdates = () => rankUpdates(all()).slice(0, 3);

J.act['upd-area'] = (el) => { U.area = el.dataset.v; J.refresh(); };
J.act['upd-read'] = (el) => request('updates.read', { id: el.dataset.u }).catch((e) => J.toast({ kind: 'warn', title: 'Not marked', body: e.message || String(e) }));
J.act['upd-read-all'] = () => request('updates.read_all', { area: U.area === 'all' ? null : U.area }).catch((e) => J.toast({ kind: 'warn', title: 'Not marked', body: e.message || String(e) }));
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
    return `<button class="btn sm" data-act="upd-read-all" ${unread ? '' : 'disabled'}>${ic('check', 13)}Mark all read</button>`;
  },
  render() {
    J.setCtx({ activeView: 'updates', area: U.area, selection: null });
    const tabs = `<div class="seg">${[['all', 'All'], ...AREA_ORDER.map((a) => [a, AREA[a][0]])].map(([k, l]) => `<button class="${U.area === k ? 'on' : ''}" data-act="upd-area" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="upd-note">${ic('shield', 12)}<span>Updates never change anything. A follow-up always becomes an approval card.</span></div>`;
    const rows = all().filter((n) => U.area === 'all' || n.area === U.area);
    if (!rows.length) return `${tabs}<div class="empty ufeed" data-empty="updates">${ic('bell', 26)}<b>No updates${U.area === 'all' ? '' : ' in ' + AREA[U.area][0]}</b><span class="sub small">Syncs, weekly reviews, renewals and finished agent runs appear here.</span></div>`;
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
