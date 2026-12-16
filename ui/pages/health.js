// Health & Sleep: nights and vitals per day (entity `health_daily`, M20), today's habits (entity `health`),
// supplements and recovery guardrails.
import { J } from '../core.js';
import { apply, one, read, setSettings, setting } from '../brain.js';

const { ic, esc } = J;

// Today's health numbers (entity `health`, one row), supplements and recovery guardrails.
Object.defineProperty(J, 'health', {
  get: () => ({
    ...one('health', 'today'),
    supps: read('supplement').map((s) => [s.name, s.on]),
    guards: read('guardrail'),
    avg7() { const a = this.weight.slice(-7); return a.reduce((x, y) => x + y, 0) / a.length; },
  }),
});
const health = (data) => apply({ entity: 'health', op: 'update', id: 'today', data });

// One row per source and date (CONTRACTS §19). Per date the most trusted source wins and the others fill what it did
// not report; the order is data, not code.
const SOURCE_RANK = ['garmin', 'whoop', 'import', 'manual'];
const SOURCE_NAME = { garmin: 'Garmin Connect', whoop: 'WHOOP', import: 'File import', manual: 'Manual entry' };
const SOURCE_TILE = { garmin: 'garmin', whoop: 'whoop' };
const STAGES = [['Deep', 'deep_min', '#6366F1'], ['REM', 'rem_min', '#0EA5E9'], ['Light', 'light_min', '#94A3B8'], ['Awake', 'awake_min', '#F59E0B']];
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Local wall-clock time with its offset, like the synced rows (toISOString() would show 07:10 for 08:10 in Berlin).
const localIso = (d) => { const o = -d.getTimezoneOffset(), p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0'); return `${localDate(d)}T${d.toTimeString().slice(0, 8)}${o >= 0 ? '+' : '-'}${p(o / 60)}:${p(o % 60)}`; };
const rank = (source) => { const i = SOURCE_RANK.indexOf(source); return i < 0 ? SOURCE_RANK.length : i; };
const clock = (iso) => (typeof iso === 'string' && iso.length >= 16 ? iso.slice(11, 16) : null); // the source's wall clock
const dayLbl = (date) => new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
Object.defineProperty(J, 'daily', {
  get: () => {
    const byDate = new Map();
    for (const r of read('health_daily')) byDate.set(r.date, [...(byDate.get(r.date) || []), r]);
    const today = localDate(new Date());
    const days = [...byDate.entries()].filter(([date]) => date <= today).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, rows]) => {
      const ordered = [...rows].sort((a, b) => rank(a.source) - rank(b.source));
      return Object.assign({}, ...[...ordered].reverse(), { date, source: ordered[0].source, synced_at: ordered[0].synced_at });
    }).slice(-7);
    const avg = (k) => { const v = days.slice(0, -1).map((d) => d[k]).filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return { days, last: days.at(-1) || null, avg, sources: [...new Set(read('health_daily').map((r) => r.source))].sort((a, b) => rank(a) - rank(b)) };
  },
});
const readinessLbl = (r) => (r == null ? 'Not reported yet' : r >= 67 ? 'Good, train as planned' : r >= 34 ? 'Moderate, keep it easy' : 'Low, plan recovery');
const delta = (v, avg, unit) => (v == null || avg == null ? '7-day average not available' : `${v - avg >= 0 ? '+' : '−'}${J.num(Math.abs(v - avg))} ${unit} vs 7-day avg`);
const bedHour = (iso) => { const t = clock(iso); if (!t) return null; const h = +t.slice(0, 2) + +t.slice(3, 5) / 60; return h < 12 ? h + 24 : h; };
const manualDay = async (data) => {
  const d = new Date(), id = `manual:${localDate(d)}`, now = localIso(d);
  if (read('health_daily').some((r) => r.id === id)) await apply({ entity: 'health_daily', op: 'update', id, data: { ...data, synced_at: now } });
  else await apply({ entity: 'health_daily', op: 'insert', data: { id, date: localDate(new Date()), source: 'manual', ...data, synced_at: now } });
  J.refresh();
};
const bars = (vals, labels, max, target, col) => { const w = 460, h = 130, bw = w / vals.length; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto">${vals.map((v, i) => `<rect x="${i * bw + 8}" y="${h - v / max * h}" width="${bw - 16}" height="${v / max * h}" rx="4" fill="${v < target - 1 ? 'var(--amber)' : col}" opacity="${i === vals.length - 1 ? 1 : .7}"/><text x="${i * bw + bw / 2}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${labels[i]}</text><text x="${i * bw + bw / 2}" y="${h - v / max * h - 5}" text-anchor="middle" font-size="9.5" fill="var(--sub)">${J.num(v, 1)}</text>`).join('')}<line x1="0" x2="${w}" y1="${h - target / max * h}" y2="${h - target / max * h}" stroke="var(--green)" stroke-dasharray="4 4"/></svg>`; };
const line = (vals) => { const w = 460, h = 120, mn = Math.min(...vals) - .2, mx = Math.max(...vals) + .2; const pts = vals.map((v, i) => [i / (vals.length - 1) * (w - 20) + 10, h - (v - mn) / (mx - mn) * (h - 16) - 8]); return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2"/>${pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === pts.length - 1 ? 4 : 2.5}" fill="var(--accent)"/>`).join('')}<text x="${pts[0][0]}" y="${h - 1}" font-size="9.5" fill="var(--muted)">${vals.length} entries ago</text><text x="${w - 10}" y="${h - 1}" text-anchor="end" font-size="9.5" fill="var(--muted)">today</text></svg>`; };
// The target bedtime (setting `bedtime`, ± 30 min) as an hour after noon: 23:15 → 23.25, 00:30 → 24.5.
const bedTarget = () => { const [hh, mm] = String(setting('bedtime') || '23:15').split(':').map(Number); const h = hh + (mm || 0) / 60; return h < 12 ? h + 24 : h; };
const inWindow = (v) => Math.abs(v - bedTarget()) <= 0.5;
const bedPlot = (vals, labels) => { const t = bedTarget(), w = 460, h = 110, lo = t - 1.75, hi = t + 1.25, y = (v) => (v - lo) / (hi - lo) * h; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto"><rect x="0" y="${y(t - 0.5)}" width="${w}" height="${y(t + 0.5) - y(t - 0.5)}" fill="var(--green)" opacity=".12"/><text x="4" y="${y(t - 0.5) + 11}" font-size="9.5" fill="var(--green)">target ${esc(setting('bedtime'))} ± 30 min</text>${vals.map((v, i) => { const x = i / (vals.length - 1) * (w - 40) + 20, ok = inWindow(v); return `<circle cx="${x}" cy="${y(v)}" r="6" fill="${ok ? 'var(--green)' : 'var(--amber)'}"/><text x="${x}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${labels[i]}</text>`; }).join('')}</svg>`; };
// M21 (CONTRACTS §20): a new Health area starts with three ways in and the sleep targets the charts use.
const tileBtn = (icon, title, sub, attrs) => `<button class="card" style="text-align:left;cursor:pointer" ${attrs}><div class="row" style="margin-bottom:6px">${ic(icon, 16)}<b style="font-size:13px">${title}</b></div><div class="small sub">${sub}</div></button>`;
const healthStart = () => `<div class="grid g3" data-start="health" style="margin-bottom:12px">
    ${tileBtn('activity', 'Connect a watch', 'Garmin, WHOOP or Strava sync sleep, HRV, resting heart rate and steps.', 'data-go="apps"')}
    ${tileBtn('upload', 'Import a file', 'A CSV or JSON export from your watch or another app.', 'data-dlg="himport"')}
    ${tileBtn('pencil', 'Enter by hand', 'Weight, sleep and water, one entry at a time.', 'data-dlg="weight"')}</div>
  <div class="card"><div class="card-h"><h3>${ic('moon', 15)}Sleep targets</h3><span class="tiny muted">used by the sleep and bedtime charts</span></div>
    <div class="row" style="gap:12px;flex-wrap:wrap"><label class="fld"><span class="lbl">Sleep goal (hours)</span><input type="number" step="0.5" min="4" max="12" data-in="h-sleep-goal" value="${esc(String(setting('sleepGoalH')))}"></label>
    <label class="fld"><span class="lbl">Target bedtime</span><input type="time" data-in="h-bedtime" value="${esc(setting('bedtime'))}"></label>
    <button class="btn sm" data-dlg="hsleep">${ic('moon', 12)}Log last night</button></div></div>`;
