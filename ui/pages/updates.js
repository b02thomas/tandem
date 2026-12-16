// Updates (CONTRACTS §22): what happened, by area. An update changes nothing; its follow-up prepares one approval
// card (Prepared for you) or opens a page. Rows are `notification` entries with an `area`; the bell still lists all.
import { J } from '../core.js';
import { read, request } from '../brain.js';
import { AREAS, updateCardId } from '../updates-contract.js';

const { ic, esc } = J;
const AREA = { system: ['System', 'var(--red)', 'gear'], health: ['Health', 'var(--teal)', 'heart'], fitness: ['Fitness', 'var(--green)', 'dumbbell'], finance: ['Finance', 'var(--amber)', 'wallet'], agents: ['Agents', 'var(--indigo)', 'bot'] };
const U = { area: 'all', busy: null };

const all = () => read('notification').filter((n) => AREAS.includes(n.area)).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
// The same rule as brain `rank_updates`: unread only, by area, then newest first (the sort above is stable).
export const rankUpdates = (rows) => rows.filter((n) => AREAS.includes(n.area) && !n.read).sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area));
const cardOf = (n) => read('card').find((c) => c.id === updateCardId(n.id));

function updateRow(n, compact = false) {
  const [label, color, icon] = AREA[n.area], made = n.action?.kind === 'card' && cardOf(n);
  const follow = !n.action ? '' : made
    ? `<button class="btn xs" data-go="ready" data-card="${esc(made.id)}" data-upd-card="${esc(n.id)}">${ic('check', 11)}Card prepared</button>`
    : `<button class="btn xs ${compact ? '' : 'p'}" data-act="upd-act" data-u="${esc(n.id)}" ${U.busy === n.id ? 'disabled' : ''}>${esc(n.action.label || 'Open')}</button>`;
  return `<div class="row upd ${n.read ? 'is-read' : ''}" data-upd="${esc(n.id)}" style="gap:10px;padding:10px 12px;border-radius:10px;background:var(--surface);box-shadow:inset 3px 0 0 ${color},0 0 0 1px var(--line)">
    <span style="color:${color}">${ic(icon, 15)}</span>
    <span class="sp" style="min-width:0"><b style="font-size:13px">${esc(n.title)}</b><span class="tiny muted" style="display:block">${esc(label)} · ${esc(n.time || '')}${n.body ? ' · ' + esc(n.body) : ''}</span></span>
    ${follow}${n.read || compact ? '' : `<button class="btn xs" data-act="upd-read" data-u="${esc(n.id)}" title="Mark as read">${ic('check', 11)}Read</button>`}</div>`;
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
    if (out.go) J.go(out.go);
    else J.toast({ kind: 'ok', title: 'Card prepared', body: 'It waits under Prepared for you. Nothing runs before you approve it.' });
  } catch (e) { J.toast({ kind: 'warn', title: 'Follow-up failed', body: e.message || String(e) }); }
  U.busy = null; J.refresh();
};

J.page('updates', {
  title: 'Updates', icon: 'bell', sub: 'What happened in health, fitness, finance and your agents · information only, changes go through Prepared for you',
  badge: () => { const n = all().filter((x) => !x.read).length; return n ? { v: n, hot: false } : null; },
  actions: () => `<div class="seg sm">${[['all', 'All'], ...['fitness', 'health', 'finance', 'agents', 'system'].map((a) => [a, AREA[a][0]])].map(([k, l]) => `<button class="${U.area === k ? 'on' : ''}" data-act="upd-area" data-v="${k}">${l}</button>`).join('')}</div><button class="btn sm" data-act="upd-read-all">${ic('check', 13)}Mark all read</button>`,
  render() {
    J.setCtx({ activeView: 'updates', area: U.area, selection: null });
    const rows = all().filter((n) => U.area === 'all' || n.area === U.area);
    if (!rows.length) return `<div class="empty" data-empty="updates">${ic('bell', 26)}<b>No updates${U.area === 'all' ? '' : ' in ' + AREA[U.area][0]}</b><span class="sub small">Syncs, weekly reviews, renewals and finished agent runs appear here.</span></div>`;
    return `<div class="col" style="gap:8px" data-updates>${rows.map((n) => updateRow(n)).join('')}</div>`;
  },
});
