/* Finance & Admin · Projects / Second Brain · Automations · Connected Apps · Settings */
(() => {
'use strict';
const { ic, esc, $ } = J;
const TODAY = new Date('2026-12-09T12:00:00');

/* =================== FINANCE & ADMIN =================== */
J.fin = {
  invoices: [
    { id: 'i1', vendor: 'Steuerkanzlei Huber', src: 'outlook', amt: 380, date: '09.12.', due: 'due 20.12.', cat: 'Tax advisor', tax: true, status: 'review', thread: 't2' },
    { id: 'i2', vendor: 'Hetzner Online', src: 'gmail', amt: 12.49, date: '09.12.', due: 'direct debit', cat: 'Cloud hosting', tax: true, status: 'review', thread: 't6' },
    { id: 'i3', vendor: 'Amazon · USB-C Hub', src: 'gmail', amt: 39.99, date: '04.12.', due: 'paid', cat: 'Hardware', tax: true, status: 'filed' },
    { id: 'i4', vendor: 'Telekom Mobilfunk', src: 'gmail', amt: 44.95, date: '03.12.', due: 'direct debit', cat: 'Phone', tax: true, status: 'filed' },
    { id: 'i5', vendor: 'Deutsche Bahn · BahnCard 25', src: 'manual', amt: 59.9, date: '02.12.', due: 'paid', cat: 'Travel', tax: false, status: 'filed' },
    { id: 'i6', vendor: 'Vereinsheim · Miete Dezember', src: 'manual', amt: 120, date: '01.12.', due: 'paid', cat: 'Verein', tax: false, status: 'filed' },
  ],
  subs: [
    { n: 'Claude Pro', price: 18, cyc: 'mo', next: '2026-12-12' }, { n: 'jarvis.dev domain', price: 14, cyc: 'yr', next: '2026-12-15' },
    { n: 'iCloud+ 200 GB', price: 2.99, cyc: 'mo', next: '2026-12-21' }, { n: 'Spotify Family', price: 17.99, cyc: 'mo', next: '2026-12-28' },
    { n: 'Fitnessstudio', price: 29.9, cyc: 'mo', next: '2027-01-01' }, { n: 'Hetzner Cloud', price: 12.49, cyc: 'mo', next: '2027-01-01' },
    { n: 'Apple Developer Program', price: 99, cyc: 'yr', next: '2027-03-03' },
  ],
  income: 3250,
  months: [['Jul', 3100, 1420], ['Aug', 3100, 1610], ['Sep', 3250, 1288], ['Oct', 3250, 1502], ['Nov', 3250, 1377]],
  days: (s) => Math.round((new Date(s + 'T12:00:00') - TODAY) / 864e5),
  monthly: (s) => s.cyc === 'yr' ? s.price / 12 : s.price,
  subsSoon() { return this.subs.map((s) => ({ name: s.n, price: s.price, days: this.days(s.next) })).filter((s) => s.days <= 7); },
  expense() { return this.invoices.reduce((a, i) => a + i.amt, 0); },
};
const FN = { tab: 'inv', filter: 'all' };
J.page('finance', {
  title: 'Finance & Admin', icon: 'wallet', sub: 'Invoices, receipts, subscriptions and monthly totals · local-first, no bank login',
  badge: () => { const n = J.fin.invoices.filter((i) => i.status === 'review').length; return n ? { v: n, hot: true } : null; },
  actions: () => `<div class="seg sm">${[['inv', 'Invoices & receipts'], ['subs', 'Subscriptions'], ['month', 'Monthly']].map(([k, l]) => `<button class="${FN.tab === k ? 'on' : ''}" data-act="fn-tab" data-v="${k}">${l}</button>`).join('')}</div><button class="btn sm" data-dlg="fimport">${ic('upload', 13)}Bank CSV</button><button class="btn sm" data-dlg="fexport">${ic('download', 13)}Export</button><button class="btn sm p" data-dlg="invoice">${ic('plus', 13)}Invoice</button>`,
  askPh: 'e.g. “what did I spend on software this year?”',
  render() {
    const F = J.fin, exp = F.expense(), tax = F.invoices.filter((i) => i.tax).reduce((a, i) => a + i.amt, 0), burn = F.subs.reduce((a, s) => a + F.monthly(s), 0);
    J.setCtx({ activeView: 'finance', tab: FN.tab, selection: null, needsReview: F.invoices.filter((i) => i.status === 'review').map((i) => i.vendor) });
    const kpis = `<div class="grid g5" style="margin-bottom:14px">${[['Income · Dec', J.eur(F.income), 'salary + Verein'], ['Expenses · Dec', J.eur(exp), `${F.invoices.length} documents`], ['Net', J.eur(F.income - exp), 'so far this month'], ['Tax-deductible', J.eur(tax), 'flagged documents'], ['Subscriptions', J.eur(burn) + ' /mo', `${J.eur(burn * 12)} per year`]].map(([a, b, c]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:19px">${b}</div><span class="d">${c} <span class="det">${ic('check', 9, 2.6)}code</span></span></div>`).join('')}</div>`;
    if (FN.tab === 'subs') return kpis + `<div class="card"><div class="card-h"><h3>${ic('repeat', 15)}Recurring subscriptions</h3><button class="btn xs" data-dlg="sub">${ic('plus', 11)}Subscription</button></div><table class="tbl"><tr><th>Service</th><th class="num">Price</th><th>Cycle</th><th class="num">Per month</th><th>Next renewal</th><th></th></tr>${F.subs.map((s, i) => { const d = F.days(s.next); return `<tr><td><b>${esc(s.n)}</b></td><td class="num mono">${J.eur(s.price)}</td><td class="sub">${s.cyc === 'yr' ? 'yearly' : 'monthly'}</td><td class="num mono">${J.eur(F.monthly(s))}</td><td>${s.next.split('-').reverse().join('.')} ${d <= 7 ? `<span class="pill r">in ${d} days</span>` : `<span class="tiny muted">in ${d} days</span>`}</td><td class="num"><button class="btn xs" data-act="sub-rem" data-i="${i}">${ic('bell', 11)}Remind</button></td></tr>`; }).join('')}<tr><td colspan="3"><b>Total burn</b></td><td class="num mono"><b>${J.eur(burn)}</b></td><td colspan="2" class="sub">${J.eur(burn * 12)} per year</td></tr></table><div class="tiny muted" style="margin-top:10px">${ic('bell', 11)} Renewals within 7 days trigger a notification and a Calendar reminder (Automation “Renewal reminder”).</div></div>`;
    if (FN.tab === 'month') {
      const ms = [...F.months, ['Dec', F.income, exp]], mx = Math.max(...ms.flatMap((m) => [m[1], m[2]])), w = 620, h = 180, bw = w / ms.length;
      const cats = {}; F.invoices.forEach((i) => { cats[i.cat] = (cats[i.cat] || 0) + i.amt; });
      return kpis + `<div class="grid g3"><div class="card span2"><div class="card-h"><h3>${ic('activity', 15)}Income vs expenses · 6 months</h3><div class="legend"><span><i style="background:var(--green)"></i>Income</span><span><i style="background:var(--accent)"></i>Expenses</span></div></div>
        <svg viewBox="0 0 ${w} ${h + 20}" style="width:100%;height:auto">${ms.map(([m, inc, ex], i) => `<rect x="${i * bw + 14}" y="${h - inc / mx * h}" width="${bw / 2 - 16}" height="${inc / mx * h}" rx="4" fill="var(--green)" opacity=".8"/><rect x="${i * bw + bw / 2 + 2}" y="${h - ex / mx * h}" width="${bw / 2 - 16}" height="${ex / mx * h}" rx="4" fill="var(--accent)" opacity=".85"/><text x="${i * bw + bw / 2}" y="${h + 15}" text-anchor="middle" font-size="11" fill="var(--muted)">${m}</text>`).join('')}</svg></div>
        <div class="card"><div class="card-h"><h3>${ic('grid', 15)}December by category</h3></div>${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div style="margin-bottom:9px"><div class="row small"><span class="sp">${esc(c)}</span><b class="mono">${J.eur(v)}</b></div><div class="bar" style="margin-top:4px"><i style="width:${v / exp * 100}%"></i></div></div>`).join('')}</div></div>`;
    }
    const rows = F.invoices.filter((i) => FN.filter === 'all' || i.status === FN.filter);
    return kpis + `<div class="card"><div class="card-h"><h3>${ic('receipt', 15)}Invoices & receipts</h3><div class="seg sm">${[['all', 'All'], ['review', 'Needs review'], ['filed', 'Filed']].map(([k, l]) => `<button class="${FN.filter === k ? 'on' : ''}" data-act="fn-filter" data-v="${k}">${l}</button>`).join('')}</div></div>
      <table class="tbl"><tr><th>Vendor</th><th>From</th><th class="num">Amount</th><th>Date</th><th>Due</th><th>Category</th><th>Tax</th><th>Status</th><th></th></tr>${rows.map((i) => `<tr data-row="${i.id}"><td><b>${esc(i.vendor)}</b></td><td>${i.src === 'manual' ? '<span class="pill">manual</span>' : `<span class="row" style="gap:5px">${J.tile(i.src, 16)}<span class="tiny muted">auto</span></span>`}</td><td class="num mono">${J.eur(i.amt)}</td><td class="sub">${i.date}</td><td class="sub">${i.due}</td><td>${esc(i.cat)}</td><td>${i.tax ? `<span class="grn">${ic('check', 13, 2.4)}</span>` : '<span class="muted">–</span>'}</td><td>${i.status === 'review' ? '<span class="pill y">Needs review</span>' : '<span class="pill g">Filed</span>'}</td><td class="num">${i.status === 'review' ? `<button class="btn xs a" data-act="fn-file" data-i="${i.id}">Approve & File</button>` : `<button class="btn xs ghost" data-act="fn-view" data-i="${i.id}">View</button>`}</td></tr>`).join('')}</table>
      <div class="tiny muted" style="margin-top:10px">${ic('inbox', 11)} Auto-captured by keyword rules (Rechnung, Invoice, Beleg) from Gmail and Outlook. Filing saves the PDF to <span class="mono">Admin & Finanzen/_raw/2026-12/</span>.</div></div>`;
  },
  context: () => { const s = J.fin.subsSoon(); return `<div class="card"><div class="lbl" style="margin-bottom:8px">Coming up</div><div class="col small" style="gap:7px">${s.map((x) => `<div class="row"><span class="dot r"></span><span class="sp">${esc(x.name)}</span><span class="mono">${x.days} d</span></div>`).join('')}<div class="row"><span class="dot y"></span><span class="sp">Kanzlei Huber due</span><span class="mono">20.12.</span></div><div class="row"><span class="dot a"></span><span class="sp">Call Kanzlei · Fri 17:00</span></div></div></div>`; },
  ask: () => ({ html: `Software & services this year: <b>${J.eur(18 * 12 + 14 + 99 + 12.49 * 12)}</b> (Claude Pro, domain, Apple Developer, Hetzner). All of it is tax-deductible except nothing; I flagged 4 of 4.`, steps: ['Summed subscriptions in code', 'Checked tax flags'] }),
  prd: {
    goal: 'Handle admin without a bank login: invoices and receipts arrive through the inbox or by hand, get reviewed and filed into the Second Brain, subscriptions are tracked with renewal alerts, and monthly totals are exact.',
    functions: ['Auto-capture from Gmail/Outlook via keyword rules + PDF detection', '+ Invoice/receipt dialog with photo/PDF attach', 'Approve & File → PDF saved to Admin & Finanzen/_raw/YYYY-MM/, metadata to the local DB', 'Subscriptions: monthly equivalent, yearly burn, renewal countdown, 7-day alert + Calendar reminder', 'Monthly income vs expenses, category breakdown, tax-deductible flag', 'Bank CSV import (no live bank API in v1), accounting export (DATEV-style CSV, PDF summary, ZIP of receipts)'],
    data: ['Local DB: invoices, subscriptions, months; documents as files in the project folder (_raw is read-only for agents)'],
    notify: ['Approve & File: label flies to Projects, row turns “Filed”', 'Renewal in ≤7 days → banner', 'Overdue invoice → Daily Brief'],
    context: ['tab, invoices that need review'],
    decisions: ['Q7 → A: invoices + subscriptions + monthly totals + tax export, local-first'],
  },
});
J.act['fn-tab'] = (el) => { FN.tab = el.dataset.v; J.refresh(); };
J.act['fn-filter'] = (el) => { FN.filter = el.dataset.v; J.refresh(); };
J.act['fn-file'] = (el) => {
  const i = J.fin.invoices.find((x) => x.id === el.dataset.i);
  J.fly(el, '.si[data-nav="projects"]', `${i.vendor} → Admin & Finanzen`);
  setTimeout(() => { i.status = 'filed'; J.projects?.addRaw(`${i.vendor.replace(/\W+/g, '-').toLowerCase()}.pdf`); J.refresh(); const r = $(`tr[data-row="${i.id}"]`); if (r) r.classList.add('flash'); J.toast({ kind: 'ok', title: 'Filed', body: `${i.vendor} · ${J.eur(i.amt)} → Admin & Finanzen/_raw/2026-12/` }); }, 650);
};
J.act['fn-view'] = (el) => { const i = J.fin.invoices.find((x) => x.id === el.dataset.i); J.toast({ kind: 'ok', title: i.vendor, body: 'Opens the PDF from Admin & Finanzen/_raw/2026-12/ in Quick Look.' }); };
J.act['sub-rem'] = (el) => { const s = J.fin.subs[+el.dataset.i]; J.toast({ kind: 'renewal', title: 'Reminder added', body: `${s.n} · Calendar reminder 3 days before renewal.` }); };
J.dlg('invoice', { page: 'finance', title: 'Add invoice or receipt', sub: 'Attach a PDF or photo. Totals and tax flags are stored in code, not guessed.', tool: 'add_invoice(vendor, amount, date, due?, category, tax_deductible, file)', ok_label: 'Add',
  fields: [{ k: 'vendor', label: 'Vendor', ph: 'e.g. Apple' }, { type: 'row', items: [{ k: 'amt', label: 'Amount €', type: 'number', step: '0.01' }, { k: 'date', label: 'Date', type: 'date', val: '2026-12-09' }, { k: 'due', label: 'Due', type: 'date' }] }, { k: 'cat', label: 'Category', type: 'select', opts: ['Software', 'Hardware', 'Cloud hosting', 'Tax advisor', 'Travel', 'Phone', 'Verein', 'Other'] }, { k: 'tax', label: 'Tax-deductible', type: 'toggle', val: true }, { k: 'file', type: 'file', ph: 'Drop a PDF or photo of the receipt' }],
  ok(v) { if (!v.vendor || !v.amt) return false; J.fin.invoices.unshift({ id: 'i' + J.uid(), vendor: v.vendor, src: 'manual', amt: +v.amt, date: v.date.split('-').reverse().slice(0, 2).join('.') + '.', due: v.due ? 'due ' + v.due.split('-').reverse().slice(0, 2).join('.') + '.' : 'paid', cat: v.cat, tax: v.tax, status: 'review' }); FN.tab = 'inv'; J.S.page === 'finance' ? J.refresh() : J.go('finance'); J.toast({ kind: 'ok', title: 'Invoice added', body: `${v.vendor} · ${J.eur(+v.amt)} · needs review` }); } });
