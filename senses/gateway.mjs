// POST /v1/chat/completions (CONTRACTS §3): an OpenAI chat request runs on the same provider call sidekick.mjs uses
// (gg-ai `stream`), and the answer goes back as OpenAI JSON or as SSE chunks, tool calls included. What it needs from
// sidekick is passed in (the models that can run now, their credentials, `stream` itself), so the tests drive gg-ai's
// fake provider through the real HTTP server.
import { randomUUID } from 'node:crypto';
import { redactText } from '@kenkaiiii/gg-ai';
import { HttpError } from './server.mjs';

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', pause_turn: 'stop', tool_use: 'tool_calls', max_tokens: 'length', refusal: 'content_filter' };
const bad = (message) => new HttpError(400, 'bad_request', message);

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).filter((p) => p.type === 'text').map((p) => p.text).join(''));

function userContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) throw bad('A user message needs content');
  return content.map((p) => {
    if (p.type === 'text') return { type: 'text', text: p.text };
    if (p.type === 'image_url') {
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(p.image_url?.url ?? '');
      if (!m) throw bad('Images must be sent as data: URLs');
      return { type: 'image', mediaType: m[1], data: m[2] };
    }
    throw bad(`Unknown content part "${p.type}"`);
  });
}

function toolCallOf(c) {
  let args;
  try { args = c.function?.arguments ? JSON.parse(c.function.arguments) : {}; } catch { throw bad(`The arguments of tool call ${c.id} are not JSON`); }
  return { type: 'tool_call', id: c.id, name: c.function?.name, args };
}

/** The OpenAI request as gg-ai stream options (without provider, model and credentials). Throws bad_request. */
export function toGgRequest(body) {
  if (!body || typeof body.model !== 'string' || !body.model) throw bad('model is required');
  if (!Array.isArray(body.messages) || !body.messages.length) throw bad('messages is required');
  const messages = [];
  for (const m of body.messages) {
    if (m.role === 'system' || m.role === 'developer') messages.push({ role: 'system', content: textOf(m.content) });
    else if (m.role === 'user') messages.push({ role: 'user', content: userContent(m.content) });
    else if (m.role === 'assistant') {
      const text = textOf(m.content);
      const calls = (m.tool_calls ?? []).map(toolCallOf);
      messages.push({ role: 'assistant', content: calls.length ? [...(text ? [{ type: 'text', text }] : []), ...calls] : text });
    } else if (m.role === 'tool') {
      const result = { type: 'tool_result', toolCallId: m.tool_call_id, content: textOf(m.content) };
      const last = messages.at(-1);
      // Several results for one assistant turn travel as one tool message.
      if (last?.role === 'tool') last.content.push(result); else messages.push({ role: 'tool', content: [result] });
    } else throw bad(`Unknown message role "${m.role}"`);
  }
  const out = { messages };
  if (body.tools?.length) {
    out.tools = body.tools.map((t) => ({ name: t.function?.name, description: t.function?.description ?? '', rawInputSchema: t.function?.parameters ?? { type: 'object', properties: {} } }));
  }
  const tc = body.tool_choice;
  if (tc) out.toolChoice = typeof tc === 'string' ? tc : { name: tc.function?.name };
  const max = body.max_completion_tokens ?? body.max_tokens;
  if (max != null) out.maxTokens = max;
  if (body.temperature != null) out.temperature = body.temperature;
  if (body.top_p != null) out.topP = body.top_p;
  if (body.stop != null) out.stop = [].concat(body.stop);
  return out;
}

const usageOf = (u = {}) => ({ prompt_tokens: u.inputTokens ?? 0, completion_tokens: u.outputTokens ?? 0, total_tokens: (u.inputTokens ?? 0) + (u.outputTokens ?? 0) });

