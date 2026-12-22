// Sample data for the fake brain: the prototype's data (design/app/*.js), one array of rows per entity.
// M5 derives the Store's tables from these shapes (T5.1); `brain --seed demo` loads them.

// A thread's score is the sum of its triage reasons (the brain's triage/ computes it).
const T = (o) => ({ unread: true, ...o, score: o.why.reduce((a, [, w]) => a + w, 0) });
// Events are written relative to this week (`wk` 0 here, -1 last week), so the Calendar opens on them.
// Their ids are the ones the sync writes: `<toolkit>:<account>:<id>` for Google, `apple_calendar:<id>` for the Mac's own.
const E = (o) => {
  const src = o.src || 'googlecalendar', prefix = { googlecalendar: 'googlecalendar:ca_demo:', apple_calendar: 'apple_calendar:' }[src] || '';
  return { att: 0, hopTo: [], ...o, src, id: prefix + o.id, wk: currentWeek + (o.wk || 0) };
};
const W = (o) => ({ done: false, ...o });
// Wearable rows (M20, CONTRACTS §19) are dated relative to today, so Health and Fitness always show the current week.
const ISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const AGO = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ISO(d); };
const MON = (n) => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + n); return ISO(d); };
// One night of a file import: [nights ago, sleep, deep, REM, awake (min), bedtime, wake time, HRV, resting HR, steps].
const HD = ([n, sleep, deep, rem, awake, bed, wake, hrv, rhr, steps]) => ({
  id: `import:${AGO(n)}`, date: AGO(n), source: 'import', sleep_min: sleep, deep_min: deep, rem_min: rem,
  light_min: sleep - deep - rem, awake_min: awake, bed_at: `${AGO(n + (bed < '12' ? 0 : 1))}T${bed}:00+01:00`,
  wake_at: `${AGO(n)}T${wake}:00+01:00`, hrv_ms: hrv, rhr_bpm: rhr, steps, synced_at: `${AGO(0)}T06:55:00+01:00`,
});

// Project folders (entity `project_file`): one row per folder (path ends in /) or file, path relative to the project.
const PROJECTS = [
  { id: 'verein', name: 'Verein', mono: 'VE', kw: ['Verein', 'Mitglied', 'Beitrag', 'Vorstand'], agent: 'Verein-Assistent' },
  { id: 'crm', name: 'Beispiel-CRM', mono: 'BC', kw: ['CRM', 'Lead', 'Angebot'], agent: null },
  { id: 'learn', name: 'Learning-BY-Doing', mono: 'LB', kw: ['Kurs', 'Lernen'], agent: null },
  { id: 'studium', name: 'Studium', mono: 'ST', kw: ['Uni', 'Klausur', 'Vorlesung'], agent: null },
  { id: 'iot', name: 'IoT', mono: 'IO', kw: ['Sensor', 'MQTT'], agent: null },
  { id: 'musik', name: 'Musikverein', mono: 'MV', kw: ['Musik', 'Probe'], agent: null },
  { id: 'fin', name: 'Admin & Finanzen', mono: 'AF', kw: ['Rechnung', 'Invoice', 'Beleg', 'Steuer'], agent: null },
  { id: 'steve', name: 'Steve', mono: 'SV', kw: ['Tandem', 'Workspace', 'sync'], agent: 'Tandem' },
];
const md = (d, t, x = {}) => ({ d, k: 'md', t, ...x });
const FILES = {
  verein: [
    { d: 'context/', k: 'dir', c: [md('satzung.md', '# Satzung (Kurzfassung)\n\n- §4 Mitgliedsbeitrag: 36 € pro Jahr, fällig am 31.03.\n- Vorstandssitzung: erster Mittwoch im Monat, 19:00.\n- Austritt: schriftlich, 4 Wochen zum Jahresende.'), md('mitglieder-faq.md', '# Mitglieder FAQ\n\n## Beitrag vergessen?\nZahlung per SEPA möglich, Mahnung erst nach 30 Tagen.\n\n## Neue Mitglieder\nFormular im Ordner `vorlagen/`.')] },
    { d: 'research/', k: 'dir', c: [md('vereinsfest-2027.md', '# Vereinsfest 2027\n\nPlanung für das **Sommerfest 2027** am Sportplatz.\n\n![Lageplan Festplatz und Zeltaufbau](assets/festplatz-plan.png)\n\n## Checkliste\n- [x] Termin fixiert (`12.06.2027`)\n- [ ] **Zelt** und Bestuhlung anfragen\n- [ ] Musik & Genehmigung einholen\n\n## Budget\n| Posten | Budget | Status |\n| --- | --- | --- |\n| Zelt & Bänke | 950 € | Offen |\n| Musik | 550 € | Angebot |\n| Genehmigung | 300 € | Offen |\n\n> Alle Belege danach unverändert in `sources/` ablegen.')] },
    { d: 'assets/', k: 'dir', c: [{ d: 'festplatz-plan.png', k: 'img', t: 'Image file on disk: festplatz-plan.png (412 KB)' }] },
    { d: 'sources/', k: 'dir', lock: true, c: [{ d: 'protokoll-2026-11.pdf', k: 'pdf', lock: true, t: 'Protokoll Vorstandssitzung 03.11.2026.\nBeschluss: Beitrag bleibt 36 €.' }] },
    { d: 'skills/', k: 'dir', c: [{ d: 'antwort-mitglied/', k: 'dir', c: [{ d: 'SKILL.md', k: 'skill', t: '# antwort-mitglied\n\nBeantwortet Mitgliederanfragen aus `context/`.\n\n## Schritte\n- Frage einordnen (Beitrag, Austritt, Termin).\n- Passende Stelle in `satzung.md` zitieren.\n- Entwurf erstellen, Freigabe abwarten.' }] }] },
    { d: 'code/', k: 'dir', c: [{ d: 'beitraege.py', k: 'code', t: 'from datetime import date\n\ndef beitrag_faellig(eintritt, stichtag=date(2027, 3, 31)):\n    """True, wenn der Beitrag fällig ist."""\n    return date.today() >= stichtag and eintritt < stichtag\n\nprint(beitrag_faellig(date(2025, 1, 10)))' }] },
    md('AGENTS.md', '# Verein · Agent Rules\n\n- Read `context/` before drafting any reply.\n- Tone: freundlich, per Du, kurz.\n- Never send without approval.\n\n## Triage keywords\n`Verein` `Mitglied` `Beitrag` `Vorstand`'),
  ],
  steve: [
    { d: 'context/', k: 'dir', c: [md('q4-roadmap.md', '# Q4 Roadmap\n\n- Persistent desktop window next to the floating orb.\n- Unified inbox with code-first triage.\n- iPhone + CarPlay over Tailscale.'), md('architecture.md', '# Architecture\n\n- Tauri v2 shell (Rust) + Node sidecar + Swift helpers.\n- Workspace pushes `workspace_context` to the sidecar.')] },
    { d: 'sources/', k: 'dir', lock: true, c: [] },
    { d: 'skills/', k: 'dir', c: [{ d: 'release-notes/', k: 'dir', c: [{ d: 'SKILL.md', k: 'skill', t: '# release-notes\n\nSummarize merged PRs into user-facing notes.' }] }] },
    { d: 'code/', k: 'dir', c: [{ d: 'tandem → ~/code/tandem', k: 'code', t: '// Linked repository\n// Open in Terminal or spawn a project agent in its sandbox.' }] },
    md('AGENTS.md', '# Steve · Agent Rules\n\n- Keep the floating orb untouched.\n- Run sidecar tests with the bundled Node.'),
  ],
  fin: [
    { d: 'context/', k: 'dir', c: [md('steuer-2026.md', '# Steuer 2026\n\n- Steuerkanzlei Huber, Abgabe bis 31.07.2027.\n- Arbeitsmittel: Laptop, USB-C Hub, Software.')] },
    { d: 'sources/', k: 'dir', lock: true, c: [{ d: '2026-12/', k: 'dir', lock: true, c: [{ d: 'amazon-usb-c-hub.pdf', k: 'pdf', lock: true, t: 'Receipt · Amazon · 39,99 €' }, { d: 'telekom-mobilfunk.pdf', k: 'pdf', lock: true, t: 'Invoice · Telekom · 44,95 €' }] }] },
    { d: 'research/', k: 'dir', c: [{ d: 'exports/', k: 'dir', c: [] }] },
    md('AGENTS.md', '# Admin & Finanzen · Agent Rules\n\n- Never pay anything.\n- File documents to `sources/YYYY-MM/`, never edit them.'),
  ],
  studium: [
    { d: 'context/', k: 'dir', c: [md('klausuren.md', '# Klausuren WS 26/27\n\n- IoT: 19.02.2027, 10:00, Hörsaal B2 (verschoben)\n- Datenbanken: 24.02.2027')] },
    { d: 'sources/', k: 'dir', lock: true, c: [] }, { d: 'skills/', k: 'dir', c: [] }, { d: 'code/', k: 'dir', c: [] },
    md('AGENTS.md', '# Studium · Agent Rules\n\n- Mails from the university route here.'),
  ],
};
const generic = (n) => [{ d: 'context/', k: 'dir', c: [md('overview.md', `# ${n}\n\nProject overview. Add context so Tandem can ground replies.`)] }, { d: 'sources/', k: 'dir', lock: true, c: [] }, { d: 'skills/', k: 'dir', c: [] }, { d: 'code/', k: 'dir', c: [] }, md('AGENTS.md', `# ${n} · Agent Rules\n\n- Read \`context/\` first.\n- Cite \`sources/\`, never edit it.`)];
const flatten = (project, items, pre = '') => items.flatMap(({ d, c, ...rest }) => {
  const path = pre + d, row = { id: `${project}:${path}`, project, path, ...rest };
  return rest.k === 'dir' ? [row, ...flatten(project, c, path)] : [row];
});