J.dlg('sub', { page: 'finance', title: 'Add subscription', tool: 'add_subscription(name, price, cycle, next_renewal)', fields: [{ k: 'n', label: 'Service' }, { type: 'row', items: [{ k: 'p', label: 'Price €', type: 'number', step: '0.01' }, { k: 'c', label: 'Cycle', type: 'seg', opts: [['mo', 'Monthly'], ['yr', 'Yearly']], val: 'mo' }, { k: 'd', label: 'Next renewal', type: 'date', val: '2027-01-09' }] }], live: (v) => v.p ? `Per month <b>${J.eur(v.c === 'yr' ? v.p / 12 : +v.p)}</b> · per year <b>${J.eur(v.c === 'yr' ? +v.p : v.p * 12)}</b>` : '', ok(v) { if (!v.n) return false; J.fin.subs.push({ n: v.n, price: +v.p, cyc: v.c, next: v.d }); FN.tab = 'subs'; J.refresh(); } });
J.dlg('fimport', { page: 'finance', title: 'Import bank CSV', sub: 'Matches transactions to invoices by amount and date. Nothing is sent anywhere.', tool: 'import_bank_csv(file, mapping)', fields: [{ k: 'bank', label: 'Bank format', type: 'select', opts: ['Sparkasse CSV-CAMT', 'DKB', 'N26', 'ING', 'Generic CSV'] }, { k: 'f', type: 'file', ph: 'Drop umsaetze.csv' }], live: () => 'Preview: 84 transactions · 6 matched to invoices · 3 new subscriptions detected', ok_label: 'Import', ok() { J.toast({ kind: 'ok', title: 'Bank CSV imported', body: '84 transactions · 6 matched · 3 subscriptions detected' }); } });
J.dlg('fexport', { page: 'finance', title: 'Export for accounting', tool: 'export_accounting(period, format)', fields: [{ k: 'p', label: 'Period', type: 'select', opts: ['December 2026', 'Q4 2026', 'Year 2026'] }, { k: 'f', label: 'Format', type: 'seg', opts: ['DATEV CSV', 'PDF summary', 'ZIP of receipts'], val: 'DATEV CSV' }], ok_label: 'Export', ok(v) { J.toast({ kind: 'ok', title: 'Export ready', body: `${v.p} · ${v.f} saved to Admin & Finanzen/_research/exports/` }); } });

