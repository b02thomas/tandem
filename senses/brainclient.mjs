// senses' client for the brain's HTTP endpoints (CONTRACTS §4), with the launch token. Unused until M5, when Node
// code that still needs agent definitions reads them from the Workspace snapshot.

/** `port` the brain's (TANDEM_BRAIN_PORT), `token` the launch token. Every call throws on anything but a 200. */
export function brainClient({ port, token }) {
  if (!port) throw new Error('brainClient needs the brain port');
  const get = async (path) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`brain ${path} answered ${r.status}`);
    return r.json();
  };
  const post = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`brain ${path} answered ${r.status}`);
    return r.json();
  };
  return {
    /** {agents, harnesses} (CONTRACTS §6). */
    workspaceSnapshot: () => get('/workspace/snapshot'),
    /** Save one learned note in the brain's canonical memory. */
    memoryNote: (text, source) => post('/memory/note', { text, source }),
  };
}
