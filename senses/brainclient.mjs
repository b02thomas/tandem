// senses' client for the brain's HTTP endpoints (CONTRACTS §4, §12), with the launch token.

/** `port` the brain's (TANDEM_BRAIN_PORT), `token` the launch token. Every call throws on anything but a 200. */
export function brainClient({ port, token }) {
  if (!port) throw new Error('brainClient needs the brain port');
  const get = async (path, timeoutMs = 10_000) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`brain ${path} answered ${r.status}`);
    return r.json();
  };
  const post = async (path, body, timeoutMs = 10_000) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`brain ${path} answered ${r.status}`);
    return r.json();
  };
  return {
    /** {agents, harnesses} (CONTRACTS §6). */
    workspaceSnapshot: () => get('/workspace/snapshot'),
    /** Save one learned note in the brain's canonical memory. */
    memoryNote: (text, source) => post('/memory/note', { text, source }),
    /** Tandem voice context (AGENTS.md + config/voice.md + Memory/AGENTS.md + tool schemas, CONTRACTS §12). */
    voiceContext: (page = '') => get(page ? `/voice/context?page=${encodeURIComponent(page)}` : '/voice/context'),
    /** Execute a Tandem brain tool (or tandem.delegate) from Gemini Live (CONTRACTS §12). */
    voiceTool: (name, args = {}, timeoutMs = 120_000) => post('/voice/tool', { name, args }, timeoutMs),
    /** Persist a completed voice turn into main chat (or collapsible live card when sessionId is set) + Memory/buffer.md. */
    voiceTurn: ({ user = '', assistant = '', via = 'gemini-live', sessionId = '' }) => post('/voice/turn', { user, assistant, via, ...(sessionId ? { sessionId } : {}) }),
    /** Finalize a collapsible live-session card on hang-up. */
    voiceSessionEnd: ({ sessionId, summary = '', tasks = null, via = 'gemini-live' }) => post('/voice/session/end', { sessionId, ...(summary ? { summary } : {}), ...(tasks ? { tasks } : {}), via }),
    /** Run a spoken turn through main chat on Claude/ChatGPT/Ollama (parakeet+chat, CONTRACTS §12). */
    voiceChat: ({ agent = 'main', text, via = 'voice' }, timeoutMs = 120_000) => post('/voice/chat', { agent, text, via }, timeoutMs),
    /** Publish unified voice.state event (listening | thinking | executing | speaking | idle). */
    voiceState: ({ state, ...rest }) => post('/voice/state', { state, ...rest }),
  };
}