/* =================== PROJECTS / SECOND BRAIN =================== */
const COLORS = [['#0F766E', '#14B8A6'], ['#4338CA', '#818CF8'], ['#9D174D', '#F472B6'], ['#B45309', '#FBBF24'], ['#15803D', '#4ADE80'], ['#1D4ED8', '#60A5FA'], ['#7C2D12', '#FB923C'], ['#6D28D9', '#C4B5FD']];
const PL = [
  { id: 'verein', name: 'Verein', mono: 'VE', kw: ['Verein', 'Mitglied', 'Beitrag', 'Vorstand'], agent: 'Verein-Assistent' },
  { id: 'crm', name: 'Finanzexperten-CRM', mono: 'FC', kw: ['CRM', 'Lead', 'Angebot'], agent: null },
  { id: 'learn', name: 'Learning-BY-Doing', mono: 'LB', kw: ['Kurs', 'Lernen'], agent: null },
  { id: 'studium', name: 'Studium', mono: 'ST', kw: ['Uni', 'Klausur', 'Vorlesung'], agent: null },
  { id: 'iot', name: 'IoT', mono: 'IO', kw: ['Sensor', 'MQTT'], agent: null },
  { id: 'bmv', name: 'BMV-Weichs', mono: 'BW', kw: ['BMV', 'Weichs'], agent: null },
  { id: 'fin', name: 'Admin & Finanzen', mono: 'AF', kw: ['Rechnung', 'Invoice', 'Beleg', 'Steuer'], agent: null },
  { id: 'steve', name: 'Steve', mono: 'SV', kw: ['Tandem', 'Workspace', 'sync'], agent: 'Tandem' },
];
const md = (d, t, x = {}) => ({ d, k: 'md', t, ...x });
const FILES = {
  verein: [
    { d: '_context/', k: 'dir', c: [md('satzung.md', '# Satzung (Kurzfassung)\n\n- §4 Mitgliedsbeitrag: 36 € pro Jahr, fällig am 31.03.\n- Vorstandssitzung: erster Mittwoch im Monat, 19:00.\n- Austritt: schriftlich, 4 Wochen zum Jahresende.'), md('mitglieder-faq.md', '# Mitglieder FAQ\n\n## Beitrag vergessen?\nZahlung per SEPA möglich, Mahnung erst nach 30 Tagen.\n\n## Neue Mitglieder\nFormular im Ordner `vorlagen/`.')] },
    { d: '_research/', k: 'dir', c: [md('vereinsfest-2027.md', '# Vereinsfest 2027\n\n- Termin: 12.06.2027\n- Budget: 1.800 €\n- Offen: Zelt, Musik, Genehmigung')] },
    { d: '_raw/', k: 'dir', lock: true, c: [{ d: 'protokoll-2026-11.pdf', k: 'pdf', lock: true, t: 'Protokoll Vorstandssitzung 03.11.2026.\nBeschluss: Beitrag bleibt 36 €.' }] },
    { d: 'skills/', k: 'dir', c: [{ d: 'antwort-mitglied/', k: 'dir', c: [{ d: 'SKILL.md', k: 'skill', t: '# antwort-mitglied\n\nBeantwortet Mitgliederanfragen aus `_context/`.\n\n## Schritte\n- Frage einordnen (Beitrag, Austritt, Termin).\n- Passende Stelle in `satzung.md` zitieren.\n- Entwurf erstellen, Freigabe abwarten.' }] }] },
    { d: 'code/', k: 'dir', c: [{ d: 'beitraege.py', k: 'code', t: 'from datetime import date\n\ndef beitrag_faellig(eintritt, stichtag=date(2027, 3, 31)):\n    """True, wenn der Beitrag fällig ist."""\n    return date.today() >= stichtag and eintritt < stichtag\n\nprint(beitrag_faellig(date(2025, 1, 10)))' }] },
    md('AGENTS.md', '# Verein · Agent Rules\n\n- Read `_context/` before drafting any reply.\n- Tone: freundlich, per Du, kurz.\n- Never send without approval.\n\n## Triage keywords\n`Verein` `Mitglied` `Beitrag` `Vorstand`'),
  ],
  steve: [
    { d: '_context/', k: 'dir', c: [md('q4-roadmap.md', '# Q4 Roadmap\n\n- Persistent desktop window next to the floating orb.\n- Unified inbox with code-first triage.\n- iPhone + CarPlay over Tailscale.'), md('architecture.md', '# Architecture\n\n- Tauri v2 shell (Rust) + Node sidecar + Swift helpers.\n- Workspace pushes `workspace_context` to the sidecar.')] },
    { d: '_raw/', k: 'dir', lock: true, c: [] },
    { d: 'skills/', k: 'dir', c: [{ d: 'release-notes/', k: 'dir', c: [{ d: 'SKILL.md', k: 'skill', t: '# release-notes\n\nSummarize merged PRs into user-facing notes.' }] }] },
    { d: 'code/', k: 'dir', c: [{ d: 'jarvis → ~/orca/projects/Steve/jarvis', k: 'code', t: '// Linked repository\n// Open in Terminal or spawn a project agent in its sandbox.' }] },
    md('AGENTS.md', '# Steve · Agent Rules\n\n- Keep the floating orb untouched.\n- Run sidecar tests with the bundled Node.'),
  ],
  fin: [
    { d: '_context/', k: 'dir', c: [md('steuer-2026.md', '# Steuer 2026\n\n- Steuerkanzlei Huber, Abgabe bis 31.07.2027.\n- Arbeitsmittel: Laptop, USB-C Hub, Software.')] },
    { d: '_raw/', k: 'dir', lock: true, c: [{ d: '2026-12/', k: 'dir', lock: true, c: [{ d: 'amazon-usb-c-hub.pdf', k: 'pdf', lock: true, t: 'Receipt · Amazon · 39,99 €' }, { d: 'telekom-mobilfunk.pdf', k: 'pdf', lock: true, t: 'Invoice · Telekom · 44,95 €' }] }] },
    { d: '_research/', k: 'dir', c: [{ d: 'exports/', k: 'dir', c: [] }] },
    md('AGENTS.md', '# Admin & Finanzen · Agent Rules\n\n- Never pay anything.\n- File documents to `_raw/YYYY-MM/`, never edit them.'),
  ],
  studium: [
    { d: '_context/', k: 'dir', c: [md('klausuren.md', '# Klausuren WS 26/27\n\n- IoT: 19.02.2027, 10:00, Hörsaal B2 (verschoben)\n- Datenbanken: 24.02.2027')] },
    { d: '_raw/', k: 'dir', lock: true, c: [] }, { d: 'skills/', k: 'dir', c: [] }, { d: 'code/', k: 'dir', c: [] },
    md('AGENTS.md', '# Studium · Agent Rules\n\n- Mails from the university route here.'),
  ],
};
const generic = (n) => [{ d: '_context/', k: 'dir', c: [md('overview.md', `# ${n}\n\nProject overview. Add context so Tandem can ground replies.`)] }, { d: '_raw/', k: 'dir', lock: true, c: [] }, { d: 'skills/', k: 'dir', c: [] }, { d: 'code/', k: 'dir', c: [] }, md('AGENTS.md', `# ${n} · Agent Rules\n\n- Read \`_context/\` first.\n- Cite \`_raw/\`, never edit it.`)];
J.recent = [
  { p: 'verein', file: '_context/satzung.md', line: 2, label: 'Verein/_context/satzung.md', why: 'cited in a draft', t: '09:14' },
  { p: 'fin', file: '_context/steuer-2026.md', line: 3, label: 'Admin & Finanzen/_context/steuer-2026.md', why: 'updated by Invoice capture', t: '07:02' },
  { p: 'steve', file: 'AGENTS.md', line: 3, label: 'Steve/AGENTS.md', why: 'edited by you', t: 'Yesterday' },
];
const PS = { proj: 'verein', file: 'AGENTS.md', view: 'file', open: { '_context/': true, 'skills/': true, 'skills/antwort-mitglied/': true, 'code/': true, '_raw/': false }, edit: -1 };
const proj = () => PL.find((p) => p.id === PS.proj);
const tree = () => FILES[PS.proj] || (FILES[PS.proj] = generic(proj().name));
const find = (items, path, pre = '') => { for (const it of items) { const full = pre + it.d; if (it.k === 'dir') { const r = find(it.c, path, full); if (r) return r; } else if (full === path) return it; } return null; };
const firstFile = (items, pre = '') => { const f = items.find((x) => x.k !== 'dir'); if (f) return pre + f.d; for (const it of items) if (it.k === 'dir') { const r = firstFile(it.c, pre + it.d); if (r) return r; } return ''; };
J.projects = {
  list: PL, S: PS,
  mono: (p, i, s = 22) => { const c = COLORS[i % COLORS.length]; return `<span style="width:${s}px;height:${s}px;border-radius:${Math.round(s * .28)}px;display:inline-flex;align-items:center;justify-content:center;font-size:${Math.round(s * .42)}px;font-weight:700;background:${c[0]}40;color:${c[1]};flex-shrink:0">${p.mono}</span>`; },
  addRaw(name) { const raw = FILES.fin[1].c[0]; if (!raw.c.find((x) => x.d === name)) raw.c.push({ d: name, k: 'pdf', lock: true, t: 'Filed by Tandem after your approval.' }); },
};
const EXT = { md: 'MD', skill: 'SKILL', code: 'CODE', pdf: 'PDF' };
const LOCK = `<span style="color:var(--amber)">${ic('lock', 11)}</span>`;
function treeHtml(items, pre) {
  const dirs = items.filter((x) => x.k === 'dir'), files = items.filter((x) => x.k !== 'dir');
  const dh = dirs.map((it) => { const full = pre + it.d, open = !!PS.open[full]; return `<button class="tn dir" data-act="p-dir" data-dir="${full}"><span class="chev ${open ? 'open' : ''}">${ic('chev', 10, 2.4)}</span><span class="fi">${ic('folder', 14)}</span><span class="nm">${esc(it.d.replace(/\/$/, ''))}</span>${it.lock ? LOCK : `<span class="cnt">${it.c.length}</span>`}</button>${open && it.c.length ? `<div class="kids">${treeHtml(it.c, full)}</div>` : ''}`; }).join('');
  const fh = files.map((it) => { const full = pre + it.d; return `<button class="tn ${full === PS.file && PS.view === 'file' ? 'on' : ''}" data-act="p-file" data-file="${full}"><span style="width:10px"></span><span class="ext">${EXT[it.k]}</span><span class="nm">${esc(it.d)}</span>${it.lock ? LOCK : ''}</button>`; }).join('');
  return dh + (dirs.length && files.length ? '<div class="tsep"></div>' : '') + fh;
}
const blockHtml = (l) => { const e = esc(l).replace(/`([^`]+)`/g, '<code>$1</code>'); if (l.startsWith('# ')) return `<h1>${e.slice(2)}</h1>`; if (l.startsWith('## ')) return `<h2>${e.slice(3)}</h2>`; if (l.startsWith('- ')) return `<div class="li"><span>${e.slice(2)}</span></div>`; if (l.trim() === '') return '<div style="height:10px"></div>'; return `<div>${e}</div>`; };
function docPane(f) {
  if (!f) return '<div class="empty">Select a file.</div>';
  if (f.k === 'code') return `<div class="codev">${f.t.split('\n').map((l, i) => `<div><span class="n">${i + 1}</span><span>${esc(l).replace(/\b(def|return|from|import|print)\b/g, '<span class="k">$1</span>')}</span></div>`).join('')}</div>`;
  if (f.lock) return `<div class="doc"><div class="card" style="margin-bottom:16px"><div class="row amb">${ic('lock', 14)}<b style="font-size:12.5px">Immutable evidence</b></div><div class="small sub" style="margin-top:4px">Tandem and every agent can read and cite this file, never change it.</div></div><pre class="mono" style="font-size:12.5px;line-height:1.75;color:var(--sub);white-space:pre-wrap">${esc(f.t)}</pre></div>`;
  const lines = f.t.split('\n');
  return `<div class="doc">${lines.map((l, i) => i === PS.edit ? `<textarea class="bed" data-i="${i}" rows="1">${esc(l)}</textarea>` : `<div class="blk ${PS.hl && PS.hl.file === PS.file && PS.hl.line === i ? 'hl' : ''}" data-act="p-edit" data-i="${i}">${PS.hl && PS.hl.file === PS.file && PS.hl.line === i ? `<span class="hl-tag">Last change · ${esc(PS.hl.tag || 'edited')}</span>` : ''}${blockHtml(l)}</div>`).join('')}<div class="tiny muted" style="margin-top:22px">Click a line to edit it. Enter adds a line, Esc closes. Saved to disk as Markdown.</div></div>`;
}
function graphSvg() {
  const p = proj(); const n = [[400, 220, 'var(--text)', p.name, 16, null], [230, 110, 'var(--accent)', 'satzung.md', 10, '_context/satzung.md'], [570, 100, 'var(--accent)', 'mitglieder-faq.md', 10, '_context/mitglieder-faq.md'], [200, 330, 'var(--green)', 'antwort-mitglied', 9, 'skills/antwort-mitglied/SKILL.md'], [600, 330, 'var(--amber)', 'beitraege.py', 9, 'code/beitraege.py'], [400, 60, 'var(--accent)', 'vereinsfest-2027', 9, '_research/vereinsfest-2027.md'], [400, 395, '#888', 'protokoll (raw)', 9, '_raw/protokoll-2026-11.pdf'], [100, 215, 'var(--green)', 'AGENTS.md', 9, 'AGENTS.md'], [700, 215, '#EC4899', 'Inbox: Beitrag 2027', 9, null], [640, 40, '#10B981', 'Calendar: Vorstand', 9, null]];
  const e = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [1, 2], [1, 6], [3, 1], [8, 2], [8, 1], [9, 5], [9, 0]];
  return `<div class="graph"><svg viewBox="0 0 800 440">${e.map(([a, b]) => `<line x1="${n[a][0]}" y1="${n[a][1]}" x2="${n[b][0]}" y2="${n[b][1]}" stroke="var(--line2)"/>`).join('')}${n.map((x) => `<g ${x[5] ? `data-act="p-file" data-file="${x[5]}" style="cursor:pointer"` : ''}><circle cx="${x[0]}" cy="${x[1]}" r="${x[4]}" fill="${x[2]}" opacity=".9"/><text x="${x[0]}" y="${x[1] + x[4] + 14}" text-anchor="middle" fill="var(--sub)" font-size="11" font-family="Martian Mono, monospace">${esc(x[3])}</text></g>`).join('')}</svg><div style="position:absolute;left:18px;top:14px" class="pill">Notes · skills · code · inbox · calendar links. Click a node to open it.</div></div>`;
}
J.page('projects', {
  title: 'Projects / Second Brain', icon: 'folder', flush: true, sub: () => `~/Desktop/Benedikt OS/Projekte/${proj().name} · real folders on disk · Obsidian + Git compatible`,
  badge: () => ({ v: PL.length }),
  onGo: (o) => { if (o.p && PL.find((x) => x.id === o.p)) { PS.proj = o.p; PS.file = firstFile(tree()); PS.edit = -1; PS.view = 'file'; } PS.hl = null; if (o.file) { if (o.line != null) PS.hl = { file: o.file, line: +o.line, scrolled: false, tag: (J.recent.find((r) => r.p === PS.proj && r.file === o.file) || {}).why }; PS.file = o.file; PS.view = 'file'; const parts = o.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); } },
  after: (st) => { const h = st.querySelector('.blk.hl'); if (h && PS.hl && !PS.hl.scrolled) { PS.hl.scrolled = true; h.scrollIntoView({ block: 'center', behavior: 'smooth' }); } },
  actions: () => `<div class="seg sm"><button class="${PS.view === 'file' ? 'on' : ''}" data-act="p-view" data-v="file">${ic('doc', 12)}Note</button><button class="${PS.view === 'graph' ? 'on' : ''}" data-act="p-view" data-v="graph">${ic('share', 12)}Graph</button></div><button class="btn sm" data-dlg="agent">${ic('bot', 13)}Spawn agent</button><button class="btn sm p" data-dlg="note">${ic('plus', 13)}New</button>`,
  askPh: 'Ask about this folder… e.g. “what’s still open for the Vereinsfest?”',
  render() {
    const f = find(tree(), PS.file), parts = PS.file.split('/').filter(Boolean), i = PL.indexOf(proj());
    J.setCtx({ activeView: 'projects', selection: { type: 'file', project: proj().name, path: PS.file, label: PS.file } });
    return `<div class="ptree"><div class="ptree-h"><span class="row" style="gap:9px">${J.projects.mono(proj(), i, 22)}<b style="font-size:13.5px">${esc(proj().name)}</b></span><span class="row" style="gap:2px"><button class="ib sm" data-dlg="folder" title="New folder">${ic('folder', 14)}</button><button class="ib sm" data-dlg="note" title="New note, skill or code file">${ic('plus', 14)}</button></span></div><div class="ptree-b" data-keep="pt">${treeHtml(tree(), '')}</div></div>
      <div class="pdoc"><div class="pdoc-h"><div class="crumb"><span>${esc(proj().name)}</span>${parts.map((x, k) => `<span class="muted">/</span>${k === parts.length - 1 ? `<b>${esc(x)}</b>` : `<span>${esc(x)}</span>`}`).join('')}</div><span class="pill ${f?.lock ? 'y' : 'g'}">${f?.lock ? `${ic('lock', 10)}Read-only` : `<span class="dot g"></span>Synced to disk`}</span></div>
      <div class="pane" data-keep="pp">${PS.view === 'graph' ? graphSvg() : docPane(f)}</div></div>`;
  },
  after(st) {
    const ta = st.querySelector('.bed'); if (!ta) return;
    const f = find(tree(), PS.file); const lines = f.t.split('\n');
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }; fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.addEventListener('input', fit);
    const commit = () => { lines.splice(+ta.dataset.i, 1, ...ta.value.split('\n')); f.t = lines.join('\n'); };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const i = +ta.dataset.i; commit(); const L = f.t.split('\n'); L.splice(i + 1, 0, ''); f.t = L.join('\n'); PS.edit = i + 1; J.renderStage(true); } else if (e.key === 'Escape') { e.stopPropagation(); commit(); PS.edit = -1; J.renderStage(true); } });
    ta.addEventListener('blur', () => { if (PS.edit === +ta.dataset.i) { commit(); PS.edit = -1; setTimeout(() => J.renderStage(true), 0); } });
  },
  context: () => { const p = proj(); return `<div class="card"><div class="card-h" style="margin-bottom:6px"><span class="lbl">Triage keywords</span><button class="btn xs" data-dlg="kw">${ic('plus', 10)}Add</button></div><div class="chips">${p.kw.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div><div class="tiny muted" style="margin-top:7px;line-height:1.5">Scanned by code before any AI. A match routes the message here and drafts use this folder only.</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Project agent</div>${p.agent ? `<div class="row">${J.avatar(J.agents.find((a) => a.name === p.agent) || J.agents[0], 22)}<b style="font-size:12.5px" class="sp">${esc(p.agent)}</b><span class="pill g">sandboxed</span></div><div class="tiny muted" style="margin-top:6px;line-height:1.5">Reads this folder, writes only to <span class="mono">_research/</span>. Network: default deny.</div>` : `<button class="btn sm a" data-dlg="agent" style="width:100%">${ic('bot', 13)}Spawn project agent</button>`}</div>
    ${p.id === 'verein' ? `<div class="card"><div class="lbl" style="margin-bottom:6px">Recent inbox matches</div><button class="row" style="width:100%" data-go="inbox" data-thread="t1"><span class="sp small">Beitrag 2027 · Markus</span><span class="score hi">82</span></button><div class="tiny muted" style="margin-top:3px">Draft ready · waiting for your approval</div></div>` : ''}
    <div class="card"><div class="lbl" style="margin-bottom:6px">Folder rules</div><div class="col tiny sub" style="gap:4px"><span><b>_context/</b> summarized knowledge, agents read first</span><span><b>_research/</b> agent output lands here</span><span><b>_raw/</b> evidence, read-only for everyone</span><span><b>skills/</b> SKILL.md how-tos, loaded on demand</span><span><b>code/</b> scripts or a linked repo</span></div></div>`; },
  ask: () => ({ html: 'Open for the Vereinsfest 2027: <b>Zelt, Musik, Genehmigung</b>. Budget 1.800 €. Want me to put it on tonight’s Vorstand agenda?', steps: ['Read _research/vereinsfest-2027.md', 'Checked Calendar · Wed 19:00'] }),
  prd: {
    goal: 'Your Orca-style project folders as the agent’s long-term knowledge. Each project is a real folder on disk with the same structure, so Obsidian, Git and every sandboxed agent see the same files.',
    functions: ['Projects listed in the sidebar with color monograms (Orca style)', 'Nested tree: folders first, a separator, then root files (AGENTS.md)', 'Slots: _context/ (knowledge), _research/ (agent output), _raw/ (read-only evidence), skills/ (SKILL.md), code/ (scripts or a linked repo)', 'One editable view: click a line of the rendered Markdown to edit in place', 'Code viewer; Graph view of notes, skills, code, inbox and calendar links', 'Per-project triage keywords + project agent in its own sandbox', 'Dialogs: New project, New folder, New note/skill/code, Spawn agent, Add keyword'],
    data: ['Plain files under ~/Desktop/Benedikt OS/Projekte/<name>/', 'AGENTS.md holds rules + keywords; the app indexes folders for BM25 matching'],
    notify: ['Filed items flash in the tree', '“Synced to disk” state per file'],
    context: ['selection: project, file path → “summarize this file” works'],
    decisions: ['Q8 → A: real folders + built-in Markdown/skill editor + code viewer', 'Feedback: single editable view (no source/preview split), no “Open in VS Code”, theme moved to Settings, separator between folders and files'],
  },
});
J.act['proj'] = (el) => { PS.proj = el.dataset.p; PS.file = firstFile(tree()); PS.view = 'file'; PS.edit = -1; J.refresh(); };
J.act['p-dir'] = (el) => { PS.open[el.dataset.dir] = !PS.open[el.dataset.dir]; J.renderStage(true); };
J.act['p-file'] = (el) => { PS.file = el.dataset.file; PS.view = 'file'; PS.edit = -1; const parts = PS.file.split('/'); let acc = ''; parts.slice(0, -1).forEach((x) => { acc += x + '/'; PS.open[acc] = true; }); J.refresh(); };
J.act['p-view'] = (el) => { PS.view = el.dataset.v; J.refresh(); };
J.act['p-edit'] = (el) => { PS.edit = +el.dataset.i; J.renderStage(true); };
J.dlg('project', { page: 'projects', title: 'New project', sub: 'Creates a real folder with _context, _research, _raw, skills, code and AGENTS.md.', tool: 'create_project(name, path, keywords[])', ok_label: 'Create', fields: [{ k: 'n', label: 'Name', ph: 'e.g. Hausbau' }, { k: 'path', label: 'Folder on disk', val: '~/Desktop/Benedikt OS/Projekte/' }, { k: 'kw', label: 'Triage keywords', ph: 'comma separated' }], ok(v) { if (!v.n) return false; const id = 'p' + J.uid(); PL.push({ id, name: v.n, mono: v.n.slice(0, 2).toUpperCase(), kw: v.kw ? v.kw.split(',').map((x) => x.trim()) : [v.n], agent: null }); J.go('projects', { p: id }); J.toast({ kind: 'ok', title: 'Project created', body: `${v.n} · folder structure ready` }); } });
J.dlg('folder', { page: 'projects', title: 'New folder', tool: 'create_folder(project, path, kind)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. vorlagen' }, { k: 'in', label: 'Inside', type: 'select', opts: ['(root)', '_context/', '_research/', 'skills/', 'code/'] }, { k: 'kind', label: 'Holds', type: 'seg', opts: ['Markdown', 'Skills', 'Code'], val: 'Markdown' }], ok(v) { if (!v.n) return false; const t = tree(); const target = v.in === '(root)' ? t : (t.find((x) => x.d === v.in)?.c || t); target.push({ d: v.n.replace(/\/?$/, '/'), k: 'dir', c: [] }); J.refresh(); J.toast({ kind: 'ok', title: 'Folder created', body: `${proj().name}/${v.in === '(root)' ? '' : v.in}${v.n}/` }); } });
J.dlg('note', { page: 'projects', title: 'New note, skill or code file', tool: 'create_file(project, path, type, content?)', fields: [{ k: 'type', label: 'Type', type: 'seg', opts: [['md', 'Markdown note'], ['skill', 'Skill'], ['code', 'Code']], val: 'md' }, { k: 'n', label: 'File name', ph: 'e.g. antwort-austritt.md' }, { k: 'in', label: 'Folder', type: 'select', opts: ['_context/', '_research/', 'skills/', 'code/', '(root)'] }], ok(v) {
  const name = v.n || (v.type === 'skill' ? 'neuer-skill' : v.type === 'code' ? 'script.py' : 'notiz.md'); const t = tree(); let dir = v.in === '(root)' ? t : t.find((x) => x.d === v.in)?.c || t; let path = v.in === '(root)' ? '' : v.in;
  if (v.type === 'skill') { const folder = { d: name.replace(/\.md$/, '') + '/', k: 'dir', c: [{ d: 'SKILL.md', k: 'skill', t: `# ${name.replace(/\.md$/, '')}\n\nWhat this skill does.\n\n## Steps\n- ` }] }; dir = (t.find((x) => x.d === 'skills/') || { c: t }).c; dir.push(folder); path = 'skills/' + folder.d; PS.open['skills/'] = true; PS.open[path] = true; PS.file = path + 'SKILL.md'; }
  else { dir.push({ d: name, k: v.type, t: v.type === 'code' ? '# new file\n' : `# ${name.replace(/\.md$/, '')}\n\n` }); PS.open[path] = true; PS.file = path + name; }
  PS.view = 'file'; J.refresh(); J.toast({ kind: 'ok', title: 'File created', body: `${proj().name}/${PS.file}` }); } });
