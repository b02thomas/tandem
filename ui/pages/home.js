// Mission Control: a read-only view over the other pages' data.
import { J } from '../core.js';

const { ic, esc } = J;

J.page('home', {
  title: 'Mission Control', icon: 'home', sub: 'Wed, 9 Dec 2026 · Week 50 · your day across every category',
  askPh: 'Ask about your day… e.g. “what should I prep for tonight?”',
  actions: () => `<button class="btn sm" data-dlg="event">${ic('plus', 13)}Event</button><button class="btn sm" data-dlg="workout">${ic('plus', 13)}Workout</button><button class="btn sm" data-dlg="meal">${ic('plus', 13)}Meal</button>`,
  render() {
    const evs = (J.cal?.events || []).filter((e) => e.day === 2 && (e.rep || !e.wk)).sort((a, b) => a.start - b.start);
    const pri = J.inbox.threads.filter((t) => J.S.sources.includes(t.src) && J.bucket(t.score) !== 'noise' && t.unread).sort((a, b) => b.score - a.score).slice(0, 3);
    const fw = J.fit ? J.fit.weekStats() : { done: 3, goal: 6 };
    const nut = J.fit ? J.fit.dayTotals() : { kcal: 0 }, tgt = J.fit ? J.fit.targets() : { kcal: 2400 };
    const subs = J.fin ? J.fin.subsSoon() : [];
    const sug = J.auto ? J.auto.sugg.filter((s) => !s.gone) : [];
    return `
    <div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px">
      ${J.avatar(J.agents[0], 46)}
      <div class="sp"><div class="lbl">Daily brief · written by Tandem at 07:00</div><div style="font-size:15px;font-weight:600;margin:3px 0 4px;letter-spacing:-.01em">Guten Abend, Alex. Tonight is the Vorstandssitzung. Your prep note is ready.</div>
      <div class="small sub">2 mails need you · Readiness 84% · ${J.num(Math.max(0, tgt.kcal - nut.kcal))} kcal left today · Claude Pro renews in 3 days</div></div>
      ${J.cards ? `<button class="btn" data-go="ready">${ic('sparkles', 14)}Review ${J.cards.filter((c) => c.status === 'open').length} prepared</button>` : ''}<button class="btn a" data-go="chat" data-agent="jarvis">${ic('chat', 14)}Talk it through</button>
    </div>
    <div class="grid g3">
      <div class="card span2"><div class="card-h"><h3>${ic('calendar', 15)}Today</h3><button class="btn xs" data-go="calendar">Week view ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:6px">${evs.map((e) => `<div class="row" style="padding:8px 10px;border-radius:9px;background:var(--surface);box-shadow:0 0 0 1px var(--line)">
          <span class="mono tiny muted" style="width:86px">${J.hhmm(e.start)}–${J.hhmm(e.start + e.dur)}</span><span style="width:3px;height:26px;border-radius:2px;background:${J.cal.color(e.cat)}"></span>
          <span class="sp"><b style="font-size:12.5px">${esc(e.title)}</b><span class="tiny muted" style="display:block">${esc(e.loc || J.cal.catName(e.cat))}</span></span>
          ${e.hopIn ? `<button class="btn xs a" data-act="hop-in" data-e="${e.id}">${ic(e.hopIn.kind === 'map' ? 'pin' : 'video', 11)}Hop in</button>` : ''}<button class="btn xs" data-go="calendar" data-open="${e.id}">${ic('hop', 11)}Hop</button></div>`).join('') || '<div class="empty">Nothing today</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('heart', 15)}Readiness</h3><span class="pill g">Watch synced 14:02</span></div>
        <div class="row" style="gap:16px">${J.ring(.84, 92, '84%', 'ready', 'var(--green)')}<div class="col small" style="gap:5px"><span>${ic('moon', 13)} Sleep <b>7h 42m</b></span><span>${ic('activity', 13)} HRV <b>68 ms</b></span><span>${ic('heart', 13)} RHR <b>51 bpm</b></span></div></div>
        <div class="small sub" style="margin-top:10px">${ic('shield', 12)} Guardrails: all clear. No workout changes.</div></div>
      <div class="card"><div class="card-h"><h3>${ic('inbox', 15)}Priority inbox</h3><button class="btn xs" data-go="inbox">Open ${ic('arrow', 11)}</button></div>
        <div class="col" style="gap:4px">${pri.map((t) => `<button class="row" style="padding:7px 6px;border-radius:8px;width:100%" data-go="inbox" data-thread="${t.id}">${J.tile(t.src, 20)}<span class="sp" style="min-width:0"><b style="font-size:12px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.subj)}</b><span class="tiny muted">${esc(t.from)}${t.draft ? ' · draft ready' : ''}</span></span><span class="score ${t.score >= 70 ? 'hi' : ''}">${t.score}</span></button>`).join('')}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('dumbbell', 15)}Fitness · W50</h3><button class="btn xs" data-go="fitness">Open ${ic('arrow', 11)}</button></div>
        <div class="row" style="gap:16px">${J.ring(fw.done / fw.goal, 92, `${fw.done}/${fw.goal}`, 'sessions')}<div class="col small" style="gap:5px"><span>Next: <b>Thu · Lower Strength</b></span><span>${J.num(fw.km, 1)} / ${fw.kmGoal} km</span><span class="det">${ic('check', 10, 2.6)} kcal: ${J.num(nut.kcal)} / ${J.num(tgt.kcal)}</span></div></div></div>
      <div class="card"><div class="card-h"><h3>${ic('wallet', 15)}Finance & Admin</h3><button class="btn xs" data-go="finance">Open ${ic('arrow', 11)}</button></div>
        <div class="col small" style="gap:7px"><div class="row"><span class="dot y"></span><span class="sp">2 invoices need review</span><b>392,49 €</b></div>${subs.map((s) => `<div class="row"><span class="dot r"></span><span class="sp">${esc(s.name)} renews in ${s.days} days</span><b>${J.eur(s.price)}</b></div>`).join('')}</div></div>
      <div class="card span2"><div class="card-h"><h3>${ic('sparkles', 15)}Tandem suggests</h3><button class="btn xs" data-go="automations">All suggestions ${ic('arrow', 11)}</button></div>
        <div class="grid g2">${sug.slice(0, 2).map((s) => `<div class="sugg"><b style="font-size:12.5px">${esc(s.title)}</b><span class="small sub">${esc(s.why)}</span><div class="row"><button class="btn xs p" data-act="sugg-ok" data-s="${s.id}">Accept</button><button class="btn xs" data-act="sugg-no" data-s="${s.id}">Dismiss</button></div></div>`).join('') || '<div class="empty">No open suggestions.</div>'}</div></div>
      <div class="card"><div class="card-h"><h3>${ic('folder', 15)}Recently changed</h3></div>
        <div class="col small" style="gap:2px">${J.recent.map((r) => `<button class="recent" data-go="projects" data-p="${esc(r.p)}" data-file="${esc(r.file)}" data-line="${esc(r.line)}" title="Open at the changed line"><div class="row"><span class="mono tiny" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span><span class="tiny muted">${esc(r.t)}</span></div><div class="tiny muted">${esc(r.why)} · line ${r.line + 1}</div></button>`).join('')}</div></div>
    </div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Today at a glance</div><div class="col small" style="gap:6px"><div class="row"><span class="dot a"></span>3 events · next 19:00</div><div class="row"><span class="dot y"></span>2 drafts awaiting approval</div><div class="row"><span class="dot g"></span>Readiness 84%</div></div></div>`,
  ask: (t) => ({ html: 'Tonight: <b>Vorstandssitzung 19:00</b>. Prep from <span class="mono tiny">Verein/_context/satzung.md</span>: Beitrag stays 36 €, 2 open member questions (one draft is ready). Leave by 18:35 to arrive on time.', steps: ['Read Calendar · today', 'Read Verein folder', 'Checked Inbox drafts'] }),
  prd: {
    goal: 'One screen that answers “what matters today?” across calendar, inbox, fitness, health, finance and suggestions. It is the default home and the same summary feeds iPhone and CarPlay.',
    functions: ['Daily brief written by Tandem at a set time (default 07:00), refreshed on demand', 'Today timeline with Hop In / Hop buttons per event', 'Top 3 priority threads by deterministic score, with draft status', 'Readiness ring + guardrail status from Health & Sleep', 'Fitness week ring, next workout, kcal left (computed in code)', 'Finance: invoices to review + renewals within 7 days', 'Automation suggestions with Accept / Dismiss', 'Quick-add: Event, Workout, Meal'],
    data: ['Reads only. Every card is a view over the category stores', 'Daily brief stored as Markdown in the Second Brain (_context/daily/2026-12-09.md)'],
    notify: ['Brief ready (07:00, silent)', 'Cards animate in on load; counters update live'],
    context: ['activeView: "home"', 'selection: the card you clicked (event / thread / suggestion)'],
    decisions: ['Q1 → B: Mission Control replaces “Visual Map” as home'],
  },
});
