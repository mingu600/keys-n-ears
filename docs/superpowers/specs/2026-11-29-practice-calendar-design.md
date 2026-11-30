# Practice calendar on the home page — design

Size: small change.

## Intent

Show the current month as a small grid on the home page, each day shaded by minutes practiced, plus a current streak count. Seeing progress build up keeps practice feeling like play, not homework. The data already exists (`practiceLog`, one entry per unique minute with a MIDI note-on).

## Goals

- Month grid of the current month, each day shaded by minutes practiced.
- Current streak: consecutive days with **at least 10 minutes** (user's rule).
- Replaces the "Today: N min practiced" line in the home page's Recent section (today's minutes stay visible, see below).

## Non-goals

- Browsing earlier months (no prev/next arrows). Easy to add later.
- Counting non-MIDI activity (editing songs, watching video). "Practiced" stays "played notes", as today.
- New stored data. The calendar only reads `ctx.practiceLog`.

## Anti-goals

- Anything that feels like a nag: no "you broke your streak" message, no red for missed days.

## Approaches

- **Picked: pure functions in `practice-log.js` + a small renderer in `src/ui/calendar.js`.** Testable logic, view stays thin, renderer reusable on other screens.
- Rendering inline in `home.js`: works, but that file is already string-template heavy.
- Year-long GitHub-style strip: the card asks for a month; harder to read at a glance.
- Chart library: too heavy for ~30 cells; the app has no dependencies.

## Design

**Logic (`src/core/practice-log.js`, tested in `tests/core/practice-log.test.js`):**

- `STREAK_MIN = 10`.
- `monthDays(log, date)` → array of `{ date, minutes }` for every day of `date`'s month.
- `currentStreak(log, today)` → count of consecutive days with `minutes >= 10`, ending today if today has reached 10, otherwise ending yesterday. So an unplayed morning still shows yesterday's streak instead of 0.
- `shadeLevel(minutes)` → `0` (none), `1` (1–9 min, faint), `2` (10–29 min), `3` (30+ min). A day counts for the streak exactly when it reaches level 2.

**Rendering (`src/ui/calendar.js`):** `renderCalendar(log, today)` returns a DOM element built with `h` from `src/views/dom.js`:

```
November 2026                 Streak: 4 days
 S  M  T  W  T  F  S
 1  2  3  4  5  6  7          (cells shaded by level)
 8  9 10 11 12 13 14
...
29 30                         today outlined
Today: 12 min
```

- 7-column CSS grid, weeks start Sunday (my call).
- Each cell shows the date number. Its `title` says, for example, "Nov 12: 14 min".
- Today gets an outline. Future days are dimmed.
- Streak line: "Streak: N days". At 0: "Play 10 minutes to start a streak".

**Styling (`style.css`):** levels use existing tokens (`--panel` → `--accent-soft` → `--teal` → `--accent`), so light and dark mode both work. Text on level 3 cells must stay readable in both themes.

**Home (`src/views/home.js`):** swap the `Today: N min practiced` paragraph for `renderCalendar(ctx?.practiceLog ?? {}, new Date())`.

## Left to the builder

- Exact cell size and spacing (keep it compact; it sits above the recent-songs list).
- Whether the calendar refreshes live while on the home page (not required: the home page re-renders when you navigate to it).
