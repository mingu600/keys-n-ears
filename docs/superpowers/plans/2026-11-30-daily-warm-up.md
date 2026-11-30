# Daily Warm-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Home "Warm-up" tile opens `#/drill/warmup`, which runs a 3-minute Chord Drill in two parts and ends on a summary card:
- about 2 minutes of your weakest chords
- about 1 minute looping a learning song's progression

**Architecture:**
- The pure decision logic lives in a new tested module, `src/views/warmup-logic.js`: building the pool, picking the song, the phase clock and the "got faster" list.
- `src/views/drill.js` gains a warm-up branch, switched on by `params.mode === 'warmup'`. It reuses the existing MIDI, checking, scoring and voice-leading flow.
- Settings are overridden in memory only and are never persisted.

**Tech Stack:** Vanilla ES modules, no build step. Tests use `node:test` and `node:assert/strict`, run with `npm test`.

**Spec:** `docs/superpowers/specs/2026-11-30-daily-warm-up-design.md`

## Global Constraints

- Total length is 180 000 ms. Part 2 starts at 120 000 ms.
- The weak pool holds 8 chords.
- The route is `#/drill/warmup`. The Home tile is titled "Warm-up" and goes first in `TILES`.
- The "no learning songs" note text is exactly: `Mark a song Learning to add a progression.`
- The end card has buttons **Keep going** (goes to `#/drill`) and **Home** (goes to `#/`).
- Warm-up must never write `state.settings` to `chord-drill:v2`. Stats are saved as normal.
- Stats, `progressLog` drill times, slips and song status record exactly as in the normal drill.
- No new dependencies.

## Review Focus

1. **A new user has empty stats.** The pool is all unseen fill chords, nothing crashes, and the end card leaves out the "got faster" line. Covered by the Task 1 `weakPool` empty-stats test and the `gotFaster` empty test.
2. **A user whose saved mode is `fix` or `lead` opens the warm-up.**
   - Part 1 must not use the fix pool. `loadSlips` must not call `applySettings` and reset the session.
   - Afterwards the saved mode is still `fix`.

   Checked by hand in Task 3, step 4.
3. **A `songStatus` entry is marked learning but the song is gone, genre-filtered out, or has fewer than 2 parseable chords.** It is skipped. Covered by the Task 1 `pickWarmupSong` tests.
4. **The `songStatus` load is slow or fails.** The warm-up still starts, and Part 2 falls back to weak chords. Handled in Task 3: the song is null until the load resolves, and a failure leaves it null.
5. **You leave mid-warm-up through the router.** The tick interval is cleared, there's no end card, and settings are untouched. Handled in Task 3's unmount; checked by hand in step 4.

---

### Task 1: Pure warm-up logic

**Files:**
- Create: `src/views/warmup-logic.js`
- Test: `tests/views/warmup-logic.test.js`

**Interfaces:**
- Consumes:
  - `weakest(stats, { prefix, count })` from `src/core/scheduler.js`
  - `parseChordSymbol(str) -> chord | null` from `src/theory/parse.js`
  - `progressionPrompt(song) -> chord[]` from `src/views/drill-logic.js`
- Produces:
  - `WARMUP_MS = 180000`, `SONG_AT_MS = 120000`, `WEAK_COUNT = 8`
  - `weakPool(stats, fallbackPool, { count = WEAK_COUNT, rand = Math.random } = {}) -> chord[]`
  - `pickWarmupSong(songs, statusMap) -> { song, chords } | null`
  - `warmupPhase(elapsedMs, { hasSong }) -> 'weak' | 'song' | 'done'`
  - `emaSnapshot(stats, chords) -> { [chordId]: number }`, which includes only chords that have stats
  - `gotFaster(startEmas, stats) -> string[]`: chord ids whose current `ema` is lower than at the start, biggest drop first
  - `clock(remainingMs) -> string`, formatted `m:ss` and rounded up, so `clock(125000)` gives `'2:05'`, `clock(0)` gives `'0:00'` and `clock(-5)` gives `'0:00'`

