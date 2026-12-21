import { J } from '../core.js';
import { on, request } from '../brain.js';
/* Settings → Models & sign-ins: subscriptions with a browser sign-in (redirect + callback), CLI detection with download,
   API key management, local servers, and the default model per role (written to ~/Tandem/config/models.toml). */
const { ic, esc } = J;
Object.assign(J.icons, {
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M15 8l2 2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
});
const KNOWN_LOGOS = new Set([
  'apple', 'claude-code', 'claude', 'codex', 'deepseek', 'gemini', 'github', 'gmail',
  'google-calendar', 'grok', 'hugging-face', 'mistral', 'ollama', 'openai', 'openrouter', 'slack', 'whatsapp',
]);
const LOGO_ALIAS = { anthropic: 'claude', xai: 'grok', huggingface: 'hugging-face' };
const logo = (f, s = 30, label = '') => {
  const key = LOGO_ALIAS[f] || f;
  if (key && KNOWN_LOGOS.has(key)) {
    return `<span class="lg" style="width:${s}px;height:${s}px"><img src="assets/logos/${key}.svg" alt="" width="${Math.round(s * .64)}" height="${Math.round(s * .64)}"></span>`;
  }
  const mono = String(label || f || 'AI').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'AI';
  return `<span class="lg mono" style="width:${s}px;height:${s}px;font-size:${Math.round(s * .36)}px;font-weight:700;color:var(--sub)">${esc(mono)}</span>`;
};
const drawChk = (s = 13) => `<svg class="ic dchk" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M20 6 9 17l-5-5"/></svg>`;

/* ---------- state: what the brain reports for this Mac, re-read after every change ---------- */
const M = { state: null, pending: null, pendingText: '', keyEdit: null, keyVal: '', showMoreKeys: false };
async function load(refresh = false) {
  const [auth, clis, keys, local, roles, models] = await Promise.all([request('auth.state'), request('harness.list', { refresh }), request('keys.list'), request('models.local'), request('models.roles'), request('models.list')]);
  if (refresh) J.resetHarnesses?.();
  M.state = { subs: auth.subs, clis, keys: (keys || []).filter((k) => k.id !== 'composio'), local, roles: roles?.roles ?? roles, models };
  for (const notice of roles?.notifications ?? []) J.toast({ kind: 'warn', title: 'Default model changed', body: notice });
}
const reload = () => load(true).then(() => J.refresh());
const sub = (k) => M.state.subs.find((x) => x.k === k), cli = (k) => M.state.clis.find((x) => x.k === k);

