// The fake `fitness.setup` (CONTRACTS §20) and the approvals of its two cards, on the fake store. The brain computes
// the goals in brain/src/tandem_brain/calc/training.py; this table mirrors its WEEKLY_TABLE so the UI tests see the
// same numbers. The "coach" here always answers with a fixed, personalised-looking plan.
import { weekOf } from '../pages/week.js';

const TABLE = {
  build: [[5, 6000], [8, 10000], [10, 15000]], endurance: [[15, 2000], [30, 3000], [50, 4000]],
  lose: [[10, 3000], [20, 5000], [30, 7000]], health: [[8, 2000], [15, 3000], [25, 4000]],
};
const LEVELS = ['beginner', 'intermediate', 'advanced'];
const PROFILE_GOAL = { build: 'bulk', endurance: 'maintain', lose: 'cut', health: 'maintain' };
// The brain's validate_plan limits (brain/src/tandem_brain/fitness.py): a plan outside them is refused, the card reopens.
const validPlan = (days) => Array.isArray(days) && days.length >= 1 && days.length <= 7 && new Set(days.map((e) => e.day)).size === days.length
  && days.every((e) => Number.isInteger(e.day) && e.day >= 0 && e.day <= 6 && e.sport in TITLES && typeof e.title === 'string' && e.title.trim() && e.title.length <= 80
    && Number.isInteger(e.dur) && e.dur >= 10 && e.dur <= 240);
const TITLES = { strength: 'Full body strength', run: 'Easy run', cycling: 'Endurance ride', swim: 'Technique swim', team: 'Team practice', mobility: 'Mobility', custom: 'Workout' };

export function fitnessHandlers({ table, insert, changed, fail }) {
  const upsert = (entity, id, data) => {
    const row = table(entity).find((r) => r.id === id);
    if (row) { Object.assign(row, data); changed(entity, id, 'you'); } else insert(entity, { id, ...data }, 'you');
  };
  const monday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
  const dateOf = (day) => { const d = monday(); d.setDate(d.getDate() + day); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  return {
    handlers: {
      'fitness.setup': ({ goal, sports = [], days = [], minutes = 45, level, profile = {}, act = 1.55 }) => {
        if (!TABLE[goal] || !LEVELS.includes(level)) fail('bad_args', 'goal or level is invalid');
        if (!(profile.age > 0 && profile.h > 0 && profile.weight > 0)) fail('bad_args', 'profile needs age, h (cm) and weight (kg)');
        const [km, vol] = TABLE[goal][LEVELS.indexOf(level)];
        const goals = { sessions: days.length, min: days.length * minutes, km: days.length && sports.some((s) => ['run', 'cycling', 'swim'].includes(s)) ? km : 0,
          vol: days.length && sports.includes('strength') ? vol : 0, protein: Math.round(profile.weight * 2) };
        upsert('fitness_profile', 'me', { sex: profile.sex || 'm', age: +profile.age, h: +profile.h, act: +act, goal: PROFILE_GOAL[goal] });
        const health = table('health').find((r) => r.id === 'today');
        if (health) { health.weight = [...(health.weight || []).slice(-6), +profile.weight]; changed('health', 'today', 'you'); }
        else insert('health', { id: 'today', watch: false, sleep7: [], sleepDays: [], stages: [], bed7: [], weight: [+profile.weight], water: 0, waterGoal: 0, steps: 0, mood: 0 }, 'you');
        upsert('fitness_goals', 'week', goals);
        const pick = sports.length ? sports : ['run'];
        if (days.length) insert('card', { kind: 'workout_plan', status: 'open', app: 'tandem', agent: 'fitness-coach', cta: 'Accept', title: 'Your week plan',
          why: 'Planned by the fitness coach from your answers; the goals were computed in code.',
          fields: { personalised: true, days: [...days].sort((a, b) => a - b).map((day, i) => ({ day, sport: pick[i % pick.length], title: TITLES[pick[i % pick.length]], dur: minutes })) } }, 'agent');
        return { goals, plan: days.length ? 'preparing' : 'none' };
      },
    },
    // Called when a card's undo window ends (the brain's resume): the plan becomes workouts plus a calendar card.
    finish(c) {
      if (c.kind === 'workout_plan' && !validPlan(c.fields.days)) return false;
      if (c.kind === 'workout_plan') {
        for (const e of c.fields.days) upsert('workout', `plan:${dateOf(e.day)}`, { done: false, day: e.day, date: dateOf(e.day), sport: e.sport, title: e.title, dur: e.dur });
        insert('workout_template', { name: 'Week plan', d: c.fields.days.map((e) => e.title).join(' · '), used: dateOf(0) }, 'you');
        insert('card', { kind: 'shift', tool: 'fitness.calendar', status: 'open', app: 'tandem', agent: 'fitness-coach', cta: 'Add to calendar',
          title: `Block ${c.fields.days.length} workouts in your calendar`, why: 'Calendar entries are only made with their own approval.',
          fields: { events: c.fields.days.map((e) => ({ date: dateOf(e.day), day: e.day, title: e.title, dur: e.dur })) } }, 'agent');
      }
      if (c.kind === 'shift' && c.tool === 'fitness.calendar') {
        for (const e of c.fields.events) upsert('event', `fit:${e.date}`, { att: 0, src: 'tandem', hopTo: [], wk: weekOf(new Date(`${e.date}T00:00`)), day: e.day, start: 18, dur: e.dur / 60, title: e.title, cat: 'fitness' });
      }
    },
  };
}