- [ ] **Step 1: Write the failing tests** in `tests/views/warmup-logic.test.js`

  Build fixtures with `buildPool({ families: ['triads'], slash: false })` from `src/theory/chords.js`. Use stats like `{ 'chord:C': { n: 3, ema: 0.9 }, … }`.

  **`weakPool`**
  - Given 10 resolvable chord stats with distinct emas, it returns the 8 highest-ema chords, in ema order. Assert the ids.
  - Given stats `{ 'chord:C': {ema:0.9}, 'chord:Zz9': {ema:1} }` and a fallback triad pool, the result:
    - contains `C`
    - does not contain `Zz9`
    - has length 8
    - has every other id with no stats entry
    - has no duplicate ids
  - Given `{}` stats, it returns 8 distinct chords from the fallback pool. Use a deterministic `rand: () => 0`.
  - Given a fallback where every chord already has stats and only 2 are weak by ema, it returns the top 8 by ema anyway, because seen chords are ranked first. The length is never more than 8.

  **`pickWarmupSong`**
  - Song fixtures look like `{ id, title, sections: [{ name: 'A', bars: [['C','G'],['Am','F']] }] }`. Check fields against `normalizeSong` in `src/library/schema.js`, and pass them through `normalizeSong` if `sectionChords` needs it.
  - With two learning songs, it picks the one with the older `lastPracticed`.
  - A learning song with no `lastPracticed` wins over one that has a date.
  - It ignores songs whose status is `'new'` or `'can play'`.
  - It ignores status ids that aren't in `songs`.
  - It ignores a learning song whose progression has fewer than 2 chords. It returns `null` when nothing qualifies.
  - It returns `{ song, chords }`, where `chords` equals `progressionPrompt(song)`.

  **`warmupPhase`**
  - With `hasSong: true`: 0 → `'weak'`, 119999 → `'weak'`, 120000 → `'song'`, 179999 → `'song'`, 180000 → `'done'`.
  - With `hasSong: false`: 150000 → `'weak'`, 180000 → `'done'`.

  **`emaSnapshot` and `gotFaster`**
  - The snapshot leaves out chords with no stats.
  - `gotFaster({C:0.8, G:0.5, D:0.4}, { 'chord:C': {ema:0.6}, 'chord:G': {ema:0.45}, 'chord:D': {ema:0.5} })` deep-equals `['C','G']`.
  - `gotFaster({}, anything)` deep-equals `[]`.

  **`clock`**
  - Test the three values listed above.

- [ ] **Step 2: Run** `node --test tests/views/warmup-logic.test.js`. Expected: FAIL, because the module isn't found.

- [ ] **Step 3: Implement `src/views/warmup-logic.js`** with the exports above.
  - `weakPool`:
    1. Call `weakest(stats, { prefix: 'chord:', count: Infinity })`.
    2. Resolve each key with `parseChordSymbol(key.slice(6))`. Drop nulls and duplicate ids. Take the first `count`.
    3. Fill from the `fallbackPool` chords whose `'chord:'+id` isn't in `stats` and that aren't already chosen. Shuffle with Fisher–Yates using `rand`, and take what's needed.
  - `pickWarmupSong`: missing `lastPracticed` sorts as the oldest. Ties keep the order of `songs`.

- [ ] **Step 4: Run** `npm test`. Expected: all pass. That's 180 previously passing tests plus the new ones, with 0 failures.

- [ ] **Step 5: Commit** with `git add src/views/warmup-logic.js tests/views/warmup-logic.test.js && git commit -m "feat(warmup): pool, song pick, phase clock and gains helpers"`

### Task 2: Route and Home tile

**Files:**
- Modify: `src/main.js:46`, adding `['/drill/:mode', () => import('./views/drill.js')]` after the `/drill` route
- Modify: `src/views/home.js:9-18`, prepending `{ title: 'Warm-up', desc: "3 minutes on your weakest chords and a song you're learning.", href: '#/drill/warmup' }`

**Interfaces:**
- Produces: `drill.js` `mount` receives `params.mode`, a string or undefined.

- [ ] **Step 1: Make both edits.**
- [ ] **Step 2: Check by hand.** Run `npm run dev`, open `http://localhost:8000/#/`, and confirm the Warm-up tile is first. Click it: the drill opens normally (Task 3 adds the behaviour), and the URL is `#/drill/warmup`.
- [ ] **Step 3: Commit** with `git commit -am "feat(warmup): home tile and drill route"`

### Task 3: Warm-up mode in the drill