/* ---------- tab ---------- */
J.modelsTab = () => {
  if (!M.state) { reload(); return '<div class="small muted">Reading what is set up on this Mac…</div>'; }
  const subRow = (s) => {
    const c = cli(s.cli), wait = M.pending === s.k;
    const accountPlan = [s.who, s.plan].filter(Boolean).map(esc).join(' · ');
    const status = s.on ? `<span class="ok-l">${drawChk(12)}Signed in${accountPlan ? ` · ${accountPlan}` : ''}</span>` : wait ? `<span class="muted"><span class="m-spin" style="display:inline-block;vertical-align:-2px;margin-right:6px"></span>${esc(M.pendingText || 'Waiting for your browser…')}</span>` : `<span class="muted">Not signed in</span>`;
    const btn = s.on ? `<button class="btn sm" data-act="mdl-out" data-v="${s.k}">${ic('logout', 13)}Sign out</button>` : wait ? `<button class="btn sm ghost" data-act="mdl-cancel">Cancel</button>${s.paste ? `<button class="btn sm" data-act="mdl-code" data-v="${s.k}">Paste code</button>` : ''}` : `<button class="btn sm p" data-act="mdl-in" data-v="${s.k}">${ic('external', 13)}Sign in</button>`;
    return `<div class="mrow">${logo(s.logo)}<div class="sr-t"><b>${esc(s.n)}</b><span>${status}</span><span class="tiny muted">${esc(s.note)}${c ? ` · CLI: ${c.ver ? `<span style="color:var(--green)">${esc(c.n)} ${esc(c.ver)}</span>` : `<span style="color:var(--amber)">${esc(c.n)} not installed</span>`}` : ''}</span></div><div class="row" style="gap:6px">${btn}</div></div>`;
  };
  const cliRow = (c) => `<div class="mrow">${c.logo ? logo(c.logo) : ic('terminal', 20)}<div class="sr-t"><b>${esc(c.n)}</b><span>${c.ver ? `<span class="ok-l">${drawChk(12)}Installed · ${esc(c.ver)}</span> <span class="mono tiny muted">${esc(c.path)}</span>` : c.installing ? `<span class="muted"><span class="m-spin" style="display:inline-block;vertical-align:-2px;margin-right:6px"></span>${esc(c.progress || 'Installing…')}</span>` : `<span style="color:var(--amber)">Not found on this Mac</span> <span class="mono tiny muted">${esc(c.inst)}</span>`}</span><span class="tiny muted">${esc(c.login)}</span></div>${c.k === 'claude-code' ? '<button class="btn sm" data-act="mdl-profile">' + (c.systemProfile ? 'Use Tandem login' : 'Use system login') + '</button>' : ''}${c.ver || !c.inst ? `<button class="btn sm ghost" data-act="mdl-check" data-v="${esc(c.k)}">${ic('refresh', 13)}Check again</button>` : c.installing ? '' : `<button class="btn sm" data-act="mdl-install" data-v="${esc(c.k)}">${ic('download', 13)}Download</button>`}</div>`;
  const keys = M.showMoreKeys ? M.state.keys : M.state.keys.slice(0, 6);
  const keyRow = ({ id: k, name: n, logo: lg, last4 }) => { const val = last4 && `•••• ${last4}`; return `<div class="mrow">${lg ? logo(lg, 30, n) : logo('', 30, n)}<div class="sr-t"><b>${esc(n)}</b><span>${val ? `<span class="ok-l">${drawChk(12)}Key saved · ${esc(val)}</span>` : '<span class="muted">No key</span>'}</span></div>
    ${M.keyEdit === k ? `<input class="inp" style="width:220px" type="password" placeholder="Paste API key" data-in="mdl-key" data-v="${k}" autocomplete="off" spellcheck="false"><button class="btn sm p" data-act="mdl-key-save" data-v="${k}">Save</button><button class="btn sm ghost" data-act="mdl-key-x">Cancel</button>` : val ? `<button class="btn sm ghost" data-act="mdl-key-del" data-v="${k}">Remove</button>` : `<button class="btn sm" data-act="mdl-key-add" data-v="${k}">${ic('plus', 12)}Add key</button>`}</div>`; };
  const localRow = (l) => `<div class="mrow">${l.logo ? logo(l.logo) : `<span class="lg">${ic('cpu', 15)}</span>`}<div class="sr-t"><b>${esc(l.n)}</b><span>${l.state === 'running' ? `<span class="ok-l">${drawChk(12)}Running on localhost · ${l.models.length} models</span>` : '<span class="muted">Not running</span>'}</span>${l.models.length ? `<span class="tiny mono muted">${l.models.map(esc).join(' · ')}</span>` : ''}</div><button class="btn sm ghost" data-act="mdl-local" data-v="${l.k}">${ic('refresh', 13)}${l.state === 'running' ? 'Refresh' : 'Detect'}</button></div>`;
  const roleSel = (r) => {
    const base = r === 'voice' ? ['parakeet+chat', 'gemini-live'] : [...M.state.models];
    const cur = M.state.roles[r];
    if (cur && !base.includes(cur)) base.unshift(cur);
    return `<select class="inp" style="width:220px" data-in="mdl-role" data-v="${r}">${base.map((x) => `<option ${x === cur ? 'selected' : ''} ${(r === 'voice' || M.state.models.includes(x)) ? '' : 'disabled'}>${esc(x)}</option>`).join('')}</select>`;
  };
  return `<div class="small sub" style="margin-bottom:14px;max-width:640px">Sign in with the subscriptions you already pay for (Claude, ChatGPT); everything else, Gemini included, uses an API key. ${esc(J.APPNAME || 'Tandem')} opens your browser, you approve there, and the browser sends you back here. Provider credentials are managed locally.</div>
    <div class="lbl" style="margin:4px 0 6px">Subscriptions</div><div class="mcard">${M.state.subs.map(subRow).join('')}</div>
    <div class="lbl" style="margin:22px 0 6px">Command-line tools · separate from chat subscriptions</div><div class="mcard">${M.state.clis.map(cliRow).join('')}<div class="mrow"><span class="lg">${ic('terminal', 15)}</span><div class="sr-t"><b>Your own harness</b><span class="muted">Hermes, OpenCode, Aider… add a folder with <code>HARNESS.toml</code> to <code>~/Tandem/Harnesses/</code></span></div><button class="btn sm ghost" data-act="mdl-harness">${ic('folder', 13)}Open folder</button></div></div>
    <div class="lbl" style="margin:22px 0 6px">Voice assistant · ${esc(M.state.roles.voice)}</div>
    <div class="mcard"><div class="mrow"><div class="sr-t"><b>Wake word</b><span>Enable the microphone for hands-free activation. Choose the Voice model below.</span></div>
    ${['Tandem','Master','off'].map(n => '<button class="btn sm" data-act="mdl-voice" data-v="'+n+'">'+(n==='off'?'Off':'Hey '+n)+'</button>').join('')}</div>
    <div class="mrow"><div class="sr-t"><b>Classic replies</b><span>In Gemini Live, use the menu bar to share one window for 60 seconds.</span></div>
    <button class="btn sm" data-act="mdl-voice" data-v="tts">Speak (TTS)</button><button class="btn sm" data-act="mdl-voice" data-v="text">Text</button></div></div>
    <div class="lbl" style="margin:22px 0 6px">API keys</div><div class="mcard">${keys.map(keyRow).join('')}<button class="mmore" data-act="mdl-more">${M.showMoreKeys ? 'Show fewer' : `Show ${M.state.keys.length - 6} more providers`}</button></div>
    <div class="lbl" style="margin:22px 0 6px">Local models</div><div class="mcard">${M.state.local.map(localRow).join('')}<div class="mrow"><span class="lg">${ic('cpu', 15)}</span><div class="sr-t"><b>Custom server</b><span class="muted">Any OpenAI-compatible URL: llama.cpp, vLLM, oMLX (up to 8)</span></div><button class="btn sm" data-dlg="mdl-custom">${ic('plus', 12)}Add</button></div></div>
    <div class="lbl" style="margin:22px 0 6px">Default model per role · <span class="mono" style="text-transform:none;letter-spacing:0">config/models.toml</span></div><div class="mcard">${[
      ['chat', 'Chat', 'Main agent, complex tasks and workspace replies'],
      ['voice', 'Voice', 'gemini-live (real-time) or parakeet+chat (any model)'],
      ['heartbeat', 'Heartbeat', 'Hourly goal check · smaller or local model recommended'],
      ['dreaming', 'Dreaming', 'Nightly memory consolidation into Memory/topics/'],
      ['fast', 'Fast / small jobs', 'Short summaries, titles, workflow helper steps'],
      ['background', 'Background agents', 'Long runs, Parallel Subagent lanes'],
      ['local', 'Offline', 'When you are offline or for private folders'],
    ].map(([r, n, d]) => `<div class="mrow"><div class="sr-t"><b>${n}</b><span class="muted">${d}</span></div>${roleSel(r)}</div>`).join('')}</div>
    <div class="tiny muted" style="margin-top:10px">${ic('shield', 11)} Each agent can override this with <code>model:</code> in its AGENT.md.</div>`;
};

