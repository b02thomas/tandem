import { native, on, request } from './bridge.js';
import { formatHotkey, hotkeyCaps, hotkeyDomKeys, normalizeHotkeys } from '../preferences.js';

'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const P = {
  check: '<path d="M20 6 9 17l-5-5"/>', mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-1V4.5a1.5 1.5 0 0 1 3 0V12m0-6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3.6 14a1.5 1.5 0 0 1 2.4-1.8L8 15"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>', folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', plus: '<path d="M12 5v14M5 12h14"/>', play: '<path d="M7 5v14l11-7z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>', cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>', chev: '<path d="m9 6 6 6-6 6"/>', chevd: '<path d="m6 9 6 6 6-6"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a3 3 0 0 0-3-1zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>', download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>', external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
};
const ic = (n, s = 16, w = 1.8) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;
const drawChk = (s = 12) => `<svg class="ic dchk" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="M20 6 9 17l-5-5"/></svg>`;
const RING = (s, dot = '#0070F3') => `<svg width="${s}" height="${s}" viewBox="0 0 100 100" aria-hidden="true"><path d="M82.68 45.41A33 33 0 1 1 54.59 17.32" fill="none" stroke="currentColor" stroke-width="13" stroke-linecap="round"/><circle cx="73.33" cy="26.67" r="9" fill="${dot}"/></svg>`;

/* ---------- state ---------- */
const COL = { amber: ['150,90,20', '245,165,36', '255,200,90', '255,236,190'], blue: ['30,58,138', '59,130,246', '125,211,252', '224,242,254'], emerald: ['6,95,70', '16,185,129', '110,231,183', '209,250,229'], mono: ['63,63,70', '161,161,170', '228,228,231', '255,255,255'] };
const stored = await request('settings.get').catch(() => ({}));
const saved = stored?.onboarding && typeof stored.onboarding === 'object' ? stored.onboarding : {};
const HK = normalizeHotkeys(stored?.hotkeys);
const capsHtml = (spec, { drag = false, ids = [] } = {}) => hotkeyCaps(spec, { drag }).map((sym, i) => `<span class="cap"${ids[i] ? ` id="${ids[i]}"` : ''}>${esc(sym)}</span>`).join('');
const S = { app: 'Tandem', step: 0, seen: 0, name: '', color: 'amber', size: 'Default', ai: {}, signed: {}, subscriptions: [], models: [], clis: [], localState: [], pending: null, pendingText: '', playingVoice: null, main: '', moreOpen: false, keys: {}, local: {}, lite: false, voice: 'classic', reply: 'Aria', language: 'auto', autolisten: true, wake: false, wakeWord: '', brainMode: 'desktop', existing: '', projects: ['Studium', 'Fitness', 'Finanzen'], custom: '', apps: {}, perms: {}, permError: {}, micState: 'idle', chat: [], facts: [], ci: 0, ...saved };
const progress = (step = S.step) => ({ step, seen: Math.max(S.seen, step), name: S.name, color: S.color, size: S.size, voice: S.voice, reply: S.reply, language: S.language, autolisten: S.autolisten, wake: S.wake, wakeWord: S.wakeWord, brainMode: S.brainMode, existing: S.existing, projects: S.projects, apps: S.apps, chat: S.chat, facts: S.facts, ci: S.ci });
let saving = Promise.resolve();
function saveProgress(step = S.step) {
  const values = { onboarding: structuredClone(progress(step)), orbTheme: S.color, orbSize: S.size };
  saving = saving.catch(() => {}).then(() => request('settings.set', { values }));
  return saving;
}
function showError(message) {
  const alert = $('#onboarding-error');
  if (alert) { alert.textContent = message; alert.hidden = false; }
  else say(message, 5000);
}
function clearError() { const alert = $('#onboarding-error'); if (alert) { alert.textContent = ''; alert.hidden = true; } }
let mode = 'idle', speakUntil = 0;