**Files:**
- Modify: `src/views/drill.js`
- Modify: `style.css`, for the countdown bar and end card, following the existing `.panel` and `.stage` styles

**Interfaces:**
- Consumes everything from Task 1, and `params.mode` from Task 2.

- [ ] **Step 1: Persistence guard.**
  - Add `const warmup = params?.mode === 'warmup'`.
  - Keep `const savedSettings = state.settings` from before any override.
  - In warm-up, set `state.settings = { ...savedSettings, mode: 'single', source: 'all' }`.
  - Change `save()` so it writes `settings: warmup ? savedSettings : state.settings`.
  - In warm-up, hide the Chords panel (the first `.panel`), since settings can't change.
  - In warm-up, `onGenres` returns early.

- [ ] **Step 2: Warm-up state and flow.**
  - Add `state.warm = { elapsed: 0, song: null, pool: [], start: {}, phase: 'weak', ending: false, done: false }`.
  - At startup in warm-up:
    1. Set `pool = weakPool(state.stats, buildPool(state.settings))`.
    2. Set `start = emaSnapshot(state.stats, pool)`.
    3. Make `rebuildPool` use `state.warm.pool` when `warmup`.
    4. Load `songStatus` asynchronously from `ctx.store`, guarded by `disposed`. Set `state.warm.song = pickWarmupSong(filterByGenre(ctx.library?.songs ?? [], ctx.settings.genres), map)`. On error, leave it null.
  - Add a `stage` element that shows the current part ("Weak chords" or the song title) and `clock(WARMUP_MS - elapsed)`.
  - Tick every 250 ms with `setInterval`. Add `dt` to `elapsed` only when `document.visibilityState === 'visible' && document.hasFocus()`. Then compute `warmupPhase(elapsed, { hasSong: !!state.warm.song })`.
    - **Moving from `weak` to `song`:** set `state.settings.mode = 'lead'` and `state.lead = null`. The next `nextChord` call starts the song. Don't interrupt the current chord.
    - **Reaching `done`:** set `ending = true` and stop the interval. If `state.solved`, the advance timer is already pending, so clear it and show the card.
  - In `nextLeadChord`, when `warmup && state.warm.song`, use that song instead of a random pick, and restart at `idx 0` when it ends. That's the loop. Call `markPracticed` only the first time.
  - In `finish()`, when `state.warm.ending`, don't schedule `nextChord`. Call `showWarmupEnd()` after `ADVANCE_DELAY_MS`.
  - If no song is set when Part 1 starts and the status load has finished, show `Mark a song Learning to add a progression.` in `#pool-size`, or in a muted line in the stage.

- [ ] **Step 3: `showWarmupEnd()`.**
  - Replace the stage contents with a card showing:
    - "Warm-up done"
    - `${state.session.count} chords`
    - "Faster today: " followed by `gotFaster(state.warm.start, state.stats).join(', ')`. Leave this line out when the list is empty.
    - Buttons **Keep going** and **Home**, which call `ctx.navigate('#/drill')` and `ctx.navigate('#/')`.
  - Set `state.warm.done = true`, so `check`, `hint` and `skip` return early.
  - Clear the interval on unmount.

- [ ] **Step 4: Check by hand** with `npm run dev`. To test quickly, temporarily set `WARMUP_MS` and `SONG_AT_MS` to 20 s and 10 s, and revert before committing. Confirm each of these:
  1. The tile starts the drill with a countdown. Part 1 shows only weak or unseen chords.
  2. The switch to Part 2 happens after the current chord. The learning song's progression loops, and the next-chord hint shows.
  3. With no learning song, Part 1 runs to the end and the note shows.
  4. The end card shows the count, the gains line or no line, and both buttons work.
  5. Set the saved mode to Fix my slips, then run the warm-up. It uses the weak pool. Afterwards `#/drill` still shows "Fix my slips", and `localStorage['chord-drill:v2']` settings are unchanged.
  6. Switch tabs for 10 s: the countdown doesn't move. Navigate Home mid-warm-up: there are no console errors and no end card later.

- [ ] **Step 5:** Run `npm test`. Expected: all pass.

- [ ] **Step 6: Commit** with `git add src/views/drill.js style.css && git commit -m "feat(warmup): three-minute warm-up mode in chord drill"`
