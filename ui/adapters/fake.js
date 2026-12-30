// The fake bridge adapter (CONTRACTS §2): the prototype's sample data and in-memory behaviour, behind the same
// request/on interface as the real brain. Every answer is a copy, so the UI can only change data through a command.
// Not shipped in release builds (T8.17).
import { DATA, SETTINGS } from './fake-data.js';
import { modelsHandlers } from './fake-models.js';
import { automationHandlers } from './fake-automations.js';
import { wearablesHandlers } from './fake-wearables.js';
import { calendarHandlers } from './fake-calendar.js';
import { fitnessHandlers } from './fake-fitness.js';
import { updatesHandlers } from './fake-updates.js';
import { tasksHandlers } from './fake-tasks.js';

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

// The models each harness can run in the fake (the brain filters senses' /v1/models the same way, §18).
const HARNESS_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex CLI', 'gemini-cli': 'Gemini CLI', deepagents: 'Deep Agents' };
const HARNESS_MODELS = {
  'claude-code': [
    ['claude:claude-opus-5-6', 'Claude Opus 5.6'],
    ['claude:claude-sonnet-5-6', 'Claude Sonnet 5.6'],
    ['claude:claude-fable-5-2', 'Claude Fable 5.2'],
    ['claude:claude-opus-5-5', 'Claude Opus 5.5'],
    ['claude:claude-sonnet-5-5', 'Claude Sonnet 5.5'],
    ['claude:claude-haiku-5-5', 'Claude Haiku 5.5'],
    ['claude:claude-sonnet-4-6', 'Claude Sonnet 4.6'],
    ['claude:claude-opus-4-7', 'Claude Opus 4.7'],
  ],
  codex: [
    ['openai:gpt-6.3-astra', 'GPT-6.3-Astra'],
    ['openai:gpt-6.2-astra', 'GPT-6.2-Astra'],
    ['openai:gpt-6.2-sol', 'GPT-6.2-Sol'],
    ['openai:gpt-6.1-terra', 'GPT-6.1 Terra'],
    ['openai:gpt-6-luna', 'GPT-6-Luna'],
    ['openai:gpt-5', 'GPT-5'],
  ],
  'gemini-cli': [
    ['gemini:gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
    ['gemini:gemini-3.8-flash', 'Gemini 3.8 Flash'],
    ['gemini:gemini-3-pro', 'Gemini 3 Pro'],
    ['gemini:gemini-3-flash', 'Gemini 3 Flash'],
  ],
  deepagents: [
    ['openai:gpt-6.3-astra', 'GPT-6.3-Astra'],
    ['openai:gpt-6-luna', 'GPT-6-Luna'],
    ['gemini:gemini-3.8-flash', 'Gemini 3.8 Flash'],
    ['gemini:gemini-3-flash', 'Gemini 3 Flash'],
    ['openai:gpt-5', 'GPT-5'],
    ['ollama:qwen3:8b', 'Qwen3 8B · local'],
  ],
};

// `?fresh=1` in the page URL starts the fake as a new install (no user data, only the main agent), for the first-run
// screens, their screenshots and the design probe (§20).
const FRESH = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fresh');
export function fakeAdapter({ storage = globalThis.localStorage, tick = 900, undo = 5000, fresh = FRESH } = {}) {
  const db = clone(DATA);
  if (fresh) for (const k of Object.keys(db)) if (Array.isArray(db[k])) db[k] = k === 'agent' ? db[k].filter((a) => a.id === 'main') : [];
  const listeners = new Map();
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(SETTINGS_KEY) || '{}'); } catch { saved = {}; }

  const emit = (event, data) => { for (const fn of listeners.get(event) || []) fn(clone(data)); };
  const table = (entity) => db[entity] || fail('not_found', `No entity ${entity}`);
  const uid = () => Math.random().toString(36).slice(2, 8);
  const changed = (entity, id, by = 'you') => emit('changed', { entity, id, by });
  const now = () => new Date().toTimeString().slice(0, 5);
  const handoffs = new Map(); // run id -> agent that posts the result when the run is done
  const chatRuns = new Map(); // a DM's run id -> its agent (status running until the reply, runs.cancel)
  const cancelled = new Set();
  const agentRow = (id) => table('agent').find((x) => x.id === id) || fail('not_found', `No agent ${id}`);
  const setStatus = (id, status) => { const a = table('agent').find((x) => x.id === id); if (a && a.status !== status) { a.status = status; changed('agent', id, 'agent'); } };
  // §18 agents.create v2 in the fake: the same checks the brain makes, the same frontmatter fields on the row.
  function spawnAgent({ name, role, color, harness, model, project, context }) {
    if (!HARNESS_MODELS[harness]) fail('unknown_harness', 'There is no such harness folder under Harnesses/');
    const cli = modelsCli(harness);
    if (cli && !cli.ver) throw { code: 'harness_missing', message: `${cli.n} is not installed`, install: cli.inst };
    if (harness === 'deepagents' && !model) fail('bad_args', 'Pick a model for Deep Agents');
    if (model && !HARNESS_MODELS[harness].some(([id]) => id === model)) fail('model_unavailable', `${model} is not available for ${harness}`);
    const p = project ? table('project').find((x) => x.id === project) || fail('bad_args', 'No such project') : null;
    const id = name.trim().toLowerCase().replace(/[äöü]/g, (m) => ({ ä: 'ae', ö: 'oe', ü: 'ue' }[m])).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (table('agent').some((x) => x.id === id)) fail('already_exists', `An agent ${id} already exists`);
    const scope = p ? { read: [p.name], write: [`${p.name}/research`], network: false, terminal: false } : { read: [], write: [], network: false, terminal: false };
    const outside = context && (context.startsWith('/') || context.startsWith('../'));
    const row = insert('agent', { id, name: name.trim(), role, description: role, color, harness, harnessName: HARNESS_NAMES[harness], model: model || '', project: p?.id || null, context: context && !outside ? [context] : [], scope, scopes: scope.read, status: 'idle', archived: false, av: name.trim().split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase() }, 'you');
    if (outside) return { id: row.id, card: handlers['agents.set_context']({ id: row.id, path: context }).card };
    return { id: row.id };
  }
  const modelsCli = (harness) => harness === 'deepagents' ? null : handlers['harness.list']().find((r) => r.logo === { 'claude-code': 'claude-code', codex: 'codex', 'gemini-cli': 'gemini' }[harness]);

  // Runs and notifications are listed newest first (as the brain's queries order them); everything else in order.
  const NEWEST_FIRST = new Set(['run', 'notification', 'invoice', 'automation', 'automation_run', 'workout_template']);
  function insert(entity, data, by) {
    const row = { id: data.id || uid(), ...data };
    if (NEWEST_FIRST.has(entity)) table(entity).unshift(row);
    else table(entity).push(row);
    changed(entity, row.id, by);
    return row;
  }

  const fitness = fitnessHandlers({ table, insert: (...a) => insert(...a), changed, fail });
  const { finish: finishCalendar, ...calendar } = calendarHandlers({ table, insert: (...a) => insert(...a), changed, fail, decide: (id) => handlers['cards.decide']({ id, decision: 'send' }) });
  const handlers = {
    ...calendar,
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
    'workspace.health': () => ({ ok: true, brain: true, senses: true, modelsCount: 3, composioKey: true, gitAvailable: true, issues: [] }),
    'screen.abort': () => ({ ok: true, aborted: true }),
    'screen.reset': () => ({ ok: true, aborted: false, paused: false }),
    'updates.remove': ({ id }) => { const rows = table('notification'); const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); changed('notification', id); return { id, removed: true }; },
    'updates.cleanup': () => { const rows = table('notification'); const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) { if (rows[i].read && !rows[i].pinned) rows.splice(i, 1); } changed('notification', '*'); return { removed: before - rows.length }; },
    'updates.get_retention': () => ({ days: Number(saved['updates.retention_days'] || 3), allowed: [2, 3, 7] }),
    'updates.set_retention': ({ days }) => { saved['updates.retention_days'] = Number(days) || 3; return { days: saved['updates.retention_days'], pruned: 0 }; },
    'briefing.get': () => ({ config: { enabled: true, time: '07:30', catchUp: true, style: 'assessed', ...saved['briefing.config'] }, latest: saved['briefing.latest'] || null, run: null }),
    'briefing.configure': (patch) => { saved['briefing.config'] = { ...(saved['briefing.config'] || {}), ...(patch || {}) }; return handlers['briefing.get']().config; },
    'briefing.generate': () => {
      const facts = saved['briefing.config']?.style === 'facts', rows = table('message'), id = 'briefmsg_20261222', at = rows.findIndex((m) => m.id === id);
      const summary = '2 Termine heute, 3 ungelesene Mails, 1 fällige Aufgabe. Keine Karte wartet auf dich.';
      if (at >= 0) rows.splice(at, 1);
      rows.push({ id, agent: 'main', who: 'main', t: '14:22', text: '', ...(fakeActiveThreads.main ? { thread_id: fakeActiveThreads.main } : {}), card: {
        kind: 'briefing', dateLabel: 'Dienstag, 22. Dezember', timeLabel: '14:22', catchUp: false, lang: 'de', summary, speech: summary, source: 'Stand: 14:22 Uhr · Gmail, Outlook, Kalender',
        assessment: facts ? null : { text: 'Bis zum Training um 18 Uhr ist nichts fest eingeplant.', steps: ['Angebot fertig machen', 'Drei Mails beantworten'] },
        cells: [{ k: 'Kalender', v: '2 Termine', d: '18:00 Training', go: 'calendar' }, { k: 'Posteingang', v: '3 ungelesen', d: 'Keine als wichtig eingestuft', go: 'inbox' }, { k: 'Aufgaben', v: '1 fällig', d: 'Keine Karte wartet auf dich', go: 'tasks' }],
      } });
      setTimeout(() => { changed('message', id); emit('briefing', { status: 'done' }); }, 0);
      return { status: 'running' };
    },
    'briefing.acknowledge': () => ({ ok: true, seen: true }),
    'newsletter.get': () => {
      const defCfg = {
        keywords: [],
        summaries: false,
        title: 'Die Morgenausgabe',
        morningEnabled: true,
        time: '08:00',
        eveningEnabled: true,
        eveningTime: '20:00',
        days: [1, 1, 1, 1, 1, 1, 0],
        schedule: 'every day 08:00',
        catchUp: true,
        sections: [
          { id: 'ai', name: 'KI & Agenten', enabled: true, kicker: 'KI & AGENTEN' },
          { id: 'depot', name: 'Aktien & Depot', enabled: true, kicker: 'AKTIEN & DEPOT' },
          { id: 'world', name: 'Welt & Wirtschaft', enabled: true, kicker: 'WELT & WIRTSCHAFT' },
        ],
        sources: [
          { id: 'src-lc', kind: 'RSS', section: 'ai', label: 'beispiel-labor.example', url: 'https://beispiel-labor.example/rss', status: 'ok', storyCount: 14, lastChecked: '08:00' },
          { id: 'src-cc', kind: 'RSS', section: 'ai', label: 'agentenblatt.example', url: 'https://agentenblatt.example/atom', status: 'ok', storyCount: 6, lastChecked: '08:00' },
          { id: 'src-fin', kind: 'RSS', section: 'depot', label: 'finanzbeispiel.example', url: 'https://finanzbeispiel.example/rss', status: 'ok', storyCount: 9, lastChecked: '08:00' },
          { id: 'src-w1', kind: 'RSS', section: 'world', label: 'reiseblatt.example', url: 'https://reiseblatt.example/rss', status: 'ok', storyCount: 11, lastChecked: '08:00' },
          { id: 'src-w2', kind: 'RSS', section: 'world', label: 'stadtnotiz.example', url: 'https://stadtnotiz.example/rss', status: 'error', error: 'Seit gestern nicht erreichbar', storyCount: 0, lastChecked: '08:00' },
        ],
        watchlist: ['Musterwerk AG', 'Nordlicht SE', 'Beispiel ETF Welt'],
      };
      const cfg = saved['newsletter.config'] ? { ...defCfg, ...saved['newsletter.config'] } : defCfg;
      return { config: cfg, editions: saved['newsletter.editions'] || [] };
    },
    'newsletter.configure': (patch) => {
      const cur = handlers['newsletter.get']().config;
      const next = { ...cur, ...(patch || {}) };
      if (next.time) next.schedule = `every day ${next.time}`;
      saved['newsletter.config'] = next;
      changed('setting', 'newsletter.config');
      return next;
    },
    'newsletter.check_source': ({ id, url } = {}) => {
      const cfg = handlers['newsletter.get']().config;
      const src = (cfg.sources || []).find((s) => (id && s.id === id) || (url && s.url === url));
      if (src) {
        src.status = 'ok';
        src.storyCount = src.storyCount || 7;
        src.lastChecked = now();
        delete src.error;
        saved['newsletter.config'] = cfg;
      }
      return { ok: true, error: null, source: src || { url, status: 'ok', storyCount: 7, lastChecked: now() }, config: cfg };
    },
    'newsletter.run_now': ({ editionType = 'morning' } = {}) => {
      const cfg = handlers['newsletter.get']().config;
      const enabled = (cfg.sections || []).filter((s) => s.enabled !== false);
      const edNum = (saved['newsletter.editions'] || []).length + 1;
      const isEvening = editionType === 'evening';
      const keyword = (text) => (cfg.keywords || []).find((w) => text.toLowerCase().includes(w.toLowerCase())) || '';
      const samplePhoto = (n) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${[675, 800, 900][n % 3]}"><rect width="100%" height="100%" fill="hsl(${n * 47 % 360} 35% 62%)"/><circle cx="${300 + n * 90 % 600}" cy="380" r="210" fill="hsl(${n * 47 % 360} 40% 38%)"/></svg>`)}`;
      const pages = (isEvening
        ? [{ id: 'recap', name: 'Tagesrückblick', kicker: 'ABENDAUSGABE' }, { id: 'projects', name: 'Projekte & Code', kicker: 'PROJEKTE' }, ...enabled]
        : enabled
      ).map((sec, idx) => {
        const srcs = (cfg.sources || []).filter((s) => s.section === sec.id && s.status !== 'error');
        const empty = !isEvening && srcs.length === 0;
        const srcLabel = srcs[0]?.label || 'Tandem Workspace';
        const srcUrl = srcs[0]?.url || '#';
        const page = {
          id: sec.id,
          num: `S. ${idx + 1}`,
          tab: sec.name,
          kicker: sec.kicker || sec.name.toUpperCase(),
          empty,
          lead: empty ? null : {
            kicker: sec.kicker || sec.name.toUpperCase(),
            headline: isEvening ? `Abend-Update: ${sec.name}` : `Aktuelle Meldung aus ${sec.name}`,
            byline: `Kuratiert aus ${srcLabel} · ${now()}`,
            paragraphs: isEvening ? [`Zusammenfassung der wichtigsten Entwicklung im Ressort ${sec.name}.`] : [
              `Das ist eine Beispielmeldung aus dem Ressort ${sec.name}. Sie zeigt, wie der Anfang eines Artikels in der Zeitung aussieht.`,
              'Der zweite Absatz gibt mehr Hintergrund. In einer echten Ausgabe steht hier der Originaltext der Quelle, gekürzt am Ende eines Satzes.',
              'Wer mehr wissen will, öffnet unten die Quelle oder fragt im Chat nach.',
            ],
            sourceLabel: srcLabel,
            url: srcUrl,
            imageUrl: isEvening ? '' : samplePhoto(idx),
            keyword: keyword(sec.name),
            ...(cfg.summaries ? { summary: `Kurzfassung der Meldung aus ${sec.name} in einfachen Worten.` } : {}),
          },
          items: empty ? [] : ['Zweite', 'Dritte', 'Vierte'].slice(0, isEvening ? 1 : 3).map((nth, k) => ({
            headline: `${nth} Meldung in ${sec.name}`,
            text: 'Kurzüberblick aus deinen Quellen.',
            paragraphs: ['Kurzüberblick aus deinen Quellen.', 'Auch die weiteren Meldungen haben etwas Text.'],
            sourceLabel: srcLabel,
            url: srcUrl,
            imageUrl: isEvening || k === 2 ? '' : samplePhoto(idx + k + 1),
            keyword: '',
          })),
          sourceCount: srcs.length,
          unreachableSources: (cfg.sources || []).filter((s) => s.section === sec.id && s.status === 'error').map((s) => ({ label: s.label, url: s.url, error: s.error || 'Nicht erreichbar' })),
        };
        if (sec.id === 'depot') {
          page.watchlist = cfg.watchlist || [];
          page.tickers = (cfg.watchlist || []).map((sym) => ({ sym, val: null, chg: null }));
        }
        return page;
      });
      const ed = {
        id: (isEvening ? 'ed_eve_' : 'ed_') + uid(),
        kind: 'newsletter',
        editionType,
        label: isEvening ? 'Abendausgabe' : 'Newsletter',
        editionNo: isEvening ? `Abendausgabe #${edNum}` : `Ausgabe #${edNum}`,
        issueNumber: edNum,
        date: '2026-12-22',
        dateLabel: 'Di, 22.12.2026',
        time: now(),
        title: isEvening ? 'Die Abendausgabe' : (cfg.title || 'Die Morgenausgabe'),
        body: `${(cfg.sources || []).length} Quellen in ${pages.length} Ressorts ausgewertet.`,
        empty: pages.every((p) => p.empty),
        bullets: pages.filter((p) => p.lead).slice(0, 3).map((p) => ({ headline: p.lead.headline, sourceLabel: p.lead.sourceLabel })),
        pages,
        sourceCount: (cfg.sources || []).length,
      };
      saved['newsletter.editions'] = [ed, ...(saved['newsletter.editions'] || [])].slice(0, 20);
      insert('notification', {
        id: 'upd_ed-' + ed.id,
        kind: 'newsletter',
        area: 'newsletter',
        title: ed.title,
        body: ed.body,
        time: ed.time,
        created_at: new Date().toISOString(),
        read: false,
        go: 'updates',
        bullets: ed.bullets,
        edition: ed,
      }, 'system');
      return ed;
    },
    'newsletter.save_context': ({ project }) => ({ ok: true, path: `Projekte/${project || 'Steve'}/context/daily.md`, project: project || 'Steve' }),
    'newsletter.dossier_now': () => ({ id: 'dos_fake', title: 'Dossier', pages: [] }),
    'news.podcast': () => ({ ok: true, script: 'Hier ist dein Tandem News-Podcast für heute.' }),
    'voice.catalog': () => ({
      providers: [
        { id: 'gemini', name: 'Gemini TTS & Live', count: 30, hasKey: true, local: false, voices: [{ id: 'Sulafat', name: 'Sulafat', style: 'Warm', lang: 'multi' }, { id: 'Charon', name: 'Charon', style: 'Informative', lang: 'multi' }, { id: 'Puck', name: 'Puck', style: 'Upbeat', lang: 'multi' }] },
        { id: 'openai', name: 'OpenAI TTS (gpt-4o-mini-tts)', count: 11, hasKey: true, local: false, voices: [{ id: 'coral', name: 'Coral', style: 'Clear · Friendly', lang: 'multi' }, { id: 'sage', name: 'Sage', style: 'Calm · Thoughtful', lang: 'multi' }] },
        { id: 'fish', name: 'Fish Audio', count: 4, hasKey: false, local: false, customId: true, voices: [{ id: 'e13fa398a7f445a685316a3de6089ce7', name: 'JARVIS', style: 'Calm · Butler', lang: 'multi' }] },
        { id: 'elevenlabs', name: 'ElevenLabs', count: 6, hasKey: false, local: false, customId: true, voices: [{ id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', style: 'Calm · Multilingual', lang: 'multi' }] },
      ],
      config: { ...fakeVoiceCfg },
      beats: { de: ['Einen Moment.', 'Ich schau kurz nach.', 'Alles klar, Sekunde.', 'Bin dran.'], en: ['One sec.', 'Checking.', 'On it.'] },
    }),
    'voice.configure': (patch) => {
      Object.assign(fakeVoiceCfg, patch || {});
      return { ok: true, config: { ...fakeVoiceCfg } };
    },
    'voice.preview': ({ provider = 'macos', voice = 'Anna' }) => ({ ok: true, provider, voice, played: 'mock' }),
    'workspace.tools': () => ({
      count: 6,
      tools: [
        { name: 'workspace.list_projects', description: 'List all workspace projects.', reach: 'local', requiresApproval: false, category: 'Workspace & Projects' },
        { name: 'workspace.list_cards', description: 'List prepared approval cards.', reach: 'local', requiresApproval: false, category: 'Workspace & Projects' },
        { name: 'create_project', description: 'Create a project folder on disk and in the store.', reach: 'local', requiresApproval: false, category: 'Workspace & Projects' },
        { name: 'agent.spawn', description: 'Create and optionally start a folder or worktree agent.', reach: 'local', requiresApproval: false, category: 'Agents & Multi-Agent' },
        { name: 'mail_search', description: 'Search connected mailboxes.', reach: 'network', requiresApproval: false, category: 'Mail & Inbox' },
        { name: 'mail_send', description: 'Send a new email after approval.', reach: 'network', requiresApproval: true, category: 'Mail & Inbox' },
      ],
    }),
    'workspace.skill_list': () => ({
      catalog: Object.fromEntries(['gmail','outlook'].map(app => [app + '-inbox-triage', { app, name: 'Inbox triage', description: 'Group unread messages by urgency and propose replies.' }])),
      installed: saved.previewSkills || [], protected: [], read: ['mail_search'], write: ['mail_reply'],
    }),
    'workspace.skill_change': ({ id, install }) => {
      const ids = new Set(saved.previewSkills || []);
      if (install) ids.add(id); else ids.delete(id);
      handlers['settings.set']({ values: { previewSkills: [...ids] } });
      return handlers['workspace.skill_list']();
    },
    'workspace.read_asset': ({ project, path = '', base = '' }) => {
      const norm = (p) => {
        const parts = [];
        for (const seg of String(p || '').replace(/^\/+/, '').split('/')) {
          if (!seg || seg === '.') continue;
          if (seg === '..') { if (!parts.length) fail('forbidden', 'Asset path must stay inside the project folder'); parts.pop(); }
          else parts.push(seg);
        }
        return parts.join('/');
      };
      const baseDir = String(base || '').includes('/') ? String(base).slice(0, String(base).lastIndexOf('/')) : '';
      const candidates = [...new Set([baseDir ? norm(`${baseDir}/${path}`) : '', norm(path)].filter(Boolean))];
      const rows = table('project_file').filter((r) => r.project === project && r.k === 'img');
      const hit = rows.find((r) => candidates.includes(r.path));
      if (!hit) fail('not_found', `Asset not found: ${path}`);
      const label = hit.path.split('/').pop();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1528"/><stop offset="100%" stop-color="#172554"/></linearGradient></defs><rect width="800" height="420" fill="url(#g)"/><rect x="44" y="44" width="712" height="332" rx="18" fill="rgba(10,14,24,0.62)" stroke="rgba(148,163,184,0.28)"/><text x="80" y="130" fill="#93c5fd" font-family="ui-monospace,monospace" font-size="14">PROJECT ASSET</text><text x="80" y="182" fill="#f8fafc" font-family="-apple-system,sans-serif" font-size="30" font-weight="600">${label.replace(/[<>&]/g, '')}</text><text x="80" y="224" fill="#94a3b8" font-family="-apple-system,sans-serif" font-size="16">${hit.path.replace(/[<>&]/g, '')}</text></svg>`;
      const b64 = typeof Buffer !== 'undefined' ? Buffer.from(svg, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(svg)));
      return { mime: 'image/svg+xml', dataUrl: `data:image/svg+xml;base64,${b64}`, size: svg.length, sizeLabel: `${Math.max(1, Math.round(svg.length / 1024))} KB`, name: label, path: hit.path };
    },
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
        if (!sbProjects) sbProjects = '~/Tandem/Projekte';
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
      const root = existing || '~/Tandem/Projekte';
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
    'agents.create': (args) => {
      const { name, role, color } = args;
      if (!name?.trim() || !role?.trim()) fail('bad_args', 'Enter an agent name and role');
      if ('harness' in args) return spawnAgent(args);
      return insert('agent', { name, role, color, harness: 'deepagents' }, 'you');
    },
    // M19 (§18): the models a harness can run, archive/restore with the agent's automations, the pinned context file.
    'harness.models': ({ harness }) => (HARNESS_MODELS[harness] || fail('unknown_harness', 'There is no such harness folder under Harnesses/')).map(([id, name]) => ({ id, name, provider: id.split(':')[0] })),
    'agents.set_model': ({ id, model }) => {
      const a = agentRow(id);
      const next = typeof model === 'string' && model.trim() && model.trim() !== 'default' ? model.trim() : null;
      if (!next) {
        if (!a.harness || a.harness === 'deepagents') fail('bad_args', 'Deep Agents requires a specific provider:model');
        a.model = '';
        changed('agent', id);
        return { id, model: null };
      }
      const list = HARNESS_MODELS[a.harness] || [];
      const match = list.find(([mid]) => mid === next || mid.split(':')[1]?.toLowerCase() === next.toLowerCase());
      if (list.length && !match) fail('model_unavailable', `${next} is not available for ${a.harness}`);
      a.model = match ? match[0] : next;
      changed('agent', id);
      return { id, model: a.model };
    },
    'agents.set_scope': (args) => {
      const {
        id, network, terminal, machine_read, worktree,
        read, write, add_read, remove_read, add_write, remove_write,
        add_project, project_mode, allow_secrets, confirmed,
      } = args || {};
      const a = agentRow(id);
      if ([network, terminal, machine_read, worktree, read, write, add_read, remove_read, add_write, remove_write, add_project, allow_secrets].every((v) => v === undefined)) {
        fail('bad_args', 'Provide network, terminal, machine_read, worktree, read, write, add_project, or allow_secrets');
      }
      const isMain = a.id === 'main';
      const scope = {
        read: isMain ? ['.'] : [],
        write: isMain ? ['Prepared', 'Memory'] : [],
        ...(isMain ? { network: true, terminal: true, machine_read: true } : {}),
        ...(a.scope || {}),
      };
      for (const [k, v] of [['network', network], ['terminal', terminal], ['machine_read', machine_read], ['worktree', worktree]]) {
        if (v !== undefined) {
          if (typeof v !== 'boolean') fail('bad_args', `${k} must be a boolean`);
          scope[k] = v;
        }
      }
      if (allow_secrets !== undefined) {
        if (!Array.isArray(allow_secrets)) fail('bad_args', 'allow_secrets must be a list');
        const prev = new Set(scope.allow_secrets || []);
        const adding = allow_secrets.filter((c) => !prev.has(c));
        if (adding.length && confirmed !== true) fail('approval_required', 'Explicit confirmation required');
        if (allow_secrets.length) scope.allow_secrets = [...new Set(allow_secrets)];
        else delete scope.allow_secrets;
      }
      if (add_project !== undefined) {
        const proj = db.project.find((p) => p.id === add_project);
        const path = proj ? `~/Second Brain/Projekte/${proj.name}` : String(add_project);
        if (!scope.read.includes(path)) scope.read = [...scope.read, path];
        if (project_mode === 'write' && !scope.write.includes(path)) scope.write = [...scope.write, path];
      }
      if (read !== undefined) scope.read = [...read];
      if (write !== undefined) scope.write = [...write];
      if (add_read !== undefined && !scope.read.includes(add_read)) scope.read = [...scope.read, String(add_read)];
      if (remove_read !== undefined) scope.read = scope.read.filter((p) => p !== remove_read);
      if (add_write !== undefined && !scope.write.includes(add_write)) scope.write = [...scope.write, String(add_write)];
      if (remove_write !== undefined) scope.write = scope.write.filter((p) => p !== remove_write);
      a.scope = scope;
      changed('agent', id);
      return { id, scope };
    },
    'agents.live_list': () => {
      const tandemRuns = table('run').filter((r) => ['running', 'waiting'].includes(r.status)).map((r) => ({
        id: `tandem:${r.id}`, source: 'tandem', runId: r.id, agentId: r.agent || 'main',
        harness: r.agent === 'main' ? 'tandem' : 'deepagents',
        name: (table('agent').find((a) => a.id === r.agent)?.name) || r.agent || 'Tandem',
        subtitle: r.note || r.name || 'Tandem Lauf', status: r.status || 'running',
        canSend: true, canStop: true, canRead: true,
      }));
      const orcaSessions = [
        { id: 'orca:sess-claude-1', source: 'orca', sessionId: 'sess-claude-1', harness: 'claude-code', name: 'Pull request review', subtitle: 'DemoApp · feat/stage-browser', status: 'running', canSend: true, canStop: false, canRead: true, lastMessage: 'Prüfe offene PRs…' },
        { id: 'orca:sess-codex-2', source: 'orca', sessionId: 'sess-codex-2', harness: 'codex', name: 'Security Audit', subtitle: 'DemoApp · main', status: 'done', canSend: true, canStop: false, canRead: true, lastMessage: 'Alle 12 Checks abgeschlossen.' },
      ];
      const items = [...tandemRuns, ...orcaSessions];
      return { ok: true, orcaAvailable: true, activeCount: items.filter((x) => ['running', 'waiting', 'blocked'].includes(x.status)).length, items };
    },
    'agents.live_send': ({ source, sessionId, agentId, text }) => {
      if (!String(text || '').trim()) fail('bad_args', 'Nachricht darf nicht leer sein');
      return { ok: true, source, sessionId, agentId, output: `Gesendet: ${text}` };
    },
    'agents.live_read': ({ source, sessionId, runId }) => ({
      ok: true, source, sessionId, runId,
      text: source === 'orca' ? 'Orca Agent arbeitet an PR #452 (3/5 Dateien geprüft).' : 'Tandem Lauf aktiv.',
    }),
    'agents.live_stop': ({ source, runId }) => {
      const r = table('run').find((x) => x.id === runId);
      if (r) { r.status = 'cancelled'; changed('run', runId); }
      return { ok: true, source, runId, status: 'cancelled' };
    },
    'skills.list': ({ project, agent } = {}) => {
      const ag = agent ? db.agent.find((x) => x.id === agent) : null;
      const pid = project || ag?.project || null;
      const skills = [];
      if (pid) {
        const proj = db.project.find((p) => p.id === pid);
        const tree = proj?.files || [];
        const sdir = tree.find((n) => n.k === 'dir' && n.d.replace(/\/$/, '').toLowerCase() === 'skills');
        for (const sub of sdir?.c || []) {
          if (sub.k !== 'dir') continue;
          const file = (sub.c || []).find((f) => f.d === 'SKILL.md');
          if (!file) continue;
          const name = sub.d.replace(/\/$/, '');
          const desc = (file.t || '').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || `Folder skill ${name}`;
          skills.push({ name, description: desc, scope: 'folder', path: `${proj.name}/skills/${name}/SKILL.md`, triggers: [] });
        }
      }
      skills.push(
        { name: 'morning-brief', description: 'Generate your daily briefing summary', scope: 'workspace', path: 'Skills/morning-brief/SKILL.md', triggers: ['briefing'] },
        { name: 'inbox-reply', description: 'Draft replies matching your inbox tone', scope: 'workspace', path: 'Skills/inbox-reply/SKILL.md', triggers: ['reply'] },
        { name: 'newsletter-cleanup', description: 'Bulk-archive newsletters after approval', scope: 'workspace', path: 'Skills/newsletter-cleanup/SKILL.md', triggers: ['newsletter'] },
      );
      return { skills };
    },
    'agents.archive': ({ id }) => {
      const a = agentRow(id);
      if (a.id === 'main') fail('bad_args', 'The main agent cannot be archived');
      a.archived = true; a.status = 'idle';
      const paused = (db.automation || []).filter((x) => x.agent === id && x.on);
      for (const x of paused) { x.on = false; x.paused_by_archive = true; changed('automation', x.id, 'agent'); }
      changed('agent', id);
      return { id, archived: true };
    },
    'agents.restore': ({ id }) => {
      const a = agentRow(id);
      a.archived = false;
      for (const x of (db.automation || []).filter((r) => r.agent === id && r.paused_by_archive)) { x.on = true; x.paused_by_archive = false; changed('automation', x.id, 'agent'); }
      changed('agent', id);
      return { id, archived: false };
    },
    'agents.set_context': ({ id, path }) => {
      const a = agentRow(id);
      if (path == null || path === '') { a.context = []; changed('agent', id); return { id, context: [] }; }
      if (path.startsWith('/') || path.startsWith('../')) {
        const c = insert('card', { kind: 'scope_grant', agent: id, status: 'open', title: `Let ${a.name} read ${path}`, why: 'Pinned as its context file, outside its project.', fields: { path, access: 'read', context: true }, cta: 'Allow reading', tool: 'agents.set_context(id, path)' }, 'agent');
        return { id, context: a.context || [], card: c.id };
      }
      a.context = [path]; changed('agent', id);
      return { id, context: [path] };
    },
    'runs.cancel': ({ runId }) => {
      cancelled.add(runId);
      const run = table('run').find((x) => x.id === runId);
      if (run) { run.status = 'cancelled'; changed('run', runId); }
      const agent = chatRuns.get(runId);
      if (agent) { setStatus(agent, 'idle'); chatRuns.delete(runId); emit('run', { runId, agent, thread: agent, kind: 'result', data: { status: 'cancelled' } }); }
      return { runId, state: 'cancelled' };
    },
    'runs.diff': ({ runId }) => ({ runId, hasWorktree: false, status: '', diff: '' }),
    'runs.merge_worktree': ({ runId }) => ({ runId, merged: false, hasWorktree: false }),
    'runs.discard_worktree': ({ runId }) => ({ runId, removed: false }),
    'files.preview': ({ project, path }) => ({
      ok: true, project, projectName: project, path,
      kind: String(path || '').split('.').pop()?.toLowerCase() || 'pdf',
      name: String(path || '').split('/').pop() || 'document',
      pages: [{ page: 1, heading: 'Vorschau', text: 'Beispieldokument (Fake-Adapter).' }],
      slides: [{ index: 1, title: 'Beispielfolie', bullets: ['Punkt 1', 'Punkt 2'], notes: 'Notizen' }],
      sheets: [{ name: 'Übersicht', rows: [['Position', 'Betrag'], ['Gesamt', '100']], formulas: {} }],
    }),
    'files.open': ({ project, path }) => ({ ok: true, project, path }),
    'workspace.audit': () => ({ count: 0, entries: [] }),
    'workspace.backup': () => ({ ok: true, name: 'tandem-backup-demo.zip', path: '~/Tandem/Backups/tandem-backup-demo.zip', filesCount: 4, sizeLabel: '12 KB' }),
    'cards.dismiss_low_priority': () => {
      let n = 0;
      table('card').forEach((c) => {
        if (c.status === 'open' && /bulk\/newsletter|\(fyi,|\(noise,/i.test(c.why || '')) { c.status = 'dismissed'; n++; }
      });
      if (n) changed('card', 'bulk');
      return { ok: true, dismissed: n };
    },
    'cards.dismiss_mail_cards': ({ include_finance = true } = {}) => {
      let n = 0;
      table('card').forEach((c) => {
        if (c.status === 'open' && (['email', 'reply'].includes(c.kind) || (include_finance && c.kind === 'file'))) { c.status = 'dismissed'; n++; }
      });
      if (n) changed('card', 'bulk');
      return { ok: true, dismissed: n };
    },
    'connectors.trash_mail': ({ id }) => {
      db.thread = (db.thread || []).filter((t) => t.id !== id);
      changed('thread', id, 'you');
      return { ok: true, id };
    },
    'connectors.trash_mail_batch': ({ ids = [] }) => {
      const set = new Set(ids);
      db.thread = (db.thread || []).filter((t) => !set.has(t.id));
      changed('thread', 'batch', 'you');
      return { ok: true, trashed: ids.length };
    },
    'connectors.mute_sender': ({ id, sender = '', scope = 'sender' }) => {
      const row = id ? (db.thread || []).find((t) => t.id === id) : null;
      const target = String(sender || row?.from || '').trim().toLowerCase();
      const emailMatch = target.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
      const norm = emailMatch ? emailMatch[0].toLowerCase() : target;
      const key = scope === 'domain' && norm.includes('@') ? '@' + norm.split('@')[1] : norm;
      const prev = Array.isArray(saved.blockedSenders) ? [...saved.blockedSenders] : [];
      if (key && !prev.some((x) => (typeof x === 'string' ? x : x.sender) === key)) {
        prev.push({ sender: key, scope, addedAt: new Date().toISOString() });
        saved.blockedSenders = prev;
        try { storage?.setItem(SETTINGS_KEY, JSON.stringify(saved)); } catch {}
        changed('setting', 'blockedSenders', 'you');
      }
      const before = (db.thread || []).length;
      if (key) {
        const needle = key.replace(/^@/, '');
        db.thread = (db.thread || []).filter((t) => !String(t.from || '').toLowerCase().includes(needle));
      }
      const swept = before - (db.thread || []).length;
      changed('thread', 'mute', 'you');
      return { ok: true, sender: key, swept, unsubscribed: false, method: 'blocklist' };
    },
    'connectors.unmute_sender': ({ sender = '' }) => {
      const norm = String(sender || '').trim().toLowerCase();
      const prev = Array.isArray(saved.blockedSenders) ? saved.blockedSenders : [];
      saved.blockedSenders = prev.filter((x) => (typeof x === 'string' ? x : x.sender) !== norm);
      try { storage?.setItem(SETTINGS_KEY, JSON.stringify(saved)); } catch {}
      changed('setting', 'blockedSenders', 'you');
      return { ok: true, sender: norm };
    },
    'connectors.blocked_senders': () => ({ items: Array.isArray(saved.blockedSenders) ? saved.blockedSenders : [] }),
    'connectors.load_older': () => ({ ok: true, synced: 0 }),
    'mail.draft_with_context': ({ id }) => ({ ok: true, cardId: `card_${id}`, threadId: id, cites: [], styleNotes: [], priorCount: 0 }),
    'mail.ensure_body': ({ id }) => ({ ok: true, id, updated: false, length: String((db.thread || []).find((t) => t.id === id)?.body || '').length }),
    'mail.cleanup_propose': () => ({ ok: true, proposed: 0, groups: [] }),
    'remote.status': () => ({ serveActive: false, port: 18765, pairingCode: '000000', devices: [], autostart: false, caffeinate: false, screenStream: false }),
    'remote.enable': () => ({ serveActive: true, port: 18765, pairingCode: '000000', devices: [] }),
    'remote.disable': () => ({ serveActive: false, port: 18765, pairingCode: '000000', devices: [] }),
    'remote.rotate_code': () => ({ pairingCode: '123456', status: { serveActive: false, port: 18765, pairingCode: '123456', devices: [] } }),
    'remote.revoke_device': () => ({ status: { serveActive: false, port: 18765, pairingCode: '000000', devices: [] } }),
    'remote.set_autostart': ({ enabled }) => ({ serveActive: false, port: 18765, autostart: !!enabled, devices: [] }),
    'remote.set_caffeinate': ({ enabled }) => ({ serveActive: false, port: 18765, caffeinate: !!enabled, devices: [] }),
    'remote.set_screen_stream': ({ enabled }) => ({ serveActive: false, port: 18765, screenStream: !!enabled, devices: [] }),
    // Your message is stored at once; the agent answers a moment later (canned replies, or a handoff to the agent
    // named with @). The brain streams the same rows as `changed` events.
    'chat.clear': ({ agent }) => {
      const rows = (db.message || []).filter((m) => m.agent === agent);
      db.message = (db.message || []).filter((m) => m.agent !== agent);
      for (const r of rows) changed('message', r.id, 'you');
      return { ok: true, agent, cleared: rows.length };
    },
    'chat.new_with_context': ({ agent, pinnedFacts = [] }) => {
      const rows = (db.message || []).filter((m) => m.agent === agent);
      const archiveId = `arch_${uid()}`;
      const archivePath = `Memory/chats/${new Date().toISOString().slice(0, 10)}-${agent}-${archiveId.slice(-6)}.md`;
      const openTasks = (db.card || []).filter((c) => c.status === 'open').slice(0, 5).map((c) => `Prepared: ${c.title || c.subj || c.id}`);
      const summary = `Archiviert: ${rows.length} Einträge.`;
      db.message = (db.message || []).filter((m) => m.agent !== agent);
      for (const r of rows) changed('message', r.id, 'you');
      const contextCard = { archiveId, archivePath, messageCount: rows.length, summary, openTasks, pinnedFacts };
      insert('message', { agent, who: agent, t: now(), text: '', contextCard }, 'agent');
      return { ok: true, agent, archiveId, archivePath, archived: rows.length, contextCard };
    },
    'memory.dream': () => ({ ok: true, summary: 'Consolidated recent notes into Memory/topics/.' }),
    'chat.threads_list': ({ agent }) => {
      const list = (fakeThreads[agent] ||= [{ id: `thr_${agent}_default`, agent, title: 'Haupt-Thread', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), archived: false }]);
      const activeThreadId = fakeActiveThreads[agent] || list[0].id;
      return { agent, activeThreadId, threads: list.filter((t) => !t.archived) };
    },
    'chat.thread_create': ({ agent, title = 'Neuer Thread', folder = null, worktreeBranch = null, switch: sw = true }) => {
      const list = (fakeThreads[agent] ||= [{ id: `thr_${agent}_default`, agent, title: 'Haupt-Thread', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), archived: false }]);
      const row = { id: `thr_${agent}_${uid()}`, agent, title, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), archived: false, ...(folder ? { folder } : {}), ...(worktreeBranch ? { worktree_branch: worktreeBranch } : {}) };
      list.unshift(row);
      if (sw !== false) fakeActiveThreads[agent] = row.id;
      emit('chat.thread', { action: 'created', agent, thread: row, active: sw !== false });
      return { ok: true, thread: row, activeThreadId: fakeActiveThreads[agent] || row.id };
    },
    'chat.thread_switch': ({ agent, threadId }) => {
      fakeActiveThreads[agent] = threadId;
      emit('chat.thread', { action: 'switched', agent, threadId });
      return { ok: true, agent, activeThreadId: threadId };
    },
    'chat.thread_rename': ({ threadId, title }) => {
      for (const arr of Object.values(fakeThreads)) { const r = arr.find((x) => x.id === threadId); if (r) { r.title = title; return { ok: true, threadId, title }; } }
      return { ok: true, threadId, title };
    },
    'chat.thread_archive': ({ threadId, archived = true }) => {
      for (const [agent, arr] of Object.entries(fakeThreads)) { const r = arr.find((x) => x.id === threadId); if (r) { r.archived = !!archived; return { ok: true, threadId, archived: !!archived, activeThreadId: fakeActiveThreads[agent] }; } }
      return { ok: true, threadId, archived: !!archived };
    },
    'chat.thread_messages': ({ agent, threadId }) => ({ agent, threadId: threadId || fakeActiveThreads[agent], messages: table('message').filter((m) => m.agent === agent) }),
    'chat.send': ({ agent, text, via = 'workspace' }) => {
      const a = table('agent').find((x) => x.id === agent) || fail('not_found', `No agent ${agent}`);
      if (a.archived) fail('agent_archived', `${a.name} is archived; restore it to start a run`);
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
      chatRuns.set(runId, agent); setStatus(agent, 'running');
      const response = reply(a, text);
      const stepList = Array.isArray(response.steps) ? response.steps : [];
      if (stepList.length) {
        stepList.forEach((stepName, idx) => {
          setTimeout(() => cancelled.has(runId) || emit('run', {
            runId, agent, thread: agent, via, kind: 'step',
            data: { label: stepName, status: 'done', result: idx === 0 ? 'bereit' : '' },
          }), 40 + idx * 45);
        });
      }
      const pieces = response.text.match(/.{1,24}(?:\s|$)/g) || [response.text];
      const streamStart = stepList.length ? 160 : 100;
      pieces.forEach((piece, index) => setTimeout(() => cancelled.has(runId) || emit('run', {
        runId, agent, thread: agent, via, kind: 'progress', data: { text: pieces.slice(0, index + 1).join('') },
      }), streamStart + index * 90));
      setTimeout(() => {
        if (cancelled.has(runId)) return;
        chatRuns.delete(runId); setStatus(agent, 'idle');
        insert('message', { agent, who: agent, t, ...response }, 'agent');
        emit('run', { runId, agent, thread: agent, via, kind: 'result', data: { text: response.text } });
        emit('voice.state', { state: via === 'voice' ? 'speaking' : 'idle', runId, agent, via, text: response.text });
      }, a.harness ? 2400 : 1100);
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
      if (decision === 'done') {
        if (c.fields?.outcome?.state !== 'unclear') fail('bad_state', `Card ${id} has no unclear outcome to settle`);
        const { outcome: _settled, ...fields } = c.fields;
        return setCard(c, { status: 'done', fields });
      }
      if (decision !== 'send') fail('bad_args', `Unknown decision ${decision}`);
      if (c.kind === 'email' && !(edits?.draft ?? c.draft ?? '').trim()) fail('unfinished_reply', 'This reply has no finished text yet. Write or complete it, then send.');
      if (edits?.days) c.fields = { ...c.fields, days: edits.days }; // the week plan's edited days (§20)
      if (edits?.edited_args) c.fields = { ...c.fields, edited_args: edits.edited_args }; // an event's edited time or calendar
      pending.set(id, setTimeout(() => finish(id), undo));
      return setCard(c, { status: 'pending', sent_draft: edits?.draft ?? draft ?? c.draft ?? null });
    },
    'cards.undo': ({ id }) => {
      const c = card(id, ['pending']);
      clearTimeout(pending.get(id));
      pending.delete(id);
      return setCard(c, { status: 'open' });
    },
    'cards.typed': ({ id, text }) => { const c = card(id, ['open', 'snoozed']), { original = c.draft || '', ...fields } = c.fields || {}; return setCard(c, { draft: text, fields: text === original ? fields : { ...fields, original } }); },
    'cards.note': ({ id, reason }) => setCard(card(id), { reason }),
    'connectors.poll_mail': () => ({ changed: 0 }),
    'connectors.file_mail': () => ({ path: 'Demo · no file written' }),
    'gmail.sync': () => fail('not_connected', 'Gmail requires a linked account'),
    'connectors.link': ({ toolkit, alias }) => ({ redirect_url: `https://backend.composio.dev/oauth/${toolkit}`, request_id: `req_${uid()}`, toolkit, alias: alias || '' }),
    'connectors.status': ({ request_id }) => ({ status: 'ACTIVE', connected_account_id: `ca_${request_id || uid()}` }),
    'connectors.accounts': () => ({ accounts: [] }),
    'connectors.disconnect': ({ account }) => ({ disconnected: true, id: account }),
    'connectors.sync': () => ({ changed: 0 }),
    'connectors.drive_search': () => ({ files: [] }),
    'cards.snooze': ({ id, until }) => setCard(card(id, ['open']), { status: 'snoozed', snooze_until: until }),
    'cards.reopen': ({ id }) => setCard(card(id, ['snoozed']), { status: 'open', snooze_until: null }),
    'remote.status': () => fakeRemoteState,
    'remote.enable': () => { fakeRemoteState = { ...fakeRemoteState, serveActive: true }; return fakeRemoteState; },
    'remote.disable': () => { fakeRemoteState = { ...fakeRemoteState, serveActive: false }; return fakeRemoteState; },
    'remote.rotate_code': () => {
      const p = () => Math.random().toString(36).slice(2, 6);
      fakeRemoteState = { ...fakeRemoteState, pairingCode: `tdm-${p()}-${p()}` };
      return { pairingCode: fakeRemoteState.pairingCode, status: fakeRemoteState };
    },
    'remote.revoke_device': ({ id }) => {
      fakeRemoteState = {
        ...fakeRemoteState,
        devices: fakeRemoteState.devices.map((d) => (d.id === id ? { ...d, revoked: true } : d)),
      };
      return { device: fakeRemoteState.devices.find((d) => d.id === id), status: fakeRemoteState };
    },
    'remote.set_autostart': ({ enabled }) => {
      fakeRemoteState = { ...fakeRemoteState, autostart: !!enabled };
      return fakeRemoteState;
    },
    'remote.set_caffeinate': ({ enabled }) => {
      fakeRemoteState = { ...fakeRemoteState, caffeinate: !!enabled };
      return fakeRemoteState;
    },
    'remote.set_screen_stream': ({ enabled }) => {
      fakeRemoteState = { ...fakeRemoteState, screenStream: !!enabled };
      return fakeRemoteState;
    },
    ...modelsHandlers({ emit, fail }),
    ...automationHandlers({ table, insert, changed, fail, emit, tick,
      models: () => handlers['models.list'](),
      defaultModel: async () => { const chat = (await handlers['models.roles']())?.chat; return (await handlers['models.list']()).includes(chat) ? chat : null; } }),
    ...wearablesHandlers({ table, insert, changed, fail, uid }),
    ...fitness.handlers,
    ...updatesHandlers({ table, insert: (...a) => insert(...a), changed, fail }),
    ...tasksHandlers({
      table,
      insert: (...a) => insert(...a),
      changed,
      fail,
      uid,
      getSetting: (k) => (k in saved ? saved[k] : SETTINGS[k]),
      setSetting: (values) => handlers['settings.set']({ values }),
      chatSend: (args) => handlers['chat.send'](args),
      acceptAutomation: (args) => handlers['automation_suggestion.accept'](args),
      dismissAutomation: (args) => handlers['automation_suggestion.dismiss'](args),
    }),
  };

  const pending = new Map(); // card id -> undo timer
  const fakeThreads = {};
  const fakeActiveThreads = {};
  const fakeVoiceCfg = { voiceMode: 'classic', tts: 'gemini', voice: 'Sulafat', liveVoice: 'Sulafat', customVoiceId: '', speechLang: 'de-DE', speechSpeed: 1.0, beatsEnabled: true, bargeInSensitivity: 'normal', replies: 'voice' };
  let fakeRemoteState = {
    tailscale: { installed: true, running: true, dnsName: 'macbook-air.tailnet.ts.net', url: 'https://macbook-air.tailnet.ts.net', ip: '100.64.0.10', hostname: 'MacBook Air' },
    serveActive: false,
    port: 18765,
    url: 'https://macbook-air.tailnet.ts.net',
    serviceHome: '~/Tandem-Server',
    pairingCode: 'tdm-demo-29qx',
    devices: [{ id: 'dev_demo1', label: 'iPhone · Safari Mobile', userAgent: 'Safari/iOS', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), revoked: false }],
    autostart: false,
    funnelBlocked: true,
  };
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
    const before = c.fields?.original ?? c.draft, edited = c.sent_draft && before && c.sent_draft !== before;
    if (c.thread && c.draft) update('thread', c.thread, { sent: now(), ...(edited ? { edit: c.sent_draft } : {}) });
    if (c.thread && c.change) update('thread', c.thread, { cal: null });
    if (c.invoice) update('invoice', c.invoice, { status: 'filed' });
    finishCalendar(c);
    if (c.suggestion) update('automation_suggestion', c.suggestion, { gone: true });
    if (fitness.finish(c) === false) { setCard(c, { status: 'open' }, 'agent'); return; } // the brain's bad_card
    const styleNote = edited ? `${c.sent_draft.length < before.length ? 'Shorter replies' : 'More detail'} for ${c.to}` : undefined;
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
