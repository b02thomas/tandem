// The fake's models, sign-ins, harnesses and API keys: what the brain forwards to senses as models.*, auth.*,
// keys.* and harness.* (CONTRACTS §2, §3; the real ones come with M6). In the app, senses opens the system browser
// for a sign-in; here a simulated browser window stands in for it. A key value is only used for its last 4
// characters and then dropped, as senses does.
const ACCOUNT = 'alex@example.com';

const MODELS = {
  subs: [
    { k: 'claude', n: 'Claude', logo: 'claude', plan: 'Claude Max', who: ACCOUNT, on: true, host: 'claude.ai', cli: 'claude', paste: true, note: 'Main chat model and the claude-code harness' },
    { k: 'chatgpt', n: 'ChatGPT · Codex', logo: 'openai', plan: 'ChatGPT Plus', who: null, on: false, host: 'auth.openai.com', cli: 'codex', note: 'Chat model; the codex harness for background agents' },
  ],
  clis: [
    { k: 'claude', n: 'Claude Code', logo: 'claude-code', ver: '2.1.340', path: '/opt/homebrew/bin/claude', inst: 'npm install -g @anthropic-ai/claude-code', login: 'Uses your Claude sign-in' },
    { k: 'codex', n: 'Codex CLI', logo: 'codex', ver: null, inst: 'npm install -g @openai/codex', login: 'Uses your ChatGPT sign-in', next: '0.98.0' },
    { k: 'gemini', n: 'Gemini CLI', logo: 'gemini', ver: null, inst: 'npm install -g @google/gemini-cli', login: 'Uses its own Google sign-in (run gemini once in Terminal)', next: '0.31.2' },
  ],
  // API key slots; Gemini first (chat and Live voice). last4 is all that is kept of a saved key.
  keys: [
    { id: 'gemini', name: 'Gemini · chat and Live voice', logo: 'gemini', last4: '3f9a' },
    { id: 'composio', name: 'Composio · Connected Apps (BYOK)', logo: null, last4: null },
    { id: 'grok', name: 'xAI · Grok', logo: 'grok', last4: '8c1d' },
    { id: 'openrouter', name: 'OpenRouter', logo: 'openrouter', last4: null },
    { id: 'deepseek', name: 'DeepSeek', logo: 'deepseek', last4: null },
    { id: 'hf', name: 'Hugging Face', logo: 'hugging-face', last4: null },
    { id: 'mistral', name: 'Mistral', logo: 'mistral', last4: null },
    { id: 'kimi', name: 'Kimi · Moonshot', logo: null, last4: null },
    { id: 'glm', name: 'GLM · Zhipu', logo: null, last4: null },
    { id: 'minimax', name: 'MiniMax', logo: null, last4: null },
    { id: 'mimo', name: 'Xiaomi MiMo', logo: null, last4: null },
    { id: 'opencode', name: 'OpenCode', logo: null, last4: null },
  ],
  local: [
    { k: 'ollama', n: 'Ollama', logo: 'ollama', state: 'running', models: ['qwen3:8b', 'llama3.3:70b', 'nomic-embed'] },
    { k: 'lmstudio', n: 'LM Studio', logo: null, state: 'off', models: [] },
  ],
  roles: {
    chat: 'claude:opus-4.7',
    voice: 'gemini-live',
    heartbeat: 'ollama:qwen3:8b',
    dreaming: 'gemini:flash',
    fast: 'gemini:flash',
    background: 'codex',
    cheap: 'gemini:flash',
    local: 'ollama:qwen3:8b',
  },
  // The models each sign-in or key makes usable (senses' GET /v1/models answers this in the app).
  serves: {
    claude: ['claude:opus-5.6', 'claude:sonnet-5.6', 'claude:fable-5.2', 'claude:opus-5.5', 'claude:sonnet-5.5', 'claude:haiku-5.5', 'claude:opus-4.7', 'claude:sonnet-4.6'],
    chatgpt: ['codex', 'openai:gpt-6.3-astra', 'openai:gpt-6.2-astra', 'openai:gpt-6.2-sol', 'openai:gpt-6-luna', 'chatgpt:gpt-5'],
    gemini: ['gemini:gemini-4-hydrogen', 'gemini:gemini-3.8-flash', 'gemini:pro', 'gemini:flash'],
  },
};