/* ---------- LED globe (gallery #29 B) ---------- */
const SPH = (() => { const n = 520, out = [], g = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = g * i; out.push([Math.cos(a) * r, y, Math.sin(a) * r]); } return out; })();
const cl = (v, a, b) => Math.max(a, Math.min(b, v));
(() => {
  const cv = $('#globe'), ctx = cv.getContext('2d'), N = 48, grid = new Uint8Array(N * N); let spin = 0, t = 0, last = performance.now();
  const put = (x, y, l) => { const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= N || j >= N) return; const k = j * N + i; if (l > grid[k]) grid[k] = l; };
  const level = (m) => m === 'talk' ? cl(0.45 + 0.35 * Math.abs(Math.sin(t * 11.3)) * Math.abs(Math.sin(t * 2.9 + 1)) + 0.2 * Math.sin(t * 23), 0, 1) : m === 'listen' ? cl(0.35 + 0.3 * Math.abs(Math.sin(t * 4.1)), 0, 1) : m === 'think' ? 0.25 : 0.12 + 0.05 * Math.sin(t * 1.4);
  const frame = (now) => {
    const dt = RM() ? 0 : Math.min(.05, (now - last) / 1000); last = now; t += dt;
    const m = performance.now() < speakUntil ? 'talk' : mode, v = level(m), PAL = [null, ...COL[S.color].map((x) => x.split(',').map(Number))];
    const D = Math.min(2, devicePixelRatio || 1), px = Math.round(168 * D); if (cv.width !== px) cv.width = cv.height = px; /* drawn at 168, scaled by CSS for Small / Cursor */
    grid.fill(0); const cx = N / 2, cy = N / 2, rad = N * 0.36, L = 4; spin += (m === 'think' ? 1.6 : 0.32) * dt;
    const cyw = Math.cos(spin), syw = Math.sin(spin), cp = Math.cos(-0.42), sp = Math.sin(-0.42), breath = 1 + 0.015 * Math.sin(t * 1.4), wavy = m === 'talk' || m === 'listen' ? v : 0.12;
    for (const p of SPH) {
      const band = Math.sin(p[1] * 7 - t * (m === 'talk' ? 9 : 3)) * 0.5 + Math.sin(Math.atan2(p[2], p[0]) * 5 + t * 4) * 0.5, r = rad * breath * (1 + wavy * 0.16 * band);
      let X = p[0] * cyw + p[2] * syw, Z = -p[0] * syw + p[2] * cyw; const Y = p[1] * cp - Z * sp; Z = p[1] * sp + Z * cp;
      const x = cx + X * r, y = cy + Y * r;
      if (Z < -0.15) { put(x, y, 1); continue; }
      const lam = cl(-X * 0.45 - Y * 0.6 + Z * 0.66, 0, 1);
      put(x, y, cl(Math.round(1 + lam * 1.6 + Math.max(0, band) * wavy * 1.4 + (Z > 0.7 ? 0.4 : 0)), 1, L - 1));
    }
    const hr = Math.max(1, Math.round(rad * (0.17 + v * 0.07)));
    for (let y = -hr - 1; y <= hr + 1; y++) for (let x = -hr - 1; x <= hr + 1; x++) { const d = Math.hypot(x / (hr + 0.5), y / (hr + 0.5)); if (d > 1.35) continue; put(cx + x, cy + y, d < 0.55 ? L : d < 1 ? L - 1 : 2); }
    if (m === 'think') for (let i = 0; i < 10; i++) { const a = t * 3.2 - i * 0.07; put(cx + Math.cos(a) * (rad + 2), cy + Math.sin(a) * (rad + 2) * 0.96, i < 3 ? L : i < 6 ? L - 1 : 2); }
    const C = px / N; ctx.clearRect(0, 0, px, px);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const l = grid[j * N + i]; if (!l) continue; const c = PAL[l]; ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fillRect(i * C + C * .1, j * C + C * .1, C * .8, C * .8); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
let quipT;
function say(text, ms = 2600) { const q = $('#quip'); q.textContent = text; q.classList.add('on'); speakUntil = performance.now() + Math.min(ms, 400 + text.length * 45); clearTimeout(quipT); quipT = setTimeout(() => q.classList.remove('on'), ms); }

/* ---------- data ---------- */
const SUBS = [
  { k: 'claude', n: 'Claude', logo: 'claude', d: 'Anthropic subscription', host: 'claude.ai', plan: 'Claude Max', cli: { n: 'Claude Code', ver: '2.1.340', inst: 'npm install -g @anthropic-ai/claude-code' } },
  { k: 'codex', n: 'ChatGPT · Codex', logo: 'openai', d: 'Plus or Pro subscription', host: 'auth.openai.com', plan: 'ChatGPT Plus', cli: { n: 'Codex CLI', ver: null, inst: 'npm install -g @openai/codex' } },
];
/* Gemini runs on an API key (chat + Gemini Live voice); the Gemini CLI is only a harness with its own Google login. */
const GEMINI = { k: 'gemini', n: 'Gemini', logo: 'gemini', d: 'API key · for chat and Gemini Live voice', link: 'aistudio.google.com/apikey', cli: { n: 'Gemini CLI', ver: null, inst: 'npm install -g @google/gemini-cli' } };
const CLI_OWNERS = () => [...SUBS, GEMINI];
const LOGO = (f, s = 30) => `<span class="lg" style="width:${s}px;height:${s}px"><img src="assets/logos/${f}.svg" alt="" width="${Math.round(s * .64)}" height="${Math.round(s * .64)}"></span>`;
const KEYS = [['gemini', 'Gemini', 'gemini'], ['grok', 'xAI · Grok', 'grok'], ['openrouter', 'OpenRouter', 'openrouter'], ['deepseek', 'DeepSeek', 'deepseek'], ['hf', 'Hugging Face', 'hugging-face'], ['mistral', 'Mistral', 'mistral'], ['kimi', 'Kimi · Moonshot'], ['glm', 'GLM'], ['minimax', 'MiniMax'], ['mimo', 'Xiaomi MiMo'], ['opencode', 'OpenCode']];
const LOCAL = [['ollama', 'Ollama', 'Check for local models', 'ollama'], ['lmstudio', 'LM Studio', 'Not running'], ['custom', 'Custom server', 'OpenAI-compatible URL (llama.cpp, vLLM, oMLX)']];
const VOICES = [['Aria', 'Warm, calm'], ['Kai', 'Clear, quick'], ['Nova', 'Bright'], ['Atlas', 'Deep, steady']];
const PROJ = ['Studium', 'Arbeit', 'Verein', 'Fitness', 'Finanzen', 'Familie', 'Reisen', 'Side projects'];
const APPS = [['drive', 'Google Drive', '#188038', 'D', 'Search and read files'], ['gmail', 'Gmail', '#EA4335', 'M', 'Mail, several accounts'], ['outlook', 'Outlook', '#0078D4', 'O', 'Work and Uni mail'], ['gcal', 'Google Calendar', '#1A73E8', '31', 'Events and Hop links'], ['acal', 'Apple Calendar', '#FF3B30', '9', 'Through macOS'], ['slack', 'Slack', '#4A154B', '#', 'Channels and DMs'], ['whatsapp', 'WhatsApp', '#25D366', 'W', 'Read only, later'], ['github', 'GitHub', '#24292F', 'GH', 'Issues and PRs'], ['health', 'Apple Health', '#FF2D55', '♥', 'Via the iPhone app']];
const PERMS = [['mic', 'Microphone', 'So you can talk to me. Nothing is recorded unless you hold the keys or say my name.', 'mic'], ['screen', 'Screen Recording', 'So I can see what you ask about. Only when you ask.', 'screen'], ['ax', 'Accessibility', 'So I can point, click and type in apps, always after you say yes.', 'hand'], ['cal', 'Calendars', 'For Apple Calendar events.', 'cal'], ['notif', 'Notifications', 'For prepared cards and reminders. Quiet hours respected.', 'bell']];
const QUESTIONS = (n) => [
  [`Nice to meet you, ${n}. Which language should we speak?`, ['Deutsch', 'English', 'Deutsch & English'], (a) => `Preferred language: ${a}`],
  ['What do you spend most of your week on?', ['Studying', 'Work', 'Both'], (a) => `Spends the week on: ${a.toLowerCase()}`],
  ['When should I stay quiet?', ['After 22:00', 'Weekends', 'During focus blocks'], (a) => `Quiet: ${a.toLowerCase()}`],
  ['Last one: what should I take off your plate first?', ['Email replies', 'Planning my week', 'Filing invoices'], (a) => `First priority: ${a.toLowerCase()}`],
];
const speechLangFor = (answer) => {
  const low = String(answer || '').toLowerCase();
  if (low.includes('deutsch') && low.includes('english')) return 'auto';
  if (low.includes('deutsch') || low.includes('german')) return 'de-DE';
  if (low.includes('english') || low.includes('englisch')) return 'en-US';
  return 'auto';
};

async function loadIntegrationState() {
  const [auth, clis, keys, local, roles, models] = await Promise.all([
    request('auth.state'), request('harness.list', { refresh: true }), request('keys.list'),
    request('models.local'), request('models.roles'), request('models.list'),
  ]);
  S.subscriptions = auth.subs || [];
  S.signed = {
    claude: !!S.subscriptions.find((row) => row.cli?.startsWith('claude'))?.on,
    codex: !!S.subscriptions.find((row) => row.cli === 'codex')?.on,
  };
  S.ai = { ...S.signed };
  S.clis = clis;
  for (const x of CLI_OWNERS()) {
    x.cli = clis.find(c => c.k === x.k || c.k === x.k + '-code' || c.k === x.k + '-cli') || { n: x.cli.n };
  }
  S.keys = Object.fromEntries((keys || []).map((row) => [row.id, !!row.last4]));
  S.localState = local || [];
  S.local = Object.fromEntries(S.localState.map((row) => [row.k, row.state === 'running']));
  S.models = (models || []).filter((id) => typeof id === 'string' && id.includes(':'));
  const roleMap = roles.roles || roles;
  const chatRole = roleMap.chat || '';
  S.main = S.mainLbl = S.models.includes(chatRole) ? chatRole : (S.models[0] || '');
  if (STEPS[S.step]?.id === 'ai') refresh();
}

/* ---------- steps ---------- */
const wakeWord = () => (S.wakeWord && S.wakeWord.trim()) || `Hey ${S.app}`;
const first = () => (S.name.trim().split(/\s+/)[0] || '').replace(/[\/\\:]/g, '');
const brainPath = () => S.brainMode === 'existing' && S.existing ? S.existing : `~/Desktop/${first() || 'Name'}/Projekte`;
const nAI = () => Object.keys(S.ai).filter((k) => S.ai[k] && S.signed[k]).length + Object.values(S.keys).filter(Boolean).length + Object.values(S.local).filter(Boolean).length;
const STEPS = [
  { id: 'name', t: 'Welcome', ok: () => first().length > 0, quip: () => `Hi! I'm ${S.app}.`,
    h: () => `<div class="build"><div class="kicker">Setup · about 2 minutes</div><h1>Hi, I'm ${esc(S.app)}. What's your name?</h1><p class="lead">I work on your Mac, next to you: mail, calendar, notes and your projects. First, what should I call you?</p>
      <div class="blk"><label class="field"><input id="in-name" value="${esc(S.name)}" placeholder="Your first name" autocomplete="given-name" spellcheck="false" aria-label="Your first name" maxlength="40"></label>
      <div class="path" id="name-path">${ic('folder', 15)}<span>Your files will live on your Desktop:</span><code id="np">~/Desktop/<b>${esc(first() || 'Name')}</b>/Projekte</code></div>
      <p class="hint">Everything stays on this Mac. You can rename the folder later.</p></div></div>` },
  { id: 'look', t: 'My look', ok: () => true, quip: () => 'Pick a colour for me.',
    h: () => `<div class="build"><div class="kicker">Look</div><h1>How should I look on your screen?</h1><p class="lead">I sit in the ask bar while the workspace is open and follow your cursor when it's closed.</p>
      <div class="blk"><span class="lbl">Colour</span><div class="sw" role="radiogroup" aria-label="Orb colour">${Object.keys(COL).map((k) => `<button type="button" role="radio" aria-checked="${S.color === k}" class="${S.color === k ? 'on' : ''}" data-act="color" data-v="${k}" style="--c0:${COL[k][0]};--c:${COL[k][1]};--c2:${COL[k][3]}"><i></i>${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div></div>
      <div class="blk"><span class="lbl">Size</span>${seg('size', ['Default', 'Small', 'Cursor'], S.size)}<p class="hint">See it on the left. Cursor mode is a small dot that rides next to your pointer.</p></div></div>` },
  { id: 'ai', t: 'Your AI', ok: () => nAI() > 0 || S.main.includes(':'), quip: () => 'Choose a provider for chat.',
    h: () => `<div class="build"><div class="kicker">Models</div><h1>Which AI should I think with?</h1><p class="lead">Use the subscriptions you already pay for. Add as many as you like: each agent can use a different one.</p>
      <div class="blk rows">${SUBS.map((x) => { const on = S.signed[x.k], wait = S.pending === x.k; return `<div class="row">${LOGO(x.logo)}<div class="tx"><b>${x.n}${on ? `<span class="badge">${ic('check', 10, 3)}Signed in</span>` : ''}</b><span>${on ? esc(x.d) : wait ? esc(S.pendingText || 'Waiting for your browser…') : x.d}</span>
          <span class="cli">${x.cli.ver ? `<span style="color:var(--green)">${ic('check', 11, 3)} ${x.cli.n} ${x.cli.ver} found</span>` : x.cli.busy ? `<span>Installing ${x.cli.n}…</span>` : `<span style="color:var(--amber)">${x.cli.n} not installed</span>${x.cli.inst ? ` <button type="button" class="link" data-act="cli" data-v="${x.k}">${ic('download', 11)}Download</button>` : ''}`}</span></div>
        ${on ? `<button type="button" class="tog ${S.ai[x.k] ? 'on' : ''}" role="switch" aria-checked="${!!S.ai[x.k]}" aria-label="Use ${x.n}" data-act="ai" data-v="${x.k}"></button>` : wait ? `<button class="btn s sm" data-act="cancel">Cancel</button>${x.k === 'claude' ? '<input id="auth-code" type="password" placeholder="Paste code"><button class="btn s sm" data-act="code">Submit</button>' : ''}` : `<button type="button" class="btn s sm" data-act="signin" data-v="${x.k}">${ic('external', 12)}Sign in</button>`}</div>`; }).join('')}
        ${((x) => `<div class="row">${LOGO(x.logo)}<div class="tx"><b>${x.n}${S.keys.gemini ? `<span class="badge">${ic('check', 10, 3)}Key saved</span>` : ''}</b><span>${S.keys.gemini ? 'Key saved · chat and Live voice' : `${x.d} · get one at <span class="mono">${x.link}</span>`}</span>
          <span class="cli">${x.cli.ver ? `<span style="color:var(--green)">${ic('check', 11, 3)} ${x.cli.n} ${x.cli.ver} found</span> · uses its own Google sign-in` : x.cli.busy ? `<span>Installing ${x.cli.n}…</span>` : `<span style="color:var(--amber)">${x.cli.n} not installed</span> <button type="button" class="link" data-act="cli" ${x.cli.inst ? '' : 'disabled'} data-v="${x.k}">${ic('download', 11)}Download</button>`}</span></div>
        ${S.keys.gemini ? `<button type="button" class="btn t sm" data-act="gkey-x">Remove</button>` : S.gkeyOpen ? `<label class="field sm" style="width:190px"><input id="in-gkey" type="password" placeholder="Paste API key" aria-label="Gemini API key" autocomplete="off" spellcheck="false"></label><button type="button" class="btn p sm" data-act="gkey-save">Save</button>` : `<button type="button" class="btn s sm" data-act="gkey">${ic('key', 12)}Add key</button>`}</div>`)(GEMINI)}</div>
      <div class="blk"><button type="button" class="btn s sm" data-act="more" aria-expanded="${S.moreOpen}">${ic(S.moreOpen ? 'chevd' : 'chev', 14)}API keys and local models</button>
      ${S.moreOpen ? `<div class="rows" style="margin-top:10px">${KEYS.filter(([k]) => k !== 'gemini').map(([k, n, lg]) => `<div class="row" style="min-height:48px">${lg ? LOGO(lg) : `<div class="ri">${ic('key', 15)}</div>`}<div class="tx"><b>${n}</b></div>${S.keys[k] ? `<span class="ok">${drawChk(13)}Key saved</span>` : `<input type="password" id="key-${k}" autocomplete="off" aria-label="${esc(n)} API key"><button type="button" class="btn s sm" data-act="key" data-v="${k}">Add key</button>`}</div>`).join('')}
        ${LOCAL.map(([k, n, d, lg]) => `<div class="row" style="min-height:48px">${lg ? LOGO(lg) : `<div class="ri">${ic('cpu', 15)}</div>`}<div class="tx"><b>${n}</b><span>${d}</span></div>${S.local[k] ? `<span class="ok">${drawChk(13)}On</span>` : `<button type="button" class="btn s sm" data-act="local" data-v="${k}">Use</button>`}</div>`).join('')}
        <div class="row"><div class="tx"><b>Lite mode</b><span>For small local models: fewer tools, shorter answers</span></div><button type="button" class="tog ${S.lite ? 'on' : ''}" role="switch" aria-checked="${S.lite}" aria-label="Lite mode" data-act="lite"></button></div></div>` : ''}</div>
      <div class="blk"><span class="lbl">Main model</span><select id="main-model" aria-label="Main model">${S.models.length ? S.models.map(id => `<option ${S.main === id ? 'selected' : ''}>${esc(id)}</option>`).join('') : '<option value="" disabled selected>Sign in or add an API key first</option>'}</select>
      <p class="hint">${ic('lock', 12)} Your messages go to the provider you pick, under its privacy policy.</p></div></div>` },
  { id: 'voice', t: 'Voice', ok: () => true, quip: () => 'Want to hear me?',
    h: () => `<div class="build"><div class="kicker">Voice</div><h1>How should we talk?</h1><p class="lead">Hold <span class="kbd">${esc(formatHotkey(HK.talk))}</span> and speak, any time. You can switch modes later in Settings.</p>
      <div class="blk"><div class="cards c2">
        <button type="button" class="choice ${S.voice === 'classic' ? 'on' : ''}" data-act="voice" data-v="classic" aria-pressed="${S.voice === 'classic'}"><span class="tick">${S.voice === 'classic' ? drawChk(11) : ''}</span><b>${ic('mic', 15)}Classic</b><span>Speech is turned into text on this Mac, any AI answers, I read it out. Works with every model.</span></button>
        <button type="button" class="choice ${S.voice === 'live' ? 'on' : ''}" data-act="voice" data-v="live" aria-pressed="${S.voice === 'live'}"><span class="tick">${S.voice === 'live' ? drawChk(11) : ''}</span><b>${ic('sparkle', 15)}Gemini Live</b><span>Real-time conversation; interrupt me any time. ${S.keys.gemini ? 'Uses your Gemini API key.' : '<span style="color:var(--amber)">Needs a Gemini API key: add it on the previous step.</span>'}</span></button></div></div>
      <div class="blk"><span class="lbl">My voice</span><div class="cards c4">${VOICES.map(([v, d]) => `<button type="button" class="choice ${S.reply === v ? 'on' : ''}" data-act="reply" data-v="${v}" aria-pressed="${S.reply === v}"><b>${v}</b><span>${d}</span><span class="badge m" style="margin-top:6px;align-self:flex-start">${S.playingVoice === v ? 'Playing…' : `${ic('play', 9)}Play`}</span></button>`).join('')}</div></div>
      <div class="blk rows"><div class="row"><div class="tx"><b>Auto-listen</b><span>The mic opens when I ask you something</span></div><button type="button" class="tog ${S.autolisten ? 'on' : ''}" role="switch" aria-checked="${S.autolisten}" aria-label="Auto-listen" data-act="autolisten"></button></div>
        <div class="row"><div class="tx"><b>Wake word</b><span>Say “${esc(wakeWord())}” to talk. Listening for it happens on this Mac only.</span></div><button type="button" class="tog ${S.wake ? 'on' : ''}" role="switch" aria-checked="${S.wake}" aria-label="Wake word" data-act="wake"></button></div>
        ${S.wake ? `<div class="row wake"><div class="tx"><b>Your wake word</b><span>Two or three syllables work best. Avoid words you say all the time.</span></div><label class="field sm" style="width:200px"><input id="in-wake" value="${esc(wakeWord())}" maxlength="30" aria-label="Custom wake word" spellcheck="false"></label><button type="button" class="btn s sm" data-act="waketry">${ic('mic', 13)}Try it</button></div>` : ''}</div></div>` },
  { id: 'brain', t: 'Second brain', ok: () => S.brainMode === 'desktop' || !!S.existing, quip: () => `On your Desktop, ${first() || 'friend'}.`,
    h: () => `<div class="build"><div class="kicker">Your files</div><h1>Your Second Brain</h1><p class="lead">One folder for your projects, on the Desktop so you find everything in Finder. I read each project's <code>_context</code> and write only where you allow it.</p>
      <div class="blk"><div class="cards c2">
        <button type="button" class="choice ${S.brainMode === 'desktop' ? 'on' : ''}" data-act="brainmode" data-v="desktop" aria-pressed="${S.brainMode === 'desktop'}"><span class="tick">${S.brainMode === 'desktop' ? drawChk(11) : ''}</span><b>${ic('folder', 15)}Create it on the Desktop</b><span class="mono" style="font-size:12px">~/Desktop/${esc(first() || 'Name')}/Projekte</span><span class="badge b" style="margin-top:6px;align-self:flex-start">Recommended</span></button>
        <button type="button" class="choice ${S.brainMode === 'existing' ? 'on' : ''}" data-act="brainmode" data-v="existing" aria-pressed="${S.brainMode === 'existing'}"><span class="tick">${S.brainMode === 'existing' ? drawChk(11) : ''}</span><b>${ic('folder', 15)}Use a folder I have</b><span>${S.existing ? `<span class="mono" style="font-size:12px">${esc(S.existing)}</span>` : 'Obsidian vault, iCloud folder…'}</span>${S.brainMode === 'existing' ? `<span class="btn s sm" style="margin-top:6px;align-self:flex-start" data-act="choose">Choose folder…</span>` : ''}</button></div></div>
      <div class="blk"><span class="lbl">Start with these projects</span><div class="chips">${PROJ.concat(S.projects.filter((p) => !PROJ.includes(p))).map((p) => `<button type="button" class="chip ${S.projects.includes(p) ? 'on' : ''}" data-act="proj" data-v="${esc(p)}" aria-pressed="${S.projects.includes(p)}">${S.projects.includes(p) ? ic('check', 12, 2.6) : ic('plus', 12)}${esc(p)}</button>`).join('')}
        <label class="field sm" style="width:170px;height:32px;border-radius:16px"><input id="in-proj" placeholder="+ Add your own" aria-label="Add a project" maxlength="30"></label></div>
      <div class="tree" id="tree">${treeHtml()}</div>
      <p class="hint">${ic('brain', 12)} My own notes, rules and prepared cards live separately in <code>~/${esc(S.app)}/</code>.</p></div></div>` },
  { id: 'apps', t: 'Your apps', opt: true, ok: () => true, quip: () => 'Connect what you use. Or later.',
    h: () => `<div class="build"><div class="kicker">Optional</div><h1>Connect your apps</h1><p class="lead">I read what comes in, sort it and prepare replies. Nothing is sent without your click.</p>
      <div class="blk rows">${APPS.map(([k, n, c, t, d]) => `<div class="row"><span class="tile" style="background:${c};width:32px;height:32px;border-radius:8px">${t}</span><div class="tx"><b>${n}</b><span>${d}</span></div>${S.apps[k] === 2 ? `<span class="ok">${drawChk(13)}Connected</span>` : S.apps[k] === 1 ? `<span class="ok" style="color:var(--muted)">Waiting for the browser…</span>` : `<button type="button" class="btn s sm" data-act="app" data-v="${k}">Connect</button>`}</div>`).join('')}</div></div>` },
  { id: 'perms', t: 'Permissions', ok: () => true, quip: () => 'Only what you choose.',
    h: () => `<div class="build"><div class="kicker">macOS</div><h1>A few permissions</h1><p class="lead">macOS asks once for each. You can turn any of them off in System Settings.</p>
      <div class="blk rows">${PERMS.map(([k, n, d, i]) => `<div class="row"><div class="ri">${ic(i, 16)}</div><div class="tx"><b>${n}</b><span>${d}${S.permError[k] ? ` <span style="color:var(--amber)">· ${esc(S.permError[k])}</span>` : ''}</span></div>${S.perms[k] === 'granted' || S.perms[k] === true ? `<span class="ok">${drawChk(13)}Allowed</span>` : `<button type="button" class="btn s sm" data-act="perm" data-v="${k}">${S.perms[k] === 'denied' ? 'Open Settings' : 'Allow'}</button>`}</div>`).join('')}</div></div>` },
  { id: 'you', t: 'About you', opt: true, ok: () => true, quip: () => 'Four quick questions.',
    h: () => { const Q = QUESTIONS(first() || 'friend'), q = Q[S.ci];
      return `<div class="build"><div class="kicker">Getting to know you · ${Math.min(S.ci + 1, Q.length)} of ${Q.length}</div><h1>Four quick questions</h1><p class="lead">So my language and first drafts already sound right. Answer by tapping, typing, or holding <span class="kbd">${esc(formatHotkey(HK.talk))}</span>.</p></div>
      <div class="chat" id="chat">${S.chat.map(([who, tx]) => `<div class="msg ${who === 'me' ? 'me' : ''}">${who === 'me' ? '' : `<span class="av" style="color:rgb(var(--orb))">${RING(26)}</span>`}<p>${esc(tx)}</p></div>`).join('')}</div>
      ${q ? `<div class="blk"><div class="chips">${q[1].map((a) => `<button type="button" class="chip" data-act="answer" data-v="${esc(a)}">${esc(a)}</button>`).join('')}</div><label class="field sm" style="margin-top:10px"><input id="in-answer" placeholder="Or type your answer and press Enter" aria-label="Your answer" maxlength="200"></label></div>` : ''}
      ${S.facts.length ? `<div class="facts"><span class="lbl">What I'll remember</span>${S.facts.map((f) => `<div class="fact">${ic('brain', 13)}${esc(f)}</div>`).join('')}</div>` : ''}`; } },
  { id: 'keys', t: 'Shortcuts', ok: () => true, quip: () => `Try it: hold ${formatHotkey(HK.talk)}.`,
    h: () => `<div class="build"><div class="kicker">Shortcuts</div><h1>Your shortcuts</h1><p class="lead">These are your active shortcuts. Try the first one now or test your microphone directly.</p>
      <div class="blk keys">
        <div class="key"><div class="caps">${capsHtml(HK.talk, { ids: ['k-talk-0', 'k-talk-1'] })}</div><b>Hold to talk</b><span>Release to send. Press <span class="kbd">${esc(formatHotkey(HK.talk))}</span> together now.</span><div class="meter" id="meter" aria-hidden="true">${'<i></i>'.repeat(24)}</div><button type="button" class="btn s sm" style="margin-top:8px" data-act="mictest">${ic('mic', 12)}${S.micState === 'active' ? 'Stop mic test' : 'Test microphone'}</button></div>
        <div class="key"><div class="caps">${capsHtml(HK.type)}</div><b>Type to me</b><span>Opens the ask bar wherever you are.</span></div>
        <div class="key"><div class="caps">${capsHtml(HK.workspace)}</div><b>Open or close the workspace</b><span>When it's closed, I follow your cursor.</span></div>
        <div class="key"><div class="caps">${capsHtml(HK.area, { drag: true })}</div><b>Ask about an area</b><span>Draw a box on screen, then ask.</span></div></div>
      <p class="hint" id="heard"></p></div>` },
  { id: 'done', t: 'Ready', ok: () => true, quip: () => `Ready when you are, ${first() || 'friend'}.`,
    h: () => `<div class="build"><div class="kicker">All set</div><h1>Find me up here</h1><p class="lead">I live in your menu bar. Click the ring to open the workspace, or just hold <span class="kbd">${esc(formatHotkey(HK.talk))}</span> and talk.</p>
      <div class="menubar" aria-hidden="true"><b style="color:var(--text)"></b><span>File</span><span>Edit</span><span>View</span><span class="sp"></span><span class="me">${RING(15)}</span><span>${ic('screen', 14)}</span><span>Fri 11 Dec 09:41</span></div>
      <div class="rows recap">${[['Name', esc(first())], ['Second Brain', `<code class="mono">${esc(brainPath())}</code> · ${S.projects.length} projects`], ['AI', `${nAI()} connected · main ${esc(S.mainLbl || (SUBS.find((x) => x.k === S.main) || {}).n || '')}`], ['Voice', `${S.voice === 'live' ? 'Gemini Live' : 'Classic'} · ${S.reply}`], ['Apps', `${Object.values(S.apps).filter((v) => v === 2).length} connected`], ['Remembered', `${S.facts.length} facts`]].map(([k, v]) => `<div class="row" style="min-height:44px"><div class="tx"><span>${k}</span></div><b style="font-size:13px;font-weight:550">${v}</b></div>`).join('')}</div></div>` },
];

function seg(act, opts, cur) { return `<div class="seg" role="radiogroup" data-seg="${act}">${opts.map((o) => `<button type="button" role="radio" aria-checked="${o === cur}" class="${o === cur ? 'on' : ''}" data-act="seg-${act}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}<i class="pill"></i></div>`; }
function placePills(anim) { $$('.seg').forEach((s) => { const on = $('button.on', s), p = $('.pill', s); if (!on) { p.style.display = 'none'; return; } if (!anim) p.style.transition = 'none'; p.style.width = on.offsetWidth + 'px'; p.style.transform = `translateX(${on.offsetLeft - 2}px)`; if (!anim) { void p.offsetWidth; p.style.transition = ''; } }); }
function treeHtml(fresh) {
  const root = brainPath().replace(/\/$/, ''), parts = root.split('/');
  return `<div class="d">${esc(parts.slice(0, -1).join('/'))}/</div><div class="d" style="padding-left:14px">${esc(parts[parts.length - 1])}/ <span class="n">your Second Brain</span></div>` +
    S.projects.map((p) => `<div class="${fresh === p ? 'new' : ''}" style="padding-left:28px"><span class="d">${esc(p)}/</span><span class="n">_context/ · _research/ · _raw/</span></div>`).join('');
}

/* ---------- render ---------- */
function render(dir = 0) {
  const st = STEPS[S.step]; S.seen = Math.max(S.seen, S.step);
  $('#body').innerHTML = st.h(); $('#scroll').scrollTop = 0;
  $('#steps').innerHTML = STEPS.map((x, i) => `<li class="${i === S.step ? 'cur' : i < S.step || i <= S.seen && STEPS[i].ok() && i !== S.step ? 'done' : ''}"><button type="button" data-go="${i}" ${i > S.seen ? 'disabled' : ''} ${i === S.step ? 'aria-current="step"' : ''}><span class="dot">${i < S.step || (i <= S.seen && i !== S.step) ? ic('check', 10, 3.4) : ''}</span>${x.t}${x.opt ? '<span class="opt">optional</span>' : ''}</button></li>`).join('');
  const left = STEPS.length - 1 - S.step; $('#time').textContent = left ? `About ${Math.max(1, Math.round(left * 0.25))} min left` : 'Done';
  $('#back').style.visibility = S.step ? 'visible' : 'hidden';
  $('#skip').hidden = !st.opt;
  const nx = $('#next'); nx.textContent = S.step === 0 ? 'Continue' : S.step === STEPS.length - 1 ? `Open ${S.app}` : 'Continue'; nx.disabled = !st.ok();
  if (!RM()) $$('.build > *').forEach((e, i) => { e.style.animationDelay = (i * 40) + 'ms'; });
  placePills(false); applySize();
  if (dir !== 'keep') say(st.quip());
  if (st.id === 'ai' && dir !== 'keep') loadIntegrationState().catch(e => showError(e.message));
  if (st.id === 'perms' && dir !== 'keep') refreshPermissions().catch(() => {});
  if (st.id !== 'keys') stopMicTest();
  if (st.id === 'name') { const i = $('#in-name'); setTimeout(() => i && i.focus(), 60); }
  mode = st.id === 'keys' ? 'idle' : mode;
  document.documentElement.style.setProperty('--orb', COL[S.color][1]);
}
const refresh = () => { const y = $('#scroll').scrollTop; render('keep'); $('#scroll').scrollTop = y; $$('.build > *').forEach((e) => { e.style.animation = 'none'; }); };
async function go(i) {
  if (i < 0 || i >= STEPS.length) return;
  clearError();
  try { await saveProgress(i); }
  catch (error) { showError(`Setup progress could not be saved: ${error.message || error}`); return; }
  S.step = i; S.seen = Math.max(S.seen, i); render(1);
}

/* ---------- actions ---------- */
const A = {
  color: (v) => { S.color = v; refresh(); say(v === 'mono' ? 'Very serious. I like it.' : `${v[0].toUpperCase() + v.slice(1)} it is.`, 1600); },
  'seg-size': (v) => { S.size = v; segMove(); applySize(); say(v === 'Cursor' ? 'Tiny, right next to your pointer.' : v === 'Small' ? 'A bit smaller.' : 'Full size.', 1600); },
  ai: (v) => { S.ai[v] = !S.ai[v]; refresh(); },
  signin: async (v) => {
    const sub = S.subscriptions.find(row => v === 'claude' ? row.cli?.startsWith('claude') : row.cli === 'codex');
    if (!sub) throw new Error('Sign-in is unavailable.');
    clearError();
    S.pending = v;
    S.pendingText = 'Starting sign-in…';
    refresh();
    try { await request('auth.login', { provider: sub.k }); }
    catch (e) { S.pending = null; S.pendingText = ''; refresh(); throw e; }
  },
  cancel: async () => { await request('auth.cancel'); S.pending = null; S.pendingText = ''; refresh(); },
  code: async () => { const code = $('#auth-code').value.trim(); if (code) await request('auth.code', { code }); },
  gkey: () => { S.gkeyOpen = true; refresh(); setTimeout(() => $('#in-gkey')?.focus(), 0); },
  'gkey-save': async () => {
    const input = $('#in-gkey');
    await request('keys.set', { id: 'gemini', value: input.value.trim() });
    input.value = '';
    S.gkeyOpen = false;
    await loadIntegrationState();
  },
  'gkey-x': async () => { await request('keys.delete', { id: 'gemini' }); S.voice = 'classic'; await loadIntegrationState(); },
  cli: async (v) => {
    const c = CLI_OWNERS().find(x => x.k === v).cli;
    if (!c.inst || !window.confirm(`Install ${c.n}?\n${c.inst}`)) return;
    c.busy = true; refresh();
    try { await request('harness.install', { name: c.k, command: c.inst, approved: true }); }
    finally { await loadIntegrationState(); }
  },
  more: () => { S.moreOpen = !S.moreOpen; refresh(); },
  key: async (id) => {
    const field = $('#key-' + id);
    if (!field.value.trim()) return field.focus();
    await request('keys.set', { id, value: field.value.trim() });
    field.value = '';
    await loadIntegrationState();
  },
  local: async () => { await loadIntegrationState(); },
  lite: () => { S.lite = !S.lite; refresh(); },
  voice: (v) => { if (v === 'live' && !S.keys.gemini) return go(2); S.voice = v; refresh(); },
  reply: (v) => {
    const line = `Hi ${first() || 'there'}, I'm ${v}.`;
    S.reply = v;
    S.playingVoice = v;
    refresh();
    say(line, 2400);
    clearTimeout(window._vpT);
    window._vpT = setTimeout(() => { if (S.playingVoice === v) { S.playingVoice = null; if (STEPS[S.step]?.id === 'voice') refresh(); } }, 2400);
    if (window.__TAURI__) {
      native('sidecar_send', { msg: { type: 'ob_voice_preview', voice: v, text: line } }).catch(() => {});
    } else if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(line);
        u.onend = u.onerror = () => { if (S.playingVoice === v) { S.playingVoice = null; if (STEPS[S.step]?.id === 'voice') refresh(); } };
        window.speechSynthesis.speak(u);
      } catch {}
    }
  },
  autolisten: () => { S.autolisten = !S.autolisten; refresh(); },
  wake: () => { S.wake = !S.wake; refresh(); },
  waketry: () => say('Try your wake word after setup with microphone access enabled.'),
  brainmode: (v) => { S.brainMode = v; refresh(); },
  choose: async () => { const path = await native('pick_folder', { title: 'Choose your Second Brain', start: null }); if (path) { S.existing = path; refresh(); } },
  proj: (v) => { const i = S.projects.indexOf(v); if (i >= 0) S.projects.splice(i, 1); else S.projects.push(v); const y = $('#scroll').scrollTop; render('keep'); $$('.build > *').forEach((e) => { e.style.animation = 'none'; }); $('#tree').innerHTML = treeHtml(i < 0 ? v : null); $('#scroll').scrollTop = y; },
  app: () => showError('Account linking is unavailable in this build. You can continue without connecting apps.'),
  perm: async (v) => {
    const kind = v === 'ax' ? 'accessibility' : v;
    if (!['mic', 'screen', 'accessibility'].includes(kind)) return showError('Manage this permission in System Settings.');
    delete S.permError[v];
    const state = await native('perm_request', { kind });
    const raw = state?.[kind];
    if (raw === 'granted' || raw === true) S.perms[v] = 'granted';
    else if (raw === 'denied' || raw === false) { S.perms[v] = 'denied'; S.permError[v] = 'Denied in macOS Privacy Settings'; }
    else { S.perms[v] = 'unknown'; S.permError[v] = 'Check macOS System Settings'; }
    refresh();
  },
  mictest: async () => {
    if (S.micState === 'active') { stopMicTest(); refresh(); return; }
    await startMicTest();
  },
  answer: (v) => answer(v),
};
function applySize() { $('#orbwrap').dataset.size = S.size; $('#szcap').textContent = STEPS[S.step].id === 'look' ? { Default: 'Default · 58 px on screen', Small: 'Small · 40 px', Cursor: 'Cursor · a 14 px dot beside your pointer' }[S.size] : ''; }
function segMove() { const y = $('#scroll').scrollTop; $$('.seg').forEach((s) => { const k = s.dataset.seg, cur = k === 'size' ? S.size : S.mainLbl; $$('button', s).forEach((b) => { const on = b.dataset.v === cur; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); }); placePills(true); $('#scroll').scrollTop = y; }
async function answer(v) {
  const Q = QUESTIONS(first() || 'friend'), q = Q[S.ci]; if (!q || !v.trim()) return;
  if (S.ci === 0) {
    S.language = speechLangFor(v);
    native('sidecar_send', { msg: { type: 'ob_lang', lang: S.language } }).catch(() => {});
  }
  await request('memory.note', { text: q[2](v), source: 'onboarding' });
  if (!S.chat.length) S.chat.push(['ai', q[0]]);
  S.chat.push(['me', v]); S.facts.push(q[2](v)); S.ci++; mode = 'think'; refresh();
  const nq = Q[S.ci];
  setTimeout(() => { mode = 'idle'; if (nq) S.chat.push(['ai', nq[0]]); else S.chat.push(['ai', `Got it. I'll keep that in my notes, ${first() || 'friend'}.`]); if (STEPS[S.step].id === 'you') { refresh(); say(nq ? 'Next one.' : 'Thanks!', 1400); } }, 700);
}
document.addEventListener('pointerdown', (e) => { const b = e.target.closest('.btn.p, .choice, .chip'); if (b && !b.disabled && !RM()) { const h = document.createElement('i'); h.className = 'halo'; b.append(h); setTimeout(() => h.remove(), 460); } });
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]'); if (g) { go(+g.dataset.go); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const k = a.dataset.act; if (A[k]) {
    e.preventDefault();
    Promise.resolve(A[k](a.dataset.v)).then(() => saveProgress()).catch((error) => showError(error.message || String(error)));
  }
});
let saveTimer;
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveProgress().catch((error) => showError(error.message || String(error))), 250); };
document.addEventListener('input', (e) => {
  if (e.target.id === 'in-wake') { S.wakeWord = e.target.value; const sp = e.target.closest('.rows').querySelector('.row:nth-child(2) .tx span'); if (sp) sp.textContent = `Say “${wakeWord()}” to talk. Listening for it happens on this Mac only.`; saveSoon(); return; }
  if (e.target.id === 'in-name') { S.name = e.target.value; mode = 'listen'; clearTimeout(window._lt); window._lt = setTimeout(() => { mode = 'idle'; }, 700); $('#np').textContent = `~/Desktop/${first() || 'Name'}/Projekte`; $('#next').disabled = !STEPS[0].ok(); $$('#steps li')[0].classList.toggle('done', false); saveSoon(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'in-proj') { const v = e.target.value.trim().replace(/[\/\\:]/g, ''); if (v && !S.projects.includes(v)) { A.proj(v); setTimeout(() => $('#in-proj')?.focus(), 0); } return; }
  if (e.key === 'Enter' && e.target.id === 'in-answer') { answer(e.target.value).then(() => saveProgress()).catch(e => showError(e.message)); setTimeout(() => $('#in-answer')?.focus(), 0); return; }
  if (e.key === 'Enter' && e.target.id === 'in-name') { if (STEPS[0].ok()) go(1); return; }
  if (STEPS[S.step].id === 'keys') keyTry(e, true);
});
document.addEventListener('keyup', (e) => { if (STEPS[S.step].id === 'keys') keyTry(e, false); });
let held = false, micStream = null, micCtx = null, micRaf = 0;
const TALK_DOM_KEYS = hotkeyDomKeys(HK.talk);

async function refreshPermissions() {
  if (!window.__TAURI__) return;
  const status = await native('perm_status').catch(() => null);
  if (!status || typeof status !== 'object') return;
  if (status.mic != null) S.perms.mic = status.mic === true || status.mic === 'granted' ? 'granted' : 'denied';
  if (status.screen != null) S.perms.screen = status.screen === true || status.screen === 'granted' ? 'granted' : 'denied';
  if (status.accessibility != null) S.perms.ax = status.accessibility === true || status.accessibility === 'granted' ? 'granted' : 'denied';
  if (STEPS[S.step]?.id === 'perms') refresh();
}

function stopMicTest() {
  if (micRaf) { cancelAnimationFrame(micRaf); micRaf = 0; }
  if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  if (micCtx) { micCtx.close().catch(() => {}); micCtx = null; }
  S.micState = 'idle';
  $$('#meter i').forEach((b) => { b.style.height = '3px'; });
}

async function startMicTest() {
  clearError();
  if (!navigator.mediaDevices?.getUserMedia) {
    showError('Microphone input is unavailable in this environment.');
    return;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    micCtx = new AudioCtx();
    const src = micCtx.createMediaStreamSource(micStream);
    const analyser = micCtx.createAnalyser();
    analyser.fftSize = 128;
    src.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount);
    S.micState = 'active';
    mode = 'listen';
    refresh();
    const heardEl = $('#heard');
    if (heardEl) heardEl.textContent = 'Microphone active — speak to verify live audio input.';
    const tick = () => {
      if (S.micState !== 'active') return;
      analyser.getByteFrequencyData(bins);
      const bars = $$('#meter i');
      bars.forEach((b, i) => {
        const v = bins[i % bins.length] / 255;
        b.style.height = `${Math.round(3 + v * 18)}px`;
      });
      micRaf = requestAnimationFrame(tick);
    };
    micRaf = requestAnimationFrame(tick);
  } catch (err) {
    stopMicTest();
    showError(`Microphone access denied or unavailable: ${err?.message || err}`);
  }
}

