// The fake `wearables.*` commands (CONTRACTS §19), on the fake store's `wearable_source` rows. Garmin always asks for
// a second-factor code here, so the UI's MFA step is exercised; any six digits pass. No real account is ever touched.
const KINDS = { whoop: 'WHOOP', strava: 'Strava', garmin_direct: 'Garmin Connect' };
const MIN_INTERVAL = { garmin_direct: 30 };

export function wearablesHandlers({ table, insert, changed, fail, uid }) {
  const rows = () => table('wearable_source');
  const source = (id) => rows().find((s) => s.id === id) || fail('not_found', `No wearable source ${id}`);
  const update = (s, data) => { Object.assign(s, data); changed('wearable_source', s.id, 'agent'); return { ...s }; };
  return {
    'wearables.list': () => rows(),
    'wearables.connect': ({ kind, alias = '' }) => {
      if (kind !== 'whoop' && kind !== 'strava') fail('bad_args', 'kind is whoop or strava');
      const account = `ca_${uid()}`;
      insert('wearable_source', { id: `${kind}:${account}`, kind, label: KINDS[kind] + (alias ? ` · ${alias}` : ''), interval_min: 60, on: true }, 'agent');
      return { redirect_url: `https://backend.composio.dev/oauth/${kind}`, request_id: account };
    },
    'wearables.garmin.login': ({ email = '', password = '', mfa }) => {
      if (!email.trim()) fail('bad_args', 'Enter the e-mail address of your Garmin account');
      if (!mfa) {
        if (!password) fail('bad_args', 'Enter your Garmin password');
        return { ok: false, needs_mfa: true };
      }
      if (!/^\d{6}$/.test(mfa)) fail('garmin_login_failed', 'Garmin sign-in failed (wrong code)');
      if (!rows().some((s) => s.id === 'garmin')) insert('wearable_source', { id: 'garmin', kind: 'garmin_direct', label: KINDS.garmin_direct, interval_min: 60, on: true }, 'agent');
      return { ok: true };
    },
    'wearables.sync': ({ id } = {}) => {
      const list = id ? [source(id)] : rows().filter((s) => s.on !== false);
      for (const s of list) update(s, { last_sync: new Date().toISOString(), error: undefined });
      return { synced: list.length, errors: [], skipped: [] };
    },
    'wearables.set': ({ id, interval_min, on }) => {
      const s = source(id), floor = MIN_INTERVAL[s.kind] || 15;
      if (interval_min != null && (!Number.isInteger(interval_min) || interval_min < floor)) fail('bad_args', `${s.label} syncs at most every ${floor} minutes`);
      return update(s, { ...(interval_min != null ? { interval_min } : {}), ...(on != null ? { on } : {}) });
    },
    'wearables.disconnect': ({ id }) => {
      const list = rows(), i = list.findIndex((s) => s.id === id);
      if (i < 0) fail('not_found', `No wearable source ${id}`);
      list.splice(i, 1);
      changed('wearable_source', id, 'you');
      return { id, disconnected: true };
    },
  };
}
