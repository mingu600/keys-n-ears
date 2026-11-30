# Practice Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the current month on the home page, shaded by minutes practiced, with a 10-minute-day streak count.

**Architecture:** Pure functions in `src/core/practice-log.js` (tested with `node --test`), a DOM renderer in `src/ui/calendar.js` built with `h` from `src/views/dom.js`, styles in `style.css`, mounted from `src/views/home.js`.

**Tech Stack:** Vanilla ES modules, no dependencies, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-29-practice-calendar-design.md`

## Global Constraints

- Streak threshold: `STREAK_MIN = 10` minutes.
- Shade levels: 0 = 0 min, 1 = 1–9, 2 = 10–29, 3 = 30+.
- Weeks start Sunday.
- No new stored data; read only `ctx.practiceLog` (`{ 'YYYY-MM-DD': [minuteIndex, ...] }`).
- No nagging: no red, no "streak broken" copy. Zero-streak copy: `Play 10 minutes to start a streak`.
- No new dependencies.

## Review Focus

- Month boundaries: streak spanning the 1st of the month (e.g. Oct 31 → Nov 1) must keep counting. Tested in Task 1.
- Today under 10 min: streak ends yesterday, not 0. Tested in Task 1.
- DST change days (local dates via `new Date(y, m, d)`, never adding 86400000 ms). Tested in Task 1 (streak across Nov 1 2026, US DST end).
- Empty / missing log (`{}`): grid renders all-level-0, streak copy is the zero copy. Covered by Task 1 tests + Task 2 browser check.
- Dark mode: level 3 cell text stays readable. Task 2 browser check.

---

### Task 1: Calendar logic

**Files:**
- Modify: `src/core/practice-log.js` (append after `minutesOn`)
- Test: `tests/core/practice-log.test.js` (append)

**Interfaces:**
- Produces:
  - `STREAK_MIN: number` (= 10)
  - `shadeLevel(minutes: number) -> 0|1|2|3`
  - `monthDays(log, date: Date) -> Array<{ date: Date, minutes: number }>` — one entry per day of `date`'s month, in order, each `date` at local midnight.
  - `currentStreak(log, today: Date) -> number`

- [x] **Step 1: Write failing tests**

```js
import { STREAK_MIN, shadeLevel, monthDays, currentStreak } from '../../src/core/practice-log.js';

const withMinutes = (log, date, n) => ({ ...log, [dayKey(date)]: Array.from({ length: n }, (_, i) => i) });
// (import dayKey too)

test('shadeLevel steps at 1, 10, 30', () => {
  assert.equal(STREAK_MIN, 10);
  assert.deepEqual([0, 1, 9, 10, 29, 30, 120].map(shadeLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test('monthDays covers the whole month with minutes', () => {
  const log = withMinutes({}, new Date(2026, 10, 12), 14);
  const days = monthDays(log, new Date(2026, 10, 29, 15, 0));
  assert.equal(days.length, 30);
  assert.equal(days[0].date.getDate(), 1);
  assert.equal(days[11].minutes, 14);
  assert.equal(days[0].minutes, 0);
  assert.equal(monthDays({}, new Date(2028, 1, 10)).length, 29); // leap Feb
});

test('currentStreak counts 10+ min days, ending yesterday if today is short', () => {
  let log = {};
  for (const d of [26, 27, 28]) log = withMinutes(log, new Date(2026, 10, d), 10);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 3);   // today 0 min
  log = withMinutes(log, new Date(2026, 10, 29), 5);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 3);   // today 5 min
  log = withMinutes(log, new Date(2026, 10, 29), 10);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 4);   // today counts
  log = withMinutes(log, new Date(2026, 10, 27), 9);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 2);   // gap breaks it
  assert.equal(currentStreak({}, new Date(2026, 10, 29)), 0);
});

