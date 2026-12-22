// Fake-adapter handlers for tasks.prepare, suggestions.*, projects.create and projects.sync.
// Mirrors brain/src/tandem_brain/{tasks.py,suggestions.py,workspace/onboarding.py} so UI tests run without the brain.

const ANSWERED = 'suggestions.answered';
const SKIP_DIRS = new Set(['context', 'research', 'sources', 'skills', 'code', '.git']);
const DEADLINE_RE = /\b(frist|deadline|fällig|spätestens|bis zum|bis spätestens|due (?:by|on)|no later than)\b/i;

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseIso = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const dayDiff = (a, b) => Math.round((a.getTime() - b.getTime()) / 86400000);
const sender = (v) => String(v || '').replace(/\s*<[^>]*>/g, '').trim().replace(/^["']|["']$/g, '') || String(v || '').trim();
const short = (t, n = 70) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`; };
const slug = (name) => name.toLowerCase().replace(/[äöü]/g, (m) => ({ ä: 'ae', ö: 'oe', ü: 'ue' }[m])).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
const mono = (name) => {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  return (words.length >= 2 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
};

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-${Math.ceil((((t - y) / 86400000) + 1) / 7)}`;
}

export function tasksHandlers({ table, insert, changed, fail, uid, getSetting, setSetting, chatSend, acceptAutomation, dismissAutomation }) {
  const isDe = () => getSetting('ui.lang') !== 'en';
  const answered = () => {
    const v = getSetting(ANSWERED);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  };
  const markAnswered = (id) => setSetting({ [ANSWERED]: [...answered(), id].slice(-1000) });

  function prepareTask({ id, followUp } = {}) {
    const task = table('task').find((t) => t.id === id);
    if (!task) fail('not_found', 'This task no longer exists');
    const existing = task.run ? table('run').find((r) => r.id === task.run) : null;
    if (existing && ['queued', 'running', 'waiting'].includes(existing.status)) return { id: task.id, runId: existing.id };
    const de = isDe();
    const head = followUp && task.waiting
      ? (de ? `Nachfrage entwerfen: ${task.waiting}` : `Draft a follow-up: ${task.waiting}`)
      : (de ? `Vorbereiten: ${task.title}` : `Prepare: ${task.title}`);
    const run = insert('run', {
      name: head.slice(0, 64),
      agent: 'Tandem',
      status: 'running',
      pct: 12,
      note: task.title,
      sandbox: 'read-only',
      done: de ? `Vorbereitet: ${task.title}` : `Prepared: ${task.title}`,
      speed: 16,
    }, 'agent');
    task.run = run.id;
    changed('task', task.id, 'you');
    return { id: task.id, runId: run.id };
  }

  function openSuggestions() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayIso = localIso(today);
    const de = isDe();
    const doneIds = new Set(answered());
    const tasks = table('task').filter((t) => t.status === 'open');
    const linkedThreads = new Set(table('task').map((t) => t.thread).filter(Boolean));
    const recentMails = () => [...table('thread')].reverse().filter((m) => {
      if (linkedThreads.has(m.id)) return false;
      const d = parseIso(m.time);
      if (d && dayDiff(today, d) > 21) return false;
      if (/newsletter|noise/i.test(JSON.stringify(m.why || [])) || /no-?reply/i.test(String(m.from || ''))) return false;
      return true;
    });
    const mailTask = (m, title, due) => {
      const route = String(m.route || '').toLowerCase();
      const proj = table('project').find((p) => route && [p.id.toLowerCase(), p.name.toLowerCase()].includes(route));
      return {
        title,
        due: due || null,
        project: proj?.id || null,
        thread: m.id,
        src: m.src,
        src_label: `${sender(m.from)} · ${short(m.subj, 60)}`,
      };
    };

    const sources = [
      // 1. waiting
      () => tasks.filter((t) => t.waiting && !t.run && t.waiting_since && dayDiff(today, parseIso(t.waiting_since) || today) >= 3).map((t) => {
        const days = dayDiff(today, parseIso(t.waiting_since));
        return {
          id: `wait:${t.id}:${isoWeek(today)}`,
          icon: 'clock',
          title: de ? `Nachfragen: ${short(t.waiting, 50)}?` : `Follow up: ${short(t.waiting, 50)}?`,
          why: de ? `Du wartest seit ${days} Tagen. Aufgabe: ${short(t.title)}` : `You have waited ${days} days. Task: ${short(t.title)}`,
          cta: de ? 'Entwurf vorbereiten' : 'Prepare a draft',
          do: { prepare: { id: t.id, followUp: true } },
        };
      }),
      // 2. mail deadlines
      () => recentMails().filter((m) => DEADLINE_RE.test(`${m.subj || ''}\n${m.body || m.snip || ''}`)).map((m) => {
        const who = sender(m.from);
        return {
          id: `mail:${m.id}`,
          icon: 'inbox',
          title: de ? `Aufgabe aus der Mail von ${short(who, 40)}?` : `Make a task from ${short(who, 40)}’s mail?`,
          why: de ? `„${short(m.subj, 60)}“. Die Mail nennt eine Frist.` : `“${short(m.subj, 60)}”. The mail names a deadline.`,
          cta: de ? 'Aufgabe anlegen' : 'Add task',
          do: { task: mailTask(m, short(m.subj, 120) || who, null) },
        };
      }),
      // 3. invoices
      () => table('invoice').filter((i) => i.status === 'review').map((i) => {
        const amt = de ? `${Number(i.amt || 0).toFixed(2).replace('.', ',')} €` : `€${Number(i.amt || 0).toFixed(2)}`;
        return {
          id: `inv:${i.id}`,
          icon: 'wallet',
          title: de ? `Rechnung von ${short(i.vendor, 40)} einplanen?` : `Schedule the ${short(i.vendor, 40)} invoice?`,
          why: de ? `${amt}, noch nicht geprüft.` : `${amt}, not reviewed yet.`,
          cta: de ? 'Aufgabe anlegen' : 'Add task',
          do: { task: { title: de ? `Rechnung von ${i.vendor} prüfen (${amt})` : `Review the ${i.vendor} invoice (${amt})`, due: parseIso(i.due) ? localIso(parseIso(i.due)) : null } },
        };
      }),
      // 4. overdue
      () => [...tasks].sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).filter((t) => t.due && t.due < todayIso && !t.waiting).map((t) => {
        const d = parseIso(t.due);
        return {
          id: `late:${t.id}:${t.due}`,
          icon: 'calendar',
          title: de ? `„${short(t.title, 50)}“ auf heute legen?` : `Move “${short(t.title, 50)}” to today?`,
          why: de ? `War am ${d.getDate()}.${d.getMonth() + 1}. fällig.` : `Was due on ${t.due}.`,
          cta: de ? 'Auf heute legen' : 'Move to today',
          do: { id: t.id, due: todayIso },
        };
      }),
      // 5. renewals
      () => table('subscription').filter((s) => { const d = parseIso(s.next); const diff = d ? dayDiff(d, today) : -1; return diff >= 0 && diff <= 7; }).map((s) => {
        const d = parseIso(s.next);
        const diff = dayDiff(d, today);
        const when = de ? (diff === 0 ? 'heute' : diff === 1 ? 'morgen' : `in ${diff} Tagen`) : (diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : `in ${diff} days`);
        const due = new Date(Math.max(today.getTime(), d.getTime() - 86400000));
        return {
          id: `sub:${s.id}:${localIso(d)}`,
          icon: 'repeat',
          title: de ? `${short(s.n, 40)} behalten oder kündigen?` : `Keep or cancel ${short(s.n, 40)}?`,
          why: de ? `Das Abo verlängert sich ${when}.` : `The subscription renews ${when}.`,
          cta: de ? 'Aufgabe anlegen' : 'Add task',
          do: { task: { title: de ? `${s.n} behalten oder kündigen` : `Keep or cancel ${s.n}`, due: localIso(due) } },
        };
      }),
      // 6. due today
      () => tasks.filter((t) => t.due === todayIso && !t.run && !t.waiting).map((t) => ({
        id: `help:${t.id}:${t.due}`,
        icon: 'sparkles',
        title: de ? `„${short(t.title, 50)}“ vorbereiten?` : `Prepare “${short(t.title, 50)}”?`,
        why: de ? 'Heute fällig. Tandem kann den ersten Entwurf übernehmen.' : 'Due today. Tandem can write the first draft.',
        cta: de ? 'Vorbereiten' : 'Prepare',
        do: { prepare: { id: t.id } },
      })),
      // 7. mail direct questions
      () => recentMails().filter((m) => m.unread && !m.draft && /direct question/i.test(JSON.stringify(m.why || []))).map((m) => {
        const who = short(sender(m.from), 40);
        return {
          id: `reply:${m.id}`,
          icon: 'reply',
          title: de ? `${who} antworten?` : `Reply to ${who}?`,
          why: de ? `„${short(m.subj, 60)}“ enthält eine Frage an dich.` : `“${short(m.subj, 60)}” asks you something.`,
          cta: de ? 'Aufgabe anlegen' : 'Add task',
          do: { task: mailTask(m, de ? `${who} antworten: ${short(m.subj, 80)}` : `Reply to ${who}: ${short(m.subj, 80)}`, null) },
        };
      }),
      // 8. training
      () => {
        const goals = table('fitness_goals').find((g) => g.id === 'week');
        if (!goals) return [];
        const monday = new Date(today);
        monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
        const nextMon = new Date(monday);
        nextMon.setDate(monday.getDate() + 7);
        const week = table('workout').filter((w) => { const d = parseIso(w.date); return d && d >= monday && d < nextMon; });
        const done = week.filter((w) => w.done).length;
        if (done >= goals.sessions || week.some((w) => !w.done && parseIso(w.date) >= today)) return [];
        return [{
          id: `train:${localIso(monday)}`,
          icon: 'dumbbell',
          title: de ? 'Noch ein Training für diese Woche planen?' : 'Plan another workout this week?',
          why: de ? `${done} von ${goals.sessions} geschafft, bis Sonntag ist nichts geplant.` : `${done} of ${goals.sessions} done, nothing planned until Sunday.`,
          cta: de ? 'Fitness öffnen' : 'Open Fitness',
          do: { go: 'fitness' },
        }];
      },
      // 9. automations
      () => table('automation_suggestion').filter((s) => !s.gone).map((s) => ({
        id: `auto:${s.id}`,
        icon: 'zap',
        title: s.title,
        why: s.why,
        automation: s.id,
        cta: de ? 'Einrichten' : 'Set up',
        do: { automation: s.id },
      })),
    ];

    const ranked = [];
    sources.forEach((src, order) => {
      const fresh = src().filter((item) => !doneIds.has(item.id));
      fresh.forEach((item, place) => ranked.push([place, order, item]));
    });
    ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return ranked.map((r) => r[2]);
  }

  return {
    'tasks.prepare': (args) => prepareTask(args),
    'suggestions.list': () => ({
      checkedAt: new Date().toISOString(),
      items: openSuggestions().slice(0, 12).map(({ do: _do, ...rest }) => rest),
    }),
    'suggestions.accept': ({ id }) => {
      const item = openSuggestions().find((i) => i.id === id);
      if (!item) fail('not_found', 'This suggestion no longer applies');
      const d = item.do;
      let res;
      if (d.task) {
        const clean = Object.fromEntries(Object.entries(d.task).filter(([, v]) => v != null && v !== ''));
        const row = insert('task', { id: uid(), status: 'open', created_at: new Date().toISOString(), ...clean }, 'you');
        res = { done: 'task', id: row.id };
      } else if (d.due) {
        const row = table('task').find((t) => t.id === d.id);
        const before = row?.due;
        if (row) { row.due = d.due; changed('task', row.id, 'you'); }
        res = { done: 'moved', id: d.id, before };
      } else if (d.prepare) {
        res = { done: 'run', ...prepareTask(d.prepare) };
      } else if (d.chat) {
        res = { done: 'run', ...chatSend({ agent: 'main', text: d.chat }) };
      } else if (d.automation) {
        res = { done: 'automation', ...acceptAutomation({ id: d.automation }) };
      } else {
        res = { done: 'go', go: d.go };
      }
      markAnswered(item.id);
      return res;
    },
    'suggestions.dismiss': ({ id }) => {
      const item = openSuggestions().find((i) => i.id === id);
      if (!item) fail('not_found', 'This suggestion no longer applies');
      if (item.do.automation) dismissAutomation({ id: item.do.automation });
      markAnswered(item.id);
      return { id: item.id };
    },
    'projects.sync': () => ({
      ok: true,
      added: [],
      missing: table('project').filter((p) => p.missing).map((p) => p.id),
    }),
    'projects.create': ({ name: rawName, keywords } = {}) => {
      const name = String(rawName || '').replace(/\s+/g, ' ').trim();
      if (!name || name.startsWith('.') || /[/\\:]/.test(name) || SKIP_DIRS.has(name)) {
        fail('bad_args', 'Enter a project name without / \\ or :');
      }
      const projects = table('project');
      const key = name.toLowerCase();
      if (projects.some((p) => (p.folder || p.name).toLowerCase() === key)) {
        fail('already_exists', `There is already a folder ${name}`);
      }
      let id = slug(name);
      for (let n = 2; projects.some((p) => p.id === id); n++) id = `${slug(name)}-${n}`;
      const kw = Array.isArray(keywords) && keywords.map((k) => String(k).trim()).filter(Boolean).length
        ? keywords.map((k) => String(k).trim()).filter(Boolean)
        : [name];
      insert('project', { id, name, mono: mono(name), kw, agent: null, folder: name, missing: false }, 'you');
      const files = [
        ['context/', { k: 'dir' }],
        ['research/', { k: 'dir' }],
        ['sources/', { k: 'dir', lock: true }],
        ['skills/', { k: 'dir' }],
        ['code/', { k: 'dir' }],
        ['AGENTS.md', { k: 'md', t: `# ${name} · Agent Rules\n\n- Read \`context/\` first.\n- Keep files in \`sources/\` unchanged.\n` }],
      ];
      for (const [path, meta] of files) insert('project_file', { id: `${id}:${path}`, project: id, path, ...meta }, 'system');
      return { id };
    },
  };
}
