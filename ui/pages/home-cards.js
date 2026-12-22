// The Readiness and Fitness cards on Mission Control: today's recovery and this week's workouts at a glance.
import { J } from '../core.js';

const { ic, esc } = J;
const L = (de, en) => (J.lang() === 'de' ? de : en);
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const locale = () => L('de-DE', 'en-GB');
const head = (icon, title, page) => `<div class="card-h"><h3>${ic(icon, 15)}${title}</h3>${page ? `<button class="btn xs" data-go="${page}">${L('Öffnen', 'Open')} ${ic('arrow', 11)}</button>` : ''}</div>`;
const none = (text, label, page) => `<div class="hc-none"><p>${text}</p><button class="btn sm" data-go="${page}">${label}</button></div>`;

// Compared with the average of the days before (J.daily.avg), in words instead of a sign.
function versus(value, avg, unit) {
  if (value == null || avg == null) return '';
  const n = Math.round(value - avg);
  return n === 0 ? L('wie üblich', 'as usual') : `${Math.abs(n)} ${unit} ${n > 0 ? L('mehr', 'more') : L('weniger', 'less')}`;
}

export function readinessCard() {
  const day = J.daily?.last, old = J.health, avg = (k) => (day ? J.daily.avg(k) : null);
  const oldSleep = old?.sleep7?.at(-1);
  const sleep = day?.sleep_min ?? (oldSleep ? Math.round(oldSleep * 60) : null);
  const ready = day?.readiness ?? old?.readiness, hrv = day?.hrv_ms ?? old?.hrv, steps = day?.steps ?? (old?.steps || null);
  if ([sleep, ready, hrv, steps].every((v) => v == null)) {
    return `<div class="card hc">${head('heart', 'Readiness')}${none(L('Noch keine Schlaf- und Erholungsdaten. Verbinde deine Uhr, dann siehst du hier, wie fit du heute bist.', 'No sleep or recovery data yet. Connect your watch to see how ready you are today.'), L('Uhr verbinden', 'Connect a watch'), 'health')}</div>`;
  }
  const today = !day || day.date === localDate(new Date());
  const when = today ? '' : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
  let top = '';
  if (ready != null) {
    // The same steps as the Health page: 67 and 34.
    const [title, text, color] = ready >= 67 ? [L('Gut erholt', 'Well recovered'), L('Trainiere wie geplant.', 'Train as planned.'), '--green']
      : ready >= 34 ? [L('Mittel erholt', 'Partly recovered'), L('Mach heute locker.', 'Keep it easy today.'), '--amber']
        : [L('Wenig erholt', 'Low recovery'), L('Plane heute Erholung ein.', 'Plan some recovery today.'), '--red'];
    const c = 2 * Math.PI * 26, part = c * Math.max(0, Math.min(100, ready)) / 100;
    top = `<div class="hc-top"><div class="hc-ring" role="img" aria-label="Readiness ${Math.round(ready)} / 100"><svg width="60" height="60"><circle cx="30" cy="30" r="26" fill="none" stroke="var(--line2)" stroke-width="5"/><circle cx="30" cy="30" r="26" fill="none" stroke="var(${color})" stroke-width="5" stroke-linecap="round" stroke-dasharray="${part} ${c}"/></svg><span aria-hidden="true">${Math.round(ready)}</span></div><div><b>${title}</b><div class="small sub">${text}</div></div></div>`;
  }
  const stat = (label, value, unit, note) => (value == null ? '' : `<div><dt>${label}</dt><dd>${value}${unit ? ` <small>${unit}</small>` : ''}</dd><dd class="d">${note}</dd></div>`);
  return `<div class="card hc">${head('heart', `Readiness${when ? ` <span class="sub" style="font-weight:400">${esc(when)}</span>` : ''}`, 'health')}${top}
    <dl class="hc-stats" title="${L('Verglichen mit deinem Schnitt der letzten Tage', 'Compared with your average of the last days')}">
      ${stat(L('Schlaf', 'Sleep'), sleep == null ? null : `${Math.floor(sleep / 60)}:${String(sleep % 60).padStart(2, '0')}`, 'h', versus(day?.sleep_min, avg('sleep_min'), 'min'))}
      ${stat('HRV', hrv == null ? null : Math.round(hrv), 'ms', versus(day?.hrv_ms, avg('hrv_ms'), 'ms'))}
      ${stat(L('Schritte', 'Steps'), steps == null ? null : steps.toLocaleString(locale()), '', today ? L('bisher heute', 'so far today') : '')}</dl></div>`;
}

export function fitnessCard() {
  const all = J.fit?.workouts || [], goal = J.fit?.goals?.sessions;
  if (!goal && !all.length) return `<div class="card hc">${head('dumbbell', 'Fitness')}${none(L('Für diese Woche ist noch kein Training geplant.', 'No workouts planned for this week yet.'), L('Woche planen', 'Plan the week'), 'fitness')}</div>`;
  const now = new Date(), today = (now.getDay() + 6) % 7;
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'long' }));
  const at = (w) => (w.date ? (new Date(`${w.date}T12:00:00`).getDay() + 6) % 7 : w.day);
  const done = all.filter((w) => w.done).length;
  const next = all.filter((w) => !w.done && at(w) >= today).sort((a, b) => at(a) - at(b))[0];
  const days = names.map((name, i) => {
    const list = all.filter((w) => at(w) === i), ok = list.length > 0 && list.every((w) => w.done);
    const note = list.length ? list.map((w) => `${w.title}, ${w.done ? L('erledigt', 'done') : i < today ? L('nicht erledigt', 'not done') : L('geplant', 'planned')}`).join(' · ') : L('frei', 'free');
    return `<li class="${ok ? 'done' : list.length ? '' : 'rest'} ${i === today ? 'now' : ''}" title="${esc(`${name}: ${note}`)}"><i>${ok ? ic('check', 13, 2.8) : ''}</i>${esc(name.slice(0, L(2, 3)))}</li>`;
  }).join('');
  const day = next && (at(next) === today ? L('Heute', 'Today') : at(next) === today + 1 ? L('Morgen', 'Tomorrow') : names[at(next)]);
  const foot = next ? `<div class="sp"><b>${esc(next.title)}</b><span class="small sub">${esc(day)} · ${J.mins(next.dur)}</span></div>`
    : goal && done >= goal ? `<b>${L('Wochenziel geschafft', 'Weekly goal reached')}</b>`
      : `<span class="sp small sub">${L('Diese Woche ist nichts mehr geplant.', 'Nothing else planned this week.')}</span><button class="btn xs" data-go="fitness">${L('Planen', 'Plan')}</button>`;
  return `<div class="card hc">${head('dumbbell', `Fitness <span class="sub" style="font-weight:400">${done} ${L('von', 'of')} ${goal || all.length}</span>`, 'fitness')}<ul class="fw" aria-label="${L('Trainings dieser Woche', 'Workouts this week')}">${days}</ul><div class="fw-next">${foot}</div></div>`;
}