test('currentStreak crosses month start and DST end', () => {
  let log = {};
  for (const [m, d] of [[9, 30], [9, 31], [10, 1], [10, 2]]) log = withMinutes(log, new Date(2026, m, d), 12);
  assert.equal(currentStreak(log, new Date(2026, 10, 2, 20)), 4);
});
```

- [x] **Step 2: Run and confirm failure**

Run: `npm test`
Expected: FAIL — `STREAK_MIN` / `shadeLevel` not exported.

- [x] **Step 3: Implement the four exports in `src/core/practice-log.js`**

Step days with `new Date(y, m, d - 1)` (local calendar math, DST-safe). `currentStreak`: start at today if `minutesOn(log, today) >= STREAK_MIN`, else yesterday; walk back while the day reaches `STREAK_MIN`. Reuse `minutesOn`.

- [x] **Step 4: Run and confirm pass**

Run: `npm test`
Expected: all tests PASS.

- [x] **Step 5: Commit**

```bash
git add src/core/practice-log.js tests/core/practice-log.test.js
git commit -m "feat(practice-log): month days, shade levels, 10-minute streak"
```

### Task 2: Calendar on the home page

**Files:**
- Create: `src/ui/calendar.js`
- Modify: `src/views/home.js:42-45` (replace the `Today: ${mins} min practiced` paragraph)
- Modify: `style.css` (append near `.recent-list`, ~line 219)

**Interfaces:**
- Consumes: Task 1 exports, plus `minutesOn` and `h` (`h(tag, attrs, ...kids)` from `src/views/dom.js`).
- Produces: `renderCalendar(log, today: Date) -> HTMLElement`

- [x] **Step 1: Implement `renderCalendar(log, today)` in `src/ui/calendar.js`**

Structure (class names fixed for the CSS):
- `div.calendar`
  - `div.cal-head`: month title (`today.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })`) and `span.cal-streak` with `Streak: N day(s)` or `Play 10 minutes to start a streak` when 0.
  - `div.cal-grid`: 7 `span.cal-dow` headers `S M T W T F S`, then leading empty `span.cal-pad` cells for the first weekday (`getDay()`, Sunday = 0), then one `span.cal-day.lvl-N` per day with the date number and `title` like `Nov 12: 14 min` (`toLocaleDateString(undefined, { month: 'short', day: 'numeric' })`). Add class `today` on today and `future` on days after today.
  - `p.cal-today`: `Today: N min`.

- [x] **Step 2: Mount it in `src/views/home.js`**

Replace `h('p', {}, \`Today: ${mins} min practiced\`)` with `renderCalendar(ctx?.practiceLog ?? {}, new Date())`; drop the now-unused `mins` and the `minutesOn` import.

- [x] **Step 3: Style it in `style.css`**

- `.cal-grid`: 7-column grid, compact cells (~2rem), small gap, rounded cells.
- Levels: `lvl-0` `var(--panel)` with `var(--border)` border; `lvl-1` `var(--accent-soft)`; `lvl-2` `var(--teal)`; `lvl-3` `var(--accent)` with `color: var(--panel)` (readable in both themes).
- `.today`: outline `2px solid var(--lilac-deep)`. `.future`: `opacity: .45`.
- `.cal-head`: flex, space-between, title in `var(--round)`.

- [ ] **Step 4: Verify in the browser**

Run: `python3 -m http.server 8001` from the worktree (not 8000: the main app may be using it), open `http://localhost:8001/#/`.
Check: grid shows November 2026 starting on Sunday, Nov 1 in the first column; today outlined; hover shows minutes; streak line present. To see all shades without touching saved data, seed the in-memory log (`window.ctx` is exposed on localhost, `src/main.js:42`) and re-render by navigating away and back:
```js
const k = (d) => `2026-11-${String(d).padStart(2, '0')}`, m = (n) => Array.from({ length: n }, (_, i) => i);
ctx.practiceLog = { [k(3)]: m(5), [k(10)]: m(15), [k(26)]: m(40), [k(27)]: m(10), [k(28)]: m(12) };
location.hash = '#/library'; setTimeout(() => (location.hash = '#/'), 300);
```
Expected: Nov 3 faint, Nov 10 medium, Nov 26 full, streak `Streak: 3 days`. Keep the seed in memory only: do not call `ctx.store.set`.
Check dark mode (devtools → emulate `prefers-color-scheme: dark`): level 3 text readable. `npm test` still passes.

- [x] **Step 5: Commit**

```bash
git add src/ui/calendar.js src/views/home.js style.css
git commit -m "feat(home): practice calendar with shading and streak"
```
