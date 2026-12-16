// The fake bridge adapter (CONTRACTS §2): the prototype's sample data and in-memory behaviour, behind the same
// request/on interface as the real brain. Every answer is a copy, so the UI can only change data through a command.
// Not shipped in release builds (T8.17).
import { DATA, SETTINGS } from './fake-data.js';
import { modelsHandlers } from './fake-models.js';
import { automationHandlers } from './fake-automations.js';

const SETTINGS_KEY = 'tandem_fake_settings';
const clone = (v) => (v === undefined ? v : structuredClone(v));
const fail = (code, message) => { throw { code, message }; };

// The prototype's canned agent replies.
function reply(a, t) {
  const l = t.toLowerCase();
  if (a.id === 'coach') return /lauf|run|long/.test(l) ? { text: 'Saturday Long Run: 16 km at Zone 2, pace 5:50–6:10 /km, start 09:00. Readiness forecast is fine. Added to Calendar as planned.', steps: ['Read Health · readiness', 'Read Calendar · Sat', 'Updated Fitness plan'] } : { text: 'Logged. I keep the numbers in code. Want me to adjust this week’s goals?', steps: ['Updated Fitness'] };
  if (a.id === 'verein') return { text: 'Ich habe nur im Ordner Verein/ nachgesehen. Dazu steht in context/satzung.md nichts Konkretes. Soll ich eine Notiz in research/ anlegen?', steps: ['Searched Verein/context'] };
  if (a.id === 'main') return /heute|today|termin|tag/.test(l) ? { text: 'Heute noch: 19:00 Vorstandssitzung (Prep fertig). Ein Entwurf wartet auf dich im Inbox.', steps: ['Checked Calendar', 'Checked Inbox'] } : { text: 'Erledigt. Ich habe den aktuellen App-Kontext mitgenutzt und nichts ohne deine Freigabe gesendet.', steps: ['Read in-app context'] };
  return { text: `I work as “${a.role}”. I can only reach: ${a.scopes.join(', ')}. Tell me what to do.`, steps: ['Loaded role + scopes'] };
}

