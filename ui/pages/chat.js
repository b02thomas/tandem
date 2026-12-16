// Agent Chat: one thread per agent; sending goes through chat.send, the reply arrives from the brain.
import { J } from '../core.js';
import { apply, on, read, refresh, request, watch } from '../brain.js';

const { ic, esc, $ } = J;

// Messages per agent, from the brain (entity `message`).
Object.defineProperty(J, 'threads', { get: () => Object.groupBy(read('message'), (m) => m.agent) });
J.typing = null;
J.chatStreams = Object.create(null);
J.chatRunThreads = Object.create(null);
const nameOf = (id) => id === 'me' ? (J.profile?.name || 'You') : (J.allAgents.find((a) => a.id === id) || { name: id }).name;
const current = () => J.allAgents.find((x) => x.id === J.S.agent) || J.agents[0];
// The run each agent's DM has open (chat.send answers with its runId), for Stop (runs.cancel).
J.agentRuns = Object.create(null);
function briefingCardHtml(b) {
  const cells = (b.cells || []).map((c) => `<div class="tcard-cell"><span class="k">${esc(c.k)}</span><span class="v">${esc(c.v)}</span><span class="d">${esc(c.d)}</span></div>`).join('');
  return `<div class="tcard">
    <div class="tcard-h"><span class="tcard-ic">${ic('sparkles', 16)}</span><div class="meta"><small>${esc(b.eyebrow || 'Morning Briefing · Automation')}</small><b>${esc(b.title || 'Dein Tagesüberblick')}</b></div><span class="pill">Briefing</span></div>
    <div class="tcard-sum"><div class="box">${esc(b.summary || '')}</div></div>
    ${cells ? `<div class="tcard-grid-wrap"><div class="row" style="justify-content:space-between"><span class="small semi">${esc(b.gridTitle || 'Heute im Überblick')}</span><span class="pill">BRIEFING</span></div><div class="tcard-grid">${cells}</div></div>` : ''}
    <div class="tcard-act"><button class="btn" data-act="brief-dismiss" title="Schließen">${ic('x', 14)}</button><button class="btn" data-go="ready">${ic('sparkles', 13)}Prepared</button><button class="tcard-cta" data-act="brief-speak" data-text="${esc(b.speech || b.summary || '')}">${ic('play', 14)}Briefing anhören <span class="kbd" style="background:rgba(0,0,0,.12);color:inherit;box-shadow:none">⌘↵</span></button></div>
    <div class="tcard-foot"><span>${ic('shield', 11)} Read-only Update · Schreibaktionen warten in Prepared for you</span><span class="mono">${esc(b.file || 'Workflows/daily-brief')}</span></div>
  </div>`;
}
function videoInlineHtml(v) {
  return `<div class="vid-inline">
    ${v.src ? `<video controls preload="metadata" src="${esc(v.src)}"></video>` : `<div style="aspect-ratio:16/9;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;text-align:center;background:linear-gradient(145deg,#0d111d,#141022)"><b style="font-size:15px">${esc(v.title || 'Tandem Video')}</b><span class="tiny muted" style="margin-top:6px">${esc(v.caption || 'Video bereit zum Abspielen')}</span></div>`}
    <div class="vid-inline-bar"><span><b>${esc(v.title || 'Video')}</b></span>${v.speech ? `<button class="btn xs" data-act="brief-speak" data-text="${esc(v.speech)}">${ic('play', 11)}Stimme</button>` : ''}</div>
  </div>`;
}
function msgHtml(m) {
  if (m.day) return `<div class="daysep">${esc(m.day)}</div>`;
  const a = m.who === 'me' ? { id: 'me' } : J.agents.find((x) => x.id === m.who) || J.agents[0];
  const txt = esc(m.text).replace(/@([A-ZÄÖÜa-zäöü][\wäöü-]*(?: Coach)?)/g, '<span class="at">@$1</span>');
  let card = '';
  if (m.card) {
    const l = J.lanes.find((x) => x.id === m.card.lane) || { status: 'running', pct: 30 };
    const ag = J.agents.find((x) => x.id === m.card.agent) || J.agents[0];
    card = `<div class="subcard"><div class="row">${J.avatar(ag, 22)}<b style="font-size:12.5px" class="sp">${esc(ag.name)} · Parallel Subagent</b><span class="pill ${l.status === 'done' ? 'g' : 'a'}">${l.status === 'done' ? 'Done' : 'Running'}</span></div>
      <div class="small">${esc(m.card.title)}</div><div class="bar ${l.status === 'done' ? 'g' : ''}"><i style="width:${l.pct}%"></i></div>
      <div class="row tiny muted">${ic('shield', 11)}<span class="sp">${esc(ag.sandbox || 'Strands Box')}</span>${l.status === 'done' && m.card.go ? `<button class="btn xs" data-go="${m.card.go}" ${m.card.thread ? `data-thread="${m.card.thread}"` : ''}>Open result ${ic('arrow', 10)}</button>` : ''}</div></div>`;
  }
  const extra = (m.briefing ? briefingCardHtml(m.briefing) : '') + (m.video ? videoInlineHtml(m.video) : '');
  return `<div class="msg ${m.who === 'me' ? 'me' : ''}"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(nameOf(m.who))}</b><span>${m.t}</span></div>${m.text ? `<div class="m-text">${txt}</div>` : ''}${m.steps ? `<div class="steps">${m.steps.map((s) => `<span class="step">${ic('check', 11, 2.4)}${esc(s)}</span>`).join('')}</div>` : ''}${card}${extra}</div></div>`;
}
J.msgHtml = msgHtml;
function handoff(text, source) {
  for (const agent of J.agents.filter((item) => item.id !== source).sort((a, b) => b.name.length - a.name.length)) {
    const needle = '@' + agent.name;
    const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
    if (index < 0 || (index > 0 && !/\s/.test(text[index - 1]))) continue;
    const end = index + needle.length;
    if (end < text.length && !/[\s,.:;!?]/.test(text[end])) continue;
    const task = (text.slice(0, index) + text.slice(end)).trim();
    if (task) return { target: agent.id, task };
  }
  return null;
}
const SLASH_COMMANDS = [
  { cmd: '/briefing', desc: 'Morning Briefing Karte im Chat anzeigen' },
  { cmd: '/browser ', desc: 'B3 Browser-Sheet im Chat öffnen (z.B. /browser https://...)' },
  { cmd: '/clear', desc: 'Chat-Verlauf dieses Agenten leeren' },
  { cmd: '/dream', desc: 'Memory-Dreaming & Konsolidierung jetzt ausführen' },
  { cmd: '/status', desc: 'Aktives Modell, Voice-Modus, Apps & Ziele anzeigen' },
  { cmd: '/screen ', desc: 'Freefall Screen-Agent direkt starten (z.B. /screen Öffne Safari)' },
  { cmd: '/automations', desc: 'Automations & Zeitpläne öffnen' },
  { cmd: '/help', desc: 'Alle verfügbaren /commands anzeigen' },
];
J.slashCommands = SLASH_COMMANDS;
J.browserSheet = null;
function openBrowserSheet(url, status = 'Agent Browser') {
  const safeUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  J.browserSheet = { url: safeUrl, status };
  J.renderStage(true);
}
function closeBrowserSheet() {
  if (!J.browserSheet) return;
  J.browserSheet = null;
  J.renderStage(true);
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && J.browserSheet) closeBrowserSheet(); });
function greetingText() {
  const h = new Date().getHours();
  const sal = h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
  const name = (J.profile?.name || '').trim();
  return name ? `${sal}, ${name}` : sal;
}
function localNote(agentId, text) {
  const now = new Date().toTimeString().slice(0, 5);
  return apply({ entity: 'message', op: 'insert', data: { id: 'msg_' + J.uid(), agent: agentId, who: agentId, t: now, text } });
}
async function runSlashCommand(id, raw) {
  const trimmed = raw.trim();
  const [cmd, ...rest] = trimmed.split(/\s+/);
  const arg = rest.join(' ').trim();
  if (cmd === '/briefing') {
    const events = read('event').length;
    const threads = read('thread').filter((t) => t.unread).length;
    const cards = read('card').filter((c) => !c.done).length;
    const autos = read('automation').filter((a) => a.on).length;
    const now = new Date().toTimeString().slice(0, 5);
    const summary = `${greetingText()} — ${events} Termine im Kalender, ${threads} ungelesene Nachrichten und ${cards} vorbereitete Karten warten auf dich.`;
    await apply({
      entity: 'message', op: 'insert',
      data: {
        id: 'msg_' + J.uid(), agent: id, who: id, t: now, text: '',
        briefing: {
          eyebrow: `Morning Briefing · ${now}`,
          title: `${events} Termine · ${threads} ungelesen · ${cards} Prepared`,
          summary,
          speech: summary,
          gridTitle: 'Heute im Überblick',
          cells: [
            { k: 'Kalender', v: `${events} Termine`, d: 'Synchronisiert aus deinen Konten' },
            { k: 'Unified Inbox', v: `${threads} Ungelesen`, d: 'Deterministische Triage aktiv' },
            { k: 'Automations', v: `${autos} Aktiv`, d: 'Inkl. Morning Brief & Dreaming' },
          ],
          file: 'Workflows/daily-brief',
        },
      },
    });
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/browser') {
    openBrowserSheet(arg || 'https://example.com', 'B3 Browser · Tandem bereit');
    return true;
  }
  if (cmd === '/clear') {
    await request('chat.clear', { agent: id });
    await refresh('message');
    J.renderStage(true);
    J.toast({ kind: 'ok', title: 'Chat geleert' });
    return true;
  }
  if (cmd === '/dream') {
    J.typing = id; J.thinkLbl = 'dreaming · consolidating memory'; J.renderStage(true);
    try {
      const res = await request('memory.dream', {});
      await localNote(id, `Dreaming abgeschlossen: ${res?.summary || res?.status || 'Memory/buffer.md konsolidiert.'}`);
    } catch (e) {
      await localNote(id, `Dreaming Hinweis: ${e?.message || String(e)}`);
    } finally {
      J.typing = null; await refresh('message'); J.renderStage(true);
    }
    return true;
  }
  if (cmd === '/status') {
    const ag = J.agents.find((x) => x.id === id) || J.agents[0];
    const apps = Object.keys(J.conn || {}).length;
    const autos = read('automation').filter((a) => a.on).length;
    await localNote(id, `Status · ${J.profile?.workspaceTitle || 'Tandem'}\n• Agent: ${ag?.name || 'Tandem'} (${ag?.model || 'default'})\n• Verbundene Apps: ${apps}\n• Aktive Automations: ${autos}\n• Voice Hotkey: ${$('#ask-talk-kbd')?.textContent || '⌥⌘ talk'}`);
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/automations') { J.go('automations'); return true; }
  if (cmd === '/help') {
    await localNote(id, `Verfügbare Befehle:\n${SLASH_COMMANDS.map((c) => `• ${c.cmd.trim()} — ${c.desc}`).join('\n')}`);
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/screen') {
    if (!arg) { J.toast({ kind: 'warn', title: 'Screen-Aufgabe fehlt', body: 'Beispiel: /screen Suche in Safari nach...' }); return true; }
    return false; // pass through to chat.send with Freefall instruction
  }
  return false;
}
// The agent's answer arrives as a `changed` event; until then the thread shows the thinking line.
J.chatSend = async (text) => {
  const id = J.S.agent;
  if (!id) return;
  if (text.trim().startsWith('/')) {
    const handled = await runSlashCommand(id, text);
    if (handled) return;
    if (text.trim().startsWith('/screen ')) {
      text = `Use the Freefall screen agent tools (screen.find / screen.act / screen.task, starting in background or dry_run mode as appropriate) to complete this on my Mac: ${text.trim().slice(8)}`;
    }
  }
  const mentioned = handoff(text, id);
  J.typing = id;
  J.thinkLbl = mentioned ? 'handing off' : 'thinking';
  J.renderStage(true);
  try {
    const result = mentioned
      ? await request('chat.mention', { agent: id, target: mentioned.target, text: mentioned.task })
      : await request('chat.send', { agent: id, text });
    if (result?.runId) { J.chatRunThreads[result.runId] = id; J.agentRuns[id] = result.runId; }
    await refresh('message', 'run');
    J.renderStage(true);
  } catch (error) {
    J.typing = null;
    J.toast({ kind: 'warn', title: 'Chat could not start', body: error?.message || String(error) });
    J.renderStage(true);
  }
};
function handleRunEvent(event) {
  const thread = event.thread || J.chatRunThreads[event.runId];
  if (!thread) return;
  J.chatRunThreads[event.runId] = thread;
  if (event.kind === 'step') {
    const lbl = event.data?.name || event.data?.tool || event.data?.step || 'working';
    J.thinkLbl = String(lbl);
    if (J.S.page === 'chat' && J.S.agent === thread) J.renderStage(true);
  }
  if (event.kind === 'progress' && typeof event.data?.text === 'string') {
    J.chatStreams[event.runId] = { thread, text: event.data.text };
    if (J.S.page === 'chat' && J.S.agent === thread) J.renderStage(true);
  }
  if (event.kind === 'result') {
    delete J.chatStreams[event.runId];
    if (J.agentRuns[thread] === event.runId) delete J.agentRuns[thread];
    if (J.typing === thread) J.typing = null;
    refresh('message', 'run').then(() => { if (J.S.page === 'chat' && J.S.agent === thread) J.renderStage(true); });
  }
}
on('run', handleRunEvent);
watch((entity) => { if (entity === 'message' && !Object.keys(J.chatStreams).length) J.renderStage(true); });
J.page('chat', {
  title: () => esc(nameOf(J.S.agent)), icon: 'chat', flush: true,
  sub: () => { const a = J.allAgents.find((x) => x.id === J.S.agent); return a ? esc(a.role) : ''; },
  onGo: (o) => { if (o.agent) J.S.agent = o.agent; const a = J.agents.find((x) => x.id === J.S.agent); if (a?.unread) apply({ entity: 'agent', op: 'update', id: a.id, data: { unread: 0 } }).then(J.refresh); },
  actions: () => `<button class="btn sm" data-dlg="agent" ${J.canCreateAgents ? '' : 'disabled'} title="${J.canCreateAgents ? 'New agent' : 'Agent files are managed under Agents/ until M8'}">${ic('plus', 13)}New agent</button>`,
  render() {
    if (!J.agents.length) return '<div class="empty">No active workspace agents. Add an AGENT.md file under Agents/ to make one available.</div>';
    const a = current();
    const th = J.threads[a.id] || [];
    return `<div class="chat"><div class="chat-h">${J.avatar(a, 36)}<div class="sp" style="min-width:0"><div class="row"><b style="font-size:14px">${esc(a.name)}</b>${a.pinned ? '<span class="pill a">Main</span>' : '<span class="pill">Role agent</span>'}${a.harness && !a.pinned ? '' : `<span class="pill">${esc(a.model)}</span>`}${agentControls(a)}</div>${a.harness && !a.pinned ? scopeChips(a) : `<div class="tiny muted" style="margin-top:2px">${ic('shield', 11)} ${esc(a.sandbox)} · can reach: ${esc(a.scopes.join(', ') || 'No folders granted')}</div>`}</div>
      <div class="row">${J.agents.filter((x) => x.id !== a.id).map((x) => `<button class="btn xs" data-act="handoff" data-name="${esc(x.name)}" title="Hand off with @mention">@${esc(x.name.split(' ')[0])}</button>`).join('')}</div></div>
      ${a.archived ? archiveBanner(a) : ''}<div class="msgs" data-chat="${a.project && a.harness ? a.chat || 'grok' : J.S.chat}" data-keep="msgs" id="msgs">${th.map(msgHtml).join('')}${Object.entries(J.chatStreams).filter(([, stream]) => stream.thread === a.id).map(([runId, stream]) => `<div class="msg live" data-run="${esc(runId)}"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(nameOf(a.id))}</b><span>now</span></div><div class="m-text">${esc(stream.text)}</div></div></div>`).join('')}${J.typing === a.id && !Object.values(J.chatStreams).some((stream) => stream.thread === a.id) ? `<div class="msg thinking"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(a.name)}</b><span>arbeitet…</span></div><div class="think"><span class="m-spin" style="display:inline-block"></span><span class="tx">${esc(J.thinkLbl || 'denkt nach…')}</span></div></div></div>` : ''}${!th.length && J.typing !== a.id && !a.archived ? `<div class="empty" style="text-align:center;padding:48px 20px"><div style="font-size:18px;font-weight:600;color:var(--text);margin-bottom:6px">${esc(greetingText())}</div><div class="small muted" style="margin-bottom:16px">Womit soll ${esc(a.name)} dir heute helfen? Nutze <code>/commands</code> oder <code>@agent</code>.</div><div class="row" style="justify-content:center;flex-wrap:wrap;gap:6px"><button class="btn sm" data-act="quick-ask" data-q="/briefing">Morning Briefing</button><button class="btn sm" data-act="quick-ask" data-q="/status">/status</button><button class="btn sm" data-act="quick-ask" data-q="/dream">/dream</button><button class="btn sm" data-act="quick-ask" data-q="/help">/help</button></div></div>` : ''}</div>${J.browserSheet ? `<div class="b3-backdrop"><div class="b3-sheet"><div class="b3-bar"><span class="pill a">● ${esc(J.browserSheet.status)}</span><form class="b3-url" data-act="b3-nav" onsubmit="return false">${ic('lock', 11)}<input id="b3-url-in" value="${esc(J.browserSheet.url)}" aria-label="Browser URL"></form><button class="btn xs" data-act="b3-go">Öffnen</button><button class="btn xs ghost" data-act="b3-ext">Extern ↗</button><button class="btn xs ghost" data-act="b3-close">Esc ✕</button></div><iframe class="b3-frame" src="${esc(J.browserSheet.url)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe></div></div>` : ''}</div>`;
  },
  after: () => { const m = $('#msgs'); if (m) m.scrollTop = m.scrollHeight; J.renderAsk(); },
  context: () => { const a = current(); return a ? `<div class="card"><div class="lbl" style="margin-bottom:8px">Agent sandbox</div><div class="col small" style="gap:6px"><div class="row">${ic('shield', 13)}<span>${esc(a.sandbox)}</span></div><div class="row">${ic('folder', 13)}<span>${esc(a.scopes.join(', ') || 'No folders granted')}</span></div><div class="row">${ic('lock', 13)}<span>Credentials injected by the box, never visible to the agent</span></div></div></div>` : '<div class="card small muted">No active workspace agent.</div>'; },
  prd: {
    goal: 'Slack/Grok-style chat with the main Tandem agent and any number of role agents. Each agent has its own DM and its own sandbox. Main Tandem hands work to them with @mentions; the handoff runs as a Parallel Subagent.',
    functions: ['DM per agent; Main Tandem pinned on top', '+ New agent: name, role and avatar color', '@mention autocomplete → handoff card with live progress → result link', 'Tool steps shown as plain-language chips (never raw tool names)', '4 chat styles: Slack · Grok · Bubbles · Compact (Settings → Chat & Avatar)', 'Voice: orb in the composer starts Gemini Live; transcript lands in the thread'],
    data: ['Threads stored per agent in ~/Tandem/Data/sessions/<agent>/', 'Agent definitions in ~/Tandem/Agents/<slug>/AGENT.md (role, model, scopes, policy)'],
    notify: ['Typing indicator', 'Handoff card progress bar; toast when the subagent finishes', 'Unread badge on the agent in the sidebar'],
    context: ['activeView: "chat", agent id', 'Main Tandem also receives the last selection from other pages'],
    decisions: ['Q2 → C: DM per agent + @mention handoff', 'Each agent runs in its own Strands Box sandbox (Dogwood default-deny, credential injection)'],
    open: ['Can role agents message each other directly, or only through Main Tandem?'],
  },
});
J.act['chat-style'] = async (el) => { await J.set({ chat: el.dataset.v }); J.refresh(); };
J.act['handoff'] = (el) => { const i = $('#ask-in'); i.value = '@' + el.dataset.name + ' '; i.focus(); };
J.act['quick-ask'] = (el) => { const q = el.dataset.q || ''; if (!q) return; J.chatSend(q); };
J.act['b3-close'] = closeBrowserSheet;
J.act['b3-go'] = () => { const v = $('#b3-url-in')?.value?.trim(); if (v) openBrowserSheet(v, 'B3 Browser · aktiv'); };
J.act['b3-ext'] = () => { const url = J.browserSheet?.url; if (url && globalThis.__TAURI__?.core?.invoke) globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'open_link', url } }).catch(() => {}); };
J.act['brief-speak'] = (el) => {
  const txt = el.dataset.text || '';
  if (!txt || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(txt); u.lang = 'de-DE'; u.rate = 1.04;
  window.speechSynthesis.speak(u);
};
J.act['brief-dismiss'] = (el) => { el.closest('.tcard')?.remove(); };
// M19 (§18, §21): the DM header of a spawned agent. Chips say what it may do; Stop ends its run (runs.cancel).
function scopeChips(a) {
  const project = a.project && J.projects ? J.projects.list.find((p) => p.id === a.project) : null;
  const scope = a.scope || {};
  const context = (a.context || [])[0];
  const chip = (body, cls = '', attrs = '') => `<span class="chip ${cls}" ${attrs}>${body}</span>`;
  return `<div class="scope">${chip(`${J.harnessLogo(a.harness, 12)}<b>${esc(a.harnessName || a.harness)}</b>`, '', 'data-chip="harness"')}${chip(`${ic('sparkles', 11)}${esc(a.model ? a.model.slice(a.model.indexOf(':') + 1) : 'Harness default')}`, '', 'data-chip="model"')}${chip(project ? `${ic('eye', 11)}<b>${esc(project.name)}/</b> · drafts in research/` : `${ic('chat', 11)}Chat only`, '', 'data-chip="folder"')}${context ? chip(`${ic('pin', 11)}<span class="mono">${esc(context)}</span>`, '', 'data-chip="context"') : ''}${scope.network === true ? '' : chip(`${ic('x', 11)}no network`, 'off', 'data-chip="network"')}${scope.terminal === true ? '' : chip(`${ic('x', 11)}no terminal`, 'off', 'data-chip="terminal"')}</div>`;
}
function agentControls(a) {
  if (a.pinned || !a.harness) return '';
  const running = a.status === 'running' || !!J.agentRuns[a.id];
  return `<span class="sp"></span>${running ? `<button class="stopbtn" data-act="agent-stop" data-agent="${esc(a.id)}" title="Stop this run"><i></i>Stop</button>` : ''}${a.archived ? '' : `<button class="btn xs ghost" data-act="agent-archive" data-agent="${esc(a.id)}" title="Archive: pauses its automations, keeps its folder and history">${ic('archive', 12)}Archive</button>`}`;
}
function archiveBanner(a) {
  return `<div class="arch-banner" role="status">${ic('archive', 14)}<span class="sp"><b>${esc(a.name)} is archived.</b> Its automations are paused and it starts no runs. History and folder stay.</span><button class="btn xs p" data-act="agent-restore" data-agent="${esc(a.id)}">Restore</button></div>`;
}
J.act['agent-stop'] = async (el) => {
  const id = el.dataset.agent, runId = J.agentRuns[id] || Object.entries(J.chatRunThreads).reverse().find(([, thread]) => thread === id)?.[0];
  if (!runId) { J.toast({ kind: 'warn', title: 'No run to stop' }); return; }
  try {
    await request('runs.cancel', { runId });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not stop the run', body: error?.message || String(error) });
    return;
  }
  delete J.agentRuns[id]; delete J.chatStreams[runId];
  if (J.typing === id) J.typing = null;
  await refresh('agent', 'message'); J.render();
  J.toast({ kind: 'ok', title: 'Run stopped', body: `${nameOf(id)} stopped. Nothing it had not finished was sent.` });
};
J.act['ctx-clear'] = async (el) => {
  try {
    await request('agents.set_context', { id: el.dataset.agent, path: null });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not unpin', body: error?.message || String(error) }); return;
  }
  await refresh('agent'); J.render();
};
J.act['agent-archive'] = async (el) => {
  const id = el.dataset.agent;
  try {
    await request('agents.archive', { id });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not archive', body: error?.message || String(error) }); return;
  }
  J.S.archOpen = true;
  await refresh('agent', 'automation'); J.render();
  J.toast({ kind: 'ok', title: `${nameOf(id)} archived`, body: 'Its automations are paused until you restore it.' });
};
J.act['agent-restore'] = async (el) => {
  const id = el.dataset.agent;
  try {
    await request('agents.restore', { id });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not restore', body: error?.message || String(error) }); return;
  }
  await refresh('agent', 'automation'); J.render();
  J.toast({ kind: 'ok', title: `${nameOf(id)} is back`, body: 'The automations archiving paused run again.' });
};

// The spawn dialog (§18 agents.create v2, design stage-mode #dialog). Harness rows and models load once per open.
const HARNESSES = [['claude-code', 'Claude Code'], ['codex', 'Codex CLI'], ['gemini-cli', 'Gemini CLI'], ['deepagents', 'Deep Agents']];
const spawn = { rows: null, models: {}, loading: new Set() };
const harnessRow = (id) => (spawn.rows || []).find((r) => r.k === id || (J.HARNESS_LOGO[id] && r.logo === J.HARNESS_LOGO[id]));
const installed = (id) => id === 'deepagents' || !!harnessRow(id)?.ver;
const spawnOpen = () => !!document.querySelector('#dlg [data-k="harness"]');
function reopen() { if (spawnOpen()) J.dialog('agent', { ...spawnData, ...J.dlgVals(), _nofocus: 1 }); }
let spawnData = {};
function loadRows() {
  if (spawn.rows || spawn.loading.has('rows')) return;
  spawn.loading.add('rows');
  request('harness.list', {}).then((rows) => { spawn.rows = Array.isArray(rows) ? rows : []; }).catch(() => { spawn.rows = []; }).finally(() => { spawn.loading.delete('rows'); reopen(); });
}
function loadModels(harness) {
  if (spawn.models[harness] || spawn.loading.has(harness)) return;
  spawn.loading.add(harness);
  request('harness.models', { harness }).then((rows) => { spawn.models[harness] = Array.isArray(rows) ? rows : []; }).catch(() => { spawn.models[harness] = []; }).finally(() => { spawn.loading.delete(harness); reopen(); });
}
on('harness', () => { spawn.rows = null; loadRows(); });
function tile([id, name]) {
  const row = harnessRow(id);
  const state = id === 'deepagents' ? '<span class="ok">●</span> built in' : !spawn.rows ? 'checking…' : row?.ver ? `<span class="ok">●</span> installed · ${esc(row.ver)}` : '<span class="miss">●</span> not installed';
  return [id, `<span class="lg">${J.harnessLogo(id, 18)}</span><span style="min-width:0"><b>${esc(name)}</b><small>${state}</small></span>`];
}
function accessLines(v) {
  const project = J.projects?.list.find((p) => p.id === v.project);
  const context = v.project && v.project === spawnData.project ? spawnData.context : '';
  const line = (icon, text) => `<div class="row">${ic(icon, 12)}<span>${text}</span></div>`;
  return `<div class="access" data-access>${project ? line('eye', `Reads <b>${esc(project.name)}/</b>`) + line('pencil', `Drafts only in <b>${esc(project.name)}/research/</b> · sources/ stays read-only`) : line('chat', 'Chat only · no folder access')}${line('lock', 'No network, mail or terminal · anything outside goes through an approval card')}${context ? line('pin', `Starts with <b class="mono">${esc(context)}</b> as context`) : ''}</div>`;
}
J.dlg('agent', {
  page: 'chat', title: 'New agent', sub: 'Pick where it runs, which model it uses and which folder it may read.', wide: true,
  tool: 'agents.create(name, role, harness, model?, project?, context?, color)', ok_label: 'Create agent', gate: 'Folder rights come from the project; anything else needs your approval.',
  fields: (data) => {
    spawnData = data;
    loadRows();
    // Until you pick a tile the default follows what is installed (the rows load after the dialog opens).
    const auto = !data.harness || data.harness === data._auto;
    const harness = auto ? (installed('claude-code') ? 'claude-code' : 'deepagents') : data.harness;
    if (auto) data._auto = data.harness = harness;
    loadModels(harness);
    const models = spawn.models[harness];
    const modelOpts = models ? [...(harness === 'deepagents' ? [] : [['', 'Harness default']]), ...models.map((m) => [m.id, m.name || m.id])] : [['', 'Loading models…']];
    const row = harnessRow(harness);
    const projects = J.projects?.list || [];
    return [
      { type: 'row', items: [{ k: 'name', label: 'Name', ph: 'e.g. Verein Butler' }, { k: 'role', label: 'Role', val: 'Drafts replies for a project' }] },
      { k: 'harness', label: 'Harness', type: 'seg', cls: 'hz', rerender: true, val: harness, opts: HARNESSES.map(tile) },
      ...(installed(harness) || !spawn.rows ? [] : [{ type: 'html', html: `<div class="install" data-install>${ic('download', 14)}<span class="sp">${esc(HARNESSES.find(([id]) => id === harness)[1])} is not installed.${row?.inst ? ` <code class="mono">${esc(row.inst)}</code>` : ''}</span>${row ? `<button type="button" class="btn xs" data-act="harness-install" data-name="${esc(row.k)}">${row.installing ? 'Installing…' : 'Install'}</button>` : ''}</div>` }]),
      { type: 'row', items: [
        { k: 'model', label: 'Model', type: 'select', opts: modelOpts, val: harness === 'deepagents' ? modelOpts[0]?.[0] : '' },
        { k: 'project', label: 'Folder', type: 'select', rerender: true, opts: [['', 'No folder · chat only'], ...projects.map((p) => [p.id, p.name])], val: data.project || '' },
      ] },
      { k: 'color', label: 'Avatar color', type: 'seg', opts: [['#4F46E5', '● Indigo'], ['#DB2777', '● Pink'], ['#059669', '● Green'], ['#D97706', '● Amber']], val: '#4F46E5' },
    ];
  },
  live: (v) => accessLines(v),
  async ok(v, data) {
    const name = (v.name || '').trim();
    if (!name) { J.toast({ kind: 'warn', title: 'Enter a name' }); return false; }
    if (!installed(v.harness)) { J.toast({ kind: 'warn', title: 'Install the harness first', body: harnessRow(v.harness)?.inst || '' }); return false; }
    const args = { name, role: v.role, harness: v.harness, color: v.color };
    if (v.model) args.model = v.model;
    if (v.project) args.project = v.project;
    if (v.project && v.project === data.project && data.context) args.context = data.context;
    let a;
    try {
      a = await request('agents.create', args);
    } catch (error) {
      J.toast({ kind: 'warn', title: 'Could not create agent', body: error.install ? `${error.message} · ${error.install}` : error.message });
      return false;
    }
    await refresh('agent', 'message', 'card');
    J.go('chat', { agent: a.id });
    J.toast({ kind: 'ok', title: 'Agent created', body: a.card ? `${name} is ready. Its context file is outside the project: approve access in Prepared for you.` : `${name} is ready for @mentions.` });
  },
});
J.act['harness-install'] = async (el) => {
  try {
    await request('harness.install', { name: el.dataset.name });
    const row = (spawn.rows || []).find((r) => r.k === el.dataset.name);
    if (row) row.installing = true;
    reopen();
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Install failed', body: error?.message || String(error) });
  }
};