function keyTry(e, down) {
  const c0 = $('#k-talk-0'), c1 = $('#k-talk-1');
  if (!c0 || !c1) return;
  if (e.key === TALK_DOM_KEYS[0]) c0.classList.toggle('down', down);
  if (e.key === TALK_DOM_KEYS[1]) c1.classList.toggle('down', down);
  const both = c0.classList.contains('down') && c1.classList.contains('down');
  if (both && !held) {
    held = true;
    mode = 'listen';
    say('Shortcut held', 1200);
  }
  if (!both && held) {
    held = false;
    mode = 'idle';
    const h = $('#heard');
    if (h) h.innerHTML = `${ic('check', 12, 2.6)} Shortcut ${esc(formatHotkey(HK.talk))} detected.`;
    say('Perfect.', 1400);
  }
}
$('#next').onclick = async () => {
  const st = STEPS[S.step]; if (!st.ok()) return;
  clearError();
  try {
    clearTimeout(saveTimer);
    if (st.id === 'look') await native('sidecar_send', { msg: { type: 'ob_size', size: S.size.toLowerCase() } });
    if (st.id === 'ai' && $('#main-model').value) {
      S.main = S.mainLbl = $('#main-model').value;
      await request('models.set_role', { role: 'chat', model: S.main });
    }
    if (st.id === 'voice') {
      await native('sidecar_send', { msg: { type: 'ob_voicemode', mode: S.voice } });
      await native('sidecar_send', { msg: { type: 'ob_autolisten', on: S.autolisten } });
      await native('sidecar_send', { msg: { type: 'ob_wake', on: S.wake, name: S.wakeWord } });
    }
    if (st.id === 'brain') {
      const args = { name: S.name.trim(), projects: S.projects };
      if (S.brainMode === 'existing') args.existing = S.existing;
      const result = await request('workspace.create', args);
      S.existing = result.root;
    }
    if (S.step === STEPS.length - 1) {
      await request('onboarding.finish', { name: S.name.trim() });
      await native('sidecar_send', { msg: { type: 'ob_done' } }).catch(() => {});
      await native('set_onboarding_open', { open: false }).catch(() => {});
      location.href = '../index.html';
      return;
    }
    await go(S.step + 1);
  } catch (error) { showError(error.message || String(error)); }
};
$('#back').onclick = () => go(S.step - 1);
$('#skip').onclick = () => go(S.step + 1);

document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
const setApp = (n) => { S.app = n; $$('.pn').forEach((e) => { e.textContent = n; }); document.title = `Welcome to ${n}`; };
$('#logo').innerHTML = RING(18);
on('auth', ({ phase, text, error }) => {
  if (phase === 'status' && text) {
    S.pendingText = text;
    if (STEPS[S.step]?.id === 'ai') refresh();
    return;
  }
  if (phase === 'browser') {
    S.pendingText = 'Waiting for your browser…';
    if (STEPS[S.step]?.id === 'ai') refresh();
    return;
  }
  if (!['done', 'error'].includes(phase)) return;
  S.pending = null;
  S.pendingText = '';
  if (phase === 'error' && error) showError(error);
  loadIntegrationState().catch(e => showError(e.message));
});
const q = new URLSearchParams(location.search);
if (q.get('name')) S.name = q.get('name');
if (saved.step > 2) await loadIntegrationState().catch(e => showError(e.message));
setApp('Tandem'); S.step = Math.min(STEPS.length - 1, +(q.get('step') ?? saved.step ?? 0)); S.seen = Math.max(S.step, saved.seen || 0); render(1);
native('set_onboarding_open', { open: true }).catch(() => {});
window.addEventListener('resize', () => placePills(false));