/** gg-ai events as OpenAI chunk objects. The first chunk carries the role; a tool call's first chunk its id and name. */
export async function* toChunks(result, { id, model, created, includeUsage }) {
  let roleSent = false;
  const chunk = (delta, finish = null) => {
    if (!roleSent) { roleSent = true; delta = { role: 'assistant', ...delta }; }
    return { id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] };
  };
  const calls = new Map();
  let stop = null;
  for await (const e of result) {
    if (e.type === 'text_delta' && e.text) yield chunk({ content: e.text });
    else if (e.type === 'toolcall_delta' || e.type === 'toolcall_done') {
      const first = !calls.has(e.id);
      if (first) calls.set(e.id, calls.size);
      const index = calls.get(e.id);
      // A provider that sends no deltas for a call still gets its arguments out, once, from toolcall_done.
      const args = e.type === 'toolcall_delta' ? e.argsJson : first ? JSON.stringify(e.args ?? {}) : '';
      if (first) yield chunk({ tool_calls: [{ index, id: e.id, type: 'function', function: { name: e.name, arguments: args } }] });
      else if (args) yield chunk({ tool_calls: [{ index, function: { arguments: args } }] });
    } else if (e.type === 'done') stop = e.stopReason;
    else if (e.type === 'error') throw e.error;
  }
  const response = await result.response;
  yield chunk({}, FINISH[stop ?? response.stopReason] ?? 'stop');
  if (includeUsage) yield { id, object: 'chat.completion.chunk', created, model, choices: [], usage: usageOf(response.usage) };
}

function completionOf(response, { id, model, created }) {
  const parts = typeof response.message.content === 'string' ? [{ type: 'text', text: response.message.content }] : response.message.content;
  const calls = parts.filter((p) => p.type === 'tool_call').map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } }));
  const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('');
  const message = { role: 'assistant', content: text || (calls.length ? null : ''), ...(calls.length ? { tool_calls: calls } : {}) };
  return { id, object: 'chat.completion', created, model, choices: [{ index: 0, message, finish_reason: FINISH[response.stopReason] ?? 'stop' }], usage: usageOf(response.usage) };
}

/**
 * The route handler. `models()` lists what can run now (GET /v1/models' data): a model not in it is refused, a
 * harness-only one gets 400 use_harness. `credentials(provider, model)` resolves its key, `stream` is gg-ai's.
 */
export function chatRoute({ models, credentials, stream, log = () => {} }) {
  return async (req, { body, res }) => {
    const request = toGgRequest(body);
    const entry = (await models()).find((m) => m.id === body.model);
    if (!entry) throw new HttpError(404, 'model_not_found', `${body.model} can't run now: it isn't signed in, or it doesn't exist`);
    if (entry.harnessOnly) throw new HttpError(400, 'use_harness', `${body.model} runs only in the ${entry.harnessOnly} harness`, { harness: entry.harnessOnly });
    const model = body.model.slice(body.model.indexOf(':') + 1);
    const provider = entry.provider;
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableFinished) controller.abort(); });
    const meta = { id: `chatcmpl-${randomUUID()}`, model: body.model, created: Math.floor(Date.now() / 1000), includeUsage: !!body.stream_options?.include_usage };
    const failed = (e, secrets) => {
      const message = redactText(e?.message ?? String(e), { secrets });
      // The provider's own 4xx keeps its status (the OpenAI clients don't retry those); anything else is a 502.
      const status = e?.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 502;
      log('gateway_error', { model: body.model, status, error: message });
      return new HttpError(status, 'provider_error', message);
    };
    let secrets = [];
    let result;
    try {
      const c = await credentials(provider, model);
      secrets = [c.accessToken].filter(Boolean);
      result = stream({
        ...request, provider, model, apiKey: c.accessToken, signal: controller.signal,
        ...(c.accountId !== undefined ? { accountId: c.accountId } : {}), ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}),
      });
      if (!body.stream) return completionOf(await result, meta);
    } catch (e) {
      throw e instanceof HttpError ? e : failed(e, secrets);
    }
    // Streaming: the first chunk is awaited before the headers go out, so a provider that fails at once (a bad key,
    // a closed server) gets a plain JSON error instead of a stream that breaks off.
    const chunks = toChunks(result, meta);
    let next;
    try { next = await chunks.next(); } catch (e) { throw failed(e, secrets); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    try {
      while (!next.done) {
        res.write(`data: ${JSON.stringify(next.value)}\n\n`);
        next = await chunks.next();
      }
      res.write('data: [DONE]\n\n');
    } catch (e) {
      // Mid-stream: the OpenAI clients raise on a data line carrying "error".
      if (!controller.signal.aborted) res.write(`data: ${JSON.stringify({ error: { code: 'provider_error', message: failed(e, secrets).message } })}\n\n`);
    }
    res.end();
    return undefined;
  };
}
