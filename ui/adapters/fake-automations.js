// Automations v2 in the fake brain (CONTRACTS §23), with the same checks as tandem_brain/automations.py: a category
// from the list, a folder that exists, a model that models.list offers (or `code`). Runs finish after one tick.
const CATEGORIES = ['mail', 'fitness', 'health', 'finance', 'projects', 'system'];
const TIMED = ['schedule', 'heartbeat'];
const DAYS = 'monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat|sunday|sun';
const CLOCK = '(?:at )?(\\d{1,2}):(\\d{2}) ?(am|pm)?';
// The schedule texts the brain's next_due() accepts (tandem_brain/automations.py); anything else is never run.
export function schedulable(text) {
  const raw = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const every = raw.match(/^(?:every )?(\d+) ?(m|min|mins|minutes|h|hour|hours)$/);
  if (every) return (every[2].startsWith('h') ? 60 : 1) * Number(every[1]) >= 5;
  const m = raw.match(new RegExp(`^(?:(?:every day|daily|each day) )?${CLOCK}$`)) || raw.match(new RegExp(`^(?:every )?(?:${DAYS})s? ${CLOCK}$`));
  if (!m) return false;
  const [hour, minute, half] = [Number(m[1]), Number(m[2]), m[3]];
  return (half ? hour >= 1 && hour <= 12 : hour <= 23) && minute <= 59;
}
const stamp = () => new Date().toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');

export function automationHandlers({ table, insert, changed, fail, emit, models, defaultModel, tick = 900 }) {
  const row = (entity, id) => table(entity).find((r) => r.id === id) || fail('not_found', `No ${entity} ${id}`);
  const remove = (entity, id) => { const rows = table(entity); rows.splice(rows.indexOf(row(entity, id)), 1); changed(entity, id); };
  const set = (entity, r, data, by = 'you') => { Object.assign(r, data); changed(entity, r.id, by); };
  const folder = (id) => (id ? table('project').find((p) => p.id === id) || fail('unknown_project', `No project folder for ${id}`) : null);
  const box = (p) => (p ? `read: ${p.name}/ · write: ${p.name}/research/` : 'No folder');
  const busy = new Set(); // one run per automation at a time, like the brain
  const text = (v, k) => (typeof v === 'string' && v.trim() ? v.trim() : fail('bad_args', `${k} is required`));

  async function create({ name, trigger, detail, action, approval, category, project, model, agent }) {
    const n = text(name, 'name'), tk = text(trigger, 'trigger'), act = text(action, 'action'), ap = text(approval, 'approval');
    if (TIMED.includes(tk) && !schedulable(detail)) fail('bad_schedule', 'Use HH:MM, every day HH:MM, <weekday> HH:MM or every N min|h');
    const cat = category || (tk === 'mail' ? 'mail' : 'system');
    if (!CATEGORIES.includes(cat)) fail('bad_args', `category must be one of ${CATEGORIES.join(', ')}`);
    const p = folder(project || null);
    const m = text(model, 'model');
    if (m === 'code') fail('model_unavailable', 'No code actions are available yet; choose a model');
    if (!(await models()).includes(m)) fail('model_unavailable', `Model ${m} is not offered by any connected provider`);
    return { id: insert('automation', { n, tk, tl: detail || '', act, ap, box: box(p), last: 'Never', on: true, category: cat, project: p ? p.id : null, model: m, agent: agent || null, paused_by_archive: false }, 'you').id };
  }

  return {
    'automation.create': create,
    'automation.list': ({ category, project, q } = {}) => ({ automations: table('automation').filter((a) => (!category || a.category === category)
      && (project == null || (a.project || '') === project) && (!q || `${a.n} ${a.tl} ${a.act}`.toLowerCase().includes(String(q).toLowerCase()))) }),
    'automation.toggle': ({ id, on }) => { const a = row('automation', id); set('automation', a, { on: !!on }); return { id, on: !!on }; },
    'automation.run_now': ({ id }) => {
      const a = row('automation', id);
      if (busy.has(a.id)) fail('busy', `${a.n} is still running`);
      const run = insert('automation_run', { t: stamp(), n: a.n, st: 'running', d: '–', x: 'started', automation: a.id }, 'system');
      const started = Date.now();
      busy.add(a.id);
      setTimeout(async () => {
        busy.delete(a.id);
        // Same outcome rules as the brain: the stored model exactly, or a visible failure; a folder that went away fails.
        const offered = await models();
        const dir = a.project ? table('project').find((p) => p.id === a.project) : null;
        // A row from before Phase 3 has no model and runs with the agent's default, as in the brain (§23).
        const why = a.model && !offered.includes(a.model) ? `Model ${a.model} is not available; the run did not start (no fallback model)`
          : a.project && !dir ? `No project folder for ${a.project}` : '';
        set('automation_run', run, { st: why ? 'failed' : 'ok', d: `${((Date.now() - started) / 1000).toFixed(1)} s`, x: why || (dir ? `wrote to ${dir.name}/research/` : 'done') }, 'system');
        set('automation', a, { last: stamp() }, 'system');
        if (why) {
          const n = { kind: 'automation_failed', title: `${a.n} did not run`, body: why, go: 'automations' };
          insert('notification', { time: new Date().toTimeString().slice(0, 5), read: false, ...n }, 'system');
          emit('notify', { kind: 'warn', title: n.title, body: why });
        }
      }, tick);
      return { id: run.id, status: 'running' };
    },
    'automation_suggestion.accept': async ({ id, project, model, approval }) => {
      const s = row('automation_suggestion', id);
      const chosen = model || (await defaultModel()); // like the brain: the chat model of this moment, stored exactly
      if (!chosen) fail('bad_args', 'An automation needs a model (provider:model) or code');
      const made = await create({ name: s.title, trigger: s.tk, detail: s.tl, action: s.act, approval: approval || 'Always ask', category: s.category || (s.tk === 'mail' ? 'mail' : 'system'), project: project === undefined ? s.project : project, model: chosen });
      remove('automation_suggestion', id);
      return made;
    },
    'automation_suggestion.dismiss': ({ id }) => { remove('automation_suggestion', id); return { id }; },
  };
}