J.dlg('kw', { page: 'projects', title: 'Add triage keyword', tool: 'add_keyword(project, keyword, weight)', fields: [{ k: 'k', label: 'Keyword', ph: 'e.g. Mahnung' }, { k: 'w', label: 'Weight', type: 'seg', opts: [['40', '+40 priority'], ['20', '+20 relevant'], ['-40', '−40 noise']], val: '20' }], ok(v) { if (!v.k) return false; proj().kw.push(v.k); J.inbox.rules.push({ kw: v.k, where: 'subject or body', w: +v.w, route: proj().name }); J.refresh(); J.toast({ kind: 'ok', title: 'Keyword added', body: `“${v.k}” ${+v.w > 0 ? '+' : ''}${v.w} → ${proj().name}` }); } });

/* =================== AUTOMATIONS =================== */
J.auto = {
  list: [
    { id: 'a6', n: 'Daily brief', tk: 'schedule', tl: 'Every day 07:00', act: 'Write the brief for Mission Control and iPhone', ap: 'No external effect', box: 'read-only', last: 'Today 07:00', on: true },
    { id: 'a1', n: 'Monday inbox digest', tk: 'schedule', tl: 'Mon 08:00', act: 'Summarize unread, post to Tandem DM', ap: 'No external effect', box: 'read-only', last: 'Mon 08:00', on: true },
    { id: 'a2', n: 'Verein mail → draft reply', tk: 'mail', tl: 'New mail matches Verein keywords', act: 'Draft with skill antwort-mitglied', ap: 'Always ask', box: 'read: Verein/', last: 'Today 08:41', on: true },
    { id: 'a3', n: 'Invoice capture', tk: 'mail', tl: 'Subject has Rechnung | Invoice | Beleg + PDF', act: 'Add to Finance as “Needs review”', ap: 'Filing needs approval', box: 'write: Finance queue', last: 'Today 07:02', on: true },
    { id: 'a4', n: 'Renewal reminder', tk: 'calendar', tl: '7 days before a subscription renews', act: 'Notification + Calendar reminder', ap: 'No external effect', box: 'read-only', last: 'Today 09:00', on: true },
    { id: 'a5', n: 'Weekly fitness review', tk: 'schedule', tl: 'Sun 20:00', act: 'Write week summary, propose next week', ap: 'Plan needs approval', box: 'write: _context/fitness/', last: 'Sun 20:00', on: false },
  ],
  sugg: [
    { id: 's1', title: 'Move Tuesday runs after long meetings', why: 'You moved 3 of the last 4 Tuesday runs to the evening after the 10:00 sync ran past 11:15.', ev: ['Tue 17 Nov', 'Tue 24 Nov', 'Tue 1 Dec'], tl: 'Tue sync ends after 11:15', tk: 'calendar', act: 'Propose moving Zone 2 Run to 19:00' },
    { id: 's2', title: 'Auto-file Hetzner invoices', why: 'You filed 5 of 5 Hetzner invoices into Admin & Finanzen within a day, always as “Cloud hosting”.', ev: ['Aug', 'Sep', 'Oct', 'Nov', 'Dec'], tl: 'Invoice from Hetzner Online', tk: 'mail', act: 'File as Cloud hosting without review' },
    { id: 's3', title: 'Save the SEPA paragraph as a snippet', why: 'You added the same SEPA paragraph to 4 Verein replies this month.', ev: ['Markus', 'Anna', 'Jonas', 'Petra'], tl: 'Draft for a Beitrag question', tk: 'mail', act: 'Insert snippet into skill antwort-mitglied' },
  ],
  log: [['Today 09:00', 'Renewal reminder', 'ok', '0.4 s', 'Claude Pro in 3 days'], ['Today 08:41', 'Verein mail → draft reply', 'waiting', '6.8 s', 'Draft waits for approval'], ['Today 07:02', 'Invoice capture', 'ok', '2.2 s', 'Hetzner 12,49 €'], ['Today 07:00', 'Daily brief', 'ok', '4.1 s', '6 sections'], ['Mon 08:00', 'Monday inbox digest', 'ok', '5.0 s', '11 threads'], ['Sun 20:00', 'Weekly fitness review', 'skipped', '–', 'turned off']],
};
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
const acceptSugg = (s, el) => { const card = el?.closest('.sugg'); if (card) card.classList.add('gone'); setTimeout(() => { s.gone = true; J.auto.list.unshift({ id: 'a' + J.uid(), n: s.title, tk: s.tk, tl: s.tl, act: s.act, ap: 'Always ask', box: 'scoped', last: 'never', on: true, fresh: true }); J.refresh(); J.toast({ kind: 'ok', title: 'Automation created', body: s.title }); }, 330); };
J.act['sugg-ok'] = (el) => acceptSugg(J.auto.sugg.find((x) => x.id === el.dataset.s), el);
J.act['sugg-no'] = (el) => { const s = J.auto.sugg.find((x) => x.id === el.dataset.s); const card = el.closest('.sugg'); if (card) card.classList.add('gone'); setTimeout(() => { s.gone = true; J.refresh(); J.toast({ kind: 'ok', title: 'Dismissed', body: 'Tandem won’t suggest this pattern again.' }); }, 330); };
J.act['sugg-edit'] = (el) => { const s = J.auto.sugg.find((x) => x.id === el.dataset.s); J.dialog('automation', { name: s.title, trig: s.tk, detail: s.tl, sid: s.id }); };
J.act['auto-tog'] = (el) => { const a = J.auto.list.find((x) => x.id === el.dataset.a); a.on = !a.on; J.refresh(); };
J.act['auto-run'] = (el) => { const a = J.auto.list.find((x) => x.id === el.dataset.a); const l = J.addLane(a.n, 'Tandem', a.act); l.done = `${a.n} finished`; l.onDone = () => { a.last = 'Just now'; J.auto.log.unshift(['Just now', a.n, 'ok', '3.2 s', 'manual run']); J.refresh(); }; if (J.S.rightOff) J.act['toggle-right'](); };
J.dlg('automation', { page: 'automations', title: 'New automation', sub: 'When something happens, Tandem does something. You choose how much it may do alone.', tool: 'create_automation(name, trigger, action, approval, sandbox_policy)', ok_label: 'Create',
  fields: (d) => { const t = d.trig || 'schedule'; return [{ k: 'name', label: 'Name', val: d.name || '', ph: 'e.g. Friday finance check' },
    { k: 'trig', label: 'When', type: 'seg', rerender: true, val: t, opts: [['schedule', 'Schedule'], ['mail', 'New message'], ['calendar', 'Calendar'], ['health', 'Health metric'], ['heartbeat', 'Heartbeat']] },
    { k: 'detail', label: { schedule: 'Time', mail: 'Message matches', calendar: 'Calendar condition', health: 'Metric condition', heartbeat: 'Check every' }[t], val: d.detail || { schedule: 'Fri 16:00', mail: 'keywords: Rechnung, Mahnung', calendar: 'event has attendees and no agenda', health: 'Readiness < 70%', heartbeat: '30 min · look for anything urgent' }[t] },
    { k: 'act', label: 'Then', type: 'select', opts: ['Draft a reply', 'Summarize and post to Tandem DM', 'File into a project folder', 'Send me a reminder', 'Run a skill', 'Propose a calendar change'] },
    { k: 'ap', label: 'Approval', type: 'seg', opts: ['Always ask', 'Drafts only', 'No external effect'], val: 'Always ask' },
    { k: 'box', label: 'Sandbox policy', type: 'select', opts: ['read-only', 'write: _research/', 'write: project folder', 'network: allow-listed domains'] }]; },
  ok(v, d) { J.auto.list.unshift({ id: 'a' + J.uid(), n: v.name || 'Automation', tk: v.trig, tl: v.detail, act: v.act, ap: v.ap, box: v.box, last: 'never', on: true, fresh: true }); if (d.sid) { const s = J.auto.sugg.find((x) => x.id === d.sid); if (s) s.gone = true; } J.S.page === 'automations' ? J.refresh() : J.go('automations'); J.toast({ kind: 'ok', title: 'Automation created', body: v.name }); } });

