// The real Bridge adapter (CONTRACTS §2): the brain's WebSocket at ws://127.0.0.1:<port>/bridge, the port and launch
// token from the shell's bridge_info(). The first frame is {token}; then {id, cmd, args} are answered with
// {id, ok, result | error}, and {event, data} frames are pushed. After a drop it reconnects with backoff and emits a
// local `reconnect` event (data: the new hello) so the UI can re-read what it shows; commands in flight are rejected
// with {code: 'disconnected'} and never re-sent.
const tauriInfo = () => globalThis.__TAURI__.core.invoke('bridge_info');

export function wsAdapter({ info = tauriInfo, url = null, authMode = 'token', WebSocket = globalThis.WebSocket, backoff = [500, 1000, 2000, 5000, 10000] } = {}) {
  const listeners = new Map(), pending = new Map();
  let sock = null, nextId = 1, tries = 0, stopped = false, timer = null, opened = 0, hello = null, ready;
  const commands = new Set();
  const readyP = new Promise((ok) => { ready = ok; });

  const emit = (event, data) => { for (const fn of listeners.get(event) || []) { try { fn(data); } catch (e) { console.error(`bridge: a ${event} listener failed`, e); } } };
  const send = (cmd, args) => new Promise((ok, fail) => {
    if (!sock || sock.readyState !== 1 || !hello && cmd !== 'hello') return fail({ code: 'disconnected', message: 'The brain is not connected' });
    const id = nextId++;
    pending.set(id, { ok, fail });
    sock.send(JSON.stringify({ id, cmd, args }));
  });

  function onFrame(raw) {
    let f;
    try { f = JSON.parse(raw); } catch { return console.error('bridge: a frame that is not JSON'); }
    if (f && typeof f.event === 'string') return emit(f.event, f.data);
    const p = pending.get(f?.id);
    if (!p) return;
    pending.delete(f.id);
    if (f.ok) p.ok(f.result); else p.fail(f.error || { code: 'internal', message: 'The brain answered without an error' });
  }

  function dropped() {
    sock = null; hello = null;
    for (const p of pending.values()) p.fail({ code: 'disconnected', message: 'The connection to the brain dropped' });
    pending.clear();
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(connect, backoff[Math.min(tries++, backoff.length - 1)]);
  }

  async function connect() {
    if (stopped) return;
    let targetUrl = url;
    let token = null;
    if (!targetUrl) {
      let port;
      try { ({ port, token } = await info()); } catch (e) { console.error('bridge: no bridge_info', e); return dropped(); }
      targetUrl = `ws://127.0.0.1:${port}/bridge`;
    }
    const s = new WebSocket(targetUrl);
    sock = s;
    s.onopen = async () => {
      if (authMode !== 'cookie' && token) s.send(JSON.stringify({ token }));
      try {
        const h = await send('hello', {});
        hello = h; tries = 0;
        commands.clear(); for (const c of h.commands || []) commands.add(c);
        if (opened++) emit('reconnect', h); else ready(h);
      } catch { /* dropped() already handles the close that caused this */ }
    };
    s.onmessage = (m) => onFrame(m.data);
    s.onclose = () => { if (sock === s) dropped(); };
    s.onerror = () => {}; // a close follows every error
  }

  connect();
  return {
    commands,
    ready: readyP,
    request: (cmd, args = {}) => send(cmd, args),
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    close() { stopped = true; clearTimeout(timer); sock?.close(); },
  };
}