J.inp['h-sleep-goal'] = (el) => { const v = +el.value; if (v >= 4 && v <= 12) setSettings({ sleepGoalH: v }); };
J.inp['h-bedtime'] = (el) => { if (/^\d{2}:\d{2}$/.test(el.value)) setSettings({ bedtime: el.value }); };
J.page('health', {
  title: 'Health & Sleep', icon: 'heart',
  sub: () => { const L = J.daily.last; return L ? `${SOURCE_NAME[L.source] || L.source} · synced ${clock(L.synced_at) || '—'} · stored locally` : 'No watch connected · manual entry and file import'; },
  badge: () => (J.daily.last?.readiness != null ? { v: `${J.daily.last.readiness}%` } : null),
  actions: () => !J.daily.days.length && !J.health.weight ? '' : `<div class="seg sm"><button class="${J.health.watch ? 'on' : ''}" data-act="h-mode" data-v="1">${ic('activity', 12)}Watch</button><button class="${J.health.watch ? '' : 'on'}" data-act="h-mode" data-v="0">${ic('pencil', 12)}Manual</button></div><button class="btn sm" data-dlg="himport">${ic('upload', 13)}Import</button><button class="btn sm p" data-dlg="weight">${ic('scale', 13)}Log weight</button>`,
  askPh: 'e.g. “how did I sleep this week?” or “log 2 glasses of water”',
  render() {
    const D = J.daily, H = J.health, L = D.last;
    const noNights = `<div class="card" data-empty="health-daily" style="margin-bottom:12px"><div class="row">${ic('moon', 16)}<b class="sp" style="font-size:13px">No sleep or recovery data yet</b><button class="btn sm a" data-go="apps">Connect Garmin or WHOOP</button><button class="btn sm" data-dlg="himport">${ic('upload', 12)}Import a file</button></div><div class="small sub" style="margin-top:6px">Nights, HRV, resting heart rate and readiness appear here after the first sync or import.</div></div>`;
    if (!D.days.length && !H.weight) return healthStart();
    const man = H.watch === false || !L;
    J.setCtx({ activeView: 'health', selection: null, readiness: L?.readiness ?? null, sleepH: L?.sleep_min != null ? +(L.sleep_min / 60).toFixed(1) : null, weight7d: H.weight?.length ? +H.avg7().toFixed(1) : null });
    const beds = D.days.map((d) => bedHour(d.bed_at)).filter((v) => v != null);
    const streak = (() => { let s = 0; for (let i = beds.length - 1; i >= 0 && inWindow(beds[i]); i--) s++; return s; })();
    const stages = L ? STAGES.map(([n, k, c]) => [n, L[k] || 0, c]).filter(([, m]) => m > 0) : [];
    const tot = stages.reduce((a, st) => a + st[1], 0);
    const sleepNights = D.days.filter((d) => d.sleep_min != null);
    const steps = L?.steps ?? H.steps;
    const kpi = (l, v, d, logk) => `<div class="kpi"><div class="row"><span class="lbl sp">${l}</span>${man ? `<span class="pill">manual</span>` : ''}</div><div class="v">${v}</div><div class="row"><span class="d sp">${d}</span>${man && logk ? `<button class="btn xs" data-dlg="${logk}">+ Log</button>` : ''}</div></div>`;
    return `${man ? `<div class="card" style="margin-bottom:12px;box-shadow:0 0 0 1px var(--amber)"><div class="row">${ic('activity', 16)}<b class="sp" style="font-size:13px">No fitness watch connected</b><button class="btn sm" data-dlg="himport">${ic('upload', 12)}Import a file</button><button class="btn sm a" data-go="apps">Connect a watch</button></div><div class="small sub" style="margin-top:6px">Log values by hand or import an export (Apple Health XML, Garmin FIT, CSV). Charts work the same either way.</div></div>` : ''}
    ${L ? `<div class="grid g5" style="margin-bottom:12px" data-kpis="${esc(L.date)}">${kpi('Sleep', L.sleep_min != null ? J.mins(L.sleep_min) : '—', L.deep_min != null || L.rem_min != null ? `Deep ${J.mins(L.deep_min || 0)} · REM ${J.mins(L.rem_min || 0)}` : 'Stages not reported', 'hsleep')}${kpi('HRV', L.hrv_ms != null ? `${J.num(L.hrv_ms)} ms` : '—', delta(L.hrv_ms, D.avg('hrv_ms'), 'ms'), 'hvital')}${kpi('Resting HR', L.rhr_bpm != null ? `${L.rhr_bpm} bpm` : '—', delta(L.rhr_bpm, D.avg('rhr_bpm'), 'bpm'), 'hvital')}${kpi('Readiness', L.readiness != null ? `${L.readiness}%` : '—', readinessLbl(L.readiness), null)}${kpi('Steps', steps != null ? J.num(steps) : '—', steps != null ? (steps >= 10000 ? 'Goal reached' : `${J.num(10000 - steps)} to 10,000`) : 'Not reported', 'hvital')}</div>` : ''}
    ${sleepNights.length ? `<div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('moon', 15)}Sleep · last ${sleepNights.length === 1 ? 'night' : `${sleepNights.length} nights`}</h3><span class="tiny muted">${clock(L?.bed_at) && clock(L?.wake_at) ? `last night ${clock(L.bed_at)} – ${clock(L.wake_at)}` : ''}</span></div>
        ${tot ? `<div class="stage-bar">${stages.map(([n, m, c]) => `<div style="width:${m / tot * 100}%;background:${c}" title="${n} ${J.mins(m)}">${m / tot > .12 ? `${n} ${J.mins(m)}` : ''}</div>`).join('')}</div>` : ''}
        <div style="margin-top:12px">${bars(sleepNights.map((d) => d.sleep_min / 60), sleepNights.map((d) => dayLbl(d.date)), Math.max(9, setting('sleepGoalH') + 1), setting('sleepGoalH'), 'var(--indigo)')}</div><div class="legend"><span><i style="background:var(--green);height:2px"></i>target ${J.num(setting('sleepGoalH'), 1)} h</span><span><i style="background:var(--amber)"></i>under ${J.num(setting('sleepGoalH') - 1, 1)} h</span></div></div>
      <div class="card"><div class="card-h"><h3>${ic('clock', 15)}Sleep consistency</h3><span class="pill g">${streak}-day streak</span></div>${beds.length > 1 ? bedPlot(beds, D.days.filter((d) => bedHour(d.bed_at) != null).map((d) => dayLbl(d.date))) : '<div class="small sub">Bedtimes appear after two nights.</div>'}
        <div class="small sub" style="margin-top:6px">Bedtime target ${esc(setting('bedtime'))} ± 30 min. Amber nights are outside the window.</div></div>
    </div>` : noNights}
    ${H.weight?.length ? `<div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('scale', 15)}Body weight</h3><button class="btn xs" data-dlg="weight">+ Log</button></div>${line(H.weight)}
        <div class="row small" style="margin-top:8px"><span class="sp">7-day average <b>${J.num(H.avg7(), 1)} kg</b> · ${H.weight.length > 1 ? `${H.weight.at(-1) > H.weight[0] ? '+' : '−'}${J.num(Math.abs(H.weight.at(-1) - H.weight[0]), 1)} kg over ${H.weight.length} entries` : 'first entry'}</span><button class="btn xs" data-go="fitness" data-tab="nutrition">→ feeds TDEE ${J.num(J.fit.targets().kcal)} kcal</button></div></div>
      <div class="card"><div class="card-h"><h3>${ic('droplet', 15)}Today’s habits</h3><span class="tiny muted">each one is a tool the agent can call</span></div>
        <div class="row" style="margin-bottom:12px"><span class="sp"><span class="small med">Water</span> <span class="tiny muted">${J.num(H.water * .25, 2)} / ${J.num(H.waterGoal * .25, 1)} L</span><div class="water" style="margin-top:6px">${Array.from({ length: H.waterGoal }, (_, i) => `<i class="${i < H.water ? 'on' : ''}"></i>`).join('')}</div></span><button class="btn sm" data-act="h-water" data-v="-1">−</button><button class="btn sm a" data-act="h-water" data-v="1">+ 250 ml</button></div>
        <div class="small med" style="margin-bottom:6px">Supplements</div><div class="chips" style="margin-bottom:12px">${H.supps.map(([n, on], i) => `<button class="chip ${on ? 'on' : ''}" data-act="h-supp" data-i="${i}">${on ? ic('check', 11, 2.6) : ''}${esc(n)}</button>`).join('')}<button class="chip" data-dlg="supp">${ic('plus', 11)}Add</button></div>
        <div class="row"><span class="small med sp">Energy / mood</span><div class="mood">${[1, 2, 3, 4, 5].map((n) => `<button class="${H.mood === n ? 'on' : ''}" data-act="h-mood" data-v="${n}">${n}</button>`).join('')}</div></div></div>
    </div>` : ''}
    <div class="card"><div class="card-h"><h3>${ic('shield', 15)}Recovery guardrails</h3><button class="btn xs" data-dlg="guard">${ic('plus', 11)}Guardrail</button></div>
      <table class="tbl"><tr><th>Guardrail</th><th>When</th><th>Tandem does</th><th>Today</th><th></th></tr>${H.guards.map((g, i) => `<tr><td><b>${esc(g.n)}</b></td><td class="sub">${esc(g.c)}</td><td class="sub">${esc(g.a)}</td><td>${g.on ? '<span class="pill g">clear</span>' : '<span class="pill">off</span>'}</td><td class="num"><button class="tog ${g.on ? 'on' : ''}" data-act="h-guard" data-i="${i}"></button></td></tr>`).join('')}</table></div>`;
  },
  context: () => { const D = J.daily; return `<div class="card"><div class="lbl" style="margin-bottom:8px">Data source</div><div class="col small" style="gap:7px">${D.sources.length ? D.sources.map((src) => `<div class="row" data-source="${esc(src)}">${SOURCE_TILE[src] ? J.tile(SOURCE_TILE[src], 16) : ic(src === 'manual' ? 'pencil' : 'upload', 14)}<span class="sp">${esc(SOURCE_NAME[src] || src)}</span>${src === D.last?.source ? `<span class="pill g">synced ${esc(clock(D.last.synced_at) || '')}</span>` : ''}</div>`).join('') : `<div class="row">${ic('pencil', 14)}<span class="sp">Manual + import</span></div>`}<div class="row">${ic('lock', 13)}<span>Stored locally in ~/Tandem/Data/tandem.db</span></div><div class="row">${ic('dumbbell', 13)}<span>Weight → Fitness TDEE</span></div></div></div>`; },
  ask(t) { const m = /(\d+)\s*(glas|glass)/i.exec(t); if (m) { const water = Math.min(J.health.waterGoal, J.health.water + +m[1]); health({ water }).then(J.refresh); return { html: `Logged ${m[1]} glasses. You’re at <b>${J.num(water * .25, 2)} L</b> of 3 L.`, steps: ['Updated habits'] }; } const nights = J.daily.days.filter((d) => d.sleep_min != null); if (!nights.length) return { html: 'No nights are stored yet. Connect Garmin or WHOOP in Connected Apps, or import a file.', steps: ['Read health_daily'] }; const avg = nights.reduce((a, d) => a + d.sleep_min, 0) / nights.length, short = nights.filter((d) => d.sleep_min < 390); return { html: `Average sleep over ${nights.length} night${nights.length === 1 ? '' : 's'}: <b>${J.mins(avg)}</b>.${short.length ? ` Short nights: ${short.map((d) => `${dayLbl(d.date)} ${J.num(d.sleep_min / 60, 1)} h`).join(', ')}.` : ' No night under 6.5 h.'}`, steps: [`Read ${nights.length} nights`] }; },
  prd: {
    goal: 'Recovery and daily health in one place. With a watch the data syncs automatically and is stored and charted locally; without one, manual entry and file import produce the same charts.',
    functions: ['Watch or manual mode (Apple Health, Garmin, Whoop/Oura via Connected Apps)', 'Sleep stages, 7-night chart with target, bedtime consistency + streak', 'HRV, resting HR, readiness, steps', 'Body weight trend; 7-day average feeds the Fitness calorie target', 'Habits: water, supplements, energy/mood (each a tool for voice)', 'Recovery guardrails that can move workouts or protect focus (always ask first)', 'Import: Apple Health export.xml, Garmin FIT, CSV'],
    data: ['Local SQLite health.db; nothing leaves the Mac', 'Daily summary line written to the Daily Brief'],
    notify: ['Guardrail fired → banner + proposed change', 'Water/supplement reminders (optional)'],
    context: ['readiness, last sleep, 7-day weight average'],
    decisions: ['Q6 → A + watch sync or manual import'],
  },
});
J.act['h-mode'] = async (el) => { await health({ watch: el.dataset.v === '1' }); J.refresh(); };
J.act['h-water'] = async (el) => { await health({ water: Math.max(0, Math.min(J.health.waterGoal, J.health.water + +el.dataset.v)) }); J.refresh(); if (J.health.water === J.health.waterGoal) J.toast({ kind: 'ok', title: 'Water goal reached', body: '3 L today.' }); };
J.act['h-supp'] = async (el) => { const s = read('supplement')[+el.dataset.i]; await apply({ entity: 'supplement', op: 'update', id: s.id, data: { on: !s.on } }); J.refresh(); };
J.act['h-mood'] = async (el) => { await health({ mood: +el.dataset.v }); J.refresh(); };
J.act['h-guard'] = async (el) => { const g = J.health.guards[+el.dataset.i]; await apply({ entity: 'guardrail', op: 'update', id: g.id, data: { on: !g.on } }); J.refresh(); };
J.dlg('weight', {
  page: 'health', title: 'Log weight', sub: 'Your latest seven entries determine the average.', tool: 'log_weight(kg, date)',
  fields: () => [{ k: 'kg', label: 'kg', type: 'number', step: '0.1', val: J.health.weight?.at(-1) ?? '' }],
  live: (v) => {
    if (!(+v.kg > 0)) return 'Enter a weight in kilograms.';
    const entries = [...(J.health.weight || []).slice(-6), +v.kg];
    return `New average <b>${J.num(entries.reduce((x, y) => x + y, 0) / entries.length, 2)} kg</b>`;
  },
  async ok(v) {
    if (!(+v.kg > 0)) return false;
    if (J.health.weight) await health({ weight: [...J.health.weight.slice(-6), +v.kg] });
    else await apply({ entity: 'health', op: 'insert', data: {
      id: 'today', watch: false, sleep7: [], sleepDays: [], stages: [], bed7: [],
      weight: [+v.kg], water: 0, waterGoal: 0, steps: 0, mood: 0,
    } });
    J.refresh();
    J.toast({ kind: 'ok', title: 'Weight logged', body: `${v.kg} kg · avg ${J.num(J.health.avg7(), 1)} kg` });
  },
});
J.dlg('supp', { page: 'health', title: 'Add supplement', tool: 'add_supplement(name, dose, time)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. Zink' }, { type: 'row', items: [{ k: 'd', label: 'Dose', ph: '25 mg' }, { k: 't', label: 'Time', type: 'select', opts: ['Morning', 'Midday', 'Evening'] }] }], ok(v) { if (!v.n) return false; apply({ entity: 'supplement', op: 'insert', data: { name: `${v.n} ${v.d}`.trim(), on: false } }).then(J.refresh); } });
J.dlg('hsleep', { page: 'health', title: 'Log sleep', tool: 'log_sleep(bedtime, wake_time, quality_1_5)', fields: [{ type: 'row', items: [{ k: 'b', label: 'Bedtime', type: 'time', val: '23:15' }, { k: 'w', label: 'Wake', type: 'time', val: '07:00' }] }, { k: 'q', label: 'Quality', type: 'seg', opts: ['1', '2', '3', '4', '5'], val: '4' }], live: (v) => { const [bh, bm] = (v.b || '0:0').split(':').map(Number), [wh, wm] = (v.w || '0:0').split(':').map(Number); let m = (wh * 60 + wm) - (bh * 60 + bm); if (m < 0) m += 1440; return `Time in bed <b>${J.mins(m)}</b>`; }, async ok(v) { const [bh, bm] = (v.b || '0:0').split(':').map(Number), [wh, wm] = (v.w || '0:0').split(':').map(Number); let m = (wh * 60 + wm) - (bh * 60 + bm); if (m < 0) m += 1440; await manualDay({ sleep_min: m }); J.toast({ kind: 'ok', title: 'Sleep logged', body: J.mins(m) }); } });
J.dlg('hvital', { page: 'health', title: 'Log vitals', tool: 'log_vitals(hrv_ms?, resting_hr?, steps?)', fields: [{ type: 'row', items: [{ k: 'hrv', label: 'HRV ms', type: 'number' }, { k: 'rhr', label: 'Resting HR', type: 'number' }, { k: 'steps', label: 'Steps', type: 'number' }] }], async ok(v) { const data = Object.fromEntries([['hrv_ms', v.hrv], ['rhr_bpm', v.rhr], ['steps', v.steps]].filter(([, x]) => x !== '' && +x > 0).map(([k, x]) => [k, k === 'hrv_ms' ? +x : Math.round(+x)])); if (!Object.keys(data).length) return false; await manualDay(data); J.toast({ kind: 'ok', title: 'Vitals logged' }); } });
J.dlg('himport', { page: 'health', title: 'Import health data', sub: 'Files are parsed on your Mac. Duplicates are skipped by timestamp.', tool: 'import_health(file, format, mapping)', fields: [{ k: 'fmt', label: 'Format', type: 'seg', opts: ['Apple Health XML', 'Garmin FIT', 'CSV'], val: 'Apple Health XML' }, { k: 'file', type: 'file', ph: 'Drop export.xml, .fit or .csv here' }], live: (v) => v.fmt === 'CSV' ? 'Column mapping: <b>date</b> → date · <b>weight_kg</b> → weight · <b>sleep_h</b> → sleep · <b>steps</b> → steps' : `Found (preview): 312 nights of sleep · 1,204 workouts · 96 weight entries`, ok_label: 'Import', ok() { J.toast({ kind: 'ok', title: 'Import finished', body: '312 nights · 1,204 workouts · 96 weights · 0 duplicates' }); } });
J.dlg('guard', { page: 'health', title: 'New recovery guardrail', sub: 'Guardrails only propose changes. You approve them.', tool: 'add_guardrail(metric, operator, value, action)', fields: [{ type: 'row', items: [{ k: 'm', label: 'Metric', type: 'select', opts: ['Sleep h', 'Readiness %', 'HRV ms', 'Resting HR', 'Bedtime'] }, { k: 'op', label: 'Is', type: 'select', opts: ['<', '>', 'drops by %'] }, { k: 'v', label: 'Value', type: 'number', val: 6 }] }, { k: 'a', label: 'Then Tandem', type: 'select', opts: ['Proposes a lighter workout', 'Protects the morning (no meetings)', 'Mentions it in the Daily Brief', 'Sends me a reminder'] }], async ok(v) { await apply({ entity: 'guardrail', op: 'insert', data: { n: `${v.m} ${v.op} ${v.v}`, c: `${v.m} ${v.op} ${v.v}`, a: v.a, on: true } }); J.refresh(); J.toast({ kind: 'guardrail', title: 'Guardrail added', body: `${v.m} ${v.op} ${v.v} → ${v.a}` }); } });
