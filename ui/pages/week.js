// Calendar weeks: event rows store `wk` as whole weeks since Monday 7 December 2026 (the brain's calc/calendar.py
// counts the same way). Calendar days, not milliseconds, so a DST change does not shift the week.
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const now = new Date();
export const TODAY = (now.getDay() + 6) % 7;
export const weekOf = (d) => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2026, 11, 7)) / 604800000);
export const currentWeek = weekOf(now);
