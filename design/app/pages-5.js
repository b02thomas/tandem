/* Settings → Models & sign-ins: subscriptions with a browser sign-in (redirect + callback), CLI detection with download,
   API keys into the Keychain, local servers, and the default model per role (written to ~/Tandem/_config/models.toml). */
(() => {
'use strict';
const { ic, esc, $ } = J;
Object.assign(J.icons, {
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M15 8l2 2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
});
const logo = (f, s = 30) => `<span class="lg" style="width:${s}px;height:${s}px"><img src="assets/logos/${f}.svg" alt="" width="${Math.round(s * .64)}" height="${Math.round(s * .64)}"></span>`;
const drawChk = (s = 13) => `<svg class="ic dchk" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M20 6 9 17l-5-5"/></svg>`;

/* ---------- state (what the brain would detect on this Mac) ---------- */
const M = J.models = {
  subs: [
    { k: 'claude', n: 'Claude', logo: 'claude', plan: 'Claude Max', who: 'beni…@gmail.com', on: true, host: 'claude.ai', cli: 'claude', paste: true, note: 'Main chat model and the claude-code harness' },
    { k: 'chatgpt', n: 'ChatGPT · Codex', logo: 'openai', plan: 'ChatGPT Plus', who: null, on: false, host: 'auth.openai.com', cli: 'codex', note: 'Chat model; the codex harness for background agents' },
  ],
  clis: [
    { k: 'claude', n: 'Claude Code', logo: 'claude-code', ver: '2.1.340', path: '/opt/homebrew/bin/claude', inst: 'npm install -g @anthropic-ai/claude-code', login: 'Uses your Claude sign-in' },
    { k: 'codex', n: 'Codex CLI', logo: 'codex', ver: null, inst: 'npm install -g @openai/codex', login: 'Uses your ChatGPT sign-in' },
    { k: 'gemini', n: 'Gemini CLI', logo: 'gemini', ver: null, inst: 'npm install -g @google/gemini-cli', login: 'Uses its own Google sign-in (run gemini once in Terminal)' },
  ],
  keys: [['gemini', 'Gemini · chat and Live voice', 'gemini', '•••• 3f9a'], ['grok', 'xAI · Grok', 'grok', '•••• 8c1d'], ['openrouter', 'OpenRouter', 'openrouter', null], ['deepseek', 'DeepSeek', 'deepseek', null], ['hf', 'Hugging Face', 'hugging-face', null], ['mistral', 'Mistral', 'mistral', null], ['kimi', 'Kimi · Moonshot', null, null], ['glm', 'GLM · Zhipu', null, null], ['minimax', 'MiniMax', null, null], ['mimo', 'Xiaomi MiMo', null, null], ['opencode', 'OpenCode', null, null]],
  local: [{ k: 'ollama', n: 'Ollama', logo: 'ollama', state: 'running', models: ['qwen3:8b', 'llama3.3:70b', 'nomic-embed'] }, { k: 'lmstudio', n: 'LM Studio', logo: null, state: 'off', models: [] }],
  roles: { chat: 'claude:opus-4.7', background: 'codex', cheap: 'gemini:flash', local: 'ollama:qwen3:8b' },
  pending: null, keyEdit: null, showMoreKeys: false,
};
const sub = (k) => M.subs.find((x) => x.k === k), cli = (k) => M.clis.find((x) => x.k === k);

/* ---------- tab ---------- */
J.modelsTab = () => {
  const subRow = (s) => {
    const c = cli(s.cli), wait = M.pending === s.k;
    const status = s.on ? `<span class="ok-l">${drawChk(12)}Signed in · ${esc(s.who)} · ${esc(s.plan)}</span>` : wait ? `<span class="muted"><span class="m-spin" style="display:inline-block;vertical-align:-2px;margin-right:6px"></span>Waiting for your browser…</span>` : `<span class="muted">Not signed in</span>`;
    const btn = s.on ? `<button class="btn sm" data-act="mdl-out" data-v="${s.k}">${ic('logout', 13)}Sign out</button>` : wait ? `<button class="btn sm ghost" data-act="mdl-cancel">Cancel</button>${s.paste ? `<button class="btn sm" data-act="mdl-code" data-v="${s.k}">Paste code</button>` : ''}` : `<button class="btn sm p" data-act="mdl-in" data-v="${s.k}">${ic('external', 13)}Sign in</button>`;
    return `<div class="mrow">${logo(s.logo)}<div class="sr-t"><b>${esc(s.n)}</b><span>${status}</span><span class="tiny muted">${esc(s.note)}${c ? ` · CLI: ${c.ver ? `<span style="color:var(--green)">${esc(c.n)} ${esc(c.ver)}</span>` : `<span style="color:var(--amber)">${esc(c.n)} not installed</span>`}` : ''}</span></div><div class="row" style="gap:6px">${btn}</div></div>`;
  };
  const cliRow = (c) => `<div class="mrow">${logo(c.logo)}<div class="sr-t"><b>${esc(c.n)}</b><span>${c.ver ? `<span class="ok-l">${drawChk(12)}Installed · ${esc(c.ver)}</span> <span class="mono tiny muted">${esc(c.path)}</span>` : c.installing ? `<span class="muted"><span class="m-spin" style="display:inline-block;vertical-align:-2px;margin-right:6px"></span>Installing…</span>` : `<span style="color:var(--amber)">Not found on this Mac</span> <span class="mono tiny muted">${esc(c.inst)}</span>`}</span><span class="tiny muted">${esc(c.login)}</span></div>${c.ver ? `<button class="btn sm ghost" data-act="mdl-check" data-v="${c.k}">${ic('refresh', 13)}Check again</button>` : c.installing ? '' : `<button class="btn sm" data-act="mdl-install" data-v="${c.k}">${ic('download', 13)}Download</button>`}</div>`;
  const keys = M.showMoreKeys ? M.keys : M.keys.slice(0, 6);
  const keyRow = ([k, n, lg, val]) => `<div class="mrow">${lg ? logo(lg) : `<span class="lg">${ic('key', 15)}</span>`}<div class="sr-t"><b>${esc(n)}</b><span>${val ? `<span class="ok-l">${drawChk(12)}Key in Keychain · ${esc(val)}</span>` : '<span class="muted">No key</span>'}</span></div>
    ${M.keyEdit === k ? `<input class="inp" style="width:220px" type="password" placeholder="Paste API key" data-in="mdl-key" data-v="${k}" autocomplete="off" spellcheck="false"><button class="btn sm p" data-act="mdl-key-save" data-v="${k}">Save</button><button class="btn sm ghost" data-act="mdl-key-x">Cancel</button>` : val ? `<button class="btn sm ghost" data-act="mdl-key-del" data-v="${k}">Remove</button>` : `<button class="btn sm" data-act="mdl-key-add" data-v="${k}">${ic('plus', 12)}Add key</button>`}</div>`;
  const localRow = (l) => `<div class="mrow">${l.logo ? logo(l.logo) : `<span class="lg">${ic('cpu', 15)}</span>`}<div class="sr-t"><b>${esc(l.n)}</b><span>${l.state === 'running' ? `<span class="ok-l">${drawChk(12)}Running on localhost · ${l.models.length} models</span>` : '<span class="muted">Not running</span>'}</span>${l.models.length ? `<span class="tiny mono muted">${l.models.map(esc).join(' · ')}</span>` : ''}</div><button class="btn sm ghost" data-act="mdl-local" data-v="${l.k}">${ic('refresh', 13)}${l.state === 'running' ? 'Refresh' : 'Detect'}</button></div>`;
  const opts = () => { const o = []; M.subs.filter((s) => s.on).forEach((s) => o.push(...({ claude: ['claude:opus-4.7', 'claude:sonnet-4.6'], chatgpt: ['codex', 'chatgpt:gpt-5']}[s.k]))); M.keys.filter((k) => k[3]).forEach((k) => o.push(...(k[0] === 'gemini' ? ['gemini:pro', 'gemini:flash'] : [k[0] + ':default']))); M.local.filter((l) => l.state === 'running').forEach((l) => l.models.forEach((m) => o.push(l.k + ':' + m))); return o; };
  const roleSel = (r) => { const o = opts(); if (!o.includes(M.roles[r])) o.unshift(M.roles[r]); return `<select class="inp" style="width:220px" data-in="mdl-role" data-v="${r}">${o.map((x) => `<option ${x === M.roles[r] ? 'selected' : ''} ${opts().includes(x) ? '' : 'disabled'}>${esc(x)}</option>`).join('')}</select>`; };
  return `<div class="small sub" style="margin-bottom:14px;max-width:640px">Sign in with the subscriptions you already pay for (Claude, ChatGPT); everything else, Gemini included, uses an API key. ${esc(J.APPNAME || 'Tandem')} opens your browser, you approve there, and the browser sends you back here. Tokens and keys stay in the macOS Keychain.</div>
    <div class="lbl" style="margin:4px 0 6px">Subscriptions</div><div class="mcard">${M.subs.map(subRow).join('')}</div>
    <div class="lbl" style="margin:22px 0 6px">Command-line tools · used as agent harnesses</div><div class="mcard">${M.clis.map(cliRow).join('')}<div class="mrow"><span class="lg">${ic('terminal', 15)}</span><div class="sr-t"><b>Your own harness</b><span class="muted">Hermes, OpenCode, Aider… add a folder with <code>HARNESS.toml</code> to <code>~/Tandem/Harnesses/</code></span></div><button class="btn sm ghost" data-act="mdl-harness">${ic('folder', 13)}Open folder</button></div></div>
    <div class="lbl" style="margin:22px 0 6px">API keys</div><div class="mcard">${keys.map(keyRow).join('')}<button class="mmore" data-act="mdl-more">${M.showMoreKeys ? 'Show fewer' : `Show ${M.keys.length - 6} more providers`}</button></div>
    <div class="lbl" style="margin:22px 0 6px">Local models</div><div class="mcard">${M.local.map(localRow).join('')}<div class="mrow"><span class="lg">${ic('cpu', 15)}</span><div class="sr-t"><b>Custom server</b><span class="muted">Any OpenAI-compatible URL: llama.cpp, vLLM, oMLX (up to 8)</span></div><button class="btn sm" data-dlg="mdl-custom">${ic('plus', 12)}Add</button></div></div>
    <div class="lbl" style="margin:22px 0 6px">Default model per role · <span class="mono" style="text-transform:none;letter-spacing:0">_config/models.toml</span></div><div class="mcard">${[['chat', 'Chat', 'Main agent, chat and voice (Classic)'], ['background', 'Background agents', 'Long runs, Parallel Subagent lanes'], ['cheap', 'Small jobs', 'Triage notes, titles, summaries'], ['local', 'Offline', 'When you are offline or for private folders']].map(([r, n, d]) => `<div class="mrow"><div class="sr-t"><b>${n}</b><span class="muted">${d}</span></div>${roleSel(r)}</div>`).join('')}</div>
    <div class="tiny muted" style="margin-top:10px">${ic('shield', 11)} Each agent can override this with <code>model:</code> in its AGENT.md.</div>`;
};

/* ---------- browser sign-in: open → approve in the browser → callback → back in the app ---------- */
function browser(s) {
  const b = document.createElement('div'); b.className = 'm-browser'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', `${s.n} sign-in in your browser`);
  const app = J.APPNAME || 'Tandem';
  b.innerHTML = `<div class="mb-win"><div class="mb-bar"><span class="mb-dots"><i></i><i></i><i></i></span><span class="mb-url">${ic('lock', 11)}https://${esc(s.host)}/oauth/authorize?client_id=${app.toLowerCase()}-desktop&amp;redirect_uri=http://127.0.0.1:53682/callback</span></div>
    <div class="mb-page js-consent"><img src="assets/logos/${s.logo}.svg" alt="" width="44" height="44"><h3>${esc(app)} wants to use your ${esc(s.n.split(' ·')[0])} account</h3><p>It can chat with ${esc(s.n.split(' ·')[0])} on your behalf using your ${esc(s.plan)} plan. It cannot see your password or change your billing.</p><div class="mb-acct">${ic('user', 14)}beni…@gmail.com</div><div class="row" style="gap:8px;justify-content:center"><button class="btn sm ghost js-deny">Cancel</button><button class="btn sm p js-allow">Allow</button></div></div>
    <div class="mb-page js-done" hidden>${drawChk(34)}<h3>You're signed in to ${esc(app)}</h3><p>You can close this tab and go back to the app.</p></div></div><p class="mb-note">Your browser · simulated in the prototype</p>`;
  document.body.append(b);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) b.querySelector('.mb-win').animate([{ transform: 'translateY(24px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.9,.25,1)' });
  const close = () => { b.classList.add('out'); setTimeout(() => b.remove(), 220); };
  b.querySelector('.js-deny').onclick = () => { close(); M.pending = null; J.refresh(); J.toast({ kind: 'warn', title: 'Sign-in cancelled', body: `${s.n}: nothing was changed.` }); };
  b.querySelector('.js-allow').onclick = () => {
    b.querySelector('.js-consent').hidden = true; b.querySelector('.js-done').hidden = false; b.querySelector('.mb-url').innerHTML = `${ic('lock', 11)}http://127.0.0.1:53682/callback?code=••••&amp;state=••••`;
    setTimeout(() => { close(); s.on = true; s.who = 'beni…@gmail.com'; M.pending = null; J.refresh(); J.toast({ kind: 'ok', title: `${s.n} connected`, body: `Signed in with ${s.plan}. Token saved in the Keychain.` }); }, 1200);
  };
}
J.act['mdl-in'] = (el) => { const s = sub(el.dataset.v); M.pending = s.k; J.refresh(); setTimeout(() => { if (M.pending === s.k) browser(s); }, 650); };
J.act['mdl-cancel'] = () => { M.pending = null; document.querySelector('.m-browser')?.remove(); J.refresh(); };
J.dlg('mdl-code', { page: 'settings', title: 'Paste the sign-in code', sub: 'If your browser could not hand the sign-in back to the app, the provider page shows a code instead.', tool: 'sign_in_with_code(provider, code)', ok_label: 'Sign in', fields: [{ k: 'code', label: 'Code from the browser', ph: 'e.g. 4F2A-91XC' }],
  ok: (v, d) => { if (!(v.code || '').trim()) { J.toast({ kind: 'warn', title: 'Paste the code first' }); return false; } const s = sub(d.prov); s.on = true; s.who = 'beni…@gmail.com'; M.pending = null; J.refresh(); J.toast({ kind: 'ok', title: `${s.n} connected`, body: 'Signed in with the code.' }); } });
J.dlg('mdl-custom', { page: 'settings', title: 'Add a local server', sub: 'Any OpenAI-compatible server: llama.cpp, vLLM, oMLX.', tool: 'add_local_server(name, url, api_key?)', ok_label: 'Add', fields: [{ k: 'n', label: 'Name', ph: 'llama.cpp' }, { k: 'url', label: 'URL', ph: 'http://127.0.0.1:8080/v1' }, { k: 'key', label: 'API key (optional)' }],
  ok: (v) => { if (!(v.url || '').trim()) { J.toast({ kind: 'warn', title: 'Add the server URL' }); return false; } M.local.push({ k: 'c' + M.local.length, n: v.n || 'Custom server', logo: null, state: 'running', models: ['default'] }); J.refresh(); J.toast({ kind: 'ok', title: 'Server added', body: v.url }); } });
J.act['mdl-code'] = (el) => { document.querySelector('.m-browser')?.remove(); J.dialog('mdl-code', { prov: el.dataset.v }); };
J.act['mdl-out'] = (el) => { const s = sub(el.dataset.v); J.confirm({ title: `Sign out of ${s.n}?`, body: `Agents that use ${s.n} fall back to your chat default. The token is removed from the Keychain.`, tool: `sign_out(${s.k})`, ok_label: 'Sign out', danger: true, ok: () => { s.on = false; s.who = null; J.refresh(); } }); };
J.act['mdl-install'] = (el) => { const c = cli(el.dataset.v); c.installing = true; J.refresh(); J.toast({ kind: 'info', title: `Installing ${c.n}`, body: c.inst }); setTimeout(() => { c.installing = false; c.ver = { codex: '0.98.0', gemini: '0.31.2' }[c.k] || '1.0.0'; c.path = '/opt/homebrew/bin/' + c.k; J.refresh(); J.toast({ kind: 'ok', title: `${c.n} installed`, body: c.login + '. It can now run background agents.' }); }, 1800); };
J.act['mdl-check'] = (el) => { const c = cli(el.dataset.v); J.toast({ kind: 'ok', title: `${c.n} ${c.ver}`, body: `Found at ${c.path}.` }); };
J.act['mdl-harness'] = () => J.toast({ kind: 'info', title: '~/Tandem/Harnesses/', body: 'Opens in Finder. Add a folder with HARNESS.toml and it shows up here.' });
J.act['mdl-key-add'] = (el) => { M.keyEdit = el.dataset.v; J.refresh(); setTimeout(() => document.querySelector('[data-in="mdl-key"]')?.focus(), 0); };
J.act['mdl-key-x'] = () => { M.keyEdit = null; J.refresh(); };
J.inp['mdl-key'] = (el) => { M.keyVal = el.value; };
J.act['mdl-key-save'] = (el) => { const k = M.keys.find((x) => x[0] === el.dataset.v); const v = (M.keyVal || '').trim(); if (v.length < 8) { J.toast({ kind: 'warn', title: 'That key looks too short', body: 'Paste the whole key from the provider’s dashboard.' }); return; } k[3] = '•••• ' + v.slice(-4); M.keyEdit = null; M.keyVal = ''; J.refresh(); J.toast({ kind: 'ok', title: `${k[1]} key saved`, body: 'Stored in the macOS Keychain, never in a file.' }); };
J.act['mdl-key-del'] = (el) => { const k = M.keys.find((x) => x[0] === el.dataset.v); k[3] = null; J.refresh(); };
J.act['mdl-more'] = () => { M.showMoreKeys = !M.showMoreKeys; J.refresh(); };
J.act['mdl-local'] = (el) => { const l = M.local.find((x) => x.k === el.dataset.v); if (l.state !== 'running' && l.k === 'lmstudio') { J.toast({ kind: 'warn', title: 'LM Studio is not running', body: 'Start its local server (port 1234), then detect again.' }); return; } J.toast({ kind: 'ok', title: `${l.n}: ${l.models.length} models`, body: l.models.join(', ') }); };
J.inp['mdl-role'] = (el) => { M.roles[el.dataset.v] = el.value; J.toast({ kind: 'ok', title: 'Default saved', body: `${el.dataset.v} = ${el.value} in _config/models.toml` }); };
})();