/* ---------- sign-in: the brain opens the browser; progress comes back as `auth` events ---------- */
on('auth', ({ provider, phase, text, error }) => {
  if (phase === 'code') {
    M.pendingText = 'Paste the code from the browser here.'; J.refresh();
  } else if (phase === 'status' && text) {
    M.pendingText = text; J.refresh();
  } else if (phase === 'browser') {
    M.pendingText = 'Waiting for your browser…'; J.refresh();
  } else if (phase === 'done') {
    M.pending = null; M.pendingText = '';
    reload().then(() => { const s = sub(provider); const detail = [s.who, s.plan].filter(Boolean).join(' · '); J.toast({ kind: 'ok', title: `${s.n} connected`, body: text === 'code' ? 'Signed in with the code.' : detail ? `Signed in · ${detail}.` : 'Sign-in completed.' }); });
  } else if (phase === 'error') {
    M.pending = null; M.pendingText = ''; J.refresh();
    J.toast({ kind: 'warn', title: 'Sign-in failed', body: error || `${sub(provider)?.n || provider}: nothing was changed.` });
  }
});
on('harness', ({ name, installed, progress }) => {
  if (!M.state) return;
  if (installed) return reload();
  const c = cli(name);
  if (c && progress) { c.progress = progress; J.refresh(); }
});
window.addEventListener('focus', () => {
  if (M.state && document.querySelector('[data-act="mdl-harness"]')) load(true).then(() => J.refresh());
});
J.act['mdl-voice'] = async el => {
  const name = el.dataset.v;
  const state = await request('settings.assistant', { action: ['tts','text'].includes(name) ? name : 'wake', name });
  J.toast({ title: 'Voice assistant', body: 'Wake word · ' + state.wake + ' / Classic · ' + state.replies });
};
J.act['mdl-profile'] = async () => {
  await request('harness.claude_profile', { system: !cli('claude-code').systemProfile });
  await reload();
};
J.act['mdl-in'] = async (el) => {
  M.pending = el.dataset.v; M.pendingText = 'Starting sign-in…'; J.refresh();
  try { await request('auth.login', { provider: el.dataset.v }); }
  catch (error) {
    M.pending = null; M.pendingText = ''; J.refresh();
    J.toast({ kind: 'warn', title: 'Sign-in failed', body: error.message });
  }
};
J.act['mdl-cancel'] = async () => { M.pending = null; M.pendingText = ''; await request('auth.cancel'); J.refresh(); };
J.act['mdl-code'] = (el) => J.dialog('mdl-code', { prov: el.dataset.v });
J.dlg('mdl-code', { page: 'settings', title: 'Paste the sign-in code', sub: 'If your browser could not hand the sign-in back to the app, the provider page shows a code instead.', tool: 'sign_in_with_code(provider, code)', ok_label: 'Sign in', fields: [{ k: 'code', label: 'Code from the browser', ph: 'e.g. 4F2A-91XC' }],
  ok: async (v) => { if (!(v.code || '').trim()) { J.toast({ kind: 'warn', title: 'Paste the code first' }); return false; } await request('auth.code', { code: v.code.trim() }); } });
