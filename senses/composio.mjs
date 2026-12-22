// Composio v3.1 BYOK & Multi-Account proxy (Phase 2 M14 · CONTRACTS §14).
// Every user provides their own Composio API key stored in macOS Keychain (`secrets.get('composio')`).
// Write/send slugs require a cryptographically random one-time `grant` token issued only after Approval-Card approval.
import { randomBytes } from 'node:crypto';
import slugs from './composio-slugs.json' with { type: 'json' };
import { SAFE, checkLink } from './safety.mjs';
import { HttpError } from './server.mjs';

const COMPOSIO_BASE = 'https://backend.composio.dev/api/v3.1';
const ALLOWED_TOOLKITS = new Set([
  'outlook',
  'gmail',
  'googlecalendar',
  'googledrive',
  'one_drive',
  'slack',
  'github',
  'linear',
  'notion',
  'dropbox',
  'linkedin',
  'twitter',
  'vercel',
  'whoop', // M20; no WHOOP toolkit in Composio's public index yet (16.12.2026): linking may fail upstream
  'strava', // M20
]);
const GRANT_TTL_MS = 5 * 60_000;

function slugSpec(slug) {
  if (typeof slug !== 'string' || !Object.hasOwn(slugs, slug)) return null;
  const entry = slugs[slug];
  if (typeof entry === 'string') return { version: entry, mode: 'read' };
  return entry && typeof entry.version === 'string' ? { version: entry.version, mode: entry.mode || 'read' } : null;
}

function sanitizeArgs(slug, args) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  if (slug === 'GMAIL_FETCH_EMAILS') {
    const includePayload = a.include_payload === true;
    const cap = includePayload ? 15 : 50;
    return {
      label_ids: Array.isArray(a.label_ids) ? a.label_ids : ['INBOX'],
      max_results: Number.isInteger(a.max_results) ? Math.min(cap, Math.max(1, a.max_results)) : (includePayload ? 12 : 25),
      include_payload: includePayload,
      page_token: typeof a.page_token === 'string' ? a.page_token : undefined,
      query: typeof a.query === 'string' ? a.query : undefined,
    };
  }
  return a;
}

// The connection never came up, so the provider cannot have done anything. The network codes only prove that while
// connecting: they also end a request that was already on its way.
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH']);
const connecting = (cause) => cause.syscall === 'connect' || (cause.errors?.length > 0 && cause.errors.every((one) => one?.syscall === 'connect'));
const neverSent = (cause) => NEVER_SENT.has(cause?.code) || (NOT_CONNECTED.has(cause?.code) && connecting(cause));
const LOST_ANSWER = /timed?.?out|deadline exceeded|bad gateway|gateway time|service unavailable|\b50[234]\b|econnreset|socket hang up|connection (?:was )?(?:reset|closed|aborted)/i;
const CALENDAR_SLUG = /CALENDAR|_EVENTS?$/;

