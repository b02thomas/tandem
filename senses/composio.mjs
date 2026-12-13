import versions from './composio-slugs.json' with { type: 'json' };
import { HttpError } from './server.mjs';

// Only inbox metadata is enabled. Never forward arbitrary tool arguments or a substitute credential.
export function composioRoutes(secrets, request = fetch) {
  return {
    'POST /composio/execute': async (_req, { body }) => {
      const { slug, account, user_id, arguments: args } = body || {};
      if (typeof slug !== 'string' || !Object.hasOwn(versions, slug)) {
        throw new HttpError(403, 'not_allowed', 'Only Gmail inbox reads are available');
      }
      if (typeof account !== 'string' || !account.startsWith('ca_') || !user_id) {
        throw new HttpError(400, 'bad_account', 'Select a connected Gmail account');
      }
      const key = await secrets.get('composio');
      if (!key) throw new HttpError(409, 'missing_key', 'Set the Composio project key first');
      const response = await request('https://backend.composio.dev/api/v3.1/tools/execute/' + slug, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({
          connected_account_id: account, user_id, version: versions[slug],
          arguments: { label_ids: ['INBOX'], max_results: 50, include_payload: false, page_token: args?.page_token },
        }),
      });
      const result = response.ok && await response.json();
      if (!result.successful || !Array.isArray(result.data?.messages)) {
        throw new HttpError(502, 'mail_fetch_failed', 'Composio could not read this inbox');
      }
      return result.data;
    },
  };
}