export function modelsHandlers({ emit, fail }) {
  const st = structuredClone(MODELS);
  const keyRows = st.keys;
  let pending = null, timer = null, browser = null;
  const find = (list, k, what) => list.find((x) => x.k === k || x.id === k) || fail('not_found', `No ${what} ${k}`);
  const signedIn = (s, how) => { s.on = true; s.who = ACCOUNT; pending = null; emit('auth', { provider: s.k, phase: 'done', text: how }); };
  const stop = () => { clearTimeout(timer); browser?.close(); browser = null; };
  return {
    'settings.assistant': ({ action, name }) => {
      if (action === 'wake') st.wake = name;
      else st.replies = action === 'tts' ? 'voice' : 'text';
      return { wake: st.wake || 'off', replies: st.replies || 'text' };
    },
    'harness.claude_profile': ({ system }) => {
      const row = st.clis.find(c => c.logo === 'claude-code');
      if (row) row.systemProfile = system;
      return { ok: true };
    },
    'auth.state': () => ({ subs: st.subs }),
    'auth.login': ({ provider }) => {
      const s = find(st.subs, provider, 'provider');
      stop(); pending = s.k;
      timer = setTimeout(() => {
        emit('auth', { provider: s.k, phase: 'browser' });
        browser = openBrowser(s, ACCOUNT, {
          allow: () => { browser = null; signedIn(s, 'browser'); },
          deny: () => { browser = null; pending = null; emit('auth', { provider: s.k, phase: 'error', text: 'cancelled' }); },
        });
      }, 650);
      return { provider: s.k, phase: 'started' };
    },
    'auth.cancel': () => { stop(); const provider = pending; pending = null; return { provider }; },
    // Only Claude hands out a code to paste; ChatGPT refuses one on purpose (CONTRACTS §3).
    'auth.code': ({ code }) => {
      const s = pending ? find(st.subs, pending, 'provider') : null;
      if (!s?.paste) fail('bad_state', 'Only a pending Claude sign-in takes a pasted code');
      if (!(code || '').trim()) fail('bad_args', 'Paste the code first');
      stop(); signedIn(s, 'code');
      return { provider: s.k };
    },
    'auth.logout': ({ provider }) => { const s = find(st.subs, provider, 'provider'); s.on = false; s.who = null; return { provider }; },
    'harness.list': () => st.clis,
    'harness.detect': ({ name }) => find(st.clis, name, 'harness'),
    'harness.install': ({ name }) => {
      const c = find(st.clis, name, 'harness');
      c.installing = true;
      setTimeout(() => { c.installing = false; c.ver = c.next || '1.0.0'; c.path = '/opt/homebrew/bin/' + c.k; emit('harness', { name: c.k, installed: true, version: c.ver }); }, 1800);
      return { name: c.k, phase: 'installing' };
    },
    'keys.list': () => keyRows,
    'keys.set': ({ id, value }) => {
      const k = find(keyRows, id, 'key slot'), v = (value || '').trim();
      if (v.length < 8) fail('bad_args', 'That key looks too short');
      k.last4 = v.slice(-4);
      return { id, last4: k.last4 };
    },
    'keys.delete': ({ id }) => { find(keyRows, id, 'key slot').last4 = null; return { id }; },
    'models.local': () => st.local,
    'models.add_local': ({ name, url }) => {
      if (!(url || '').trim()) fail('bad_args', 'Add the server URL');
      const l = { k: 'c' + st.local.length, n: name || 'Custom server', logo: null, state: 'running', models: ['default'] };
      st.local.push(l);
      return l;
    },
    'models.list': () => [
      ...st.subs.filter((s) => s.on).flatMap((s) => st.serves[s.k] || []),
      ...keyRows.filter((k) => k.last4).flatMap((k) => st.serves[k.id] || [k.id + ':default']),
      ...st.local.filter((l) => l.state === 'running').flatMap((l) => l.models.map((m) => l.k + ':' + m)),
    ],
    'models.roles': () => st.roles,
    'models.set_role': ({ role, model }) => { if (!(role in st.roles)) fail('not_found', `No role ${role}`); st.roles[role] = model; return st.roles; },
  };
}

const svg = (d, s = 11) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const LOCK = svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>');
const USER = svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', 14);
const CHECK = '<svg class="ic dchk" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M20 6 9 17l-5-5"/></svg>';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The simulated browser: consent page, then the callback page. A real browser window opens behind an open dialog,
// so this one does too (it stays hidden while #modal is open, e.g. while you paste a code).
function openBrowser(s, account, { allow, deny }) {
  if (typeof document === 'undefined') return null;
  const b = document.createElement('div'); b.className = 'm-browser'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', `${s.n} sign-in in your browser`);
  const app = 'Tandem', who = esc(s.n.split(' ·')[0]);
  b.innerHTML = `<div class="mb-win"><div class="mb-bar"><span class="mb-dots"><i></i><i></i><i></i></span><span class="mb-url">${LOCK}https://${esc(s.host)}/oauth/authorize?client_id=${app.toLowerCase()}-desktop&amp;redirect_uri=http://127.0.0.1:53682/callback</span></div>
    <div class="mb-page js-consent"><img src="assets/logos/${esc(s.logo)}.svg" alt="" width="44" height="44"><h3>${app} wants to use your ${who} account</h3><p>It can chat with ${who} on your behalf using your ${esc(s.plan)} plan. It cannot see your password or change your billing.</p><div class="mb-acct">${USER}${esc(account)}</div><div class="row" style="gap:8px;justify-content:center"><button class="btn sm ghost js-deny">Cancel</button><button class="btn sm p js-allow">Allow</button></div></div>
    <div class="mb-page js-done" hidden>${CHECK}<h3>You're signed in to ${app}</h3><p>You can close this tab and go back to the app.</p></div></div><p class="mb-note">Your browser · simulated by the fake brain</p>`;
  const behind = !!document.querySelector('#modal.open');
  if (behind) b.style.display = 'none'; // the page's .m-browser rule sets display, so the hidden attribute would not hide it
  document.body.append(b);
  if (!behind && !matchMedia('(prefers-reduced-motion: reduce)').matches) b.querySelector('.mb-win').animate([{ transform: 'translateY(24px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.9,.25,1)' });
  const close = () => { b.classList.add('out'); setTimeout(() => b.remove(), 220); };
  b.querySelector('.js-deny').onclick = () => { close(); deny(); };
  b.querySelector('.js-allow').onclick = () => {
    b.querySelector('.js-consent').hidden = true; b.querySelector('.js-done').hidden = false;
    b.querySelector('.mb-url').innerHTML = `${LOCK}http://127.0.0.1:53682/callback?code=••••&amp;state=••••`;
    setTimeout(() => { close(); allow(); }, 1200);
  };
  return { close };
}