export function fakeAdapter({ storage = globalThis.localStorage, tick = 900, undo = 5000 } = {}) {
  const db = clone(DATA);
  const listeners = new Map();
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(SETTINGS_KEY) || '{}'); } catch { saved = {}; }

  const emit = (event, data) => { for (const fn of listeners.get(event) || []) fn(clone(data)); };
  const table = (entity) => db[entity] || fail('not_found', `No entity ${entity}`);
  const uid = () => Math.random().toString(36).slice(2, 8);
  const changed = (entity, id, by = 'you') => emit('changed', { entity, id, by });
  const now = () => new Date().toTimeString().slice(0, 5);
  const handoffs = new Map(); // run id -> agent that posts the result when the run is done

  // Runs and notifications are listed newest first (as the brain's queries order them); everything else in order.
  const NEWEST_FIRST = new Set(['run', 'notification', 'invoice', 'automation', 'automation_run', 'workout_template']);
  function insert(entity, data, by) {
    const row = { id: data.id || uid(), ...data };
    if (NEWEST_FIRST.has(entity)) table(entity).unshift(row);
    else table(entity).push(row);
    changed(entity, row.id, by);
    return row;
  }

  const handlers = {
    'agents.list': () => ({ agents: table('agent') }),
    'store.read': ({ entity }) => table(entity),
    'store.apply': ({ entity, op, id, data = {} }) => {
      const rows = table(entity);
      if (op === 'insert') return { entity, id: insert(entity, data, 'you').id, by: 'you' };
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) fail('not_found', `No ${entity} ${id}`);
      if (op === 'update') rows[i] = { ...rows[i], ...data, id };
      else if (op === 'delete') rows.splice(i, 1);
      else fail('bad_change', `Unknown op ${op}`);
      changed(entity, id);
      return { entity, id, by: 'you' };
    },
    'settings.get': () => ({ ...SETTINGS, ...saved }),
    'settings.set': ({ values }) => {
      saved = { ...saved, ...values };
      try { storage?.setItem(SETTINGS_KEY, JSON.stringify(saved)); } catch { /* private mode: keep it in memory */ }
      changed('setting', Object.keys(values).join(','));
      return { ...SETTINGS, ...saved };
    },
    'memory.note': () => ({ id: uid() }),
    'workspace.profile': () => {
      const merged = { ...SETTINGS, ...saved };
      const hasAlnum = (s) => /[\p{L}\p{N}]/u.test(String(s || ''));
      const alnumChars = (s) => [...String(s || '')].filter((c) => /[\p{L}\p{N}]/u.test(c));
      const deriveInit = (name) => {
        const parts = name.trim().split(/[\s-]+/).filter(hasAlnum);
        if (!parts.length) return ['TA', 'T'];
        const letters = parts.map(alnumChars);
        const f = letters[0][0].toUpperCase()[0];
        if (letters.length >= 2) return [f + letters.at(-1)[0].toUpperCase()[0], f];
        const s2 = letters[0][1] ? letters[0][1].toUpperCase()[0] : '';
        return [f + s2 || 'TA', f];
      };
      const ob = merged.onboarding || {};
      const rawCand = [merged.ownerName, ob.name].map((v) => String(v || '').trim().replace(/\s+/g, ' ')).find(hasAlnum) || '';
      const rawSb = merged.secondBrain;
      let sbRoot = typeof rawSb === 'string' ? rawSb.trim() : (rawSb?.root || '').trim();
      let sbProjects = typeof rawSb === 'string' ? rawSb.trim() : (rawSb?.projects || rawSb?.root || '').trim();
      if (merged.secondBrainRoot && String(merged.secondBrainRoot).trim()) {
        sbRoot = String(merged.secondBrainRoot).trim();
        sbProjects = sbProjects || sbRoot;
      }
      let explicitTitle = String(merged.workspaceTitle || '').trim();
      if (!explicitTitle && sbRoot) {
        const segs = sbRoot.replace(/\/+$/, '').split('/');
        const leaf = segs.at(-1) || '', parent = ['projekte', 'projects'].includes(leaf.toLowerCase()) ? (segs.at(-2) || '') : '';
        for (const c of [leaf, parent]) {
          if (c.endsWith(' OS') && hasAlnum(c.slice(0, -3))) { explicitTitle = c; break; }
        }
      }
      let name = rawCand, initials = 'TA', wsInitial = 'T', wsTitle = explicitTitle || 'Tandem';
      if (name) {
        [initials, wsInitial] = deriveInit(name);
        const firstWord = name.split(/\s+/).find(hasAlnum) || name.split(/\s+/)[0];
        wsTitle = explicitTitle || `${firstWord} OS`;
        if (!sbProjects) sbProjects = `~/Desktop/${firstWord}/Projekte`;
      } else if (explicitTitle && explicitTitle.endsWith(' OS') && hasAlnum(explicitTitle.slice(0, -3))) {
        name = explicitTitle.slice(0, -3).trim();
        [initials, wsInitial] = deriveInit(name);
      } else {
        name = 'Tandem';
      }
      if (merged.ownerInitials && hasAlnum(merged.ownerInitials)) {
        const ci = alnumChars(merged.ownerInitials).join('').toUpperCase().slice(0, 2);
        if (ci) { initials = ci; wsInitial = ci[0]; }
      }
      return {
        name,
        initials,
        workspaceInitial: wsInitial,
        workspaceTitle: wsTitle,
        secondBrainRoot: sbRoot,
        projectsRoot: sbProjects,
        configured: Boolean(sbRoot),
      };
    },
    'workspace.create': ({ name, projects, existing }) => {
      const root = existing || `~/Desktop/${name.trim().split(/\s+/)[0]}/Projekte`;
      saved = { ...saved, ownerName: name.trim(), secondBrain: { root, projects: root } };
      changed('profile', 'owner');
      return { root, projects };
    },
    'onboarding.finish': ({ name } = {}) => {
      if (name?.trim()) {
        saved = { ...saved, ownerName: name.trim() };
        changed('profile', 'owner');
      }
      return { completed: true };
    },
    'agents.create': ({ name, role, color }) => {
      if (!name?.trim() || !role?.trim()) fail('bad_args', 'Enter an agent name and role');
      return insert('agent', { name, role, color, harness: 'deepagents' }, 'you');
    },
    // Your message is stored at once; the agent answers a moment later (canned replies, or a handoff to the agent
    // named with @). The brain streams the same rows as `changed` events.
    'chat.clear': ({ agent }) => {
      const rows = (data.message || []).filter((m) => m.agent === agent);
      data.message = (data.message || []).filter((m) => m.agent !== agent);
      for (const r of rows) emit('changed', { entity: 'message', op: 'delete', id: r.id, rev: ++rev });
      return { ok: true, agent, cleared: rows.length };
    },
    'memory.dream': () => ({ ok: true, summary: 'Consolidated recent notes into Memory/topics/.' }),
    'chat.send': ({ agent, text, via = 'workspace' }) => {
      const a = table('agent').find((x) => x.id === agent) || fail('not_found', `No agent ${agent}`);
      const t = now();
      const msg = insert('message', { agent, who: 'me', t, text }, 'you');
      const target = table('agent').find((x) => x.id !== agent && text.includes('@' + x.name));
      if (target) {
        const task = text.replace('@' + target.name, '').trim();
        const run = insert('run', { name: `${target.name} · Handoff`, agent: target.name, status: 'running', pct: 4, note: task.slice(0, 60) || 'Working on your request', sandbox: 'Strands Box', done: `${target.name} finished: result posted in its DM`, speed: 10 }, 'agent');
        handoffs.set(run.id, { target: target.id, source: agent });
        insert('message', { agent, who: agent, t, text: '', card: { agent: target.id, lane: run.id, title: task || 'Task', go: 'chat' } }, 'agent');
        emit('voice.state', { state: 'thinking', runId: run.id, agent: target.id, via });
        return { runId: run.id, id: msg.id };
      }
      const runId = `run_${uid()}`;
      emit('voice.state', { state: 'thinking', runId, agent, via });
      const response = reply(a, text);
      const pieces = response.text.match(/.{1,24}(?:\s|$)/g) || [response.text];
      pieces.forEach((piece, index) => setTimeout(() => emit('run', {
        runId, agent, thread: agent, via, kind: 'progress', data: { text: pieces.slice(0, index + 1).join('') },
      }), 100 + index * 90));
      setTimeout(() => {
        insert('message', { agent, who: agent, t, ...response }, 'agent');
        emit('run', { runId, agent, thread: agent, via, kind: 'result', data: { text: response.text } });
        emit('voice.state', { state: via === 'voice' ? 'speaking' : 'idle', runId, agent, via, text: response.text });
      }, 1100);
      return { runId, id: msg.id };
    },
    'chat.voice_state': ({ state, ...rest }) => {
      if (!['listening', 'thinking', 'executing', 'speaking', 'idle'].includes(state)) {
        fail('bad_args', 'state must be listening, thinking, executing, speaking, or idle');
      }
      const payload = { state, ...rest };
      emit('voice.state', payload);
      return payload;
    },
    'chat.mention': ({ agent, target, text }) => {
      const selected = table('agent').find((item) => item.id === target) || fail('not_found', `No agent ${target}`);
      return handlers['chat.send']({ agent, text: `@${selected.name} ${text}` });
    },
    // A background run: progress ticks in the fake; the brain sends the same `changed` and `run` events.
    'runs.start': ({ name, agent, note, sandbox = 'Strands Box', done, go, speed }) => {
      const row = insert('run', { name, agent, status: 'running', pct: 4, note, sandbox, done, go, speed }, 'you');
      return { runId: row.id };
    },
    // Prepared cards (CONTRACTS §9). Send parks the card as `pending` for the undo window, then the parked run
    // "resumes": the card's own effects are applied (the brain's connectors do this) and it ends `done`.
    'cards.decide': ({ id, decision, draft, edits }) => {
      const c = card(id, ['open']);
      if (decision === 'dismiss') return setCard(c, { status: 'dismissed' });
      if (decision !== 'send') fail('bad_args', `Unknown decision ${decision}`);
      pending.set(id, setTimeout(() => finish(id), undo));
      return setCard(c, { status: 'pending', sent_draft: edits?.draft ?? draft ?? c.draft ?? null });
    },
    'cards.undo': ({ id }) => {
      const c = card(id, ['pending']);
      clearTimeout(pending.get(id));
      pending.delete(id);
      return setCard(c, { status: 'open' });
    },
    'cards.note': ({ id, reason }) => setCard(card(id), { reason }),
    'gmail.sync': () => fail('not_connected', 'Gmail requires a linked account'),
    'connectors.link': ({ toolkit, alias }) => ({ redirect_url: `https://backend.composio.dev/oauth/${toolkit}`, request_id: `req_${uid()}`, toolkit, alias: alias || '' }),
    'connectors.status': ({ request_id }) => ({ status: 'ACTIVE', connected_account_id: `ca_${request_id || uid()}` }),
    'connectors.accounts': () => ({ accounts: [] }),
    'connectors.disconnect': ({ account }) => ({ disconnected: true, id: account }),
    'connectors.sync': () => ({ changed: 0 }),
    'connectors.drive_search': () => ({ files: [] }),
    'cards.snooze': ({ id, until }) => setCard(card(id, ['open']), { status: 'snoozed', snooze_until: until }),
    'cards.reopen': ({ id }) => setCard(card(id, ['snoozed']), { status: 'open', snooze_until: null }),
    ...modelsHandlers({ emit, fail }),
    ...automationHandlers({ table, insert, changed, fail, emit, tick,
      models: () => handlers['models.list'](),
      defaultModel: async () => { const chat = (await handlers['models.roles']())?.chat; return (await handlers['models.list']()).includes(chat) ? chat : null; } }),
  };

  const pending = new Map(); // card id -> undo timer
  function card(id, states) {
    const c = table('card').find((x) => x.id === id) || fail('not_found', `No card ${id}`);
    if (states && !states.includes(c.status)) fail('bad_state', `Card ${id} is ${c.status}`);
    return c;
  }
  function setCard(c, data, by = 'you') {
    Object.assign(c, data);
    changed('card', c.id, by);
    if (data.status) emit('card', { id: c.id, status: c.status });
    return { id: c.id, status: c.status };
  }
  const update = (entity, id, data) => {
    const r = table(entity).find((x) => x.id === id);
    if (r) { Object.assign(r, data); changed(entity, id, 'agent'); }
  };
  function finish(id) {
    pending.delete(id);
    const c = card(id);
    const edited = c.sent_draft && c.draft && c.sent_draft !== c.draft;
    if (c.thread && c.draft) update('thread', c.thread, { sent: now(), ...(edited ? { edit: c.sent_draft } : {}) });
    if (c.thread && c.change) update('thread', c.thread, { cal: null });
    if (c.invoice) update('invoice', c.invoice, { status: 'filed' });
    if (c.suggestion) update('automation_suggestion', c.suggestion, { gone: true });
    const styleNote = edited ? `${c.sent_draft.length < c.draft.length ? 'Shorter replies' : 'More detail'} for ${c.to}` : undefined;
    setCard(c, { status: 'done', ...(styleNote ? { styleNote } : {}) }, 'agent');
  }

  // tick 0 turns the simulated background work off (unit tests).
  if (tick) setInterval(() => {
    const runs = db.run;
    for (const l of runs) {
      if (l.status === 'queued' && !runs.some((x) => x.status === 'running' && x !== l) && Math.random() < 0.3) {
        l.status = 'running';
        changed('run', l.id, 'agent');
      }
      if (l.status !== 'running') continue;
      l.pct = Math.min(100, l.pct + (l.speed || 1) * (6 + Math.random() * 10));
      const handoff = handoffs.get(l.id);
      if (handoff) emit('run', { runId: l.id, agent: handoff.target, thread: handoff.source, kind: 'progress', data: { text: 'Working in the delegated agent’s workspace.' } });
      if (l.pct >= 100) {
        l.status = 'done';
        let thread;
        if (handoffs.has(l.id)) {
          const { target: to, source } = handoffs.get(l.id);
          thread = source;
          handoffs.delete(l.id);
          insert('message', { agent: to, who: to, t: now(), text: 'Done. Here is what I found, grounded in my scoped folders only.', steps: ['Read scoped context', 'Posted result'] }, 'agent');
          const a = table('agent').find((x) => x.id === to);
          if (a) { a.unread = (a.unread || 0) + 1; changed('agent', to, 'agent'); }
          emit('run', { runId: l.id, agent: to, thread: source, kind: 'progress', data: { text: 'The delegated agent has a result.' } });
        }
        const n = { kind: 'subagent', title: `Parallel Subagent done · ${l.name}`, body: l.done || l.note, go: l.go };
        insert('notification', { time: new Date().toTimeString().slice(0, 5), read: false, ...n }, 'agent');
        emit('notify', n);
        emit('run', { runId: l.id, agent: l.agent, ...(thread ? { thread } : {}), kind: 'result', data: { status: 'done' } });
      }
      changed('run', l.id, 'agent');
    }
  }, tick);

  return {
    commands: Object.keys(handlers),
    async request(cmd, args = {}) {
      const h = handlers[cmd];
      if (!h) fail('unknown_command', `The fake brain has no command ${cmd}`);
      return clone(await h(clone(args)));
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
  };
}
