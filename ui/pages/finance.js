// Finance & Admin: invoices, subscriptions and monthly totals (entities `invoice`, `subscription`, `finance_month`).
import { J } from '../core.js';
import { apply, one, read, setSettings, setting } from '../brain.js';

const { ic, esc, $ } = J;
const TODAY = new Date('2026-12-09T12:00:00');
const MONTH = '2026-12'; // the running month of the sample data

J.fin = {
  get invoices() { return read('invoice'); },
  get subs() { return read('subscription'); },
  get income() { return one('finance_month', MONTH)?.income ?? 0; },
  get months() { return read('finance_month').filter((m) => m.id !== MONTH).map((m) => [m.m, m.income, m.expense]); },
  days: (s) => Math.round((new Date(s + 'T12:00:00') - TODAY) / 864e5),
  monthly: (s) => s.cyc === 'yr' ? s.price / 12 : s.price,
  subsSoon() { return this.subs.map((s) => ({ name: s.n, price: s.price, days: this.days(s.next) })).filter((s) => s.days <= 7); },
  expense() { return this.invoices.reduce((a, i) => a + i.amt, 0); },
};
const FN = { tab: 'inv', filter: 'all', list: true };
// M21 (CONTRACTS §20): a new Finance area shows a checklist instead of zero KPIs; each step ticks itself.
const finSteps = () => [
  ['Capture receipts automatically', 'Connect Gmail or Outlook so invoices arrive by themselves.', (J.S.sources || []).some((x) => x === 'gmail' || x === 'outlook'), 'data-go="settings" data-tab="sources"', 'Connect'],
  ['Add your first receipt', 'A PDF or photo with amount and date.', J.fin.invoices.length > 0, 'data-dlg="invoice"', 'Add'],
  ['Import a bank statement', 'A CSV from your bank; nothing is sent anywhere.', read('finance_month').some((m) => m.income > 0 || m.expense > 0), 'data-dlg="fimport"', 'Import'],
  ['Enter your subscriptions', 'Each renewal gets a reminder a week ahead.', J.fin.subs.length > 0, 'data-dlg="sub"', 'Add'],
  ['Check the tax categories', 'Which costs the export marks as tax-deductible.', !!setting('finTaxSeen'), 'data-act="fn-tax"', 'Open'],
];
function finChecklist() {
  const steps = finSteps(), done = steps.filter((x) => x[2]).length;
  if (done === steps.length) return '';
  return `<div class="card" data-start="finance" style="margin-bottom:14px"><div class="card-h"><h3>${ic('check', 15)}Get started with Finance</h3><span class="tiny muted">${done} of ${steps.length} done</span><button class="btn xs" data-act="fn-list" aria-expanded="${FN.list}">${FN.list ? 'Hide' : 'Show'}</button></div>
    ${FN.list ? `<div class="col" style="gap:8px">${steps.map(([t, sub, ok, attrs, cta]) => `<div class="row" data-step="${ok ? 'done' : 'open'}"><span class="chk${ok ? ' on' : ''}" aria-hidden="true">${ic('check', 12, 2.4)}</span><span class="sp"><b style="font-size:13px">${t}</b><span class="tiny muted" style="display:block">${sub}</span></span>${ok ? '' : `<button class="btn xs" ${attrs}>${cta}</button>`}</div>`).join('')}</div>` : ''}</div>`;
}
J.act['fn-list'] = () => { FN.list = !FN.list; J.refresh(); };
J.act['fn-tax'] = () => { setSettings({ finTaxSeen: true }); J.dialog('fexport'); };
J.page('finance', {
  title: 'Finance & Admin', icon: 'wallet', sub: 'Invoices, receipts, subscriptions and monthly totals · local-first, no bank login',
  badge: () => { const n = J.fin.invoices.filter((i) => i.status === 'review').length; return n ? { v: n, hot: true } : null; },
  actions: () => `<div class="seg sm">${[['inv', 'Invoices & receipts'], ['subs', 'Subscriptions'], ['month', 'Monthly']].map(([k, l]) => `<button class="${FN.tab === k ? 'on' : ''}" data-act="fn-tab" data-v="${k}">${l}</button>`).join('')}</div><button class="btn sm" data-dlg="fimport">${ic('upload', 13)}Bank CSV</button><button class="btn sm" data-dlg="fexport">${ic('download', 13)}Export</button><button class="btn sm p" data-dlg="invoice">${ic('plus', 13)}Invoice</button>`,
  askPh: 'e.g. “what did I spend on software this year?”',
  render() {
    const F = J.fin, exp = F.expense(), tax = F.invoices.filter((i) => i.tax).reduce((a, i) => a + i.amt, 0), burn = F.subs.reduce((a, s) => a + F.monthly(s), 0);
    J.setCtx({ activeView: 'finance', tab: FN.tab, selection: null, needsReview: F.invoices.filter((i) => i.status === 'review').map((i) => i.vendor) });
    const kpis = `<div class="grid g5" style="margin-bottom:14px">${[['Income · Dec', J.eur(F.income), J.fin.income ? 'Recorded income' : 'No income recorded'], ['Expenses · Dec', J.eur(exp), `${F.invoices.length} documents`], ['Net', J.eur(F.income - exp), 'so far this month'], ['Tax-deductible', J.eur(tax), 'flagged documents'], ['Subscriptions', J.eur(burn) + ' /mo', `${J.eur(burn * 12)} per year`]].map(([a, b, c]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:19px">${b}</div><span class="d">${c} <span class="det">${ic('check', 9, 2.6)}code</span></span></div>`).join('')}</div>`;
    const steps = finSteps(), checklist = finChecklist();
    if (!steps[1][2] && !steps[2][2]) return checklist; // no receipt and no statement yet: no zero KPIs, no empty table
    if (FN.tab === 'subs') return checklist + kpis + `<div class="card"><div class="card-h"><h3>${ic('repeat', 15)}Recurring subscriptions</h3><button class="btn xs" data-dlg="sub">${ic('plus', 11)}Subscription</button></div><table class="tbl"><tr><th>Service</th><th class="num">Price</th><th>Cycle</th><th class="num">Per month</th><th>Next renewal</th><th></th></tr>${F.subs.map((s, i) => { const d = F.days(s.next); return `<tr><td><b>${esc(s.n)}</b></td><td class="num mono">${J.eur(s.price)}</td><td class="sub">${s.cyc === 'yr' ? 'yearly' : 'monthly'}</td><td class="num mono">${J.eur(F.monthly(s))}</td><td>${s.next.split('-').reverse().join('.')} ${d <= 7 ? `<span class="pill r">in ${d} days</span>` : `<span class="tiny muted">in ${d} days</span>`}</td><td class="num"><button class="btn xs" data-act="sub-rem" data-i="${i}">${ic('bell', 11)}Remind</button></td></tr>`; }).join('')}<tr><td colspan="3"><b>Total burn</b></td><td class="num mono"><b>${J.eur(burn)}</b></td><td colspan="2" class="sub">${J.eur(burn * 12)} per year</td></tr></table><div class="tiny muted" style="margin-top:10px">${ic('bell', 11)} Renewals within 7 days trigger a notification and a Calendar reminder (Automation “Renewal reminder”).</div></div>`;
    if (FN.tab === 'month') {
      const ms = [...F.months, ['Dec', F.income, exp]], mx = Math.max(1, ...ms.flatMap((m) => [m[1], m[2]])), w = 620, h = 180, bw = w / ms.length;
      const cats = {}; F.invoices.forEach((i) => { cats[i.cat] = (cats[i.cat] || 0) + i.amt; });
      return checklist + kpis + `<div class="grid g3"><div class="card span2"><div class="card-h"><h3>${ic('activity', 15)}Income vs expenses · 6 months</h3><div class="legend"><span><i style="background:var(--green)"></i>Income</span><span><i style="background:var(--accent)"></i>Expenses</span></div></div>
        <svg viewBox="0 0 ${w} ${h + 20}" style="width:100%;height:auto">${ms.map(([m, inc, ex], i) => `<rect x="${i * bw + 14}" y="${h - inc / mx * h}" width="${bw / 2 - 16}" height="${inc / mx * h}" rx="4" fill="var(--green)" opacity=".8"/><rect x="${i * bw + bw / 2 + 2}" y="${h - ex / mx * h}" width="${bw / 2 - 16}" height="${ex / mx * h}" rx="4" fill="var(--accent)" opacity=".85"/><text x="${i * bw + bw / 2}" y="${h + 15}" text-anchor="middle" font-size="11" fill="var(--muted)">${m}</text>`).join('')}</svg></div>
        <div class="card"><div class="card-h"><h3>${ic('grid', 15)}December by category</h3></div>${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div style="margin-bottom:9px"><div class="row small"><span class="sp">${esc(c)}</span><b class="mono">${J.eur(v)}</b></div><div class="bar" style="margin-top:4px"><i style="width:${v / exp * 100}%"></i></div></div>`).join('')}</div></div>`;
    }
    const rows = F.invoices.filter((i) => FN.filter === 'all' || i.status === FN.filter);
    return checklist + kpis + `<div class="card"><div class="card-h"><h3>${ic('receipt', 15)}Invoices & receipts</h3><div class="seg sm">${[['all', 'All'], ['review', 'Needs review'], ['filed', 'Filed']].map(([k, l]) => `<button class="${FN.filter === k ? 'on' : ''}" data-act="fn-filter" data-v="${k}">${l}</button>`).join('')}</div></div>
      <table class="tbl"><tr><th>Vendor</th><th>From</th><th class="num">Amount</th><th>Date</th><th>Due</th><th>Category</th><th>Tax</th><th>Status</th><th></th></tr>${rows.map((i) => `<tr data-row="${i.id}"><td><b>${esc(i.vendor)}</b></td><td>${i.src === 'manual' ? '<span class="pill">manual</span>' : `<span class="row" style="gap:5px">${J.tile(i.src, 16)}<span class="tiny muted">auto</span></span>`}</td><td class="num mono">${J.eur(i.amt)}</td><td class="sub">${i.date}</td><td class="sub">${i.due}</td><td>${esc(i.cat)}</td><td>${i.tax ? `<span class="grn">${ic('check', 13, 2.4)}</span>` : '<span class="muted">–</span>'}</td><td>${i.status === 'review' ? '<span class="pill y">Needs review</span>' : '<span class="pill g">Filed</span>'}</td><td class="num">${i.status === 'review' ? `<button class="btn xs a" data-act="fn-file" data-i="${i.id}">Approve & File</button>` : `<button class="btn xs ghost" data-act="fn-view" data-i="${i.id}">View</button>`}</td></tr>`).join('')}</table>
      <div class="tiny muted" style="margin-top:10px">${ic('inbox', 11)} Auto-captured by keyword rules (Rechnung, Invoice, Beleg) from Gmail and Outlook. Filing saves the PDF to <span class="mono">Admin & Finanzen/sources/2026-12/</span>.</div></div>`;
  },
  context: () => { const s = J.fin.subsSoon(); return `<div class="card"><div class="lbl" style="margin-bottom:8px">Coming up</div><div class="col small" style="gap:7px">${s.map((x) => `<div class="row"><span class="dot r"></span><span class="sp">${esc(x.name)}</span><span class="mono">${x.days} d</span></div>`).join('')}<div class="row"><span class="dot y"></span><span class="sp">Kanzlei Huber due</span><span class="mono">20.12.</span></div><div class="row"><span class="dot a"></span><span class="sp">Call Kanzlei · Fri 17:00</span></div></div></div>`; },
  ask: () => ({ html: `Software & services this year: <b>${J.eur(18 * 12 + 14 + 99 + 12.49 * 12)}</b> (Claude Pro, domain, Apple Developer, Hetzner). All of it is tax-deductible except nothing; I flagged 4 of 4.`, steps: ['Summed subscriptions in code', 'Checked tax flags'] }),
  prd: {
    goal: 'Handle admin without a bank login: invoices and receipts arrive through the inbox or by hand, get reviewed and filed into the Second Brain, subscriptions are tracked with renewal alerts, and monthly totals are exact.',
    functions: ['Auto-capture from Gmail/Outlook via keyword rules + PDF detection', '+ Invoice/receipt dialog with photo/PDF attach', 'Approve & File → PDF saved to Admin & Finanzen/sources/YYYY-MM/, metadata to the local DB', 'Subscriptions: monthly equivalent, yearly burn, renewal countdown, 7-day alert + Calendar reminder', 'Monthly income vs expenses, category breakdown, tax-deductible flag', 'Bank CSV import (no live bank API in v1), accounting export (DATEV-style CSV, PDF summary, ZIP of receipts)'],
    data: ['Local DB: invoices, subscriptions, months; documents as files in the project folder (sources/ is read-only for agents)'],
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
  setTimeout(async () => { await apply({ entity: 'invoice', op: 'update', id: i.id, data: { status: 'filed' } }); await J.projects?.addRaw(`${i.vendor.replace(/\W+/g, '-').toLowerCase()}.pdf`); J.refresh(); const r = $(`tr[data-row="${i.id}"]`); if (r) r.classList.add('flash'); J.toast({ kind: 'ok', title: 'Filed', body: `${i.vendor} · ${J.eur(i.amt)} → Admin & Finanzen/sources/2026-12/` }); }, 650);
};
J.act['fn-view'] = (el) => { const i = J.fin.invoices.find((x) => x.id === el.dataset.i); J.toast({ kind: 'ok', title: i.vendor, body: 'Opens the PDF from Admin & Finanzen/sources/2026-12/ in Quick Look.' }); };
J.act['sub-rem'] = (el) => { const s = J.fin.subs[+el.dataset.i]; J.toast({ kind: 'renewal', title: 'Reminder added', body: `${s.n} · Calendar reminder 3 days before renewal.` }); };
J.dlg('invoice', { page: 'finance', title: 'Add invoice or receipt', sub: 'Attach a PDF or photo. Totals and tax flags are stored in code, not guessed.', tool: 'add_invoice(vendor, amount, date, due?, category, tax_deductible, file)', ok_label: 'Add',
  fields: [{ k: 'vendor', label: 'Vendor', ph: 'e.g. Apple' }, { type: 'row', items: [{ k: 'amt', label: 'Amount €', type: 'number', step: '0.01' }, { k: 'date', label: 'Date', type: 'date', val: '2026-12-09' }, { k: 'due', label: 'Due', type: 'date' }] }, { k: 'cat', label: 'Category', type: 'select', opts: ['Software', 'Hardware', 'Cloud hosting', 'Tax advisor', 'Travel', 'Phone', 'Verein', 'Other'] }, { k: 'tax', label: 'Tax-deductible', type: 'toggle', val: true }, { k: 'file', type: 'file', ph: 'Drop a PDF or photo of the receipt' }],
  async ok(v) { if (!v.vendor || !v.amt) return false; await apply({ entity: 'invoice', op: 'insert', data: { vendor: v.vendor, src: 'manual', amt: +v.amt, date: v.date.split('-').reverse().slice(0, 2).join('.') + '.', due: v.due ? 'due ' + v.due.split('-').reverse().slice(0, 2).join('.') + '.' : 'paid', cat: v.cat, tax: v.tax, status: 'review' } }); FN.tab = 'inv'; J.S.page === 'finance' ? J.refresh() : J.go('finance'); J.toast({ kind: 'ok', title: 'Invoice added', body: `${v.vendor} · ${J.eur(+v.amt)} · needs review` }); } });
