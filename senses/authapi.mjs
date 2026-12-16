// Sign-ins and keys for the brain (CONTRACTS §3): /auth/*, /keys/* and /events. The work stays sidekick's
// (oauthLogin, apiKeyLogin, signOut, the Keychain store); it is passed in, so these routes stay thin and are tested
// with fakes. Key values are never logged or echoed: a saved key answers with its last four characters only.
import { redactText } from '@kenkaiiii/gg-ai';
import { HttpError } from './server.mjs';

// Keys that are not an AI provider's and go to the Keychain (secrets.mjs). A data list: an id that is neither a
// provider's key nor on it is refused, never stored somewhere by guess.
export const SECRET_KEY_IDS = ['composio', 'garmin_tokens'];
// Of those, the ones the brain reads back (POST /keys/get, never relayed to the UI): Garmin's session tokens, which
// the brain needs for each sync (M20). Every other key stays write-only from outside.
export const BRAIN_READABLE_KEY_IDS = ['garmin_tokens'];
// Keychain names take no underscore (secrets.mjs), key ids may.
const secretName = (id) => id.replaceAll('_', '-');

const need = (body, field) => {
  const v = body?.[field];
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, 'bad_request', `${field} is required`);
  return v.trim();
};

/**
 * `state()` the sign-in state objects; `oauthProviders()` who signs in in a browser; `login(provider)` starts one and
 * returns its id; `cancel(id)`; `code(text)` hands a pasted code to the sign-in waiting for one (false if none is);
 * `logout(provider)` false for an unknown one; `providerKey` {owns, set, delete} for providers' keys (`set` false when
 * it refused the key); `secrets` the Keychain store; `events` an emitter of `auth` events.
 */
export function authRoutes({ state, oauthProviders, login, cancel, code, logout, providerKey, secrets, events }) {
  const unknownKey = (id) => new HttpError(400, 'unknown_key_id', `There is no key called ${id}`);
  return {
    'GET /auth/state': () => state(),
    'POST /auth/login': (_req, { body }) => {
      const provider = need(body, 'provider');
      if (!oauthProviders().includes(provider)) throw new HttpError(404, 'unknown_provider', `${provider} has no sign-in; it takes a key`);
      return { id: login(provider) };
    },
    'POST /auth/cancel': (_req, { body }) => { cancel(body?.id ?? null); return { ok: true }; },
    'POST /auth/code': (_req, { body }) => {
      if (!code(need(body, 'code'))) throw new HttpError(409, 'no_code_wanted', 'No sign-in is waiting for a code');
      return { ok: true };
    },
    'POST /auth/logout': async (_req, { body }) => {
      const provider = need(body, 'provider');
      if (!(await logout(provider))) throw new HttpError(404, 'unknown_provider', `No provider ${provider}`);
      return { ok: true };
    },
    'POST /keys/set': async (_req, { body }) => {
      const id = need(body, 'id'), value = need(body, 'value');
      try {
        if (providerKey.owns(id)) {
          if (!(await providerKey.set(id, value))) throw new HttpError(400, 'key_refused', `${id} doesn't take a key this way`);
        } else if (SECRET_KEY_IDS.includes(id)) await secrets.set(secretName(id), value);
        else throw unknownKey(id);
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, 'key_failed', `Saving the ${id} key failed: ${redactText(e?.message ?? String(e), { secrets: [value] })}`);
      }
      return { id, last4: value.slice(-4) };
    },
    'POST /keys/delete': async (_req, { body }) => {
      const id = need(body, 'id');
      if (providerKey.owns(id)) await providerKey.delete(id);
      else if (SECRET_KEY_IDS.includes(id)) await secrets.delete(secretName(id));
      else throw unknownKey(id);
      return { ok: true };
    },
    'POST /keys/get': async (_req, { body }) => {
      const id = need(body, 'id');
      if (!BRAIN_READABLE_KEY_IDS.includes(id)) throw new HttpError(403, 'not_readable', `${id} can't be read back`);
      const value = await secrets.get(secretName(id));
      return { id, value: typeof value === 'string' && value ? value : null };
    },
    'GET /keys/list': async () => {
      const rows = [...(await providerKey.list())];
      const comp = await secrets.get?.('composio').catch?.(() => null);
      if (typeof comp === 'string' && comp.trim()) {
        rows.push({ id: 'composio', name: 'Composio (BYOK)', logo: null, last4: comp.trim().slice(-4) });
      }
      return rows;
    },
    // Server-sent events: each `auth` event as `event: auth`, until the brain closes the stream.
    'GET /events': (req, { res }) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      const onAuth = (data) => res.write(`event: auth\ndata: ${JSON.stringify(data)}\n\n`);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      events.on('auth', onAuth);
      req.on('close', () => { clearInterval(ping); events.off('auth', onAuth); });
      return undefined;
    },
  };
}
