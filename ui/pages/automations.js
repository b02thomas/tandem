// Automations: your rules, Tandem's suggestions and the run log (entities `automation`, `automation_suggestion`, `automation_run`).
import { J } from '../core.js';
import { apply, read } from '../brain.js';

const { ic, esc } = J;

J.auto = {
  get list() { return read('automation'); },
  get sugg() { return read('automation_suggestion'); },
  get log() { return read('automation_run').map((r) => [r.t, r.n, r.st, r.d, r.x]); },
};
const autoApply = (entity, op, id, data) => apply({ entity, op, id, data });
const created = (data) => autoApply('automation', 'insert', undefined, { ap: 'Always ask', box: 'scoped', last: 'never', on: true, fresh: true, ...data });
const TK = { schedule: 'clock', mail: 'inbox', calendar: 'calendar', health: 'heart', heartbeat: 'activity' };
J.page('automations', {
  title: 'Automations', icon: 'zap', sub: 'Your rules + suggestions Tandem found in your history · every run is sandboxed and logged',
  badge: () => { const n = J.auto.sugg.filter((s) => !s.gone).length; return n ? { v: n + ' new', hot: false } : null; },
  actions: () => `<button class="btn sm p" data-dlg="automation">${ic('plus', 13)}Automation</button>`,
  render() {
    J.setCtx({ activeView: 'automations', selection: null });
    const sg = J.auto.sugg.filter((s) => !s.gone);
    return `<div class="row" style="margin-bottom:10px"><span class="lbl sp">Suggested by Tandem · from patterns in your history</span><span class="tiny muted">Tandem only suggests. Nothing runs until you accept.</span></div>
      <div class="grid g3" style="margin-bottom:16px">${sg.map((s) => `<div class="sugg" id="sg-${s.id}"><div class="row"><span class="nk">${ic('sparkles', 14)}</span><b style="font-size:13px" class="sp">${esc(s.title)}</b></div><span class="small sub" style="line-height:1.5">${esc(s.why)}</span><div class="chips">${s.ev.map((e) => `<span class="pill">${esc(e)}</span>`).join('')}</div><div class="toolbox" style="padding:7px 9px"><span class="tiny"><b>When</b> ${esc(s.tl)} → <b>then</b> ${esc(s.act)}</span></div><div class="row"><button class="btn sm p" data-act="sugg-ok" data-s="${s.id}">Accept</button><button class="btn sm" data-act="sugg-edit" data-s="${s.id}">Edit first</button><span class="sp"></span><button class="btn sm ghost" data-act="sugg-no" data-s="${s.id}">Dismiss</button></div></div>`).join('') || '<div class="card span3 empty">No new suggestions. Tandem looks for repeated actions once a night.</div>'}</div>
      <div class="card" style="padding:0;margin-bottom:16px"><div class="card-h" style="padding:14px 14px 0"><h3>${ic('zap', 15)}Your automations</h3><span class="tiny muted">${J.auto.list.filter((a) => a.on).length} active</span></div>
        ${J.auto.list.map((a) => `<div class="auto" ${a.fresh ? 'style="background:var(--accent-soft)"' : ''}><span class="nk ${a.on ? '' : 'y'}" style="${a.on ? '' : 'opacity:.6'}">${ic(TK[a.tk], 14)}</span><div class="sp" style="min-width:0"><div class="row"><b style="font-size:13px">${esc(a.n)}</b>${a.fresh ? '<span class="pill a">new</span>' : ''}</div><div class="trig" style="margin-top:3px">${esc(a.tl)} ${ic('arrow', 11)} ${esc(a.act)}</div></div><span class="pill ${a.ap === 'Always ask' ? 'a' : ''}">${esc(a.ap)}</span><span class="pill">${ic('shield', 10)}${esc(a.box)}</span><span class="tiny muted" style="width:90px;text-align:right">${esc(a.last)}</span><button class="btn xs" data-act="auto-run" data-a="${a.id}">${ic('play', 10)}Run</button><button class="tog ${a.on ? 'on' : ''}" data-act="auto-tog" data-a="${a.id}"></button></div>`).join('')}</div>
      <div class="card"><div class="card-h"><h3>${ic('clock', 15)}Run log</h3><span class="tiny muted">each run in its own Strands Box sandbox</span></div><table class="tbl"><tr><th>When</th><th>Automation</th><th>Result</th><th class="num">Time</th><th>Detail</th></tr>${J.auto.log.map(([t, n, st, d, x]) => `<tr><td class="sub">${t}</td><td><b>${esc(n)}</b></td><td><span class="pill ${st === 'ok' ? 'g' : st === 'waiting' ? 'a' : ''}">${st}</span></td><td class="num mono">${d}</td><td class="sub">${esc(x)}</td></tr>`).join('')}</table></div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">How suggestions work</div><div class="col tiny sub" style="gap:5px;line-height:1.5"><span>1. Every action you take is logged locally.</span><span>2. Once a night Tandem looks for the same action repeated 3+ times.</span><span>3. It proposes a rule with the evidence. You accept, edit or dismiss.</span><span>4. Dismissed patterns are not suggested again.</span></div></div>`,
  prd: {
    goal: 'Let routine work run on its own, safely. You define triggers and actions; Tandem also proposes automations when it sees you repeat the same thing.',
    functions: ['Triggers: schedule, new message matching rules, calendar condition, health metric, heartbeat', 'Actions: draft, summarize, file, remind, run a skill, propose a calendar change', 'Approval level per automation: always ask / drafts only / no external effect', 'Each run in its own Strands Box sandbox with a scoped policy; full run log', 'Suggestions from patterns with evidence; Accept / Edit first / Dismiss', '+ Automation dialog'],
    data: ['Automations as files in ~/Tandem/Automations/<slug>.json (or Markdown) so agents can read them', 'Run log in the local DB; action history is the input for suggestions'],
    notify: ['New suggestion → banner (configurable)', 'Accept → card fades out, rule appears highlighted', 'Run finished → Parallel Subagent lane + toast'],
    context: ['activeView: automations'],
    decisions: ['Q9 → B: user-defined + suggestions from patterns'],
    open: ['Nightly pattern mining = the “dreaming” job from the LangChain article? (see next steps)'],
  },
});
const acceptSugg = (s, el) => { const card = el?.closest('.sugg'); if (card) card.classList.add('gone'); setTimeout(async () => { await autoApply('automation_suggestion', 'update', s.id, { gone: true }); await created({ n: s.title, tk: s.tk, tl: s.tl, act: s.act }); J.refresh(); J.toast({ kind: 'ok', title: 'Automation created', body: s.title }); }, 330); };
J.act['sugg-ok'] = (el) => acceptSugg(J.auto.sugg.find((x) => x.id === el.dataset.s), el);
J.act['sugg-no'] = (el) => { const s = J.auto.sugg.find((x) => x.id === el.dataset.s); const card = el.closest('.sugg'); if (card) card.classList.add('gone'); setTimeout(async () => { await autoApply('automation_suggestion', 'update', s.id, { gone: true }); J.refresh(); J.toast({ kind: 'ok', title: 'Dismissed', body: 'Tandem won’t suggest this pattern again.' }); }, 330); };
J.act['sugg-edit'] = (el) => { const s = J.auto.sugg.find((x) => x.id === el.dataset.s); J.dialog('automation', { name: s.title, trig: s.tk, detail: s.tl, sid: s.id }); };
J.act['auto-tog'] = async (el) => { const a = J.auto.list.find((x) => x.id === el.dataset.a); await autoApply('automation', 'update', a.id, { on: !a.on }); J.refresh(); };
J.act['auto-run'] = (el) => { const a = J.auto.list.find((x) => x.id === el.dataset.a); const start = Date.now(); J.addLane(a.n, 'main', a.act, { done: `${a.n} finished`, onDone: async () => { await autoApply('automation', 'update', a.id, { last: 'Just now' }); await autoApply('automation_run', 'insert', undefined, { t: 'Just now', n: a.n, st: 'ok', d: ((Date.now() - start) / 1000).toFixed(1) + ' s', x: 'manual run' }); J.refresh(); } }).catch(error => J.toast({ kind: 'warn', title: 'Run could not start', body: error.message })); if (J.S.rightOff) J.act['toggle-right'](); };
J.dlg('automation', { page: 'automations', title: 'New automation', sub: 'When something happens, Tandem does something. You choose how much it may do alone.', tool: 'create_automation(name, trigger, action, approval, sandbox_policy)', ok_label: 'Create',
  fields: (d) => { const t = d.trig || 'schedule'; return [{ k: 'name', label: 'Name', val: d.name || '', ph: 'e.g. Friday finance check' },
    { k: 'trig', label: 'When', type: 'seg', rerender: true, val: t, opts: [['schedule', 'Schedule'], ['mail', 'New message'], ['calendar', 'Calendar'], ['health', 'Health metric'], ['heartbeat', 'Heartbeat']] },
    { k: 'detail', label: { schedule: 'Time', mail: 'Message matches', calendar: 'Calendar condition', health: 'Metric condition', heartbeat: 'Check every' }[t], val: d.detail || { schedule: 'Fri 16:00', mail: 'keywords: Rechnung, Mahnung', calendar: 'event has attendees and no agenda', health: 'Readiness < 70%', heartbeat: '30 min · look for anything urgent' }[t] },
    { k: 'act', label: 'Then', type: 'select', opts: ['Draft a reply', 'Summarize and post to Tandem DM', 'File into a project folder', 'Send me a reminder', 'Run a skill', 'Propose a calendar change'] },
    { k: 'ap', label: 'Approval', type: 'seg', opts: ['Always ask', 'Drafts only', 'No external effect'], val: 'Always ask' },
    { k: 'box', label: 'Sandbox policy', type: 'select', opts: ['read-only', 'write: _research/', 'write: project folder', 'network: allow-listed domains'] }]; },
  async ok(v, d) { await created({ n: v.name || 'Automation', tk: v.trig, tl: v.detail, act: v.act, ap: v.ap, box: v.box }); if (d.sid && J.auto.sugg.some((x) => x.id === d.sid)) await autoApply('automation_suggestion', 'update', d.sid, { gone: true }); J.S.page === 'automations' ? J.refresh() : J.go('automations'); J.toast({ kind: 'ok', title: 'Automation created', body: v.name }); } });
