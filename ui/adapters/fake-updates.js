// The fake `updates.*` (CONTRACTS §22) on the fake store, mirroring brain/src/tandem_brain/updates.py: updates are
// `notification` rows with an area; act prepares one card per update (id `upd-<update id>`) or names a page.
import { AREAS, updateCardId } from '../updates-contract.js';

export function updatesHandlers({ table, insert, changed, fail }) {
  const rows = () => table('notification').filter((n) => AREAS.includes(n.area));
  const row = (id) => rows().find((n) => n.id === id) || fail('not_found', `No update ${id}`);
  const area = (a) => { if (a && a !== 'all' && !AREAS.includes(a)) fail('bad_args', `area must be one of ${AREAS.join(', ')}`); return a && a !== 'all' ? a : null; };
  const markRead = (n) => { if (!n.read) { n.read = true; changed('notification', n.id, 'you'); } };
  const list = ({ area: a, unread_only } = {}) => { const ar = area(a); return rows().filter((n) => (!ar || n.area === ar) && (!unread_only || !n.read)); };
  return {
    'updates.list': (args) => list(args),
    'updates.read': ({ id }) => { markRead(row(id)); return { id, read: true }; },
    'updates.read_all': ({ area: a } = {}) => { const open = list({ area: a, unread_only: true }); open.forEach(markRead); return { read: open.length }; },
    'updates.act': ({ id }) => {
      const n = row(id), action = n.action;
      if (!action) fail('bad_args', 'This update has no follow-up');
      if (action.kind === 'go') return action.agent ? { go: action.go || n.go || 'updates', agent: action.agent } : { go: action.go || n.go || 'updates' };
      const card = updateCardId(n.id);
      if (table('card').some((c) => c.id === card)) return { card, created: false };
      insert('card', { ...(action.payload || {}), id: card, kind: action.card_kind || 'action', app: 'tandem', status: 'open', agent: action.payload?.agent || 'main', goal: 'From an update', cta: action.payload?.cta || 'Review', why: action.payload?.why || '' }, 'agent');
      return { card, created: true };
    },
  };
}