J.dlg('sub', { page: 'finance', title: 'Add subscription', tool: 'add_subscription(name, price, cycle, next_renewal)', fields: [{ k: 'n', label: 'Service' }, { type: 'row', items: [{ k: 'p', label: 'Price €', type: 'number', step: '0.01' }, { k: 'c', label: 'Cycle', type: 'seg', opts: [['mo', 'Monthly'], ['yr', 'Yearly']], val: 'mo' }, { k: 'd', label: 'Next renewal', type: 'date', val: '2027-01-09' }] }], live: (v) => v.p ? `Per month <b>${J.eur(v.c === 'yr' ? v.p / 12 : +v.p)}</b> · per year <b>${J.eur(v.c === 'yr' ? +v.p : v.p * 12)}</b>` : '', async ok(v) { if (!v.n) return false; await apply({ entity: 'subscription', op: 'insert', data: { n: v.n, price: +v.p, cyc: v.c, next: v.d } }); FN.tab = 'subs'; J.refresh(); } });
J.dlg('fimport', { page: 'finance', title: 'Import bank CSV', sub: 'Matches transactions to invoices by amount and date. Nothing is sent anywhere.', tool: 'import_bank_csv(file, mapping)', fields: [{ k: 'bank', label: 'Bank format', type: 'select', opts: ['Sparkasse CSV-CAMT', 'DKB', 'N26', 'ING', 'Generic CSV'] }, { k: 'f', type: 'file', ph: 'Drop umsaetze.csv' }], live: () => 'Preview: 84 transactions · 6 matched to invoices · 3 new subscriptions detected', ok_label: 'Import', ok() { J.toast({ kind: 'ok', title: 'Bank CSV imported', body: '84 transactions · 6 matched · 3 subscriptions detected' }); } });
J.dlg('fexport', { page: 'finance', title: 'Export for accounting', tool: 'export_accounting(period, format)', fields: [{ k: 'p', label: 'Period', type: 'select', opts: ['December 2026', 'Q4 2026', 'Year 2026'] }, { k: 'f', label: 'Format', type: 'seg', opts: ['DATEV CSV', 'PDF summary', 'ZIP of receipts'], val: 'DATEV CSV' }], ok_label: 'Export', ok(v) { J.toast({ kind: 'ok', title: 'Export ready', body: `${v.p} · ${v.f} saved to Admin & Finanzen/research/exports/` }); } });
