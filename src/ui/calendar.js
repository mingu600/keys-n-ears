// Month grid of practice minutes with a 10-minute-day streak. Weeks start Sunday.
import { monthDays, currentStreak, shadeLevel, minutesOn, dayKey } from '../core/practice-log.js';
import { h } from '../views/dom.js';

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function renderCalendar(log, today) {
  const days = monthDays(log, today);
  const todayKey = dayKey(today);
  const streak = currentStreak(log, today);
  const title = today.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const streakText = streak ? `Streak: ${streak} day${streak === 1 ? '' : 's'}` : 'Play 10 minutes to start a streak';

  const cells = days.map(({ date, minutes }) => {
    const key = dayKey(date);
    const cls = [`cal-day lvl-${shadeLevel(minutes)}`];
    if (key === todayKey) cls.push('today');
    else if (key > todayKey) cls.push('future');
    const label = `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${minutes} min`;
    return h('span', { class: cls.join(' '), title: label, 'aria-label': label }, String(date.getDate()));
  });
  const pads = Array.from({ length: days[0].date.getDay() }, () => h('span', { class: 'cal-pad', 'aria-hidden': 'true' }));

  return h('div', { class: 'calendar' },
    h('div', { class: 'cal-head' }, h('span', { class: 'cal-title' }, title), h('span', { class: 'cal-streak' }, streakText)),
    h('div', { class: 'cal-grid' }, DOW.map((d) => h('span', { class: 'cal-dow', 'aria-hidden': 'true' }, d)), pads, cells),
    h('p', { class: 'cal-today' }, `Today: ${minutesOn(log, today)} min`));
}