J.dlg('mdl-custom', { page: 'settings', title: 'Add a local server', sub: 'Any OpenAI-compatible server: llama.cpp, vLLM, oMLX.', tool: 'add_local_server(name, url, api_key?)', ok_label: 'Add', fields: [{ k: 'n', label: 'Name', ph: 'llama.cpp' }, { k: 'url', label: 'URL', ph: 'http://127.0.0.1:8080/v1' }, { k: 'key', label: 'API key (optional)' }],
  ok: async (v) => { if (!(v.url || '').trim()) { J.toast({ kind: 'warn', title: 'Add the server URL' }); return false; } await request('models.add_local', { name: v.n, url: v.url.trim() }); await reload(); J.toast({ kind: 'ok', title: 'Server added', body: v.url }); } });
J.act['mdl-out'] = (el) => { const s = sub(el.dataset.v); J.confirm({ title: `Sign out of ${s.n}?`, body: `Agents that use ${s.n} fall back to your chat default. The local sign-in is removed.`, tool: `sign_out(${s.k})`, ok_label: 'Sign out', danger: true, ok: async () => { await request('auth.logout', { provider: s.k }); await reload(); } }); };
J.act['mdl-install'] = (el) => {
  const c = cli(el.dataset.v);
  J.confirm({
    title: `Install ${c.n}?`, body: 'This command installs a package globally on your Mac.', tool: c.inst,
    async ok() {
      J.closeDlg();
      c.installing = true;
      J.refresh();
      try {
        await request('harness.install', { name: c.k, command: c.inst, approved: true });
      } catch (error) {
        J.toast({ kind: 'warn', title: 'Installation failed', body: error.message });
      } finally {
        await reload();
      }
    },
  });
};
J.act['mdl-check'] = async (el) => {
  const row = await request('harness.detect', { name: el.dataset.v });
  Object.assign(cli(row.k), row);
  J.refresh();
  J.toast({ kind: row.ver ? 'ok' : 'info', title: row.n, body: row.ver ? `Installed · ${row.ver}` : 'Not found on this Mac' });
};
J.act['mdl-harness'] = () => J.toast({ kind: 'info', title: '~/Tandem/Harnesses/', body: 'Opens in Finder. Add a folder with HARNESS.toml and it shows up here.' });
J.act['mdl-key-add'] = (el) => { M.keyEdit = el.dataset.v; J.refresh(); setTimeout(() => document.querySelector('[data-in="mdl-key"]')?.focus(), 0); };
J.act['mdl-key-x'] = () => { M.keyEdit = null; M.keyVal = ''; J.refresh(); };
J.inp['mdl-key'] = (el) => { M.keyVal = el.value; };
// The key goes to Senses through the brain and is not kept here; the row shows the last 4 characters senses returns.
J.act['mdl-key-save'] = async (el) => {
  const id = el.dataset.v, value = M.keyVal; M.keyVal = '';
  try { await request('keys.set', { id, value }); } catch (e) { return J.toast({ kind: 'warn', title: e.message || 'The key was not saved', body: 'Paste the whole key from the provider’s dashboard.' }); }
  M.keyEdit = null; await reload();
  J.toast({ kind: 'ok', title: `${M.state.keys.find((k) => k.id === id).name} key saved`, body: 'Saved locally for this provider.' });
};
J.act['mdl-key-del'] = async (el) => { await request('keys.delete', { id: el.dataset.v }); await reload(); };
J.act['mdl-more'] = () => { M.showMoreKeys = !M.showMoreKeys; J.refresh(); };
J.act['mdl-local'] = async (el) => { await reload(); const l = M.state.local.find((x) => x.k === el.dataset.v); J.toast({ kind: l.state === 'running' ? 'ok' : 'warn', title: l.state === 'running' ? `${l.n}: ${l.models.length} models` : `${l.n} is not running`, body: l.models.join(', ') || 'Start its local server, then detect again.' }); };
J.inp['mdl-role'] = async (el, event) => {
  if (event?.type === 'input' || el.disabled) return;
  const role = el.dataset.v, model = el.value;
  el.disabled = true;
  try {
    await request('models.set_role', { role, model });
    M.state.roles[role] = model;
    J.toast({ kind: 'ok', title: 'Default saved', body: `${role} = ${model} in config/models.toml` });
  } catch (error) {
    if (role === 'voice') {
      try { M.state.roles.voice = (await request('models.roles')).roles.voice; }
      catch { J.toast({ kind: 'warn', title: 'Voice mode could not be verified' }); }
    }
    el.value = M.state.roles[role];
    J.toast({ kind: 'warn', title: 'Could not change model', body: error.message });
  } finally { el.disabled = false; }
};
