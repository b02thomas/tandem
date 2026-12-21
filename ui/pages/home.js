// Mission Control: a read-only view over the other pages' data.
import { J } from '../core.js';
import { request } from '../brain.js';
import { currentWeek } from './week.js';

const { ic, esc } = J;

let HEALTH_DATA = null;
let HEALTH_DISMISSED = false;
function checkHealth() {
  if (!J.isLive || HEALTH_DATA !== null) return;
  HEALTH_DATA = { loading: true, issues: [] };
  request('workspace.health', {}).then((res) => {
    HEALTH_DATA = res || { issues: [] };
    if (J.S.page === 'home' && HEALTH_DATA.issues?.length) J.refresh();
  }).catch(() => { HEALTH_DATA = { issues: [] }; });
}
J.act['dismiss-health'] = () => { HEALTH_DISMISSED = true; J.refresh(); };

J.page('home', {
  title: 'Mission Control', icon: 'home', sub: () => `${new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date())} · your day across every category`,
  askPh: 'Ask about your day… e.g. “what should I prep for tonight?”',
  actions: () => `<button class="btn sm" data-dlg="event">${ic('plus', 13)}Event</button><button class="btn sm" data-dlg="workout">${ic('plus', 13)}Workout</button><button class="btn sm" data-dlg="meal">${ic('plus', 13)}Meal</button>`,
  render() {
    const weekday = (new Date().getDay() + 6) % 7;
    const evs = (J.cal?.events || []).filter((e) => e.day === weekday && (e.rep || e.wk === currentWeek)).sort((a, b) => a.start - b.start);
    const pri = J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && J.bucket(t.score) !== 'noise' && t.unread).sort((a, b) => b.score - a.score).slice(0, 3);
    const fw = J.fit?.goals ? J.fit.weekStats() : null;
    const mealCount = J.fit ? Object.values(J.fit.meals).reduce((count, items) => count + items.length, 0) : 0;
    const nut = mealCount ? J.fit.dayTotals() : null;
    const tgt = J.fit?.profile && J.fit.weight() != null ? J.fit.targets() : null;
    const activeRuns = (J.lanes || []).filter((r) => ['running', 'waiting'].includes(r.status));
    const openCards = (J.cards || []).filter((c) => c.status === 'open');
    const health = J.health;
    const daily = J.daily?.last;
    const sleepH = daily?.sleep_min != null ? (daily.sleep_min / 60).toFixed(1) : health?.sleep7?.at(-1);
    const readinessVal = daily?.readiness ?? health?.readiness;
    const hrvVal = daily?.hrv_ms ?? health?.hrv;
    const stepsVal = daily?.steps ?? health?.steps;
    const hasHealth = !!(sleepH != null || readinessVal != null || hrvVal != null || (stepsVal != null && stepsVal > 0));
    checkHealth();
    const healthIssues = !HEALTH_DISMISSED && Array.isArray(HEALTH_DATA?.issues) ? HEALTH_DATA.issues : [];
    const healthBanner = healthIssues.length ? `<div class="card" style="margin-bottom:14px;border-left:3px solid var(--warn);display:flex;align-items:center;gap:12px"><div class="sp"><b style="font-size:13px">System check · ${healthIssues.length} item${healthIssues.length === 1 ? '' : 's'} need attention</b><div class="small sub" style="margin-top:2px">${healthIssues.map((i) => esc(i.message || i)).join(' · ')}</div></div><button class="btn xs" data-go="settings" data-tab="models">Settings</button><button class="ib sm" data-act="dismiss-health" title="Dismiss">${ic('x', 13)}</button></div>` : '';
    const reviewInvoices = (J.fin?.invoices || []).filter((i) => i.status === 'review');
    const subs = J.fin ? J.fin.subsSoon() : [];
    const sug = J.auto ? J.auto.sugg.filter((s) => !s.gone) : [];
    const top = J.topUpdates ? J.topUpdates() : []; // §22: the three most important unread updates
    return `
    ${healthBanner}
    <div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px">
      ${J.avatar(J.agents[0], 46)}
      <div class="sp"><div class="lbl">Daily brief · workspace data</div><div style="font-size:15px;font-weight:600;margin:3px 0 4px;letter-spacing:-.01em">${activeRuns.length ? `${activeRuns.length} agent run${activeRuns.length === 1 ? '' : 's'} active` : evs.length ? `${evs.length} calendar item${evs.length === 1 ? '' : 's'} today` : 'Your Tandem workspace is ready.'}</div>
      <div class="small sub">${openCards.length} prepared actions · ${pri.length} priority messages · ${activeRuns.length} active runs</div></div>
      <button class="btn" data-go="ready">${ic('sparkles', 14)}Review ${openCards.length} prepared</button><button class="btn a" data-go="chat" data-agent="${esc(J.agents.find((a) => a.pinned)?.id || J.agents[0]?.id || '')}">${ic('chat', 14)}Talk it through</button>
    </div>
    ${top.length ? `<div class="card" data-top-updates style="margin-bottom:14px"><div class="card-h"><h3>${ic('bell', 15)}Top updates</h3><button class="btn xs" data-go="updates">All updates ${ic('arrow', 11)}</button></div><div class="col" style="gap:6px">${top.map((n) => J.updateRow(n, true)).join('')}</div></div>` : ''}
    <div class="grid g3">
      <div class="card span2"><div class="card-h"><h3>${ic('calendar', 15)}Today</h3><button class="btn xs" data-go="calendar">Week view ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:6px">${evs.map((e) => `<div class="row" style="padding:8px 10px;border-radius:9px;background:var(--surface);box-shadow:0 0 0 1px var(--line)">
          <span class="mono tiny muted" style="width:86px">${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</span><span style="width:3px;height:26px;border-radius:2px;background:${J.cal.color(e.cat)}"></span>
          <span class="sp"><b style="font-size:12.5px">${esc(e.title)}</b><span class="tiny muted" style="display:block">${esc(e.loc || J.cal.catName(e.cat))}</span></span>
          ${e.hopIn ? `<button class="btn xs a" data-act="hop-in" data-e="${e.id}">${ic(e.hopIn.kind === 'map' ? 'pin' : 'video', 11)}Hop in</button>` : ''}<button class="btn xs" data-go="calendar" data-open="${e.id}">${ic('hop', 11)}Hop</button></div>`).join('') || '<div class="empty">Nothing today</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('heart', 15)}Readiness</h3>${health?.watch ? '<span class="pill g">Watch connected</span>' : '<span class="pill">Local records</span>'}</div>
        ${hasHealth ? `<div class="col small" style="gap:5px">${sleepH != null ? `<span>${ic('moon', 13)} Sleep <b>${esc(String(sleepH))} h</b></span>` : ''}${readinessVal != null ? `<span>${ic('activity', 13)} Readiness <b>${esc(String(readinessVal))}</b></span>` : ''}${hrvVal != null ? `<span>${ic('heart', 13)} HRV <b>${esc(String(hrvVal))} ms</b></span>` : ''}${stepsVal != null ? `<span>Steps <b>${J.num(stepsVal)}</b></span>` : ''}</div>` : '<div class="empty">No health records stored.</div>'}</div>
      <div class="card"><div class="card-h"><h3>${ic('inbox', 15)}Priority inbox</h3><button class="btn xs" data-go="inbox">Open ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:4px">${pri.map((t) => `<button class="row" style="padding:7px 6px;border-radius:8px;width:100%" data-go="inbox" data-thread="${t.id}">${J.tile(t.src, 20)}<span class="sp" style="min-width:0"><b style="font-size:12px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.subj)}</b><span class="tiny muted">${esc(t.from)}${t.draft ? ' · draft ready' : ''}</span></span><span class="score ${t.score >= 70 ? 'hi' : ''}">${t.score}</span></button>`).join('')}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('dumbbell', 15)}Fitness</h3><button class="btn xs" data-go="fitness">Open ${ic('arrow', 11)}</button></div>
        ${fw ? `<div class="row" style="gap:16px">${J.ring(fw.goal ? fw.done / fw.goal : 0, 92, `${fw.done}/${fw.goal}`, 'sessions')}<div class="col small" style="gap:5px"><span>${J.fit.workouts.length} workouts stored</span><span>${J.num(fw.km, 1)} km recorded</span>${nut && tgt ? `<span class="det">${ic('check', 10, 2.6)} kcal: ${J.num(nut.kcal)} / ${J.num(tgt.kcal)}</span>` : ''}</div></div>` : '<div class="empty">No fitness goals stored.</div>'}</div>
      <div class="card"><div class="card-h"><h3>${ic('wallet', 15)}Finance & Admin</h3><button class="btn xs" data-go="finance">Open ${ic('arrow', 11)}</button></div>
        <div class="col small" style="gap:7px">${reviewInvoices.length ? `<div class="row"><span class="dot y"></span><span class="sp">${reviewInvoices.length} invoices need review</span><b>${J.eur(reviewInvoices.reduce((sum, i) => sum + (i.amt || 0), 0))}</b></div>` : ''}${subs.map((s) => `<div class="row"><span class="dot r"></span><span class="sp">${esc(s.name)} renews in ${s.days} days</span><b>${J.eur(s.price)}</b></div>`).join('') || (!reviewInvoices.length ? '<div class="empty">No invoice or subscription records stored.</div>' : '')}</div></div>
      <div class="card span2"><div class="card-h"><h3>${ic('sparkles', 15)}Tandem suggests</h3><button class="btn xs" data-go="automations">All suggestions ${ic('arrow', 11)}</button></div>
        <div class="grid g2">${sug.slice(0, 2).map((s) => `<div class="sugg"><b style="font-size:12.5px">${esc(s.title)}</b><span class="small sub">${esc(s.why)}</span><div class="row"><button class="btn xs p" data-act="sugg-ok" data-s="${s.id}">Accept</button><button class="btn xs" data-act="sugg-no" data-s="${s.id}">Dismiss</button></div></div>`).join('') || '<div class="empty">No open suggestions.</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('folder', 15)}Recently changed</h3></div>
        <div class="col small" style="gap:2px">${J.recent.map((r) => `<button class="recent" data-go="projects" data-p="${esc(r.p)}" data-file="${esc(r.file)}" data-line="${esc(r.line)}" title="Open at the changed line"><div class="row"><span class="mono tiny" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span><span class="tiny muted">${esc(r.t)}</span></div><div class="tiny muted">${esc(r.why)} · line ${r.line + 1}</div></button>`).join('')}</div></div>
    </div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Today at a glance</div><div class="col small" style="gap:6px"><div class="row"><span class="dot a"></span>${(J.cal?.events || []).filter((e) => e.day === (new Date().getDay() + 6) % 7 && (e.rep || e.wk === currentWeek)).length} events</div><div class="row"><span class="dot y"></span>${(J.cards || []).filter((c) => c.status === 'open').length} prepared actions</div><div class="row"><span class="dot g"></span>${(J.lanes || []).filter((r) => ['running', 'waiting'].includes(r.status)).length} active runs</div></div></div>`,
  prd: {
    goal: 'One screen that answers “what matters today?” across calendar, inbox, fitness, health, finance and suggestions. It is the default home and the same summary feeds iPhone and CarPlay.',
    functions: ['Daily brief written by Tandem at a set time (default 07:00), refreshed on demand', 'Today timeline with Hop In / Hop buttons per event', 'Top 3 priority threads by deterministic score, with draft status', 'Readiness ring + guardrail status from Health & Sleep', 'Fitness week ring, next workout, kcal left (computed in code)', 'Finance: invoices to review + renewals within 7 days', 'Automation suggestions with Accept / Dismiss', 'Quick-add: Event, Workout, Meal'],
    data: ['Reads only. Every card is a view over the category stores', 'Daily brief stored as Markdown in the Second Brain (context/daily/2026-12-09.md)'],
    notify: ['Brief ready (07:00, silent)', 'Cards animate in on load; counters update live'],
    context: ['activeView: "home"', 'selection: the card you clicked (event / thread / suggestion)'],
    decisions: ['Q1 → B: Mission Control replaces “Visual Map” as home'],
  },
});