export const DATA = {
  agent: [
  { id: 'main', name: 'Tandem', role: 'Main agent · voice, inbox, calendar, all categories', model: 'Gemini Live + Claude', av: 'orb', pinned: true, scopes: ['All'], sandbox: 'Strands Box · main policy' },
  { id: 'verein', name: 'Verein-Assistent', role: 'Drafts replies for Verein from its folder', model: 'Claude Sonnet', av: 'VE', color: '#DB2777', scopes: ['Inbox', 'Projects/Verein'], sandbox: 'Strands Box · default-deny network', unread: 1 },
  { id: 'coach', name: 'Fitness Coach', role: 'Plans training and nutrition, reads Health', model: 'Gemini Flash', av: 'FC', color: '#059669', scopes: ['Fitness', 'Health & Sleep', 'Calendar'], sandbox: 'Strands Box · default-deny network' },
],
  run: [
  { id: 'l1', name: 'Inbox Triage', agent: 'Tandem', status: 'running', pct: 46, note: 'Scoring 3 new threads with keyword rules + folder match', sandbox: 'read-only' },
  { id: 'l2', name: 'Calendar Prep', agent: 'Tandem', status: 'done', pct: 100, note: 'Linked Hop targets for Wed 19:00 Vorstandssitzung', sandbox: 'read-only' },
  { id: 'l3', name: 'Fitness Sync', agent: 'Fitness Coach', status: 'done', pct: 100, note: 'Wrote context/fitness/2026-w50.md', sandbox: 'write: context/fitness/' },
  { id: 'lv', name: 'Reply to Markus · Beitrag', agent: 'Verein-Assistent', status: 'done', pct: 100, note: 'Draft ready in Inbox, cites context/satzung.md', sandbox: 'read: Verein/' },
  { id: 'l4', name: 'Invoice Capture', agent: 'Tandem', status: 'queued', pct: 0, note: 'Waiting for Gmail sync', sandbox: 'write: Finance/sources/' },
],
  notification: [
  { id: 'n1', kind: 'priority', title: 'Priority · Verein', body: 'Markus Weber: Frage zum Mitgliedsbeitrag 2027. Draft ready.', time: '08:41', go: 'inbox', thread: 't1' },
  { id: 'n2', kind: 'renewal', title: 'Renewal in 3 days', body: 'Claude Pro renews Dec 12 · 18,00 €', time: '09:00', go: 'finance', read: false },
  { id: 'n3', kind: 'guardrail', title: 'Recovery guardrail', body: 'Readiness 84%. No change needed for Thursday’s Lower Strength.', time: '07:05', go: 'health', read: true },
  // §22 updates: notification rows with an area and an optional follow-up (`action`).
  { id: 'upd_recovery', kind: 'recovery', area: 'health', title: 'Readiness 41 %', body: 'Under your threshold. A lighter session is ready to prepare.', time: '07:02', go: 'health', read: false, created_at: '2026-12-09T07:02:00+01:00',
    action: { label: 'Make today lighter', kind: 'card', card_kind: 'plan_adjust', payload: { title: 'Lighter session today?', agent: 'fitness-coach', cta: 'Make it lighter', tool: 'fitness.adjust', why: 'Readiness is 41 %, under your 50 % threshold.', fields: { workout: 'w4', from: 'Lower Strength · 50 min', to: 'Easy strength · 25 min', dur: 25, reason: 'Readiness 41 %' } } } },
  { id: 'upd_syncfail', kind: 'sync_failed', area: 'system', title: 'WHOOP stopped syncing', body: 'The last syncs failed: 401 unauthorized', time: '06:30', go: 'apps', read: false, created_at: '2026-12-09T06:30:00+01:00', action: { label: 'Reconnect', kind: 'go', go: 'apps' } },
  { id: 'upd_run', kind: 'run_done', area: 'agents', title: 'Verein-Assistent finished', body: '3 sources summarised in research/', time: '08:10', go: 'chat', read: false, created_at: '2026-12-09T08:10:00+01:00', action: { label: 'Open chat', kind: 'go', go: 'chat', agent: 'verein' } },
  { id: 'upd_renew', kind: 'renewal', area: 'finance', title: 'Claude Pro renews 12 Dec', body: '18 € · monthly', time: '09:00', go: 'finance', read: false, created_at: '2026-12-09T09:00:00+01:00',
    action: { label: 'Remind me to cancel', kind: 'card', card_kind: 'shift', payload: { title: 'Reminder: cancel Claude Pro?', cta: 'Add reminder', tool: 'updates.reminder', why: 'Claude Pro renews on 2026-12-12. A calendar reminder the day before.', fields: { events: [{ date: '2026-12-11', title: 'Cancel Claude Pro?', dur: 15 }] } } } },
  { id: 'upd_goal', kind: 'goal_reached', area: 'fitness', title: 'Weekly goal reached', body: '4 sessions this week.', time: '18:40', go: 'fitness', read: true, created_at: '2026-12-08T18:40:00+01:00' },
],
  triage_rule: [
    { id: 'r1', kw: 'Beitrag', where: 'subject or body', w: 40, route: 'Verein' },
    { id: 'r2', kw: 'Verein', where: 'body', w: 20, route: 'Verein' },
    { id: 'r3', kw: 'Klausur', where: 'subject', w: 40, route: 'Studium' },
    { id: 'r4', kw: 'Rechnung | Invoice | Beleg', where: 'subject', w: 25, route: 'Finance & Admin' },
    { id: 'r5', kw: 'Header: List-Unsubscribe', where: 'header', w: -40, route: '—' },
    { id: 'r6', kw: 'Sender: *@github.com', where: 'sender', w: -10, route: '—' },
  ],
  thread: [
    T({ id: 't1', src: 'gmail', acct: 'Verein', from: 'Markus Weber', time: '08:41', subj: 'Frage zum Mitgliedsbeitrag 2027', snip: 'Hallo Alex, ich habe den Beitrag für 2027 noch nicht überwiesen. Bis wann muss das passieren und geht das auch per SEPA?',
      body: 'Hallo Alex,\n\nich habe den Beitrag für 2027 noch nicht überwiesen. Bis wann muss das passieren und geht das auch per SEPA?\n\nDanke dir und viele Grüße\nMarkus',
      why: [['Rule “Beitrag” in subject', 40], ['Rule “Verein” in signature', 20], ['Folder match → Verein (BM25 0.71)', 12], ['Known sender · 4 earlier threads', 6], ['Contains a question', 4]],
      route: 'verein', skill: 'antwort-mitglied', cites: ['Verein/context/satzung.md', 'Verein/context/mitglieder-faq.md'],
      draft: 'Hallo Markus,\n\nder Mitgliedsbeitrag für 2027 beträgt 36 € und ist bis zum 31.03.2027 fällig (Satzung §4). SEPA geht gern, das Formular schicke ich dir mit. Eine Mahnung kommt erst nach 30 Tagen.\n\nViele Grüße\nAlex' }),
    T({ id: 't8', src: 'outlook', acct: 'Uni', from: 'Prof. Schmid', time: '10:12', subj: 'Klausurtermin IoT verschoben', snip: 'Liebe Studierende, die Klausur „Internet of Things“ findet nicht am 12.02., sondern am 19.02.2027 um 10:00 in Hörsaal B2 statt.',
      body: 'Liebe Studierende,\n\ndie Klausur „Internet of Things“ findet nicht am 12.02., sondern am 19.02.2027 um 10:00 Uhr in Hörsaal B2 statt.\n\nBeste Grüße\nM. Schmid',
      why: [['Rule “Klausur” in subject', 40], ['Folder match → Studium (BM25 0.64)', 14], ['Date + time found', 12], ['Sender domain: university', 10]],
      route: 'studium', cal: 'Move “Klausur IoT” from Fri 12 Feb to Fri 19 Feb 2027, 10:00 · Hörsaal B2' }),
    T({ id: 't3', src: 'slack', from: 'Lena · #tandem-v2', time: '11:05', subj: 'Can we move the architecture sync to 10:30?', snip: '@alex my train is late tomorrow. Could we push the sync to 10:30? Same link.',
      body: '@alex my train is late tomorrow. Could we push the sync to 10:30? Same link.',
      why: [['Direct mention', 30], ['Meeting request detected', 18], ['Folder match → Steve (BM25 0.58)', 14]],
      route: 'steve', cal: 'Move “Architecture Sync” Tue 10:00 → 10:30 (slot is free)', draft: 'Sure, moved to 10:30. The invite updates once I approve it in Tandem.' }),
    T({ id: 't2', src: 'outlook', acct: 'Work', from: 'Steuerkanzlei Huber', time: '09:30', subj: 'Rechnung 2026-118 · Jahresabschluss', snip: 'Sehr geehrter Herr Berger, anbei unsere Rechnung über 380,00 € für den Jahresabschluss. Zahlbar bis 20.12.2026.',
      body: 'Sehr geehrter Herr Berger,\n\nanbei unsere Rechnung 2026-118 über 380,00 € für den Jahresabschluss 2025. Zahlbar bis 20.12.2026.\n\nMit freundlichen Grüßen\nKanzlei Huber', attach: 'Rechnung-2026-118.pdf',
      why: [['Rule “Rechnung” in subject', 25], ['Attachment: PDF invoice', 15], ['Amount + due date found', 10], ['Known sender', 6]],
      route: 'finance', fin: 'Captured as invoice · 380,00 € · due 20 Dec · tax-deductible', draft: 'Sehr geehrte Damen und Herren,\n\nvielen Dank, die Rechnung ist eingegangen und wird bis zum 20.12. beglichen.\n\nMit freundlichen Grüßen\nAlex Berger' }),
    T({ id: 't4', src: 'whatsapp', from: 'Papa', time: '12:47', subj: 'Sonntag Mittagessen?', snip: 'Kommst du Sonntag zum Essen? Mama macht Rouladen.', body: 'Kommst du Sonntag zum Essen? Mama macht Rouladen.',
      why: [['Favorite contact', 25], ['Personal chat', 15], ['Contains a question', 4]], route: null, draft: 'Ja, gern! Bin um 12 da.' }),
    T({ id: 't6', src: 'gmail', from: 'Hetzner Online', time: '07:02', subj: 'Ihre Rechnung Dezember 2026', snip: 'Ihre Rechnung R0012345678 über 12,49 € steht bereit.', body: 'Ihre Rechnung R0012345678 über 12,49 € steht im Kundenportal bereit.', attach: 'R0012345678.pdf', unread: false,
      why: [['Rule “Rechnung” in subject', 25], ['Attachment: PDF invoice', 15], ['Bulk sender', -10]], route: 'finance', fin: 'Auto-captured · 12,49 € · Cloud hosting' }),
    T({ id: 't5', src: 'github', from: 'Tandem/workspace', time: 'Yesterday', subj: 'Release v0.2.13', snip: 'Gemini Live session resumption, faster sidecar boot, fixes for the hands helper.', body: 'Release v0.2.13\n\n• Gemini Live session resumption\n• Faster sidecar boot\n• Fixes for the hands helper', unread: false,
      why: [['Watched repository', 15], ['Release note', 5], ['Rule: sender *@github.com', -10]], route: 'steve' }),
    T({ id: 't7', src: 'gmail', from: 'Product Hunt Daily', time: 'Yesterday', subj: 'Top 5 launches today', snip: 'Today’s top products, hand-picked for you…', body: 'Today’s top products, hand-picked for you…', unread: false,
      why: [['Header List-Unsubscribe', -40], ['Bulk sender', -10]], route: null }),
    T({ id: 't9', src: 'slack', from: '#general', time: 'Yesterday', subj: 'Lunch order Friday', snip: '@here who’s in for pizza on Friday?', body: '@here who’s in for pizza on Friday?', unread: false,
      why: [['@here broadcast', -5]], route: null }),
  ],

  message: [
    { id: 'm-main-1', agent: 'main', day: 'Today' },
    { id: 'm-main-2', agent: 'main', who: 'me', t: '08:02', text: 'Was steht heute an?' },
    { id: 'm-main-3', agent: 'main', who: 'main', t: '08:02', text: 'Guten Morgen Alex. Heute: 3 Termine, 2 Priority-Mails, Readiness 84%.\n• 12:00 Lunch mit Lena\n• 19:00 Vorstandssitzung Verein, Prep liegt bereit\n• Markus fragt nach dem Beitrag 2027, Entwurf ist fertig', steps: ['Checked Calendar', 'Read Inbox · Priority', 'Read Health · last night'] },
    { id: 'm-main-4', agent: 'main', who: 'me', t: '09:14', text: '@Verein-Assistent beantworte Markus bitte auf Basis der Satzung' },
    { id: 'm-main-5', agent: 'main', who: 'main', t: '09:14', text: 'Handed off to Verein-Assistent as a Parallel Subagent. It runs in its own sandbox and can only read Verein/.', card: { agent: 'verein', lane: 'lv', title: 'Reply to Markus Weber · Beitrag 2027', go: 'inbox', thread: 't1' } },
    { id: 'm-main-6', agent: 'main', who: 'me', t: '11:30', text: 'Wenn das Architecture Sync morgen länger geht, schieb meinen Lauf auf 19:00' },
    { id: 'm-main-7', agent: 'main', who: 'main', t: '11:31', text: 'Done. If Tuesday’s 10:00 sync runs past 11:15, I move the Zone 2 Run to 19:00 and ask you first.', steps: ['Read Calendar · Tue', 'Drafted an automation (needs your OK)'] },
    { id: 'm-verein-1', agent: 'verein', day: 'Today' },
    { id: 'm-verein-2', agent: 'verein', who: 'main', t: '09:14', text: '@Verein-Assistent Markus Weber fragt nach Beitrag 2027 und SEPA. Bitte Entwurf aus der Satzung.' },
    { id: 'm-verein-3', agent: 'verein', who: 'verein', t: '09:15', text: 'Entwurf erstellt. Quelle: context/satzung.md (§4 Beitrag 36 €, fällig 31.03.) und mitglieder-faq.md (SEPA, Mahnung nach 30 Tagen). Wartet auf deine Freigabe im Inbox.', steps: ['Read context/satzung.md', 'Read context/mitglieder-faq.md', 'Used skill antwort-mitglied'] },
    { id: 'm-coach-1', agent: 'coach', day: 'Monday' },
    { id: 'm-coach-2', agent: 'coach', who: 'coach', t: '07:20', text: 'Week 50 plan is in context/fitness/2026-w50.md. 6 sessions, 40 km goal. Protein target 157 g/day from your 78.4 kg.', steps: ['Read Health · weight trend', 'Wrote context/fitness/2026-w50.md'] },
    { id: 'm-coach-3', agent: 'coach', who: 'me', t: '07:41', text: 'Bench felt heavy today, RPE 9 on the last set' },
    { id: 'm-coach-4', agent: 'coach', who: 'coach', t: '07:41', text: 'Logged. Next upper session: keep 80 kg for 4×8 and aim for RPE 8 before adding 2.5 kg.', steps: ['Updated Mon · Upper Strength'] },
  ],
  event: [
    E({ id: 'e1', rep: true, day: 0, start: 7, dur: 1, title: 'Upper Strength', cat: 'fitness', src: 'jarvis', hopTo: [{ l: 'Workout plan', s: 'Fitness · Mon', go: 'fitness' }] }),
    E({ id: 'e2', day: 0, start: 10, dur: 1.5, title: 'Vorlesung IoT', cat: 'studium', src: 'apple_calendar', loc: 'Hörsaal B2', hopIn: { kind: 'map', l: 'Navigate · Hörsaal B2' }, hopTo: [{ l: 'Studium folder', s: 'Projects', go: 'projects', p: 'studium' }] }),
    E({ id: 'e3', day: 1, start: 10, dur: 1, title: 'Architecture Sync · Tandem v2', cat: 'work', att: 3, hopIn: { kind: 'video', l: 'Join Google Meet' }, hopTo: [{ l: 'Steve project', s: 'AGENTS.md', go: 'projects', p: 'steve' }, { l: 'Lena · move to 10:30?', s: 'Inbox · Slack', go: 'inbox', thread: 't3' }] }),
    E({ id: 'e4', day: 1, start: 18.5, dur: 0.83, title: 'Zone 2 Run · 8 km', cat: 'fitness', src: 'jarvis', hopTo: [{ l: 'Workout detail', s: 'Fitness · Tue', go: 'fitness' }] }),
    E({ id: 'e5', rep: true, day: 2, start: 7, dur: 0.5, title: 'Mobility & Core', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e6', day: 2, start: 12, dur: 1, title: 'Lunch mit Lena', cat: 'personal', loc: 'Café Luitpold', hopIn: { kind: 'map', l: 'Navigate · Café Luitpold (9 min)' } }),
    E({ id: 'e7', day: 2, start: 19, dur: 1.5, title: 'Vorstandssitzung Verein', cat: 'verein', att: 6, loc: 'Vereinsheim Musterdorf', hopIn: { kind: 'map', l: 'Navigate · Vereinsheim (14 min)' },
      hopTo: [{ l: 'Verein folder', s: 'context/satzung.md', go: 'projects', p: 'verein', file: 'context/satzung.md' }, { l: 'Markus · Beitrag 2027', s: 'Inbox · draft ready', go: 'inbox', thread: 't1' }, { l: 'Prep: Vereinsfest 2027', s: 'research/vereinsfest-2027.md', go: 'projects', p: 'verein', file: 'research/vereinsfest-2027.md' }],
      prep: ['Beitrag bleibt 36 € (Protokoll 03.11.)', '2 offene Mitgliederfragen, 1 Entwurf fertig', 'Vereinsfest 2027: Zelt, Musik, Genehmigung offen'] }),
    E({ id: 'e8', rep: true, day: 3, start: 7, dur: 0.83, title: 'Lower Strength', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e9', day: 3, start: 14, dur: 0.75, title: 'CRM Demo · Beispiel GmbH', cat: 'work', att: 2, hopIn: { kind: 'video', l: 'Join Zoom' }, hopTo: [{ l: 'Beispiel-CRM', s: 'Projects', go: 'projects', p: 'crm' }] }),
    E({ id: 'e10', rep: true, day: 4, start: 7, dur: 0.75, title: 'Indoor Cycling', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e11', day: 4, start: 9, dur: 3, title: 'Deep Work · Tandem Workspace', cat: 'focus', src: 'jarvis', guard: 'Protected focus block. Tandem declines new meetings here.', hopTo: [{ l: 'Steve project', s: 'Projects', go: 'projects', p: 'steve' }] }),
    E({ id: 'e12', day: 4, start: 17, dur: 0.5, title: 'Call Steuerkanzlei Huber', cat: 'finance', att: 1, hopIn: { kind: 'call', l: 'Call Kanzlei Huber' }, hopTo: [{ l: 'Rechnung 2026-118', s: 'Finance & Admin', go: 'finance' }, { l: 'Mail from Kanzlei', s: 'Inbox · Outlook', go: 'inbox', thread: 't2' }] }),
    E({ id: 'e13', day: 5, start: 9, dur: 1.67, title: 'Long Run · 16 km', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'e14', rep: true, day: 6, start: 10, dur: 1.5, title: 'Fußball', cat: 'fitness', src: 'jarvis' }),
    E({ id: 'w1', wk: -1, day: 1, start: 16, dur: 1, title: 'Zahnarzt Dr. Brandl', cat: 'personal', src: 'apple_calendar', loc: 'Musterstadt' }),
    E({ id: 'w2', wk: -1, day: 3, start: 19, dur: 2, title: 'Mitgliederversammlung', cat: 'verein', att: 24, loc: 'Vereinsheim Musterdorf' }),
    E({ id: 'w3', wk: 1, day: 0, start: 10, dur: 1.5, title: 'Vorlesung IoT · letzte vor Weihnachten', cat: 'studium', src: 'apple_calendar', loc: 'Hörsaal B2' }),
    E({ id: 'w4', wk: 1, day: 2, start: 21, dur: 0.5, title: 'Abgabe IoT-Projektbericht', cat: 'studium', src: 'jarvis' }),
    E({ id: 'w5', wk: 1, day: 2, start: 14, dur: 1, title: 'Sprint Review · Tandem v2', cat: 'work', att: 4, hopIn: { kind: 'video', l: 'Join Google Meet' } }),
    E({ id: 'w6', wk: 1, day: 4, start: 19, dur: 3, title: 'Weihnachtsfeier Verein', cat: 'verein', att: 40, loc: 'Vereinsheim Musterdorf' }),
    E({ id: 'w7', wk: 2, day: 3, start: 16, dur: 6, title: 'Heiligabend bei den Eltern', cat: 'personal', src: 'apple_calendar' }),
    E({ id: 'w8', wk: 2, day: 0, start: 9, dur: 2, title: 'Steuer-Unterlagen sortieren', cat: 'finance', src: 'jarvis' }),
    E({ id: 'w9', wk: 3, day: 3, start: 20, dur: 4, title: 'Silvester', cat: 'personal', src: 'apple_calendar' }),
    E({ id: 'e15', day: 6, start: 13, dur: 2, title: 'Mittagessen bei den Eltern', cat: 'personal', src: 'apple_calendar', hopTo: [{ l: 'Papa · WhatsApp', s: 'Inbox', go: 'inbox', thread: 't4' }] }),
  ],
  workout: [
    W({ id: 'w1', day: 0, sport: 'strength', title: 'Upper Strength', dur: 52, done: true, ex: [['Bench Press', 4, 8, 80, 8, 77.5], ['Pull-ups', 4, 10, 0, 8, 0], ['Overhead Press', 3, 8, 50, 7, 47.5], ['Barbell Row', 3, 10, 70, 7, 70]] }),
    W({ id: 'w2', day: 1, sport: 'run', title: 'Zone 2 Run', dur: 49, done: true, km: 8.2, hr: 142, zone: 2, date: MON(1), source: 'strava', external_id: '13021998', start_at: `${MON(1)}T07:12:00+01:00` }),
    W({ id: 'w3', day: 2, sport: 'mobility', title: 'Mobility & Core', dur: 25, done: true }),
    W({ id: 'w4', day: 3, sport: 'strength', title: 'Lower Strength', dur: 50, ex: [['Back Squat', 5, 5, 100, 0, 97.5], ['Romanian Deadlift', 3, 8, 90, 0, 90], ['Bulgarian Split Squat', 3, 10, 24, 0, 22], ['Calf Raise', 3, 15, 60, 0, 60]] }),
    W({ id: 'w5', day: 4, sport: 'cycling', title: 'Indoor Cycling', dur: 45, km: 22 }),
    W({ id: 'w6', day: 5, sport: 'run', title: 'Long Run', dur: 100, km: 16, zone: 2 }),
    W({ id: 'w7', day: 6, sport: 'team', title: 'Fußball', dur: 90, rpe: 7 }),
  ],
  fitness_goals: [{ id: 'week', sessions: 6, km: 40, vol: 20000, min: 360, protein: 157 }],
  fitness_profile: [{ id: 'me', sex: 'm', age: 24, h: 182, act: 1.55, goal: 'cut' }],
  meal_item: [
    { id: 'mi1', meal: 'Frühstück', food: 'oats', g: 80 },
    { id: 'mi2', meal: 'Frühstück', food: 'skyr', g: 250 },
    { id: 'mi3', meal: 'Frühstück', food: 'banana', g: 120 },
    { id: 'mi4', meal: 'Mittag', food: 'chicken', g: 200 },
    { id: 'mi5', meal: 'Mittag', food: 'rice', g: 250 },
    { id: 'mi6', meal: 'Mittag', food: 'broccoli', g: 150 },
    { id: 'mi7', meal: 'Snack', food: 'whey', g: 30 },
  ],
  workout_template: [
    { id: 'tp1', name: 'Push / Pull / Legs + 2 Runs', d: '5 sessions · ~4h 30m · 25 km', used: 'Used 6 times' },
    { id: 'tp2', name: 'Half-Marathon Build · Week 3', d: '4 runs + 2 strength · 42 km', used: 'Used 2 times' },
    { id: 'tp3', name: 'Deload Week', d: '3 light sessions · mobility focus', used: 'Used 1 time' },
  ],
  food: [
    { id: 'chicken', name: 'Hähnchenbrust', kcal: 165, p: 31, c: 0, f: 3.6 },
    { id: 'rice', name: 'Reis, gekocht', kcal: 130, p: 2.7, c: 28, f: 0.3 },
    { id: 'oats', name: 'Haferflocken', kcal: 389, p: 16.9, c: 66, f: 6.9 },
    { id: 'skyr', name: 'Skyr', kcal: 63, p: 11, c: 4, f: 0.2 },
    { id: 'banana', name: 'Banane', kcal: 89, p: 1.1, c: 23, f: 0.3 },
    { id: 'eggs', name: 'Eier', kcal: 143, p: 12.6, c: 0.7, f: 9.5 },
    { id: 'salmon', name: 'Lachs', kcal: 208, p: 20, c: 0, f: 13 },
    { id: 'whey', name: 'Whey Protein', kcal: 400, p: 80, c: 8, f: 6 },
    { id: 'broccoli', name: 'Brokkoli', kcal: 34, p: 2.8, c: 7, f: 0.4 },
    { id: 'bread', name: 'Vollkornbrot', kcal: 247, p: 13, c: 41, f: 3.4 },
    { id: 'pb', name: 'Erdnussbutter', kcal: 588, p: 25, c: 20, f: 50 },
    { id: 'oil', name: 'Olivenöl', kcal: 884, p: 0, c: 0, f: 100 },
  ],
  health: [{
    id: 'today',
    watch: true,
    sleep7: [7.1, 6.4, 8.2, 7.9, 6.2, 7.3, 7.7], sleepDays: ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'],
    stages: [['Deep', 101, '#6366F1'], ['REM', 120, '#0EA5E9'], ['Light', 241, '#94A3B8'], ['Awake', 18, '#F59E0B']],
    bed7: [24.6, 23.1, 23.6, 23.4, 23.0, 23.2, 23.3],
    weight: [79.2, 79.1, 79.3, 79.0, 78.9, 79.0, 78.8, 78.7, 78.8, 78.6, 78.5, 78.6, 78.4, 78.3],
    water: 7, waterGoal: 12, steps: 8412, mood: 4,
  }],
  supplement: [
    { id: 's1', name: 'Creatine 5 g', on: true },
    { id: 's2', name: 'Vitamin D3 2000 IE', on: true },
    { id: 's3', name: 'Magnesium 300 mg', on: false },
    { id: 's4', name: 'Omega-3', on: false },
  ],
  guardrail: [
    { id: 'g1', n: 'Short sleep', c: 'Sleep < 6.5 h', a: 'Swap an intense workout for Zone 2 and ask me', on: true },
    { id: 'g2', n: 'Low readiness', c: 'Readiness < 70%', a: 'Protect deep work, no new meetings before 10:00', on: true },
    { id: 'g3', n: 'HRV drop', c: 'HRV −15% vs 7-day average', a: 'Flag it in the Daily Brief', on: true },
    { id: 'g4', n: 'Late bedtime', c: 'Bedtime after 00:30 two nights in a row', a: 'Reminder at 22:45', on: false },
  ],
  invoice: [
    { id: 'i1', vendor: 'Steuerkanzlei Huber', src: 'outlook', amt: 380, date: '09.12.', due: 'due 20.12.', cat: 'Tax advisor', tax: true, status: 'review', thread: 't2' },
    { id: 'i2', vendor: 'Hetzner Online', src: 'gmail', amt: 12.49, date: '09.12.', due: 'direct debit', cat: 'Cloud hosting', tax: true, status: 'review', thread: 't6' },
    { id: 'i3', vendor: 'Amazon · USB-C Hub', src: 'gmail', amt: 39.99, date: '04.12.', due: 'paid', cat: 'Hardware', tax: true, status: 'filed' },
    { id: 'i4', vendor: 'Telekom Mobilfunk', src: 'gmail', amt: 44.95, date: '03.12.', due: 'direct debit', cat: 'Phone', tax: true, status: 'filed' },
    { id: 'i5', vendor: 'Deutsche Bahn · BahnCard 25', src: 'manual', amt: 59.9, date: '02.12.', due: 'paid', cat: 'Travel', tax: false, status: 'filed' },
    { id: 'i6', vendor: 'Vereinsheim · Miete Dezember', src: 'manual', amt: 120, date: '01.12.', due: 'paid', cat: 'Verein', tax: false, status: 'filed' },
  ],
  subscription: [
    { id: 'sub1', n: 'Claude Pro', price: 18, cyc: 'mo', next: '2026-12-12' },
    { id: 'sub2', n: 'tandem.example domain', price: 14, cyc: 'yr', next: '2026-12-15' },
    { id: 'sub3', n: 'iCloud+ 200 GB', price: 2.99, cyc: 'mo', next: '2026-12-21' },
    { id: 'sub4', n: 'Spotify Family', price: 17.99, cyc: 'mo', next: '2026-12-28' },
    { id: 'sub5', n: 'Fitnessstudio', price: 29.9, cyc: 'mo', next: '2027-01-01' },
    { id: 'sub6', n: 'Hetzner Cloud', price: 12.49, cyc: 'mo', next: '2027-01-01' },
    { id: 'sub7', n: 'Apple Developer Program', price: 99, cyc: 'yr', next: '2027-03-03' },
  ],
  finance_month: [
    { id: '2026-07', m: 'Jul', income: 3100, expense: 1420 },
    { id: '2026-08', m: 'Aug', income: 3100, expense: 1610 },
    { id: '2026-09', m: 'Sep', income: 3250, expense: 1288 },
    { id: '2026-10', m: 'Oct', income: 3250, expense: 1502 },
    { id: '2026-11', m: 'Nov', income: 3250, expense: 1377 },
    { id: '2026-12', m: 'Dec', income: 3250 }, // the running month: expenses are the invoices so far
  ],
  project: PROJECTS,
  project_file: PROJECTS.flatMap((p) => flatten(p.id, FILES[p.id] || generic(p.name))),
  recent_file: [
    { id: 'rf1', p: 'verein', file: 'context/satzung.md', line: 2, label: 'Verein/context/satzung.md', why: 'cited in a draft', t: '09:14' },
    { id: 'rf2', p: 'fin', file: 'context/steuer-2026.md', line: 3, label: 'Admin & Finanzen/context/steuer-2026.md', why: 'updated by Invoice capture', t: '07:02' },
    { id: 'rf3', p: 'steve', file: 'AGENTS.md', line: 3, label: 'Steve/AGENTS.md', why: 'edited by you', t: 'Yesterday' },
  ],
  automation: [
    { id: 'a6', n: 'Daily brief', tk: 'schedule', tl: 'Every day 07:00', act: 'Write the brief for Mission Control and iPhone', ap: 'No external effect', box: 'read-only', last: 'Today 07:00', on: true , category: 'system', project: null, model: 'anthropic:claude-sonnet-5-5', paused_by_archive: false },
    { id: 'a1', n: 'Monday inbox digest', tk: 'schedule', tl: 'Mon 08:00', act: 'Summarize unread, post to Tandem DM', ap: 'No external effect', box: 'read-only', last: 'Mon 08:00', on: true , category: 'mail', project: null, model: 'anthropic:claude-haiku-5-5', paused_by_archive: false },
    { id: 'a2', n: 'Verein mail → draft reply', tk: 'mail', tl: 'New mail matches Verein keywords', act: 'Draft with skill antwort-mitglied', ap: 'Always ask', box: 'read: Verein/', last: 'Today 08:41', on: true , category: 'mail', project: 'verein', model: 'anthropic:claude-sonnet-5-5', paused_by_archive: false },
    { id: 'a3', n: 'Invoice capture', tk: 'mail', tl: 'Subject has Rechnung | Invoice | Beleg + PDF', act: 'Add to Finance as “Needs review”', ap: 'Filing needs approval', box: 'write: Finance queue', last: 'Today 07:02', on: true , category: 'finance', project: 'fin', model: 'anthropic:claude-haiku-5-5', paused_by_archive: false },
    { id: 'a4', n: 'Renewal reminder', tk: 'calendar', tl: '7 days before a subscription renews', act: 'Notification + Calendar reminder', ap: 'No external effect', box: 'read-only', last: 'Today 09:00', on: true , category: 'finance', project: null, model: 'claude:sonnet-4.6', paused_by_archive: false },
    { id: 'a5', n: 'Weekly fitness review', tk: 'schedule', tl: 'Sun 20:00', act: 'Write week summary, propose next week', ap: 'Plan needs approval', box: 'write: context/fitness/', last: 'Sun 20:00', on: false , category: 'fitness', project: null, model: 'anthropic:claude-sonnet-5-5', paused_by_archive: false },
  ],
  automation_suggestion: [
    { id: 's1', title: 'Move Tuesday runs after long meetings', why: 'You moved 3 of the last 4 Tuesday runs to the evening after the 10:00 sync ran past 11:15.', ev: ['Tue 17 Nov', 'Tue 24 Nov', 'Tue 1 Dec'], tl: 'Tue sync ends after 11:15', tk: 'calendar', act: 'Propose moving Zone 2 Run to 19:00' },
    { id: 's2', title: 'Auto-file Hetzner invoices', why: 'You filed 5 of 5 Hetzner invoices into Admin & Finanzen within a day, always as “Cloud hosting”.', ev: ['Aug', 'Sep', 'Oct', 'Nov', 'Dec'], tl: 'Invoice from Hetzner Online', tk: 'mail', act: 'File as Cloud hosting without review' },
    { id: 's3', title: 'Save the SEPA paragraph as a snippet', why: 'You added the same SEPA paragraph to 4 Verein replies this month.', ev: ['Markus', 'Anna', 'Jonas', 'Petra'], tl: 'Draft for a Beitrag question', tk: 'mail', act: 'Insert snippet into skill antwort-mitglied' },
  ],
  automation_run: [
    { id: 'ar1', t: 'Today 09:00', n: 'Renewal reminder', st: 'ok', d: '0.4 s', x: 'Claude Pro in 3 days' },
    { id: 'ar2', t: 'Today 08:41', n: 'Verein mail → draft reply', st: 'waiting', d: '6.8 s', x: 'Draft waits for approval' },
    { id: 'ar3', t: 'Today 07:02', n: 'Invoice capture', st: 'ok', d: '2.2 s', x: 'Hetzner 12,49 €' },
    { id: 'ar4', t: 'Today 07:00', n: 'Daily brief', st: 'ok', d: '4.1 s', x: '6 sections' },
    { id: 'ar5', t: 'Mon 08:00', n: 'Monday inbox digest', st: 'ok', d: '5.0 s', x: '11 threads' },
    { id: 'ar6', t: 'Sun 20:00', n: 'Weekly fitness review', st: 'skipped', d: '–', x: 'turned off' },
  ],
  connection: [
    { id: 'gmail', access: 'read', accts: [{ n: 'Personal', d: 'Google account', on: true }, { n: 'Verein', d: 'Vorstand mailbox', on: true }] },
    { id: 'outlook', access: 'read', accts: [{ n: 'Uni', d: 'Exchange · university', on: true }, { n: 'Work', d: 'Microsoft 365', on: true }] },
    { id: 'slack', access: 'actions', accts: [{ n: 'Steve workspace', d: 'Workspace', on: true }, { n: 'IoT-Gruppe', d: 'Workspace · Uni', on: false }] },
    { id: 'whatsapp', access: 'read', accts: [{ n: 'iPhone', d: 'Linked device', on: true }] },
    { id: 'github', access: 'read', accts: [{ n: 'Personal', d: 'GitHub account', on: true }] },
    { id: 'gcal', access: 'actions', accts: [{ n: 'Work', d: 'Google Calendar', on: true }] },
    { id: 'acal', access: 'actions', accts: [{ n: 'iCloud', d: 'Uni + family', on: true }] },
    { id: 'health', access: 'read', accts: [{ n: 'Apple Watch', d: 'HealthKit', on: true }] },
  ],
  // M20: the last seven nights from a file import (oldest first) and one connected Strava account.
  health_daily: [
    [6, 426, 88, 104, 21, '23:41', '07:08', 61, 53, 9120], [5, 384, 70, 92, 26, '00:36', '07:00', 55, 55, 6480],
    [4, 492, 112, 126, 14, '23:08', '07:34', 70, 50, 11240], [3, 474, 98, 118, 17, '23:24', '07:35', 66, 51, 7810],
    [2, 372, 66, 84, 30, '23:02', '06:44', 52, 56, 12650], [1, 438, 94, 108, 19, '23:12', '06:49', 64, 52, 8930],
    [0, 462, 101, 120, 18, '23:18', '07:18', 68, 51, 8412],
  ].map(HD),
  wearable_source: [
    { id: 'strava:ca_strava_demo', kind: 'strava', label: 'Strava', interval_min: 60, last_sync: `${AGO(0)}T06:55:00+01:00`, watermark: `${MON(1)}T07:12:00+01:00`, on: true },
  ],
  task: [
    { id: 'tk1', title: 'Mitgliederzahlen für Jahresbericht abstimmen', status: 'open', project: 'verein', due: AGO(0), important: true, waiting: 'Rückmeldung vom Vorstand', waiting_since: AGO(4), notes: 'Entwurf liegt im Ordner context/.', created_at: `${AGO(5)}T09:00:00+01:00` },
    { id: 'tk2', title: 'Hetzner- und Kanzlei-Rechnungen prüfen', status: 'open', project: 'fin', due: AGO(0), important: true, notes: 'Belege nach sources/2026-12/ ablegen.', src: 'outlook', src_label: 'Steuerkanzlei Huber · Rechnung Q4', thread: 't2', created_at: `${AGO(3)}T10:15:00+01:00` },
    { id: 'tk3', title: 'Prüfungsanmeldung IoT abschicken', status: 'open', project: 'studium', due: AGO(1), notes: 'Neuer Termin: 19.02.2027.', created_at: `${AGO(4)}T14:20:00+01:00` },
    { id: 'tk4', title: 'Zelt und Musik für Vereinsfest anfragen', status: 'open', project: 'verein', due: AGO(-5), notes: 'Budget max. 1.500 €.', created_at: `${AGO(2)}T16:00:00+01:00` },
    { id: 'tk5', title: 'Satzung §4 aktualisieren', status: 'done', project: 'verein', due: AGO(2), created_at: `${AGO(7)}T11:00:00+01:00`, done_at: `${AGO(2)}T18:30:00+01:00` },
  ],
};

// Prepared cards (CONTRACTS §9), each one a parked agent run. A reply card carries its thread's draft; thread,
// invoice and suggestion name what the parked run changes once you send.
const CARDS = [
  { id: 'c1', src: 'gmail', acct: 'Verein', goal: 'Verein · member questions', kind: 'reply', thread: 't1',
    title: 'Answer Markus about the 2027 fee',
    why: 'He asks for the deadline and whether SEPA works. Satzung §4 answers both; the SEPA form is already in the Verein folder.',
    to: 'Markus Weber', cites: ['Verein/context/satzung.md', 'Verein/context/mitglieder-faq.md'], cta: 'Send reply', tool: 'send_approved(draft_id)' },
  { id: 'c2', src: 'slack', goal: 'Steve · Tandem v2', kind: 'shift+reply', thread: 't3',
    title: 'Move the sync to 10:30 and tell Lena',
    why: 'Her train is late tomorrow. 10:30–11:30 is free for all three attendees, and nothing else moves.',
    to: 'Lena · #tandem-v2', change: { what: 'Architecture Sync · Tandem v2', from: 'Tue 10:00–11:00', to: 'Tue 10:30–11:30', note: '3 attendees get an update' }, cta: 'Move & reply', tool: 'shift_event(e3, 10:30) + send_approved(draft_id)' },
  { id: 'c3', src: 'outlook', acct: 'Work', goal: 'Admin & Finanzen · invoices', kind: 'file', thread: 't2', invoice: 'i1',
    title: 'File the Huber invoice (380 €)',
    why: 'Due 20 Dec and tax-deductible. It goes to Admin & Finanzen/sources/2026-12/ and into the monthly total.',
    fields: [['Vendor', 'Steuerkanzlei Huber'], ['Amount', '380,00 €'], ['Due', '20.12.2026'], ['Category', 'Tax advisor · deductible'], ['Folder', 'Admin & Finanzen/sources/2026-12/']], cta: 'Approve & file', tool: 'file_invoice(i1)' },
  { id: 'c4', src: 'whatsapp', goal: 'Family', kind: 'reply', thread: 't4',
    title: 'Say yes to Sunday lunch',
    why: 'Your Sunday 12:00–15:00 is free, and you said yes the last two times.',
    to: 'Papa', cta: 'Send reply', tool: 'send_approved(draft_id)' },
  { id: 'c5', src: 'outlook', acct: 'Uni', goal: 'Studium · exams', kind: 'shift', thread: 't8',
    title: 'Move the IoT exam to 19 Feb',
    why: 'Prof. Schmid moved the exam. No reply needed; your calendar and the 2-week study block move with it.',
    change: { what: 'Klausur Internet of Things', from: 'Fri 12 Feb 2027 · 10:00', to: 'Fri 19 Feb 2027 · 10:00 · Hörsaal B2', note: 'Study block 29 Jan–11 Feb moves to 5–18 Feb' }, cta: 'Update calendar', tool: 'shift_event(exam, 2027-02-19T10:00)' },
  { id: 'c6', src: 'gmail', goal: 'Automations · from your patterns', kind: 'automation', suggestion: 's2',
    title: 'Auto-file Hetzner invoices from now on',
    why: 'You filed 5 of the last 5 Hetzner invoices within a day, always as “Cloud hosting”.',
    rule: { when: 'Invoice from Hetzner Online arrives', then: 'File as Cloud hosting without asking', scope: 'write: Admin & Finanzen/sources/' }, cta: 'Turn on', tool: 'accept_suggestion(s2)' },
];
const slug = (s) => s.toLowerCase().replace(/[äöü]/g, (m) => ({ ä: 'ae', ö: 'oe', ü: 'ue' }[m])).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 4).join('-');
DATA.card = CARDS.map((c) => {
  const t = c.thread && DATA.thread.find((x) => x.id === c.thread);
  return { ...c, status: 'open', file: `Prepared/2026-12-09-${slug(c.title)}.md`, ...(t?.draft && c.kind.includes('reply') ? { draft: t.draft } : {}) };
});

import { DEFAULTS } from '../preferences.js';
import { currentWeek } from '../pages/week.js';
export const SETTINGS = { ...DEFAULTS, sources: ['gmail', 'outlook', 'slack', 'whatsapp', 'github'] };