export function composioRoutes(secrets, request = fetch) {
  const grants = new Map(); // token -> { slug, account, cardId, exp }

  const requireKey = async () => {
    const key = await secrets.get('composio');
    if (!key) throw new HttpError(409, 'missing_key', 'Set your Composio API key first');
    return key;
  };

  const pruneGrants = () => {
    const now = Date.now();
    for (const [tok, info] of grants) if (info.exp <= now) grants.delete(tok);
  };

  const resolveAuthConfigId = async (tk, key) => {
    const listRes = await request(`${COMPOSIO_BASE}/auth_configs?toolkit_slug=${encodeURIComponent(tk)}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'x-api-key': key },
    });
    const listData = listRes.ok ? await listRes.json().catch(() => null) : null;
    const items = Array.isArray(listData?.items) ? listData.items : Array.isArray(listData) ? listData : [];
    const existing = items.find((c) => c && c.id && String(c.status || 'ENABLED').toUpperCase() !== 'DISABLED');
    if (existing?.id) return existing.id;

    const createRes = await request(`${COMPOSIO_BASE}/auth_configs`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        toolkit: { slug: tk },
        auth_config: { type: 'use_composio_managed_auth', name: `Tandem ${tk}` },
      }),
    });
    const created = await createRes.json().catch(() => null);
    const createdId = created?.auth_config?.id || created?.id || '';
    if (!createRes.ok || !createdId) {
      const detail = created?.error?.message || created?.message || createRes.statusText || 'auth_config_failed';
      throw new HttpError(502, 'auth_config_failed', `Composio auth config for ${tk} failed: ${detail}`);
    }
    return createdId;
  };

  const listAccounts = async (key, userId) => {
    const qs = userId ? `?user_ids=${encodeURIComponent(userId)}` : '';
    const response = await request(`${COMPOSIO_BASE}/connected_accounts${qs}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'x-api-key': key },
    });
    const data = response.ok ? await response.json().catch(() => null) : null;
    if (!data) throw new HttpError(502, 'accounts_failed', 'Could not list Composio accounts');
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
    return items.map((item) => ({
      id: item.id,
      toolkit: String(item.toolkit?.slug || item.toolkit || '').toLowerCase(),
      status: String(item.status || '').toUpperCase(),
      alias: String(item.alias || ''),
    }));
  };

  const deleteAccount = async (key, id) => {
    const response = await request(`${COMPOSIO_BASE}/connected_accounts/${encodeURIComponent(id)}`, {
      method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'x-api-key': key },
    });
    if (!response.ok) throw new HttpError(502, 'disconnect_failed', 'Could not disconnect Composio account');
  };

  const startLink = async (key, payload) => {
    const response = await request(`${COMPOSIO_BASE}/connected_accounts/link`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null);
    const redirectUrl = data?.redirect_url || data?.redirectUrl || '';
    const requestId = data?.id || data?.connected_account_id || data?.request_id || '';
    const detail = data?.error?.message || data?.message || response.statusText || 'unknown error';
    return { ok: response.ok && !!redirectUrl && !!requestId, redirectUrl, requestId, detail };
  };

  // Composio keeps an alias reserved by an unfinished sign-in, and by a finished one Tandem never recorded.
  const STALE = new Set(['INITIATED', 'INITIALIZING', 'FAILED', 'EXPIRED']);
  const ALIAS_TAKEN = /alias.{0,80}(already|in use|taken|exists)/i;

  return {
    'POST /composio/link': async (_req, { body }) => {
      const { toolkit, alias = '', user_id } = body || {};
      const tk = String(toolkit || '').trim().toLowerCase();
      if (!ALLOWED_TOOLKITS.has(tk)) {
        throw new HttpError(400, 'bad_toolkit', `Unsupported toolkit ${tk || '(empty)'}`);
      }
      if (!user_id || typeof user_id !== 'string') {
        throw new HttpError(400, 'bad_user', 'user_id is required');
      }
      const key = await requireKey();
      const authConfigId = await resolveAuthConfigId(tk, key);
      const label = String(alias || '').trim();
      const payload = { auth_config_id: authConfigId, user_id, allow_multiple: true };
      if (label) payload.alias = label;
      let link = await startLink(key, payload);
      if (!link.ok && label && ALIAS_TAKEN.test(link.detail)) {
        const mine = (await listAccounts(key, user_id)).filter((a) => a.toolkit === tk);
        const active = mine.find((a) => a.status === 'ACTIVE' && a.alias.toLowerCase() === label.toLowerCase());
        if (active) {
          return { already_connected: true, status: 'ACTIVE', connected_account_id: active.id, request_id: active.id, toolkit: tk, alias: label, auth_config_id: authConfigId };
        }
        for (const stale of mine.filter((a) => STALE.has(a.status))) await deleteAccount(key, stale.id);
        link = await startLink(key, payload);
      }
      if (!link.ok) {
        throw new HttpError(502, 'link_failed', `Composio could not start account linking: ${link.detail}`);
      }
      const verdict = checkLink(link.redirectUrl);
      if (verdict.level !== SAFE) {
        throw new HttpError(403, 'unsafe_redirect', `Blocked unsafe OAuth redirect: ${verdict.reason}`);
      }
      return { redirect_url: link.redirectUrl, request_id: link.requestId, toolkit: tk, alias: label, auth_config_id: authConfigId };
    },

    'GET /composio/tools': async (_req, { query }) => {
      const tk = String(query?.get?.('toolkit') || '').trim().toLowerCase();
      if (!ALLOWED_TOOLKITS.has(tk)) {
        throw new HttpError(400, 'bad_toolkit', `Unsupported toolkit ${tk || '(empty)'}`);
      }
      const key = await requireKey();
      const response = await request(`${COMPOSIO_BASE}/tools?toolkit_slug=${encodeURIComponent(tk)}&limit=50`, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'x-api-key': key },
      });
      const data = response.ok ? await response.json().catch(() => null) : null;
      if (!data) throw new HttpError(502, 'tools_failed', `Could not list Composio tools for ${tk}`);
      const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
      return {
        toolkit: tk,
        tools: items.map((t) => ({ slug: t.slug || t.name || '', name: t.name || t.slug || '', description: t.description || '' })),
      };
    },

    'GET /composio/link/:id': async (_req, { params }) => {
      const id = String(params?.id || '').trim();
      if (!id || !/^[A-Za-z0-9_-]{3,128}$/.test(id)) {
        throw new HttpError(400, 'bad_id', 'Invalid link request id');
      }
      const key = await requireKey();
      const response = await request(`${COMPOSIO_BASE}/connected_accounts/${encodeURIComponent(id)}`, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'x-api-key': key },
      });
      const data = response.ok ? await response.json().catch(() => null) : null;
      if (!data) throw new HttpError(502, 'link_status_failed', 'Could not read Composio link status');
      const rawStatus = String(data.status || 'INITIATED').toUpperCase();
      const status = ['ACTIVE', 'FAILED', 'INITIATED'].includes(rawStatus) ? rawStatus : 'INITIATED';
      return { status, connected_account_id: data.id || data.connected_account_id || id };
    },

    'GET /composio/accounts': async (_req, { query }) => {
      const userId = String(query?.get?.('user_id') || '').trim();
      const key = await requireKey();
      return { accounts: await listAccounts(key, userId) };
    },

    'DELETE /composio/accounts/:id': async (_req, { params }) => {
      const id = String(params?.id || '').trim();
      if (!id.startsWith('ca_') || !/^[A-Za-z0-9_-]{4,128}$/.test(id)) {
        throw new HttpError(400, 'bad_account', 'Invalid connected account id');
      }
      await deleteAccount(await requireKey(), id);
      return { disconnected: true, id };
    },

    'POST /composio/grant': async (_req, { body }) => {
      pruneGrants();
      const { slug, account, card_id } = body || {};
      const spec = slugSpec(slug);
      if (!spec || spec.mode !== 'write') {
        throw new HttpError(403, 'not_allowed', 'Grants are only issued for allowed write slugs');
      }
      if (typeof account !== 'string' || !account.startsWith('ca_') || !card_id) {
        throw new HttpError(400, 'bad_grant_request', 'Grant requires a connected account id and card_id');
      }
      const token = randomBytes(24).toString('hex');
      grants.set(token, { slug, account, cardId: String(card_id), exp: Date.now() + GRANT_TTL_MS });
      return { grant: token, expires_in_ms: GRANT_TTL_MS };
    },

    'POST /composio/execute': async (_req, { body }) => {
      pruneGrants();
      const { slug, account, user_id, arguments: args, grant } = body || {};
      const spec = slugSpec(slug);
      if (!spec) {
        throw new HttpError(403, 'not_allowed', 'This Composio action is not on the allowlist');
      }
      if (typeof account !== 'string' || !account.startsWith('ca_') || !user_id) {
        throw new HttpError(400, 'bad_account', 'Select a connected account');
      }
      if (spec.mode === 'write') {
        const entry = typeof grant === 'string' ? grants.get(grant) : null;
        if (!entry || entry.slug !== slug || entry.account !== account || entry.exp <= Date.now()) {
          throw new HttpError(403, 'grant_required', 'Write actions require a valid one-time approval grant');
        }
        // Single-use grant token: consume immediately before executing upstream.
        grants.delete(grant);
      }
      const key = await requireKey();
      const write = spec.mode === 'write';
      const unknown = () => new HttpError(504, 'outcome_unknown', 'No clear answer arrived. The action may have been carried out.');
      const response = await request(`${COMPOSIO_BASE}/tools/execute/${slug}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({
          connected_account_id: account,
          user_id,
          version: spec.version,
          arguments: sanitizeArgs(slug, args),
        }),
      }).catch((error) => {
        if (neverSent(error?.cause)) throw new HttpError(503, 'provider_unreachable', 'The provider could not be reached. Nothing was sent.');
        throw write ? unknown() : error;
      });
      const result = await response.json().catch(() => null);
      if (write && (!result || response.status >= 500)) throw unknown();
      if (!response.ok || !result || !result.successful || (slug === 'GMAIL_FETCH_EMAILS' && !Array.isArray(result.data?.messages))) {
        const detail = result?.error?.message || result?.error || result?.message || (!response.ok ? `HTTP ${response.status} ${response.statusText || ''}`.trim() : 'Unexpected connector response');
        const msg = String(detail).slice(0, 240);
        console.error(`[composio] ${slug} failed:`, msg);
        const safeMsg = msg.replace(/(?:sk|ck|pk|Bearer)[_-]?[A-Za-z0-9_-]{12,}/gi, '[redacted]');
        if (write && response.status !== 429 && LOST_ANSWER.test(safeMsg)) throw unknown();
        if (response.status === 429 || /\b429\b|rate.?limit/i.test(safeMsg)) {
          throw new HttpError(429, 'rate_limited', 'Provider rate limit reached. Please wait a moment and retry.');
        }
        const missing = /erroritemnotfound|requested entity was not found/i.test(safeMsg);
        if (CALENDAR_SLUG.test(slug) && missing) {
          if (slug.includes('CREATE')) throw new HttpError(502, 'mail_fetch_failed', 'Composio could not execute this connector action');
          throw new HttpError(404, 'event_not_found', 'This event no longer exists in the calendar.');
        }
        if (/already in trash|already trashed|erroritemnotfound|requested entity was not found/i.test(safeMsg)) {
          throw new HttpError(409, 'already_trashed', 'Message is already in trash.');
        }
        if (/conversationid isn't supported/i.test(safeMsg)) {
          throw new HttpError(400, 'conversation_id_not_supported', 'ConversationId is not supported; resolve messageId first.');
        }
        throw new HttpError(502, 'mail_fetch_failed', 'Composio could not execute this connector action');
      }
      return result.data;
    },
  };
}
