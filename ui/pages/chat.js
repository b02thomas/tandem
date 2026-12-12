// Agent Chat: one thread per agent; sending goes through chat.send, the reply arrives from the brain.
import { J } from '../core.js';
import { apply, read, refresh, request, watch } from '../brain.js';

const { ic, esc, $ } = J;

// Messages per agent, from the brain (entity `message`).
Object.defineProperty(J, 'threads', { get: () => Object.groupBy(read('message'), (m) => m.agent) });
J.typing = null;
const nameOf = (id) => id === 'me' ? 'Alex' : (J.agents.find((a) => a.id === id) || { name: id }).name;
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
  return `<div class="msg ${m.who === 'me' ? 'me' : ''}"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(nameOf(m.who))}</b><span>${m.t}</span></div><div class="m-text">${txt}</div>${m.steps ? `<div class="steps">${m.steps.map((s) => `<span class="step">${ic('check', 11, 2.4)}${esc(s)}</span>`).join('')}</div>` : ''}${card}</div></div>`;
}
J.msgHtml = msgHtml;
// The agent's answer arrives as a `changed` event; until then the thread shows the thinking line.
J.chatSend = async (text) => {
  const id = J.S.agent;
  if (!id) return;
  J.typing = id; J.thinkLbl = text.includes('@') ? 'handing off' : id === 'coach' ? 'reading Health and Calendar' : id === 'verein' ? 'searching Verein/' : 'reading Calendar and Inbox';
  await request('chat.send', { agent: id, text });
  await refresh('message');
  J.renderStage(true);
};
watch((entity) => { if (entity === 'message') J.typing = null; });
J.page('chat', {
  title: () => nameOf(J.S.agent), icon: 'chat', flush: true,
  sub: () => { const a = J.agents.find((x) => x.id === J.S.agent); return a ? esc(a.role) : ''; },
  onGo: (o) => { if (o.agent) J.S.agent = o.agent; const a = J.agents.find((x) => x.id === J.S.agent); if (a?.unread) apply({ entity: 'agent', op: 'update', id: a.id, data: { unread: 0 } }).then(J.refresh); },
  actions: () => `<button class="btn sm" data-dlg="agent" ${J.canCreateAgents ? '' : 'disabled'} title="${J.canCreateAgents ? 'New agent' : 'Agent files are managed under Agents/ until M8'}">${ic('plus', 13)}New agent</button>`,
  render() {
    if (!J.agents.length) return '<div class="empty">No active workspace agents. Add an AGENT.md file under Agents/ to make one available.</div>';
    const a = J.agents.find((x) => x.id === J.S.agent) || J.agents[0];
    const th = J.threads[a.id] || [];
    return `<div class="chat"><div class="chat-h">${J.avatar(a, 36)}<div class="sp" style="min-width:0"><div class="row"><b style="font-size:14px">${esc(a.name)}</b>${a.pinned ? '<span class="pill a">Main</span>' : '<span class="pill">Role agent</span>'}<span class="pill">${esc(a.model)}</span></div><div class="tiny muted" style="margin-top:2px">${ic('shield', 11)} ${esc(a.sandbox)} · can reach: ${esc(a.scopes.join(', '))}</div></div>
      <div class="row">${J.agents.filter((x) => x.id !== a.id).map((x) => `<button class="btn xs" data-act="handoff" data-name="${esc(x.name)}" title="Hand off with @mention">@${esc(x.name.split(' ')[0])}</button>`).join('')}</div></div>
      <div class="msgs" data-chat="${J.S.chat}" data-keep="msgs" id="msgs">${th.map(msgHtml).join('')}${J.typing === a.id ? `<div class="msg"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(a.name)}</b></div><div class="think">${J.orbSvg(16)}<span class="tx">Thinking · ${esc(J.thinkLbl || 'reading context')}</span></div></div></div>` : ''}${!th.length ? `<div class="empty">New conversation with ${esc(a.name)}.</div>` : ''}</div></div>`;
  },
  after: () => { const m = $('#msgs'); if (m) m.scrollTop = m.scrollHeight; },
  context: () => { const a = J.agents.find((x) => x.id === J.S.agent) || J.agents[0]; return a ? `<div class="card"><div class="lbl" style="margin-bottom:8px">Agent sandbox</div><div class="col small" style="gap:6px"><div class="row">${ic('shield', 13)}<span>${esc(a.sandbox)}</span></div><div class="row">${ic('folder', 13)}<span>${esc(a.scopes.join(', '))}</span></div><div class="row">${ic('lock', 13)}<span>Credentials injected by the box, never visible to the agent</span></div></div></div>` : '<div class="card small muted">No active workspace agent.</div>'; },
  prd: {
    goal: 'Slack/Grok-style chat with the main Tandem agent and any number of role agents. Each agent has its own DM and its own sandbox. Main Tandem hands work to them with @mentions; the handoff runs as a Parallel Subagent.',
    functions: ['DM per agent; Main Tandem pinned on top', '+ New agent: name, role, model, avatar, scopes, sandbox policy', '@mention autocomplete → handoff card with live progress → result link', 'Tool steps shown as plain-language chips (never raw tool names)', '4 chat styles: Slack · Grok · Bubbles · Compact (Settings → Chat & Avatar)', 'Voice: orb in the composer starts Gemini Live; transcript lands in the thread'],
    data: ['Threads stored per agent in ~/Tandem/Data/sessions/<agent>/', 'Agent definitions in ~/Tandem/Agents/<slug>/AGENT.md (role, model, scopes, policy)'],
    notify: ['Typing indicator', 'Handoff card progress bar; toast when the subagent finishes', 'Unread badge on the agent in the sidebar'],
    context: ['activeView: "chat", agent id', 'Main Tandem also receives the last selection from other pages'],
    decisions: ['Q2 → C: DM per agent + @mention handoff', 'Each agent runs in its own Strands Box sandbox (Dogwood default-deny, credential injection)'],
    open: ['Can role agents message each other directly, or only through Main Tandem?'],
  },
});
J.act['chat-style'] = async (el) => { await J.set({ chat: el.dataset.v }); J.refresh(); };
J.act['handoff'] = (el) => { const i = $('#ask-in'); i.value = '@' + el.dataset.name + ' '; i.focus(); };
J.dlg('agent', {
  page: 'chat', title: 'New agent', sub: 'The agent gets its own DM and its own Strands Box sandbox. Main Tandem can hand work to it with @mentions.',
  tool: 'spawn_agent(name, role, model, avatar, scopes[], sandbox_policy)', ok_label: 'Create agent', gate: 'Agents never see your credentials; the sandbox injects them per call.',
  fields: [
    { type: 'row', items: [{ k: 'name', label: 'Name', ph: 'e.g. Inbox Butler' }, { k: 'model', label: 'Model', type: 'select', opts: ['Claude Sonnet', 'Gemini Flash', 'Gemini Pro', 'ChatGPT', 'Local · Ollama'] }] },
    { k: 'role', label: 'Role', type: 'select', opts: ['Drafts replies for a project', 'Researcher (read-only)', 'Fitness & nutrition coach', 'Finance clerk', 'Custom…'] },
    { k: 'color', label: 'Avatar color', type: 'seg', opts: [['#4F46E5', '● Indigo'], ['#DB2777', '● Pink'], ['#059669', '● Green'], ['#D97706', '● Amber']], val: '#4F46E5' },
    { k: 'scopes', label: 'Can reach', type: 'checks', opts: ['Inbox', 'Calendar', 'Fitness', 'Health & Sleep', 'Finance & Admin', 'Projects', 'Automations'], val: ['Projects'] },
    { k: 'policy', label: 'Sandbox policy', type: 'select', opts: ['Strands Box · default-deny network', 'Strands Box · allow listed domains', 'Strands Box · read-only filesystem'] },
  ],
  async ok(v) {
    const name = v.name.trim() || 'New Agent';
    const a = await request('agents.create', { name, role: v.role, model: v.model, av: name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(), color: v.color, scopes: v.scopes.length ? v.scopes : ['Projects'], sandbox: v.policy });
    await refresh('agent', 'message');
    J.go('chat', { agent: a.id }); J.toast({ kind: 'ok', title: 'Agent created', body: `${name} runs in its own sandbox.` });
  },
});
