// Fitness: workouts, meals, foods, templates, goals and the profile; all numbers are computed in code.
import { J } from '../core.js';
import { apply, one, read, request } from '../brain.js';
import { DAYS } from './week.js';

const { ic, esc, $ } = J;

// The real current ISO week (M20): its Monday–Sunday dates, today's index, its number and the next one. Workouts carry
// their date since migration 006; a workout from another week is not part of this week's plan or goals.
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dm = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
function isoWeek(monday) {
  const thu = new Date(monday); thu.setDate(monday.getDate() + 3);
  const jan4 = new Date(thu.getFullYear(), 0, 4);
  return { year: thu.getFullYear(), n: 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7) };
}
function week(now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
  const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i, 12));
  const next = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7, 12);
  const { year, n } = isoWeek(monday), nx = isoWeek(next);
  const span = days[0].getMonth() === days[6].getMonth() ? `${days[0].getDate()}–${dm(days[6])}` : `${dm(days[0])} – ${dm(days[6])}`;
  return { days, dates: days.map(localDate), today: (now.getDay() + 6) % 7, n, year, label: `Week ${n} · ${span}`, key: `${year}-w${String(n).padStart(2, '0')}`, next: nx.n, nextKey: `${nx.year}-W${String(nx.n).padStart(2, '0')}` };
}
const dayDate = (w, W = week()) => (w.date ? new Date(`${w.date}T12:00:00`) : W.days[w.day]);
// Where a synced workout came from (CONTRACTS §19 `workout.source`); a manual one has none.
const SOURCE_APP = { garmin: 'garmin', strava: 'strava', whoop: 'whoop' };
const SPORTS = { strength: ['Strength', 'dumbbell', '#6366F1'], run: ['Run', 'run', '#10B981'], cycling: ['Cycling', 'bike', '#F59E0B'], swim: ['Swim', 'waves', '#0EA5E9'], team: ['Team sport', 'ball', '#EC4899'], mobility: ['Mobility', 'stretch', '#14B8A6'], custom: ['Custom', 'activity', '#A1A1AA'] };
// The food database (entity `food`, values per 100 g) as the [name, kcal, protein, carbs, fat] lookup the page uses.
const FOOD = () => Object.fromEntries(read('food').map((x) => [x.id, [x.name, x.kcal, x.p, x.c, x.f]]));
const ALIAS = { hähnchen: 'chicken', chicken: 'chicken', huhn: 'chicken', reis: 'rice', rice: 'rice', hafer: 'oats', haferflocken: 'oats', oats: 'oats', skyr: 'skyr', banane: 'banana', banana: 'banana', ei: 'eggs', eier: 'eggs', eggs: 'eggs', lachs: 'salmon', salmon: 'salmon', whey: 'whey', protein: 'whey', brokkoli: 'broccoli', broccoli: 'broccoli', brot: 'bread', bread: 'bread', erdnussbutter: 'pb', öl: 'oil', olivenöl: 'oil' };
// A day's meals as { meal: [[food, grams], …] } from the logged items (entity `meal_item`).
const MEALS = ['Frühstück', 'Mittag', 'Snack', 'Abend'];
const meals = () => { const out = Object.fromEntries(MEALS.map((m) => [m, []])); for (const r of read('meal_item')) (out[r.meal] ||= []).push([r.food, r.g]); return out; };
const mealRow = (meal, i) => read('meal_item').filter((r) => r.meal === meal)[i];
J.fit = {
  get workouts() { const W = week(); return read('workout').filter((w) => !w.date || W.dates.includes(w.date)); },
  get goals() { return one('fitness_goals', 'week'); },
  get profile() { return one('fitness_profile', 'me'); },
  get meals() { return meals(); },
  get templates() { return read('workout_template'); },
  vol: (w) => (w.ex || []).reduce((a, [, s, r, kg]) => a + s * r * kg, 0),
  weekStats() { const d = this.workouts.filter((w) => w.done); return { done: d.length, goal: this.goals.sessions, km: d.reduce((a, w) => a + (w.km || 0), 0), kmGoal: this.goals.km, vol: d.reduce((a, w) => a + this.vol(w), 0), min: d.reduce((a, w) => a + w.dur, 0) }; },
  weight: () => (J.health?.weight?.length ? J.health.avg7() : null), // no made-up weight: callers check for an entry
  calc() { const p = this.profile, w = this.weight(); const bmr = 10 * w + 6.25 * p.h - 5 * p.age + (p.sex === 'm' ? 5 : -161); const tdee = bmr * p.act; const adj = { cut: -400, maintain: 0, bulk: 300 }[p.goal]; const kcal = tdee + adj; const prot = 2 * w, fat = .9 * w, carbs = (kcal - prot * 4 - fat * 9) / 4; return { w, bmr, tdee, adj, kcal, prot, fat, carbs }; },
  targets() { const c = this.calc(); return { kcal: Math.round(c.kcal), prot: Math.round(c.prot), carbs: Math.round(c.carbs), fat: Math.round(c.fat) }; },
  item: (f, g) => { const x = FOOD()[f]; return { kcal: x[1] * g / 100, p: x[2] * g / 100, c: x[3] * g / 100, f: x[4] * g / 100 }; },
  sum(items) { return items.reduce((a, [f, g]) => { const i = this.item(f, g); return { kcal: a.kcal + i.kcal, p: a.p + i.p, c: a.c + i.c, f: a.f + i.f }; }, { kcal: 0, p: 0, c: 0, f: 0 }); },
  dayTotals() { return this.sum(Object.values(this.meals).flat()); },
};
const pace = (w) => w.km ? (w.sport === 'cycling' ? `${J.num(w.km / (w.dur / 60), 1)} km/h` : (() => { const s = w.dur * 60 / w.km; return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} /km`; })()) : '';
const FS = { tab: 'week', sel: 'w1' };
const goalCard = (l, v, g, fmt, sub) => `<div class="kpi"><span class="lbl">${l}</span><div class="v">${fmt(v)} <span class="small muted" style="font-weight:400">/ ${fmt(g)}</span></div><div class="bar ${v >= g ? 'g' : ''}"><i style="width:${Math.min(100, v / g * 100)}%"></i></div><span class="d">${sub}</span></div>`;
function workoutDetail(w) {
  const [sn, si, sc] = SPORTS[w.sport] || SPORTS.custom;
  let body = '';
  if (w.ex?.length) body = `<table class="tbl"><tr><th>Exercise</th><th class="num">Sets × Reps</th><th class="num">kg</th><th class="num">RPE</th><th class="num">Last time</th><th class="num">Volume</th></tr>${w.ex.map(([n, s, r, kg, rpe, prev]) => `<tr><td><b>${esc(n)}</b></td><td class="num">${esc(s)} × ${esc(r)}</td><td class="num">${kg ? esc(kg) : 'BW'}</td><td class="num">${rpe ? esc(rpe) : '–'}</td><td class="num">${prev ? `${esc(prev)} kg ${kg > prev ? `<span class="grn">▲ ${J.num(kg - prev, 1)}</span>` : ''}` : '–'}</td><td class="num mono">${kg ? J.num(s * r * kg) : '–'}</td></tr>`).join('')}<tr><td colspan="5"><b>Total volume</b> <span class="det">${ic('check', 10, 2.6)}computed in code</span></td><td class="num mono"><b>${J.num(J.fit.vol(w))} kg</b></td></tr></table>`;
  else if (w.km) body = `<div class="grid g4">${[['Distance', `${J.num(w.km, 1)} km`], ['Duration', J.mins(w.dur)], [w.sport === 'cycling' ? 'Speed' : 'Pace', pace(w)], ['Heart rate', w.hr ? `${w.hr} bpm${w.zone ? ` · Z${w.zone}` : ''}` : w.zone ? `Plan: Z${w.zone}` : '–']].map(([a, b]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:18px">${b}</div></div>`).join('')}</div>`;
  else body = `<div class="grid g3">${[['Duration', J.mins(w.dur)], ['Effort', w.rpe ? `RPE ${w.rpe}` : 'easy'], ['Type', sn]].map(([a, b]) => `<div class="kpi"><span class="lbl">${a}</span><div class="v" style="font-size:18px">${b}</div></div>`).join('')}</div>`;
  return `<div class="card" style="margin-top:12px"><div class="card-h"><h3><span class="sport" style="width:26px;height:26px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;background:${sc}22;color:${sc}">${ic(si, 14)}</span>${esc(w.title)} <span class="tiny muted" style="font-weight:400">· ${DAYS[w.day]} ${dm(dayDate(w))} · ${J.mins(w.dur)}${SOURCE_APP[w.source] ? ` · from ${esc(J.APPS[SOURCE_APP[w.source]].name)}` : ''}</span></h3>
    <div class="row"><span class="pill ${w.done ? 'g' : ''}">${w.done ? 'Done' : 'Planned'}</span><button class="btn xs" data-act="fit-done" data-w="${w.id}">${w.done ? 'Mark planned' : 'Mark done'}</button><button class="btn xs" data-act="fit-dup" data-w="${w.id}">Copy to next week</button><button class="ib sm" data-act="fit-x">${ic('x', 13)}</button></div></div>${body}</div>`;
}
function weekTab() {
  const st = J.fit.weekStats(), g = J.fit.goals;
  const mix = Object.keys(SPORTS).map((k) => [k, J.fit.workouts.filter((w) => w.sport === k).reduce((a, w) => a + w.dur, 0)]).filter(([, m]) => m);
  const tot = mix.reduce((a, [, m]) => a + m, 0);
  const sel = J.fit.workouts.find((w) => w.id === FS.sel), W = week(), TODAY = W.today;
  return `<div class="grid g4" style="margin-bottom:12px">${goalCard('Sessions', st.done, g.sessions, (x) => x, `${g.sessions - st.done} left this week`)}${goalCard('Distance', st.km, g.km, (x) => J.num(x, 1) + ' km', 'Run + cycling + swim')}${goalCard('Strength volume', st.vol, g.vol, (x) => J.num(x / 1000, 1) + ' t', 'Σ sets × reps × kg')}${goalCard('Active time', st.min, g.min, J.mins, 'Done sessions')}</div>
    <div class="card"><div class="card-h"><h3>${ic('calendar', 15)}${esc(W.label)}</h3><div class="row"><span class="tiny muted">Synced to <span class="mono">context/fitness/${esc(W.key)}.md</span></span><button class="btn xs" data-dlg="template">Save week as template</button></div></div>
      <div class="days">${[...J.fit.workouts].sort((a, b) => a.day - b.day || String(a.start_at || '').localeCompare(String(b.start_at || ''))).map((w) => { const [sn, si, sc] = SPORTS[w.sport] || SPORTS.custom; return `<div class="day ${w.id === FS.sel ? 'on' : ''} ${w.day === TODAY ? 'today' : ''}" data-act="fit-sel" data-w="${w.id}" ${w.source ? `data-source="${esc(w.source)}"` : ''} role="button" tabindex="0"><div class="dn"><span>${DAYS[w.day].toUpperCase()} ${dayDate(w, W).getDate()}</span>${SOURCE_APP[w.source] ? `<span title="Synced from ${esc(J.APPS[SOURCE_APP[w.source]].name)}">${J.tile(SOURCE_APP[w.source], 14)}</span>` : ''}<button class="chk ${w.done ? 'on' : ''}" data-act="fit-done" data-w="${w.id}" title="${w.done ? 'Done' : 'Mark done'}">${ic('check', 12, 3)}</button></div><span class="sport" style="color:${sc}">${ic(si, 16)}</span><div class="wt">${esc(w.title)}</div><div class="wm">${w.km ? `${J.num(w.km, 1)} km · ` : ''}${J.mins(w.dur)}${w.ex ? ` · ${w.ex.length} exercises` : ''}</div><span class="pill ${w.done ? 'g' : w.day === TODAY ? 'a' : ''}" style="margin-top:auto;align-self:flex-start">${w.done ? 'Done' : w.day < TODAY ? 'Missed' : w.day === TODAY ? 'Today' : 'Planned'}</span></div>`; }).join('')}</div>
      <div style="margin-top:14px" class="row"><span class="lbl" style="width:80px">Sport mix</span><div class="mix sp">${mix.map(([k, m]) => `<i style="width:${m / tot * 100}%;background:${SPORTS[k][2]}" title="${SPORTS[k][0]} ${J.mins(m)}"></i>`).join('')}</div></div>
      <div class="legend" style="margin-top:8px;margin-left:88px">${mix.map(([k, m]) => `<span><i style="background:${SPORTS[k][2]}"></i>${SPORTS[k][0]} ${J.mins(m)}</span>`).join('')}</div></div>
    ${sel ? workoutDetail(sel) : ''}`;
}
function nutritionTab() {
  // Targets need a weight; without one there is nothing honest to compute.
  if (J.fit.weight() == null) return `<div class="card" data-empty="nutrition"><div class="row">${ic('scale', 16)}<b class="sp" style="font-size:13px">Log your weight to see calorie and protein targets</b><button class="btn sm" data-dlg="weight">${ic('plus', 12)}Log weight</button></div></div>`;
  const c = J.fit.calc(), t = J.fit.targets(), d = J.fit.dayTotals(), p = J.fit.profile;
  const r = (v, g, l, col) => `<div class="col" style="align-items:center;gap:6px">${J.ring(v / g, 84, J.num(v), `/ ${J.num(g)}${l === 'kcal' ? '' : ' g'}`, col, 7)}<span class="small med">${l}</span><span class="tiny muted">${J.num(Math.max(0, g - v))} left</span></div>`;
  return `<div class="grid g3">
    <div class="card"><div class="card-h"><h3>${ic('target', 15)}Profile & targets</h3><span class="det">${ic('check', 10, 2.6)}code, no AI math</span></div>
      <div class="grid g2" style="gap:8px">
        <label class="fld">Sex<select data-in="prof" data-f="sex"><option value="m" ${p.sex === 'm' ? 'selected' : ''}>Male</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>Female</option></select></label>
        <label class="fld">Age<input type="number" data-in="prof" data-f="age" value="${p.age}"></label>
        <label class="fld">Height (cm)<input type="number" data-in="prof" data-f="h" value="${p.h}"></label>
        <label class="fld">Weight (kg)<input value="${J.num(c.w, 1)}" disabled title="7-day average from Health & Sleep"></label>
        <label class="fld">Activity<select data-in="prof" data-f="act">${[[1.2, 'Sedentary 1.2'], [1.375, 'Light 1.375'], [1.55, 'Moderate 1.55'], [1.725, 'High 1.725']].map(([v, l]) => `<option value="${v}" ${+p.act === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="fld">Goal<select data-in="prof" data-f="goal">${[['cut', 'Cut −400'], ['maintain', 'Maintain'], ['bulk', 'Bulk +300']].map(([v, l]) => `<option value="${v}" ${p.goal === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div class="formula" id="formula" style="margin-top:10px">${formula(c)}</div>
      <div class="tiny muted" style="margin-top:6px">${ic('heart', 11)} Weight is the 7-day average from Health & Sleep (Mifflin-St Jeor).</div></div>
    <div class="card span2"><div class="card-h"><h3>${ic('flame', 15)}Today · ${new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</h3><button class="btn sm p" data-dlg="meal">${ic('plus', 12)}Log meal</button></div>
      <div class="row" style="justify-content:space-around;margin:4px 0 14px" id="rings">${r(Math.round(d.kcal), t.kcal, 'kcal', 'var(--accent)')}${r(Math.round(d.p), t.prot, 'Protein', '#10B981')}${r(Math.round(d.c), t.carbs, 'Carbs', '#F59E0B')}${r(Math.round(d.f), t.fat, 'Fat', '#EC4899')}</div>
      ${Object.entries(J.fit.meals).map(([m, items]) => { const s = J.fit.sum(items); return `<div style="margin-top:6px"><div class="row" style="padding:6px 0"><b style="font-size:12.5px" class="sp">${m}</b><span class="tiny muted mono">${J.num(s.kcal)} kcal · P ${J.num(s.p)} · C ${J.num(s.c)} · F ${J.num(s.f)}</span><button class="ib sm" data-dlg="meal" data-meal="${m}">${ic('plus', 13)}</button></div>${items.length ? `<table class="tbl">${items.map(([f, g], i) => { const x = J.fit.item(f, g); return `<tr><td>${FOOD()[f][0]}</td><td class="num mono">${g} g</td><td class="num mono">${J.num(x.kcal)} kcal</td><td class="num mono sub">P ${J.num(x.p, 1)}</td><td class="num mono sub">C ${J.num(x.c, 1)}</td><td class="num mono sub">F ${J.num(x.f, 1)}</td><td class="num"><button class="ib sm" data-act="meal-del" data-m="${m}" data-i="${i}">${ic('x', 12)}</button></td></tr>`; }).join('')}</table>` : '<div class="tiny muted" style="padding:4px 0 8px">Nothing logged</div>'}</div>`; }).join('')}
    </div>
    <div class="card"><div class="card-h"><h3>${ic('utensils', 15)}Saved meals</h3></div><div class="col">${[['Post-workout shake', [['whey', 40], ['banana', 120], ['oats', 50]]], ['Chicken & Reis Bowl', [['chicken', 200], ['rice', 250], ['broccoli', 150]]], ['Skyr Frühstück', [['skyr', 250], ['oats', 60], ['banana', 100]]]].map(([n, it], i) => { if (!it.every(([key]) => FOOD()[key])) return ''; const s = J.fit.sum(it); return `<div class="row" style="padding:8px 10px;border-radius:9px;background:var(--surface);box-shadow:0 0 0 1px var(--line)"><span class="sp"><b style="font-size:12.5px">${n}</b><span class="tiny muted" style="display:block">${J.num(s.kcal)} kcal · ${J.num(s.p)} g protein</span></span><button class="btn xs" data-act="meal-saved" data-i="${i}">+ Add</button></div>`; }).join('')}</div></div>
    <div class="card span2"><div class="card-h"><h3>${ic('grid', 15)}Food database</h3><span class="tiny muted">per 100 g · local · editable</span><button class="btn xs" data-dlg="food">${ic('plus', 11)}Food</button></div>
      <table class="tbl"><tr><th>Food</th><th class="num">kcal</th><th class="num">Protein</th><th class="num">Carbs</th><th class="num">Fat</th></tr>${Object.values(FOOD()).slice(0, 8).map(([n, k, p2, c2, f]) => `<tr><td>${n}</td><td class="num mono">${k}</td><td class="num mono">${p2}</td><td class="num mono">${c2}</td><td class="num mono">${f}</td></tr>`).join('')}</table></div>
  </div>`;
}
function formula(c) { const p = J.fit.profile; return `BMR = 10×<b>${J.num(c.w, 1)}</b> + 6.25×<b>${p.h}</b> − 5×<b>${p.age}</b> ${p.sex === 'm' ? '+ 5' : '− 161'} = <b>${J.num(c.bmr)} kcal</b><br>TDEE = BMR × <b>${p.act}</b> = <b>${J.num(c.tdee)} kcal</b><br>Target = TDEE ${c.adj >= 0 ? '+' : '−'} ${Math.abs(c.adj)} = <b>${J.num(c.kcal)} kcal</b><br>Protein 2.0 g/kg = <b>${J.num(c.prot)} g</b> · Fat 0.9 g/kg = <b>${J.num(c.fat)} g</b> · Carbs = rest = <b>${J.num(c.carbs)} g</b>`; }
function plansTab() {
  const g = J.fit.goals;
  return `<div class="grid g2"><div class="card"><div class="card-h"><h3>${ic('repeat', 15)}Weekly templates</h3><button class="btn xs" data-dlg="template">${ic('plus', 11)}Save this week</button></div>
    <div class="col">${J.fit.templates.map((t) => `<div class="row" style="padding:11px 12px;border-radius:10px;background:var(--surface);box-shadow:0 0 0 1px var(--line)"><span class="sp"><b style="font-size:13px">${esc(t.name)}</b><span class="tiny muted" style="display:block">${esc(t.d)} · ${esc(t.used)}</span></span><button class="btn xs" data-act="tpl-apply" data-t="${t.id}">Apply to W${week().next}</button></div>`).join('')}</div></div>
    <div class="card"><div class="card-h"><h3>${ic('target', 15)}Weekly goals</h3><button class="btn xs" data-act="su-open">${ic('repeat', 11)}Set up goals & plan again</button><button class="btn xs" data-dlg="goals">${ic('pencil', 11)}Edit</button></div>
    ${[['Sessions per week', g.sessions], ['Distance', g.km + ' km'], ['Strength volume', J.num(g.vol) + ' kg'], ['Active time', J.mins(g.min)], ['Protein per day', g.protein + ' g'], ['Calories per day', J.fit.weight() != null ? J.num(J.fit.targets().kcal) + ' kcal (from profile)' : 'log your weight first']].map(([a, b]) => `<div class="setrow"><span class="sr-t"><b>${a}</b></span><span class="mono">${b}</span></div>`).join('')}</div></div>`;
}
// M21 (CONTRACTS §20): the first-run setup replaces the empty week and reopens from Templates & goals. Goal, days and
// the profile (calories and protein need it) are required; sports, experience and the watch can be skipped.
const SU = { on: false, step: 0, goal: null, sports: [], days: [], minutes: 45, level: 'beginner', profile: { sex: 'm', age: '', h: '', weight: '' }, act: 1.55, busy: false };
const SU_STEPS = ['Goal', 'Sports', 'Training days', 'Experience', 'Profile', 'Watch'];
const SU_GOALS = [['build', 'Build muscle'], ['endurance', 'Endurance'], ['lose', 'Lose weight'], ['health', 'Stay healthy']];
const SU_LEVELS = [['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Experienced']];
const SU_ACT = [[1.2, 'Mostly sitting'], [1.375, 'Light'], [1.55, 'Moderate'], [1.725, 'Active'], [1.9, 'Very active']];
const suNeeds = () => [SU.goal ? '' : 'Choose a goal', '', SU.days.length ? '' : 'Tap at least one training day', '',
  +SU.profile.age > 0 && +SU.profile.h > 0 && +SU.profile.weight > 0 ? '' : 'Enter age, height and weight', ''][SU.step];
const suChip = (act, v, label, on) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${v}" aria-pressed="${on}">${label}</button>`;
const suNum = (f, label, unit) => `<label class="fld"><span class="lbl">${label}</span><input type="number" min="1" data-in="su" data-f="${f}" value="${esc(String(SU.profile[f]))}" aria-label="${label} ${unit}"></label>`;
function setupCard() {
  const s = SU.step, need = suNeeds();
  const body = [
    () => `<div class="chips">${SU_GOALS.map(([k, l]) => suChip('su-goal', k, l, SU.goal === k)).join('')}</div>`,
    () => `<div class="chips">${Object.entries(SPORTS).map(([k, [n]]) => suChip('su-sport', k, n, SU.sports.includes(k))).join('')}</div>`,
    () => `<div class="chips">${DAYS.map((d, i) => suChip('su-day', i, d, SU.days.includes(i))).join('')}</div><div class="row" style="margin-top:14px"><span class="small sub sp">Minutes per session</span><div class="seg sm">${[30, 45, 60, 90].map((m) => `<button class="${SU.minutes === m ? 'on' : ''}" data-act="su-min" data-v="${m}">${m}</button>`).join('')}</div></div>`,
    () => `<div class="chips">${SU_LEVELS.map(([k, l]) => suChip('su-level', k, l, SU.level === k)).join('')}</div>`,
    () => `<div class="row" style="gap:10px;flex-wrap:wrap"><div class="seg sm">${[['m', 'Male'], ['f', 'Female']].map(([k, l]) => `<button class="${SU.profile.sex === k ? 'on' : ''}" data-act="su-sex" data-v="${k}">${l}</button>`).join('')}</div>${suNum('age', 'Age', 'years')}${suNum('h', 'Height cm', 'cm')}${suNum('weight', 'Weight kg', 'kg')}</div><div class="lbl" style="margin:12px 0 6px">Everyday activity</div><div class="chips">${SU_ACT.map(([k, l]) => suChip('su-act', k, l, SU.act === k)).join('')}</div>`,
    () => `<div class="chips">${[['garmin', 'Garmin'], ['whoop', 'WHOOP'], ['strava', 'Strava']].map(([a, l]) => `<button class="chip" data-act="wear-connect" data-a="${a}">${ic('activity', 12)}${l}</button>`).join('')}</div><div class="small sub" style="margin-top:8px">Synced workouts and recovery appear on Fitness and Health. You can connect later in Settings → Connected apps.</div>`,
  ][s]();
  return `<div class="card" data-setup="fitness"><div class="card-h"><h3>${ic('target', 15)}Set up your training week</h3><span class="tiny muted">Step ${s + 1} of ${SU_STEPS.length} · ${SU_STEPS[s]}</span></div>
    <div class="bar" style="margin-bottom:16px"><i style="width:${(s + 1) / SU_STEPS.length * 100}%"></i></div>${body}
    <div class="row" style="margin-top:18px">${s ? '<button class="btn sm" data-act="su-back">Back</button>' : ''}<span class="sp small sub" data-su-need>${need}</span>
    ${[1, 3].includes(s) ? '<button class="btn sm" data-act="su-next">Skip</button>' : ''}${s === 5 ? `<button class="btn sm p" data-act="su-finish"${SU.busy ? ' disabled' : ''}>Later · finish</button>` : `<button class="btn sm p" data-act="su-next"${need ? ' disabled' : ''}>Next</button>`}</div></div>`;
}
const planPending = () => read('card').some((c) => c.kind === 'workout_plan' && ['open', 'pending'].includes(c.status));
const planNote = () => (planPending() ? `<div class="card" data-plan-note style="margin-bottom:12px"><div class="row">${ic('sparkles', 15)}<span class="sp small">Your plan is being prepared – you'll find it under <b>Prepared for you</b>.</span><button class="btn xs" data-go="ready">Open</button></div></div>` : '');
J.act['su-open'] = () => { Object.assign(SU, { on: true, step: 0 }); J.refresh(); };
J.act['su-goal'] = (el) => { SU.goal = el.dataset.v; J.refresh(); };
J.act['su-level'] = (el) => { SU.level = el.dataset.v; J.refresh(); };
J.act['su-act'] = (el) => { SU.act = +el.dataset.v; J.refresh(); };
J.act['su-sex'] = (el) => { SU.profile.sex = el.dataset.v; J.refresh(); };
J.act['su-min'] = (el) => { SU.minutes = +el.dataset.v; J.refresh(); };
J.act['su-sport'] = (el) => { const k = el.dataset.v; SU.sports = SU.sports.includes(k) ? SU.sports.filter((x) => x !== k) : [...SU.sports, k]; J.refresh(); };
J.act['su-day'] = (el) => { const d = +el.dataset.v; SU.days = SU.days.includes(d) ? SU.days.filter((x) => x !== d) : [...SU.days, d].sort(); J.refresh(); };
J.act['su-back'] = () => { SU.step = Math.max(0, SU.step - 1); J.refresh(); };
J.act['su-next'] = () => { if (!suNeeds() || [1, 3].includes(SU.step)) { SU.step = Math.min(SU_STEPS.length - 1, SU.step + 1); J.refresh(); } };
// Typing must not re-render (focus would jump); only the hint and the Next button follow the input.
J.inp['su'] = (el) => { SU.profile[el.dataset.f] = el.value; const need = suNeeds(), card = el.closest('[data-setup]'); card.querySelector('[data-su-need]').textContent = need; const next = card.querySelector('[data-act="su-next"]:last-child'); if (next) next.disabled = !!need; };
J.act['su-finish'] = async () => {
  SU.busy = true; J.refresh();
  try {
    const p = SU.profile;
    await request('fitness.setup', { goal: SU.goal, sports: SU.sports, days: SU.days, minutes: SU.minutes, level: SU.level, profile: { sex: p.sex, age: +p.age, h: +p.h, weight: +p.weight }, act: SU.act });
    Object.assign(SU, { on: false, step: 0 });
    FS.tab = 'week';
  } catch (e) { J.toast({ kind: 'warn', title: 'Setup failed', body: e.message || String(e) }); }
  SU.busy = false; J.refresh();
};
J.page('fitness', {
  title: 'Fitness', icon: 'dumbbell', sub: 'Weekly plan, workouts, nutrition and goals · all numbers computed in code',
  badge: () => { if (!J.fit.goals) return null; const s = J.fit.weekStats(); return { v: `${s.done}/${s.goal}` }; },
  actions: () => `<div class="seg sm">${[['week', 'Week'], ['nutrition', 'Nutrition'], ['plans', 'Templates & goals']].map(([k, l]) => `<button class="${FS.tab === k ? 'on' : ''}" data-act="fit-tab" data-v="${k}">${l}</button>`).join('')}</div><button class="btn sm" data-dlg="meal">${ic('utensils', 13)}Log meal</button><button class="btn sm p" data-dlg="workout">${ic('plus', 13)}Add workout</button>`,
  onGo: (o) => { if (o.tab) FS.tab = o.tab; },
  askPh: 'e.g. “log 5 km run in 27 min” or “ate 250g Hähnchen and 120g Reis”',
  render() {
    if (!J.fit.goals || SU.on) return setupCard();
    if (FS.tab === 'nutrition' && (!J.fit.profile || !J.health.weight?.length)) return '<div class="card">Nutrition targets need a fitness profile and a weight entry.</div>';
    const w = J.fit.workouts.find((x) => x.id === FS.sel); J.setCtx({ activeView: 'fitness', tab: FS.tab, selection: FS.tab === 'week' && w ? { type: 'workout', id: w.id, label: w.title, day: DAYS[w.day] } : null, weeklyFitness: J.fit.weekStats() }); return FS.tab === 'nutrition' ? nutritionTab() : FS.tab === 'plans' ? plansTab() : planNote() + weekTab(); },
  context: () => { if (!J.fit.goals || !J.health.weight?.length) return ""; const s = J.fit.weekStats(); return `<div class="card"><div class="lbl" style="margin-bottom:8px">Linked</div><div class="col small" style="gap:7px"><div class="row">${ic('heart', 13)}<span class="sp">Weight 7-day avg</span><b>${J.num(J.fit.weight(), 1)} kg</b></div><div class="row">${ic('moon', 13)}<span class="sp">Readiness</span><b>${J.daily?.last?.readiness != null ? `${J.daily.last.readiness}%` : '—'}</b></div><div class="row">${ic('calendar', 13)}<span class="sp">Workouts in Calendar</span><b>${J.fit.workouts.length}</b></div><div class="row">${ic('bot', 13)}<span class="sp">Agent</span><b>Fitness Coach</b></div></div></div>`; },
  ask(t) {
    const run = /(\d+(?:[.,]\d+)?)\s*km.*?(\d+)\s*min/i.exec(t);
    if (run) { const km = +run[1].replace(',', '.'), m = +run[2], total = J.fit.weekStats().km + km, W = week(); apply({ entity: 'workout', op: 'insert', data: { day: W.today, date: W.dates[W.today], sport: 'run', title: 'Run', dur: m, km, done: true } }).then(J.refresh); return { html: `Logged a <b>${km} km run</b> in ${m} min (pace ${pace({ km, dur: m, sport: 'run' })}). Distance this week: ${J.num(total, 1)} km.`, steps: ['Parsed distance + time', 'Computed pace in code', 'Updated Fitness'] }; }
    const items = parseFood(t); if (items.length) { setTimeout(() => J.dialog('meal', { text: t }), 200); return { html: `I read ${items.map(([f, g]) => `${g} g ${FOOD()[f][0]}`).join(', ')}. Check the numbers and save.`, steps: ['Parsed items + grams', 'Looked up the food database'] }; }
    return null;
  },
  prd: {
    goal: 'Plan and track training for many sports, see progress against weekly goals, and track food with exact numbers. The AI only parses what you say; code does all the math.',
    functions: ['Mon–Sun strip only on this page: click for detail, tick to mark done', 'Workout detail: strength (sets × reps × kg, RPE, last time, volume) and cardio (distance, duration, pace/speed, HR zone, splits)', 'Sports: strength, run, cycling, swim, team sport, mobility, custom', 'Weekly goals: sessions, distance, volume, active time, protein, calories', 'Weekly templates: save the current week, apply to next week', 'Nutrition: Mifflin-St Jeor BMR → TDEE → target with cut/maintain/bulk; macros from body weight; local food DB per 100 g; saved meals', 'Voice/text: “ate 250g Hähnchen” → parsed into Log meal for you to confirm'],
    data: ['Local DB tables: workouts, exercises, foods, meals, goals, templates', 'Weekly summary mirrored to context/fitness/<year>-w<week>.md for the agents', 'Watch workouts synced from Garmin, Strava or WHOOP when connected (one per activity; Garmin direct wins over its Strava copy)'],
    notify: ['Goal reached → green bar + toast', 'Sunday 20:00 weekly review (automation)', 'Guardrail from Health can propose a lighter session'],
    context: ['tab, selected workout, weeklyFitness stats'],
    decisions: ['Q5 → A + many sports, weekly templates, weekly goals, deterministic food tracking'],
  },
});
J.act['fit-tab'] = (el) => { FS.tab = el.dataset.v; J.refresh(); };
J.act['fit-sel'] = (el) => { FS.sel = el.dataset.w; J.refresh(); };
J.act['fit-x'] = () => { FS.sel = null; J.refresh(); };
J.act['fit-done'] = async (el) => { const w = J.fit.workouts.find((x) => x.id === el.dataset.w), done = !w.done; await apply({ entity: 'workout', op: 'update', id: w.id, data: { done } }); const st = J.fit.weekStats(); J.refresh(); if (done) J.toast({ kind: 'ok', title: `${w.title} done`, body: `${st.done}/${st.goal} sessions this week.` }); };
J.act['fit-dup'] = async (el) => {
  const w = J.fit.workouts.find((x) => x.id === el.dataset.w);
  if (!w) return;
  const W = week();
  const base = dayDate(w, W);
  const nextDate = localDate(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7, 12));
  const copy = { ...w, date: nextDate, done: false };
  delete copy.id;
  if (Array.isArray(w.ex)) copy.ex = w.ex.map(([n, s, r, kg, rpe]) => [n, s, r, rpe && rpe <= 8 && kg ? kg + 2.5 : kg, 0, 0]);
  await apply({ entity: 'workout', op: 'insert', data: copy });
  J.refresh();
  J.toast({ kind: 'ok', title: `Copied to Week ${W.next}`, body: `${w.title} on ${DAYS[w.day]} (${nextDate})${w.ex ? ', weights +2.5 kg where RPE ≤ 8' : ''}.` });
};
J.act['tpl-apply'] = (el) => { const t = J.fit.templates.find((x) => x.id === el.dataset.t), W = week(); J.confirm({ title: `Apply “${esc(t.name)}” to Week ${W.next}?`, body: 'Creates planned workouts and Calendar blocks. Existing events are not moved.', tool: `apply_template("${t.id}", week="${W.nextKey}")`, ok_label: 'Apply', ok() { J.toast({ kind: 'ok', title: 'Template applied', body: `${t.name} → Week ${W.next} · Calendar blocks added.` }); } }); };
J.inp['prof'] = async (el) => { const f = el.dataset.f; await apply({ entity: 'fitness_profile', op: 'update', id: 'me', data: { [f]: f === 'sex' || f === 'goal' ? el.value : +el.value } }); const box = $('#formula'); if (box) box.innerHTML = formula(J.fit.calc()); if (el.tagName === 'SELECT') J.renderStage(true); };
J.act['meal-del'] = async (el) => { await apply({ entity: 'meal_item', op: 'delete', id: mealRow(el.dataset.m, +el.dataset.i).id }); J.refresh(); };
const addItems = async (meal, items) => { for (const [food, g] of items) await apply({ entity: 'meal_item', op: 'insert', data: { meal, food, g } }); };
J.act['meal-saved'] = async (el) => { const sets = [[['whey', 40], ['banana', 120], ['oats', 50]], [['chicken', 200], ['rice', 250], ['broccoli', 150]], [['skyr', 250], ['oats', 60], ['banana', 100]]]; await addItems('Abend', sets[+el.dataset.i]); J.refresh(); J.toast({ kind: 'ok', title: 'Meal added to Abend' }); };
function parseFood(t) { const out = []; const re = /(\d+)\s*g\s+([a-zäöüß]+)/gi; let m; while ((m = re.exec(t))) { const k = ALIAS[m[2].toLowerCase()]; if (k && FOOD()[k]) out.push([k, +m[1]]); } return out; }
J.act['wk-add-ex'] = () => {
  const vals = J.dlgVals();
  const count = Math.min(12, (+vals._exCount || 3) + 1);
  J.dialog('workout', { ...vals, _exCount: count, _nofocus: 1 });
};
J.dlg('workout', {
  page: 'fitness', title: 'Add workout', sub: 'Pick the sport. Pace and volume are calculated in code.',
  tool: 'log_workout(day, sport, title, duration_min, exercises[] | distance_km, rpe?, done?)', ok_label: 'Save workout',
  fields: (d) => {
    const s = d.sport || 'strength';
    const exCount = Math.max(3, +d._exCount || 3);
    const base = [{ k: 'sport', label: 'Sport', type: 'seg', rerender: true, val: s, opts: Object.entries(SPORTS).map(([k, [n]]) => [k, n]) },
      { type: 'row', items: [{ k: 'title', label: 'Title', val: d.title || SPORTS[s][0], ph: '' }, { k: 'day', label: 'Day', type: 'select', opts: DAYS.map((x, i) => [i, `${x} ${week().days[i].getDate()}`]), val: d.day ?? week().today }, { k: 'dur', label: 'Minutes', type: 'number', val: d.dur ?? 45 }] }];
    if (s === 'strength') return [
      ...base,
      { k: '_exCount', type: 'hidden', val: exCount },
      ...Array.from({ length: exCount }, (_, i) => ({ type: 'row', items: [
        { k: 'n' + i, label: i ? '' : 'Exercise', val: d['n' + i] ?? (['Bench Press', 'Barbell Row', ''][i] || ''), ph: 'Exercise' },
        { k: 's' + i, label: i ? '' : 'Sets', type: 'number', val: d['s' + i] ?? (i < 2 ? 4 : '') },
        { k: 'r' + i, label: i ? '' : 'Reps', type: 'number', val: d['r' + i] ?? (i < 2 ? 8 : '') },
        { k: 'kg' + i, label: i ? '' : 'kg', type: 'number', step: '2.5', val: d['kg' + i] ?? (['80', '70', ''][i] || '') },
      ] })),
      { type: 'html', html: `<button type="button" class="btn sm" data-act="wk-add-ex">${ic('plus', 12)}Add exercise</button>` },
      { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? true },
      { k: 'tpl', label: 'Also save as template', type: 'toggle', val: !!d.tpl },
    ];
    if (['run', 'cycling', 'swim'].includes(s)) return [...base, { k: 'km', label: s === 'swim' ? 'Distance (m)' : 'Distance (km)', type: 'number', step: '0.1', val: d.km ?? (s === 'swim' ? 1500 : 8) }, { k: 'zone', label: 'Heart-rate zone', type: 'seg', opts: ['1', '2', '3', '4', '5'], val: d.zone || '2' }, { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? true }];
    return [...base, { k: 'rpe', label: 'Effort (RPE 1–10)', type: 'select', opts: ['4', '5', '6', '7', '8', '9'], val: d.rpe || '7' }, { k: 'notes', label: 'Notes', type: 'textarea', ph: 'Drills, how it felt…' }, { k: 'done', label: 'Already done', type: 'toggle', val: d.done ?? false }];
  },
  live(v) {
    const s = v.sport || 'strength';
    const exCount = Math.max(3, +v._exCount || 3);
    if (s === 'strength') { const rows = Array.from({ length: exCount }, (_, i) => [v['n' + i], +v['s' + i] || 0, +v['r' + i] || 0, +v['kg' + i] || 0]).filter((r) => r[0] && r[1]); const tot = rows.reduce((a, [, x, y, z]) => a + x * y * z, 0); return `<span class="det">${ic('check', 10, 2.6)}computed in code</span><br>${rows.map(([n, x, y, z]) => `${esc(n)}: ${x} × ${y} × ${z} kg = <b>${J.num(x * y * z)} kg</b>`).join('<br>') || 'Add an exercise'}<br>Total volume <b>${J.num(tot)} kg</b>`; }
    if (['run', 'cycling', 'swim'].includes(s)) { const km = +v.km || 0, m = +v.dur || 0; if (!km || !m) return 'Enter distance and minutes'; if (s === 'swim') { const sec = m * 60 / (km / 100); return `Pace <b>${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')} /100 m</b>`; } return s === 'cycling' ? `Speed <b>${J.num(km / (m / 60), 1)} km/h</b>` : `Pace <b>${pace({ km, dur: m, sport: 'run' })}</b>`; }
    return `Load = ${v.dur || 0} min × RPE ${v.rpe} = <b>${(+v.dur || 0) * (+v.rpe || 0)} AU</b> (session RPE)`;
  },
  async ok(v) {
    const s = v.sport || 'strength';
    const exCount = Math.max(3, +v._exCount || 3);
    const w = { day: +v.day, date: week().dates[+v.day], sport: s, title: v.title || SPORTS[s][0], dur: +v.dur || 45, done: v.done };
    if (s === 'strength') w.ex = Array.from({ length: exCount }, (_, i) => [v['n' + i], +v['s' + i] || 0, +v['r' + i] || 0, +v['kg' + i] || 0, 0, 0]).filter((r) => r[0] && r[1]);
    else if (['run', 'cycling'].includes(s)) { w.km = +v.km || 0; w.zone = +v.zone; } else if (s === 'swim') { w.km = (+v.km || 0) / 1000; } else w.rpe = +v.rpe;
    const { id } = await apply({ entity: 'workout', op: 'insert', data: w });
    if (v.tpl) await apply({ entity: 'workout_template', op: 'insert', data: { name: w.title, d: `${w.ex?.length || 1} exercises · ${w.dur} min`, used: 'New' } });
    FS.tab = 'week'; FS.sel = id; J.S.page === 'fitness' ? J.refresh() : J.go('fitness');
    J.toast({ kind: 'ok', title: 'Workout saved', body: `${w.title} · ${DAYS[w.day]}${v.tpl ? ' · template saved' : ''}` });
  },
});
J.dlg('meal', {
  page: 'fitness', title: 'Log meal', sub: 'Type it like you’d say it, or pick from the database. Tandem only parses; the numbers come from code.',
  tool: 'log_meal(meal, items:[{food, grams}])', ok_label: 'Add to day',
  fields: (d) => [
    { k: 'meal', label: 'Meal', type: 'seg', opts: Object.keys(J.fit.meals), val: d.meal || 'Abend' },
    { k: 'text', label: 'Quick entry', val: d.text || '', ph: 'e.g. 250g Hähnchen, 120g Reis' },
    { type: 'row', items: [{ k: 'food', label: 'or food', type: 'select', opts: [['', '—'], ...Object.entries(FOOD()).map(([k, x]) => [k, x[0]])] }, { k: 'g', label: 'Grams', type: 'number', val: 100 }] },
  ],
  live(v) { const items = parseFood(v.text || ''); if (v.food) items.push([v.food, +v.g || 0]); if (!items.length) return 'Nothing parsed yet'; const s = J.fit.sum(items); return `${items.map(([f, g]) => { const x = J.fit.item(f, g); return `${g} g ${FOOD()[f][0]} → ${J.num(x.kcal)} kcal · P ${J.num(x.p, 1)} · C ${J.num(x.c, 1)} · F ${J.num(x.f, 1)}`; }).join('<br>')}<div class="hr" style="margin:6px 0"></div><b>${J.num(s.kcal)} kcal · ${J.num(s.p)} g protein</b> <span class="det">${ic('check', 10, 2.6)}code</span>`; },
  ok(v) { const items = parseFood(v.text || ''); if (v.food) items.push([v.food, +v.g || 0]); if (!items.length) return false; addItems(v.meal, items).then(() => { FS.tab = 'nutrition'; J.S.page === 'fitness' ? J.refresh() : J.go('fitness'); J.toast({ kind: 'ok', title: `${v.meal} logged`, body: `${J.num(J.fit.sum(items).kcal)} kcal added.` }); }); },
});
J.dlg('food', { page: 'fitness', title: 'Add food', sub: 'Values per 100 g, from the package label.', tool: 'add_food(name, kcal, protein, carbs, fat)', fields: [{ k: 'n', label: 'Name', ph: 'e.g. Magerquark' }, { type: 'row', items: [{ k: 'k', label: 'kcal', type: 'number' }, { k: 'p', label: 'Protein', type: 'number' }, { k: 'c', label: 'Carbs', type: 'number' }, { k: 'f', label: 'Fat', type: 'number' }] }], async ok(v) { if (!v.n) return false; await apply({ entity: 'food', op: 'insert', data: { name: v.n, kcal: +v.k, p: +v.p, c: +v.c, f: +v.f } }); J.refresh(); J.toast({ kind: 'ok', title: 'Food added', body: v.n }); } });
J.dlg('template', { page: 'fitness', title: 'Save week as template', sub: 'Saves sports, days, exercises and targets, not the results.', tool: 'save_week_template(name, week)', fields: () => [{ k: 'n', label: 'Name', val: `Week ${week().n} · mixed`, ph: '' }], async ok(v) { await apply({ entity: 'workout_template', op: 'insert', data: { name: v.n || 'Template', d: `${J.fit.workouts.length} sessions · from Week ${week().n}`, used: 'New' } }); FS.tab = 'plans'; J.refresh(); J.toast({ kind: 'ok', title: 'Template saved', body: v.n }); } });
J.dlg('goals', { page: 'fitness', title: 'Weekly goals', tool: 'set_weekly_goals(sessions, distance_km, volume_kg, active_min, protein_g)', fields: () => [{ type: 'row', items: [{ k: 'sessions', label: 'Sessions', type: 'number', val: J.fit.goals?.sessions }, { k: 'km', label: 'Distance km', type: 'number', val: J.fit.goals?.km }] }, { type: 'row', items: [{ k: 'vol', label: 'Volume kg', type: 'number', val: J.fit.goals?.vol }, { k: 'min', label: 'Active min', type: 'number', val: J.fit.goals?.min }, { k: 'protein', label: 'Protein g/day', type: 'number', val: J.fit.goals?.protein }] }], async ok(v) { await apply({ entity: 'fitness_goals', id: 'week', op: J.fit.goals ? 'update' : 'insert', data: { id: 'week', ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, +x])) } }); J.refresh(); J.toast({ kind: 'ok', title: 'Goals updated' }); } });