/* =================== CONNECTED APPS =================== */
J.conn = {
  gmail: { access: 'read', accts: [{ n: 'Personal', d: 'Google account', on: true }, { n: 'Verein', d: 'Vorstand mailbox', on: true }] },
  outlook: { access: 'read', accts: [{ n: 'Uni', d: 'Exchange · university', on: true }, { n: 'Work', d: 'Microsoft 365', on: true }] },
  slack: { access: 'actions', accts: [{ n: 'Steve workspace', d: 'Workspace', on: true }, { n: 'IoT-Gruppe', d: 'Workspace · Uni', on: false }] },
  whatsapp: { access: 'read', accts: [{ n: 'iPhone', d: 'Linked device', on: true }] },
  github: { access: 'read', accts: [{ n: 'Personal', d: 'GitHub account', on: true }] },
  gcal: { access: 'actions', accts: [{ n: 'Work', d: 'Google Calendar', on: true }] }, acal: { access: 'actions', accts: [{ n: 'iCloud', d: 'Uni + family', on: true }] },
  health: { access: 'read', accts: [{ n: 'Apple Watch', d: 'HealthKit', on: true }] },
};
const acctLbl = (c) => c.accts.length > 1 ? `${c.accts.length} accounts` : c.accts[0].n;
const runOAuth = (steps, done) => { let i = 0; const draw = () => { $('#oauth').innerHTML = steps.map((s, k) => `<div class="${k < i ? 'done' : k === i ? 'cur' : ''}"><span class="ob">${k < i ? ic('check', 11, 3) : ''}</span>${s}${k === i ? '…' : ''}</div>`).join(''); }; draw(); const t = setInterval(() => { i++; draw(); if (i >= steps.length) { clearInterval(t); setTimeout(done, 400); } }, 650); };
let pick = null;
J.page('apps', {
  title: 'Connected Apps', icon: 'plug', sub: 'One-click sign-in · keys in macOS Keychain · every write goes through the safety layer',
  badge: () => ({ v: Object.keys(J.conn).length }),
  actions: () => `<button class="btn sm p" data-dlg="connect">${ic('plus', 13)}Connect app</button>`,
  onGo: (o) => { if (o.connect) setTimeout(() => J.dialog('connect', { pick: o.connect }), 50); },
  render() {
    J.setCtx({ activeView: 'apps', selection: null });
    const ids = Object.keys(J.conn);
    return `<div class="grid g3">${ids.map((id) => { const a = J.APPS[id], c = J.conn[id]; return `<div class="appc"><div class="row" style="gap:12px">${J.tile(id, 38)}<div class="sp"><b style="font-size:13.5px">${a.name}</b><div class="tiny muted">${esc(acctLbl(c))} · ${a.cat}</div></div><span class="pill g"><span class="dot g"></span>Connected</span></div>
      <div class="col" style="gap:4px">${c.accts.map((x) => `<div class="row tiny"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b><span class="muted sp">${esc(x.d)}</span></div>`).join('')}<button class="btn xs ghost" style="align-self:flex-start" data-dlg="account" data-app="${id}">${ic('plus', 11)}Add account</button></div>
      <div class="row"><span class="small sub sp">Access</span><div class="seg sm"><button class="${c.access === 'read' ? 'on' : ''}" data-act="app-acc" data-a="${id}" data-v="read">Read only</button><button class="${c.access === 'actions' ? 'on' : ''}" data-act="app-acc" data-a="${id}" data-v="actions">Allow actions</button></div></div>
      ${a.inbox ? `<div class="row"><span class="small sub sp">Show in Inbox</span><button class="tog ${J.S.sources.includes(id) ? 'on' : ''}" data-act="src-tog" data-a="${id}"></button></div>` : `<div class="row"><span class="small sub sp">Used by</span><span class="tiny">${a.cat === 'Calendar' ? 'Calendar, Mission Control' : a.cat === 'Health' ? 'Health & Sleep, Fitness' : 'Projects'}</span></div>`}
      <div class="row"><span class="tiny muted sp">${c.access === 'actions' ? 'Writes ask for approval' : 'Tandem can only read'}</span><button class="btn xs ghost danger" data-act="app-off" data-a="${id}">Disconnect</button></div></div>`; }).join('')}
      <button class="appc" data-dlg="connect" style="align-items:center;justify-content:center;box-shadow:inset 0 0 0 1.5px var(--line2);background:none;min-height:150px;color:var(--sub)">${ic('plus', 20)}<b style="font-size:13px">Connect another app</b><span class="tiny muted">Telegram, Linear, Garmin, Strava, Notion…</span></button></div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Safety</div><div class="col tiny sub" style="gap:5px;line-height:1.5"><span>${ic('lock', 11)} Keys stored in macOS Keychain, injected per call by the sandbox.</span><span>${ic('shield', 11)} “Allow actions” is off by default; every write still needs approval.</span><span>${ic('eye', 11)} The UI shows plain labels (“Checked Slack”), never raw tool names.</span></div></div>`,
  prd: {
    goal: 'Connect the apps Tandem may read or act in, with one sign-in each. Access is per app and starts read-only.',
    functions: ['Catalog by category: mail, chat, engineering, calendar, health, docs, files', 'One-click OAuth in the browser; progress steps shown in the dialog', 'Per app: Read only / Allow actions (confirm), Show in Inbox (for messaging apps), Disconnect', 'Messaging apps appear as Inbox sources (also editable in Settings → Inbox sources)'],
    data: ['Tokens in macOS Keychain; account metadata in local settings'],
    notify: ['OAuth stepper animation; toast when the first sync finishes'],
    context: ['activeView: apps'],
    decisions: ['No integration-provider tool names in the UI', 'App icons on every card'],
  },
});
J.act['app-acc'] = (el) => { const c = J.conn[el.dataset.a], a = J.APPS[el.dataset.a]; if (el.dataset.v === 'actions' && c.access !== 'actions') return J.confirm({ title: `Allow actions in ${a.name}?`, body: 'Tandem may then prepare sends, edits and moves in this app. Each one still asks you first.', tool: `set_app_access("${el.dataset.a}", "actions")`, ok_label: 'Allow', ok() { c.access = 'actions'; J.refresh(); } }); c.access = el.dataset.v; J.refresh(); };
J.act['src-tog'] = (el) => { const id = el.dataset.a, s = J.S.sources; if (s.includes(id)) s.splice(s.indexOf(id), 1); else s.push(id); J.save(); J.refresh(); };
J.act['app-off'] = (el) => { const id = el.dataset.a; J.confirm({ title: `Disconnect ${J.APPS[id].name}?`, body: 'The token is removed from Keychain. Cached messages stay until you clear them.', tool: `disconnect_app("${id}")`, ok_label: 'Disconnect', ok() { delete J.conn[id]; J.S.sources = J.S.sources.filter((x) => x !== id); J.save(); J.refresh(); } }); };
J.dlg('connect', { page: 'apps', title: 'Connect an app', wide: true, sub: 'Sign in once in your browser. Tandem starts with read-only access.', tool: 'connect_app(app_id) → oauth', ok_label: 'Sign in',
  fields: (d) => { pick = d.pick || pick; return [{ type: 'html', html: () => `<div class="cat">${Object.entries(J.APPS).map(([id, a]) => `<button class="${pick === id ? 'on' : ''}" data-act="conn-pick" data-a="${id}" ${J.conn[id] ? 'disabled' : ''}>${J.tile(id, 30)}<span>${a.name}</span><span class="tiny muted">${J.conn[id] ? 'connected' : a.cat}</span></button>`).join('')}</div><div class="oauth" id="oauth" style="margin-top:12px"></div>` }]; },
  ok() {
    if (!pick || J.conn[pick]) return false; const id = pick;
    const steps = ['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'];
    let i = 0; const draw = () => { $('#oauth').innerHTML = steps.map((s, k) => `<div class="${k < i ? 'done' : k === i ? 'cur' : ''}"><span class="ob">${k < i ? ic('check', 11, 3) : ''}</span>${s}${k === i ? '…' : ''}</div>`).join(''); };
    draw(); const t = setInterval(() => { i++; draw(); if (i >= steps.length) { clearInterval(t); setTimeout(() => { J.conn[id] = { access: 'read', accts: [{ n: 'Personal', d: J.APPS[id].name + ' account', on: true }] }; if (J.APPS[id].inbox && !J.S.sources.includes(id)) { J.S.sources.push(id); J.save(); } pick = null; J.closeDlg(); J.S.page === 'apps' ? J.refresh() : J.go('apps'); J.toast({ kind: 'ok', title: `${J.APPS[id].name} connected`, body: J.APPS[id].inbox ? 'Added to your Inbox sources.' : 'Read-only access.' }); }, 400); } }, 650);
    return false;
  } });
J.act['conn-pick'] = (el) => { pick = el.dataset.a; J.$$('#dlg .cat button').forEach((b) => b.classList.toggle('on', b === el)); };

J.dlg('account', { page: 'apps', title: (d) => `Add a ${J.APPS[d.app || 'gmail'].name} account`, sub: 'Each account signs in separately. Its mail shows in the same Inbox source, labelled with the account name.', tool: 'add_account(app_id, label) → oauth', ok_label: 'Sign in',
  fields: (d) => [{ type: 'row', items: [{ k: 'label', label: 'Label in the Inbox', type: 'input', ph: 'e.g. Work, Verein, Uni' }, { k: 'kind', label: 'Account type', type: 'select', opts: d.app === 'outlook' ? ['Microsoft 365', 'Exchange', 'Outlook.com'] : d.app === 'slack' ? ['Workspace'] : ['Personal', 'Workspace / Business'] }] }, { k: 'inbox', label: 'Show in Unified Inbox', type: 'toggle', val: true }, { type: 'html', html: () => '<div class="oauth" id="oauth"></div>' }],
  ok(v, d) { const id = d.app || 'gmail'; runOAuth(['Opening browser sign-in', 'Permission granted', 'Token saved in macOS Keychain', 'First sync'], () => { J.conn[id].accts.push({ n: v.label || 'Account ' + (J.conn[id].accts.length + 1), d: v.kind, on: v.inbox !== false }); J.closeDlg(); J.refresh(); J.toast({ kind: 'ok', title: `${J.APPS[id].name} · ${v.label || 'account'} added`, body: 'Its messages are labelled with the account name in the Inbox.' }); }); return false; } });
J.act['acct-tog'] = (el) => { const x = J.conn[el.dataset.a].accts[+el.dataset.i]; x.on = !x.on; J.refresh(); };
J.act['acct-rm'] = (el) => { const id = el.dataset.a, c = J.conn[id], x = c.accts[+el.dataset.i]; J.confirm({ title: `Remove ${J.APPS[id].name} · ${x.n}?`, body: 'Its token is removed from Keychain. Other accounts of this app stay connected.', tool: `remove_account("${id}", "${x.n}")`, ok_label: 'Remove', ok() { c.accts.splice(+el.dataset.i, 1); if (!c.accts.length) { delete J.conn[id]; J.S.sources = J.S.sources.filter((s) => s !== id); J.save(); } J.refresh(); } }); };
J.dlg('__keys', { page: 'settings', title: 'Keyboard shortcuts', sub: 'Global shortcuts work even when the workspace is closed.', tool: '', ok_label: 'Close', fields: () => [{ type: 'html', html: () => `<table class="tbl">${[['⌃⌥ (hold)', 'Talk to Tandem'], ['⌥⌘', 'Type to Tandem'], ['⌃⌥J', 'Open / hide workspace'], ['⌘K', 'Search, jump or run a command'], ['⌘/', 'This list'], ['⇧⌘P', 'Pause / resume all agents'], ['H', 'Hop field on the open event'], ['Esc', 'Close dialog or drawer']].map(([k, d]) => `<tr><td style="width:130px"><span class="kbd">${k}</span></td><td>${d}</td></tr>`).join('')}</table>` }], ok() {} });

/* =================== SETTINGS =================== */
const ST = { tab: 'appearance' };
const TABS = [['profile', 'Profile', 'user'], ['models', 'Models & sign-ins', 'key'], ['appearance', 'Appearance', 'palette'], ['sources', 'Inbox sources', 'inbox'], ['calendar', 'Calendar', 'calendar'], ['chat', 'Chat & avatar', 'chat'], ['orb', 'Floating orb', 'sparkles'], ['notifications', 'Notifications & motion', 'bell'], ['tools', 'Agent tools', 'bot'], ['safety', 'Safety', 'shield'], ['devices', 'iPhone & CarPlay', 'activity']];
const setRow = (t, s, ctl) => `<div class="setrow"><div class="sr-t"><b>${t}</b><span>${s}</span></div>${ctl}</div>`;
const tog = (on, act, extra = '') => `<button class="tog ${on ? 'on' : ''}" data-act="${act}" ${extra}></button>`;
function settingsBody() {
  const S = J.S;
  if (ST.tab === 'models' && J.modelsTab) return J.modelsTab();
  if (ST.tab === 'profile') return `<div class="row" style="gap:16px;margin-bottom:16px"><span class="av on" style="width:64px;height:64px;font-size:22px;border-radius:18px">BT</span><div><b style="font-size:16px">Benedikt</b><div class="small muted">Mac + iPhone · Europe/Berlin</div><button class="btn xs" style="margin-top:8px">Change picture</button></div></div>
    ${setRow('Second Brain folder', '~/Desktop/Benedikt/Projekte · on the Desktop, named after you', '<button class="btn sm">Change…</button>')}${setRow('Language', 'UI language; agents answer in the language you write', '<div class="seg sm"><button class="on">Deutsch</button><button>English</button></div>')}${setRow('Main model', 'Sign-ins, API keys and local models are under Models & sign-ins', '<button class="btn sm" data-act="set-tab" data-v="models">Open</button>')}`;
  if (ST.tab === 'appearance') return `<div class="lbl" style="margin-bottom:10px">Layout · only V1 and V2</div><div class="grid g2" style="margin-bottom:20px">${[['dark', 'V1 · Geist Dark', '#000', '#0A0A0A', '#111'], ['light', 'V2 · Geist Light', '#FAFAFA', '#FFFFFF', '#F4F4F5']].map(([k, l, a, b, c]) => `<button class="theme-card ${S.theme === k ? 'on' : ''}" data-act="set-theme" data-v="${k}"><div class="tp" style="background:${a}"><i style="width:14%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="width:26%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="flex:1;background:${c};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i><i style="width:20%;background:${b};box-shadow:0 0 0 1px rgba(128,128,128,.2)"></i></div><div class="tl">${l}${S.theme === k ? ic('check', 14, 2.4) : ''}</div></button>`).join('')}</div>
    <div class="lbl" style="margin-bottom:10px">Accent color</div><div class="sw" style="margin-bottom:20px">${[['blue', '#0070F3', 'Blue'], ['amber', '#F59E0B', 'Tandem Amber'], ['emerald', '#10B981', 'Emerald'], ['crimson', '#E11D48', 'Crimson'], ['violet', '#8B5CF6', 'Violet'], ['mono', '#A1A1AA', 'Mono']].map(([k, c, l]) => `<button class="${S.accent === k ? 'on' : ''}" data-act="set-accent" data-v="${k}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>
    ${setRow('Density', 'Compact fits more rows in Inbox and tables', `<div class="seg sm"><button class="${S.density !== 'compact' ? 'on' : ''}" data-act="set-density" data-v="comfortable">Comfortable</button><button class="${S.density === 'compact' ? 'on' : ''}" data-act="set-density" data-v="compact">Compact</button></div>`)}
    ${setRow('Sidebar', 'Click the orb logo at the top of the rail to toggle it', tog(!S.sideOff, 'toggle-side'))}${setRow('Right pane (Parallel Subagent)', 'Toggle with the panel button in the title bar', tog(!S.rightOff, 'toggle-right'))}`;
  if (ST.tab === 'sources') { const inboxApps = Object.keys(J.APPS).filter((id) => J.APPS[id].inbox); return `<div class="small sub" style="margin-bottom:12px">Choose which apps and accounts feed the unified Inbox. An app can have several accounts; each message is labelled with its account.</div>${inboxApps.map((id) => { const c = J.conn[id]; return `<div class="srcblk">${setRow(`<span class="row" style="gap:10px">${J.tile(id, 24)}${J.APPS[id].name}</span>`, c ? `${acctLbl(c)} · ${c.accts.filter((x) => x.on).length} in Inbox` : 'Not connected', c ? tog(S.sources.includes(id), 'src-tog', `data-a="${id}"`) : `<button class="btn sm" data-go="apps" data-connect="${id}">Connect</button>`)}${c ? `<div class="accts ${S.sources.includes(id) ? '' : 'off'}">${c.accts.map((x, i) => `<div class="acct"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b><span class="tiny muted sp">${esc(x.d)}</span><span class="tiny muted">In Inbox</span>${tog(x.on, 'acct-tog', `data-a="${id}" data-i="${i}"`)}<button class="ib sm" data-act="acct-rm" data-a="${id}" data-i="${i}" title="Remove account">${ic('x', 13)}</button></div>`).join('')}<button class="btn xs ghost" data-dlg="account" data-app="${id}">${ic('plus', 11)}Add ${J.APPS[id].name} account</button></div>` : ''}</div>`; }).join('')}`; }
  if (ST.tab === 'calendar') { const hrs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i); const sel = (k, list) => `<select class="inp" style="width:96px" data-in="cal-h" data-k="${k}">${list.map((h) => `<option value="${h}" ${S[k] === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
    return `<div class="lbl" style="margin-bottom:10px">Visible hours in Week view</div><div class="sw" style="margin-bottom:12px">${[['Work', 8, 19], ['Day', 7, 22], ['Early bird', 5, 21], ['Full day', 0, 24]].map(([l, a, b]) => `<button class="${S.calH0 === a && S.calH1 === b ? 'on' : ''}" data-act="cal-preset" data-a="${a}" data-b="${b}">${l}<span class="tiny muted">${String(a).padStart(2, '0')}–${String(b).padStart(2, '0')}</span></button>`).join('')}</div>
      ${setRow('Custom range', 'Events outside it stay in Agenda view', `<div class="row" style="gap:6px">${sel('calH0', hrs(0, 12))}<span class="muted">to</span>${sel('calH1', hrs(13, 24))}</div>`)}
      ${setRow('Working hours', 'Shaded outside; “Next free” and Tandem plan only inside them (Mon–Fri)', `<div class="row" style="gap:6px">${sel('workH0', hrs(5, 12))}<span class="muted">to</span>${sel('workH1', hrs(14, 23))}</div>`)}
      ${setRow('Default event length', 'Used by + Event and by Tandem when it proposes a slot', `<div class="seg sm">${[30, 45, 60, 90].map((m) => `<button class="${S.evLen === m ? 'on' : ''}" data-act="cal-len" data-v="${m}">${m} min</button>`).join('')}</div>`)}
      ${setRow('Calendars', 'Google Calendar · Work, Apple Calendar · iCloud, Tandem plan', '<button class="btn sm" data-go="apps">Manage in Connected Apps</button>')}`; }
  if (ST.tab === 'chat') {
    const sample = [{ day: 'Today' }, { who: 'me', t: '09:14', text: '@Verein-Assistent answer Markus' }, { who: 'jarvis', t: '09:14', text: 'Handed off. Draft ready in Inbox.', steps: ['Read satzung.md'] }, { who: 'verein', t: '09:15', text: 'Entwurf erstellt, wartet auf Freigabe.' }];
    return `<div class="lbl" style="margin-bottom:10px">Chat style</div><div class="grid g2" style="margin-bottom:20px">${[['slack', 'Slack', 'Avatars, names, flat rows'], ['grok', 'Grok', 'Centered column, your messages as pills'], ['bubbles', 'Bubbles', 'Messenger bubbles, left and right'], ['compact', 'Compact', 'Dense log, tiny avatars']].map(([k, l, d]) => `<button class="style-card ${S.chat === k ? 'on' : ''}" data-act="chat-style" data-v="${k}"><div class="chatprev"><div class="msgs" data-chat="${k}">${sample.map(J.msgHtml).join('')}</div></div><div class="row"><b style="font-size:12.5px" class="sp">${l}</b>${S.chat === k ? ic('check', 14, 2.4) : ''}</div><span class="tiny muted">${d}</span></button>`).join('')}</div>
      <div class="lbl" style="margin-bottom:10px">Tandem avatar</div><div class="sw">${[['orb', 'Animated orb'], ['mono', 'Monogram'], ['bot', 'Robot glyph'], ['ring', 'Gradient ring']].map(([k, l]) => { const prev = J.S.jarvisAv; J.S.jarvisAv = k; const av = J.avatar(J.agents[0], 22); J.S.jarvisAv = prev; return `<button class="${S.jarvisAv === k ? 'on' : ''}" data-act="set-av" data-v="${k}" style="height:40px">${av}${l}</button>`; }).join('')}</div>`;
  }
  if (ST.tab === 'orb') return `<div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px"><div style="width:72px;height:72px">${J.orbSvg(72)}</div><div class="sp"><b>The orb lives in two places</b><div class="small sub" style="margin-top:4px;line-height:1.5">Window open: docked in the ask bar (click to talk). Window closed: it flies out and follows your cursor; click for Talk · Look · Draw · Open workspace, double-click to reopen.</div></div><button class="btn a" data-act="close-win">Try it: close window</button></div>
    <div class="lbl" style="margin-bottom:10px">Orb color</div><div class="sw" style="margin-bottom:16px">${['amber', 'blue', 'emerald', 'mono'].map((k) => `<button class="${S.orbTheme === k ? 'on' : ''}" data-act="set-orb" data-v="${k}" style="height:44px">${J.orbSvg(28, k)}${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    ${setRow('Follow the cursor', 'When the window is closed, the orb trails your mouse', tog(S.orbFollow, 'set-follow'))}${setRow('Show orb in the window', 'Docked in the ask bar; turn off to show a plain mic', tog(S.orbShow, 'set-orbshow'))}${setRow('Hotkeys', '⌃⌥ talk · ⌥⌘ type · ⌃⌥J open/close workspace', '<span class="kbd">⌃⌥J</span>')}`;
  if (ST.tab === 'notifications') {
    const np = S.notifPrefs;
    return `<div class="lbl" style="margin-bottom:6px">Banners</div>${[['priority', 'Priority messages', 'Only threads that score Priority'], ['renewal', 'Renewals & due dates', '7 days before a subscription renews'], ['guardrail', 'Recovery guardrails', 'When a guardrail proposes a change'], ['subagent', 'Parallel Subagent finished', 'Background work done'], ['suggestion', 'Automation suggestions', 'New pattern found overnight'], ['quiet', 'Quiet hours 22:00–07:00', 'Everything waits in the notification center']].map(([k, t, s]) => setRow(t, s, tog(np[k] !== false, 'set-notif', `data-k="${k}"`))).join('')}
      <div class="lbl" style="margin:20px 0 6px">Motion map · press play to preview</div>
      ${[['Toast banner', 'Slides in from the right, auto-hides after 5 s', 'demo-toast'], ['Approve & File', 'A label flies from the row to its destination in the sidebar', 'demo-fly'], ['Approve & Send', 'Draft lifts, turns into a “Sent” line', 'demo-send'], ['Event shift', 'Event slides to its new slot after approval', 'demo-shift'], ['Orb pulse', 'The orb pulses when Tandem wants attention', 'demo-pulse'], ['Parallel Subagent lane', 'Progress bar fills, turns green, toast on finish', 'run-sub'], ['Window close / open', 'Window scales down, orb detaches and follows the cursor', 'close-win']].map(([n, d, a]) => `<div class="anim-row"><button class="btn xs" data-act="${a}">${ic('play', 10)}Play</button><b style="width:170px">${n}</b><span class="sub sp">${d}</span></div>`).join('')}`;
  }
  if (ST.tab === 'tools') { const groups = {}; Object.entries(J.DLG).filter(([k]) => !k.startsWith('__')).forEach(([k, d]) => { (groups[d.page] = groups[d.page] || []).push([k, d]); }); return `<div class="small sub" style="margin-bottom:12px;line-height:1.5">Every manual dialog in the app has the same fields as a tool the agent can call. Build the dialog once, get the voice/agent tool for free. ${Object.keys(J.DLG).filter((k) => !k.startsWith('__')).length} tools so far.</div>${Object.entries(groups).map(([p, arr]) => `<div class="lbl" style="margin:14px 0 4px">${esc(J.pages[p] ? (typeof J.pages[p].title === 'function' ? 'Agent Chat' : J.pages[p].title) : p)}</div><table class="tbl">${arr.map(([k, d]) => `<tr><td style="width:200px"><b>${esc(typeof d.title === 'function' ? d.title({}) : d.title)}</b></td><td><code class="mono" style="font-size:10.5px;color:var(--accent)">${esc(d.tool)}</code></td><td class="num"><button class="btn xs" data-dlg="${k}">Open</button></td></tr>`).join('')}</table>`).join('')}`; }
  if (ST.tab === 'safety') return `${setRow('Approval before anything leaves the Mac', 'Sends, invites, payments, deletes. Cannot be turned off.', '<span class="pill g">always on</span>')}${setRow('Allow actions by default', 'New apps start read-only', tog(false, 'tog-only'))}${setRow('_raw/ folders are read-only', 'Evidence can be cited, never changed', '<span class="pill g">always on</span>')}${setRow('Sandbox every agent', 'Strands Box: default-deny network, scoped folders, credential injection', '<span class="pill g">always on</span>')}${setRow('Hands-off apps', 'Tandem never reads or clicks in these', '<div class="chips"><span class="chip">Passwords</span><span class="chip">Banking</span><span class="chip">+ Add</span></div>')}${setRow('Redact secrets from memory', 'Passwords and card numbers are removed before facts are saved', '<span class="pill g">on</span>')}`;
  return `<div class="grid g2"><div class="card"><div class="row">${ic('activity', 16)}<b class="sp">iPhone 16 Pro</b><span class="pill g">paired</span></div><div class="small sub" style="margin-top:6px;line-height:1.55">Private companion app over Tailscale. Same agent, memory and calendar. Live Activity + Action Button start Live voice.</div></div><div class="card"><div class="row">${ic('chat', 16)}<b class="sp">CarPlay</b><span class="pill">phase 1</span></div><div class="small sub" style="margin-top:6px;line-height:1.55">“Call Tandem” uses the CarPlay call screen; car mic and speakers go to Gemini Live. Inbox and Today templates come with the CarPlay entitlement.</div></div></div>`;
}
J.page('settings', {
  title: 'Settings', icon: 'gear', sub: () => TABS.find((t) => t[0] === ST.tab)[1],
  onGo: (o) => { if (o.tab) ST.tab = o.tab; },
  render() { J.setCtx({ activeView: 'settings', tab: ST.tab, selection: null }); return `<div style="display:flex;gap:28px;max-width:1040px"><nav class="setnav">${TABS.map(([k, l, i]) => `<button class="${ST.tab === k ? 'on' : ''}" data-act="set-tab" data-v="${k}">${ic(i, 15)}${l}</button>`).join('')}</nav><div class="sp" style="min-width:0">${settingsBody()}</div></div>`; },
  prd: {
    goal: 'All personal configuration in one place, reached only through the gear at the bottom of the sidebar.',
    functions: ['Profile, Second Brain folder, language, main model', 'Appearance: V1 Dark / V2 Light + 6 accent colors + density (theme is never in a page header)', 'Inbox sources: add/remove apps and several accounts per app (e.g. Outlook · Uni + Work)', 'Calendar: visible hours (presets or custom), working hours, default event length', 'Chat & avatar: 4 chat styles with live previews, 4 Tandem avatars', 'Floating orb: color, follow cursor, dock in ask bar, hotkeys', 'Notifications & motion: banner types, quiet hours, motion map with previews', 'Agent tools: every dialog → tool signature', 'Safety and iPhone/CarPlay pairing'],
    data: ['Preferences in ~/Tandem/Data/settings.json (prototype: localStorage)'],
    notify: ['Changes apply instantly, no save button'],
    decisions: ['Only V1 + V2 layouts, plus color customization', 'Only the gear opens Settings; the profile picture opens status + devices', 'Chat style is chosen only here, not in the chat header'],
  },
});
J.act['set-tab'] = (el) => { ST.tab = el.dataset.v; J.refresh(); };
J.act['cal-preset'] = (el) => { J.S.calH0 = +el.dataset.a; J.S.calH1 = +el.dataset.b; J.save(); J.refresh(); };
J.act['cal-len'] = (el) => { J.S.evLen = +el.dataset.v; J.save(); J.refresh(); };
J.inp['cal-h'] = (el) => { J.S[el.dataset.k] = +el.value; J.save(); J.refresh(); };
const setP = (k, v) => { J.S[k] = v; J.save(); J.applyPrefs(); J.drawOrb(); J.render(); };
J.act['set-theme'] = (el) => setP('theme', el.dataset.v);
J.act['set-accent'] = (el) => setP('accent', el.dataset.v);
J.act['set-density'] = (el) => setP('density', el.dataset.v);
J.act['set-orb'] = (el) => setP('orbTheme', el.dataset.v);
J.act['set-av'] = (el) => setP('jarvisAv', el.dataset.v);
J.act['set-follow'] = () => setP('orbFollow', !J.S.orbFollow);
J.act['set-orbshow'] = () => setP('orbShow', !J.S.orbShow);
J.act['set-notif'] = (el) => { J.S.notifPrefs[el.dataset.k] = J.S.notifPrefs[el.dataset.k] === false; J.save(); J.refresh(); };
J.act['demo-toast'] = () => J.notify({ kind: 'priority', title: 'Priority · Verein', body: 'Example banner.', go: 'inbox' });
J.act['demo-fly'] = (el) => J.fly(el, '.si[data-nav="projects"]', 'Rechnung → Admin & Finanzen');
J.act['demo-send'] = () => J.go('inbox', { thread: 't1' });
J.act['demo-shift'] = () => { J.go('calendar', { open: 'e6' }); setTimeout(() => J.calShift(J.cal.events.find((x) => x.id === 'e6'), '30'), 500); };
J.act['demo-pulse'] = () => J.orbPulse();
})();
