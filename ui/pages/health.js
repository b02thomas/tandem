// Health & Sleep: today's numbers (entity `health`), supplements and recovery guardrails.
import { J } from '../core.js';
import { apply, one, read } from '../brain.js';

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
const bars = (vals, labels, max, target, col) => { const w = 460, h = 130, bw = w / vals.length; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto">${vals.map((v, i) => `<rect x="${i * bw + 8}" y="${h - v / max * h}" width="${bw - 16}" height="${v / max * h}" rx="4" fill="${v < 6.5 ? 'var(--amber)' : col}" opacity="${i === vals.length - 1 ? 1 : .7}"/><text x="${i * bw + bw / 2}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${labels[i]}</text><text x="${i * bw + bw / 2}" y="${h - v / max * h - 5}" text-anchor="middle" font-size="9.5" fill="var(--sub)">${J.num(v, 1)}</text>`).join('')}<line x1="0" x2="${w}" y1="${h - target / max * h}" y2="${h - target / max * h}" stroke="var(--green)" stroke-dasharray="4 4"/></svg>`; };
const line = (vals) => { const w = 460, h = 120, mn = Math.min(...vals) - .2, mx = Math.max(...vals) + .2; const pts = vals.map((v, i) => [i / (vals.length - 1) * (w - 20) + 10, h - (v - mn) / (mx - mn) * (h - 16) - 8]); return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2"/>${pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === pts.length - 1 ? 4 : 2.5}" fill="var(--accent)"/>`).join('')}<text x="${pts[0][0]}" y="${h - 1}" font-size="9.5" fill="var(--muted)">26 Nov</text><text x="${w - 10}" y="${h - 1}" text-anchor="end" font-size="9.5" fill="var(--muted)">today</text></svg>`; };
const bedPlot = (vals) => { const w = 460, h = 110, lo = 22.5, hi = 25.5, y = (v) => (v - lo) / (hi - lo) * h; return `<svg viewBox="0 0 ${w} ${h + 18}" style="width:100%;height:auto"><rect x="0" y="${y(22.75)}" width="${w}" height="${y(23.75) - y(22.75)}" fill="var(--green)" opacity=".12"/><text x="4" y="${y(22.75) + 11}" font-size="9.5" fill="var(--green)">target 23:15 ± 30 min</text>${vals.map((v, i) => { const x = i / (vals.length - 1) * (w - 40) + 20, ok = v >= 22.75 && v <= 23.75; return `<circle cx="${x}" cy="${y(v)}" r="6" fill="${ok ? 'var(--green)' : 'var(--amber)'}"/><text x="${x}" y="${h + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${J.health.sleepDays[i]}</text>`; }).join('')}</svg>`; };
J.page('health', {
  title: 'Health & Sleep', icon: 'heart', sub: () => J.health.watch ? 'Apple Watch via Apple Health · synced 14:02 · stored locally' : 'No watch connected · manual entry and file import',
  badge: () => J.health.sleep7?.length ? ({ v: '84%' }) : null,
  actions: () => !J.health.sleep7?.length ? '' : `<div class="seg sm"><button class="${J.health.watch ? 'on' : ''}" data-act="h-mode" data-v="1">${ic('activity', 12)}Watch</button><button class="${J.health.watch ? '' : 'on'}" data-act="h-mode" data-v="0">${ic('pencil', 12)}Manual</button></div><button class="btn sm" data-dlg="himport">${ic('upload', 13)}Import</button><button class="btn sm p" data-dlg="weight">${ic('scale', 13)}Log weight</button>`,
  askPh: 'e.g. “how did I sleep this week?” or “log 2 glasses of water”',
  render() {
    if (!J.health.sleep7?.length) return `<div class="card"><h3>Health log</h3><p class="small sub">${J.health.weight?.length ? 'Latest weight · ' + J.num(J.health.weight.at(-1), 1) + ' kg' : 'No measurements yet'}</p><button class="btn p" data-dlg="weight">Log weight</button></div>`;
    const H = J.health, man = !H.watch, last = H.sleep7[6];
    J.setCtx({ activeView: 'health', selection: null, readiness: 84, sleepH: last, weight7d: +H.avg7().toFixed(1) });
    const streak = (() => { let s = 0; for (let i = H.bed7.length - 1; i >= 0 && H.bed7[i] >= 22.75 && H.bed7[i] <= 23.75; i--) s++; return s; })();
    const tot = H.stages.reduce((a, s) => a + s[1], 0);
    const kpi = (l, v, d, logk) => `<div class="kpi"><div class="row"><span class="lbl sp">${l}</span>${man ? `<span class="pill">manual</span>` : ''}</div><div class="v">${v}</div><div class="row"><span class="d sp">${d}</span>${man && logk ? `<button class="btn xs" data-dlg="${logk}">+ Log</button>` : ''}</div></div>`;
    return `${man ? `<div class="card" style="margin-bottom:12px;box-shadow:0 0 0 1px var(--amber)"><div class="row">${ic('activity', 16)}<b class="sp" style="font-size:13px">No fitness watch connected</b><button class="btn sm" data-dlg="himport">${ic('upload', 12)}Import a file</button><button class="btn sm a" data-go="apps">Connect a watch</button></div><div class="small sub" style="margin-top:6px">Log values by hand or import an export (Apple Health XML, Garmin FIT, CSV). Charts work the same either way.</div></div>` : ''}
    <div class="grid g5" style="margin-bottom:12px">${kpi('Sleep', '7h 42m', 'Deep 1h 41m · REM 2h 00m', 'hsleep')}${kpi('HRV', '68 ms', '+4 vs 7-day avg', 'hvital')}${kpi('Resting HR', '51 bpm', '−1 vs 7-day avg', 'hvital')}${kpi('Readiness', '84%', 'Good, train as planned', null)}${kpi('Steps', J.num(H.steps), `${J.num(10000 - H.steps)} to 10,000`, 'hvital')}</div>
    <div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('moon', 15)}Sleep · last 7 nights</h3><span class="tiny muted">last night 23:18 – 07:18</span></div>
        <div class="stage-bar">${H.stages.map(([n, m, c]) => `<div style="width:${m / tot * 100}%;background:${c}" title="${n} ${J.mins(m)}">${m / tot > .12 ? `${n} ${J.mins(m)}` : ''}</div>`).join('')}</div>
        <div style="margin-top:12px">${bars(H.sleep7, H.sleepDays, 9, 7.5, 'var(--indigo)')}</div><div class="legend"><span><i style="background:var(--green);height:2px"></i>target 7.5 h</span><span><i style="background:var(--amber)"></i>under 6.5 h</span></div></div>
      <div class="card"><div class="card-h"><h3>${ic('clock', 15)}Sleep consistency</h3><span class="pill g">${streak}-day streak</span></div>${bedPlot(H.bed7)}
        <div class="small sub" style="margin-top:6px">Bedtime target 23:15 ± 30 min. Amber nights are outside the window.</div></div>
    </div>
    <div class="grid g2" style="margin-bottom:12px">
      <div class="card"><div class="card-h"><h3>${ic('scale', 15)}Body weight · 14 days</h3><button class="btn xs" data-dlg="weight">+ Log</button></div>${line(H.weight)}
        <div class="row small" style="margin-top:8px"><span class="sp">7-day average <b>${J.num(H.avg7(), 1)} kg</b> · −${J.num(H.weight[0] - H.weight[13], 1)} kg in 2 weeks</span><button class="btn xs" data-go="fitness" data-tab="nutrition">→ feeds TDEE ${J.num(J.fit.targets().kcal)} kcal</button></div></div>
      <div class="card"><div class="card-h"><h3>${ic('droplet', 15)}Today’s habits</h3><span class="tiny muted">each one is a tool the agent can call</span></div>
        <div class="row" style="margin-bottom:12px"><span class="sp"><span class="small med">Water</span> <span class="tiny muted">${J.num(H.water * .25, 2)} / ${J.num(H.waterGoal * .25, 1)} L</span><div class="water" style="margin-top:6px">${Array.from({ length: H.waterGoal }, (_, i) => `<i class="${i < H.water ? 'on' : ''}"></i>`).join('')}</div></span><button class="btn sm" data-act="h-water" data-v="-1">−</button><button class="btn sm a" data-act="h-water" data-v="1">+ 250 ml</button></div>
        <div class="small med" style="margin-bottom:6px">Supplements</div><div class="chips" style="margin-bottom:12px">${H.supps.map(([n, on], i) => `<button class="chip ${on ? 'on' : ''}" data-act="h-supp" data-i="${i}">${on ? ic('check', 11, 2.6) : ''}${esc(n)}</button>`).join('')}<button class="chip" data-dlg="supp">${ic('plus', 11)}Add</button></div>
        <div class="row"><span class="small med sp">Energy / mood</span><div class="mood">${[1, 2, 3, 4, 5].map((n) => `<button class="${H.mood === n ? 'on' : ''}" data-act="h-mood" data-v="${n}">${n}</button>`).join('')}</div></div></div>
    </div>
    <div class="card"><div class="card-h"><h3>${ic('shield', 15)}Recovery guardrails</h3><button class="btn xs" data-dlg="guard">${ic('plus', 11)}Guardrail</button></div>
      <table class="tbl"><tr><th>Guardrail</th><th>When</th><th>Tandem does</th><th>Today</th><th></th></tr>${H.guards.map((g, i) => `<tr><td><b>${esc(g.n)}</b></td><td class="sub">${esc(g.c)}</td><td class="sub">${esc(g.a)}</td><td>${g.on ? '<span class="pill g">clear</span>' : '<span class="pill">off</span>'}</td><td class="num"><button class="tog ${g.on ? 'on' : ''}" data-act="h-guard" data-i="${i}"></button></td></tr>`).join('')}</table></div>`;
  },
  context: () => `<div class="card"><div class="lbl" style="margin-bottom:8px">Data source</div><div class="col small" style="gap:7px">${J.health.watch ? `<div class="row">${J.tile('health', 16)}<span class="sp">Apple Health</span><span class="pill g">synced</span></div>` : `<div class="row">${ic('pencil', 14)}<span class="sp">Manual + import</span></div>`}<div class="row">${ic('lock', 13)}<span>Stored locally in ~/Tandem/Data/health.db</span></div><div class="row">${ic('dumbbell', 13)}<span>Weight → Fitness TDEE</span></div></div></div>`,
  ask(t) { const m = /(\d+)\s*(glas|glass)/i.exec(t); if (m) { const water = Math.min(J.health.waterGoal, J.health.water + +m[1]); health({ water }).then(J.refresh); return { html: `Logged ${m[1]} glasses. You’re at <b>${J.num(water * .25, 2)} L</b> of 3 L.`, steps: ['Updated habits'] }; } return { html: 'Average sleep this week: <b>7h 15m</b>. Two short nights (Fri 6.4 h, Mon 6.2 h); the guardrail kept Monday’s session light. Bedtime has been on target 6 nights in a row.', steps: ['Read 7 nights', 'Checked guardrails'] }; },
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
J.dlg('hsleep', { page: 'health', title: 'Log sleep', tool: 'log_sleep(bedtime, wake_time, quality_1_5)', fields: [{ type: 'row', items: [{ k: 'b', label: 'Bedtime', type: 'time', val: '23:15' }, { k: 'w', label: 'Wake', type: 'time', val: '07:00' }] }, { k: 'q', label: 'Quality', type: 'seg', opts: ['1', '2', '3', '4', '5'], val: '4' }], live: (v) => { const [bh, bm] = (v.b || '0:0').split(':').map(Number), [wh, wm] = (v.w || '0:0').split(':').map(Number); let m = (wh * 60 + wm) - (bh * 60 + bm); if (m < 0) m += 1440; return `Time in bed <b>${J.mins(m)}</b>`; }, ok() { J.toast({ kind: 'ok', title: 'Sleep logged' }); } });
J.dlg('hvital', { page: 'health', title: 'Log vitals', tool: 'log_vitals(hrv_ms?, resting_hr?, steps?)', fields: [{ type: 'row', items: [{ k: 'hrv', label: 'HRV ms', type: 'number' }, { k: 'rhr', label: 'Resting HR', type: 'number' }, { k: 'steps', label: 'Steps', type: 'number' }] }], ok() { J.toast({ kind: 'ok', title: 'Vitals logged' }); } });
J.dlg('himport', { page: 'health', title: 'Import health data', sub: 'Files are parsed on your Mac. Duplicates are skipped by timestamp.', tool: 'import_health(file, format, mapping)', fields: [{ k: 'fmt', label: 'Format', type: 'seg', opts: ['Apple Health XML', 'Garmin FIT', 'CSV'], val: 'Apple Health XML' }, { k: 'file', type: 'file', ph: 'Drop export.xml, .fit or .csv here' }], live: (v) => v.fmt === 'CSV' ? 'Column mapping: <b>date</b> → date · <b>weight_kg</b> → weight · <b>sleep_h</b> → sleep · <b>steps</b> → steps' : `Found (preview): 312 nights of sleep · 1,204 workouts · 96 weight entries`, ok_label: 'Import', ok() { J.toast({ kind: 'ok', title: 'Import finished', body: '312 nights · 1,204 workouts · 96 weights · 0 duplicates' }); } });
J.dlg('guard', { page: 'health', title: 'New recovery guardrail', sub: 'Guardrails only propose changes. You approve them.', tool: 'add_guardrail(metric, operator, value, action)', fields: [{ type: 'row', items: [{ k: 'm', label: 'Metric', type: 'select', opts: ['Sleep h', 'Readiness %', 'HRV ms', 'Resting HR', 'Bedtime'] }, { k: 'op', label: 'Is', type: 'select', opts: ['<', '>', 'drops by %'] }, { k: 'v', label: 'Value', type: 'number', val: 6 }] }, { k: 'a', label: 'Then Tandem', type: 'select', opts: ['Proposes a lighter workout', 'Protects the morning (no meetings)', 'Mentions it in the Daily Brief', 'Sends me a reminder'] }], async ok(v) { await apply({ entity: 'guardrail', op: 'insert', data: { n: `${v.m} ${v.op} ${v.v}`, c: `${v.m} ${v.op} ${v.v}`, a: v.a, on: true } }); J.refresh(); J.toast({ kind: 'guardrail', title: 'Guardrail added', body: `${v.m} ${v.op} ${v.v} → ${v.a}` }); } });
