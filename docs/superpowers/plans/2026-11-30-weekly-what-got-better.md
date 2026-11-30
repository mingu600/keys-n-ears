# Weekly "What Got Better" Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Home card comparing the last 7 days with the 7 before: faster Chord Drill chords, newly learned loops, Studio sections finished mostly by ear.

**Architecture:** A pure core module (`src/core/progress-log.js`) owns the `progressLog` kv record and the window comparison. Drill, Name That Progression and Studio each write one kind of entry when it happens; Home reads the log and renders the card.

**Tech Stack:** Plain ES modules, IndexedDB kv via `ctx.store` (`get`/`set`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-weekly-what-got-better-design.md`

## Global Constraints

- No build step, no dependencies.
- Rolling windows: "this week" = today plus the 6 previous local days; "last week" = the 7 local days before that. Day keys via `dayKey` from `src/core/practice-log.js`.
- Faster: this-window average ≤ 0.85 × last-window average, ≥ 3 timed answers in each window. Top 5.
- Drill times counted only when timed and no hint used; skips never counted.
- Loop learned = the loop's chords key (`loopKey(id, 'chords')`) goes from not solid to solid.
- Section finished = chords step all locked and more than half of the playable slots played by the user (not revealed). First time only per song + section.
- Drill day entries older than 56 days are pruned on write.
- One kv key: `progressLog`. Screens keep working if the store is missing or throws.

**Change from the spec's Data section (builder call):** instead of one `events` array, loops and sections are first-time maps (`loops: { id: iso }`, `sections: { 'songId|section': iso }`) that are never pruned. This keeps "first time only" true after the 8-week prune; both maps stay tiny.

## Review Focus

1. Several drill answers within a second → writes must not lose each other. Chain writes per screen (same pattern as `slipWrite` in `drill.js:298`). Test: two `updateProgressLog` calls awaited in sequence both land (Task 1).
2. Missing, old or malformed `progressLog` (fresh browser, import from an older backup, wrong types) → treated as empty, never throws. Test in Task 1.
3. A loop already solid before this feature ships → no "learned" entry (transition only). Test in Task 2.
4. Window edges across a DST change → day-key windows, TZ pinned in tests. Test in Task 1.
5. A finished section whose song was later removed from the library → that row is skipped on Home, no crash. Handled in Task 3.

---

### Task 1: Progress log core

**Files:**
- Create: `src/core/progress-log.js`
- Test: `tests/core/progress-log.test.js`

**Interfaces:**
- Produces:
  - `KV_KEY = 'progressLog'`, `KEEP_DAYS = 56`
  - `normalizeLog(raw) -> { drill: { [dayKey]: { [chordId]: { sumMs, count } } }, loops: { [id]: iso }, sections: { [songId|section]: iso } }`
  - `addDrillTime(log, chordId, ms, at: Date) -> log` (new object)
  - `markLoopLearned(log, id, at: Date) -> log` (unchanged object if already present)
  - `markSectionFinished(log, songId, section, at: Date) -> log` (unchanged if present)
  - `pruneLog(log, now: Date) -> log` (drops drill days older than `KEEP_DAYS`)
  - `weeklyGains(log, now: Date) -> { faster: [{ chordId, beforeMs, afterMs }], loops: [id], sections: [{ songId, section }] }`
  - `async updateProgressLog(store, fn: (log) => log) -> log`: get, `normalizeLog`, `fn`, `pruneLog(_, new Date())`, set.

- [x] **Step 1: Write the failing tests** (top line `process.env.TZ = 'America/New_York';` as in `practice-log.test.js`)

```js
test('normalizeLog fills a missing or malformed log', () => {
  for (const raw of [undefined, null, 5, [], { drill: 'x', loops: [], sections: null }])
    assert.deepEqual(normalizeLog(raw), { drill: {}, loops: {}, sections: {} });
});
test('addDrillTime sums per local day and chord', () => {
  let log = normalizeLog();
  log = addDrillTime(log, 'Am7', 1000, new Date(2026, 10, 30, 9));
  log = addDrillTime(log, 'Am7', 2000, new Date(2026, 10, 30, 22));
  assert.deepEqual(log.drill['2026-11-30'].Am7, { sumMs: 3000, count: 2 });
});
test('markSectionFinished and markLoopLearned keep the first date', () => {
  let log = markSectionFinished(normalizeLog(), 's1', 'Verse', new Date(2026, 10, 1));
  const again = markSectionFinished(log, 's1', 'Verse', new Date(2026, 10, 20));
  assert.equal(again, log);
  log = markLoopLearned(log, 'axis', new Date(2026, 10, 2));
  assert.equal(markLoopLearned(log, 'axis', new Date(2026, 10, 25)), log);
});
test('pruneLog drops drill days older than 56 days', () => { /* day 57 back gone, day 55 back kept */ });
test('weeklyGains: faster needs 3+ answers in both windows and a 15% drop', () => {
  // now = 2026-11-30. This window 11-24..11-30, last window 11-17..11-23.
  // Am7: last 3×2000, this 3×1500 -> listed { chordId: 'Am7', beforeMs: 2000, afterMs: 1500 }
  // C:   last 3×1000, this 3×900  -> 10% drop, not listed
  // F:   last 2×2000, this 3×1000 -> too few last week, not listed
  // 6 qualifying chords -> only 5 returned, biggest relative drop first
});
test('weeklyGains: loops and sections only from this window', () => {
  // loops learned 11-24 (in) and 11-23 (out); section finished 11-30 (in)
});
test('weeklyGains windows count days, not hours, across DST', () => {
  // now = 2026-11-07 noon (DST ends 11-01): an entry on 11-01 is this window, 10-31 is last window
});
test('updateProgressLog: back-to-back calls both land', async () => {
  const mem = {}; const store = { get: async (k) => mem[k], set: async (k, v) => { mem[k] = v; } };
  await updateProgressLog(store, (l) => addDrillTime(l, 'C', 1000, new Date()));
  await updateProgressLog(store, (l) => addDrillTime(l, 'C', 1000, new Date()));
  assert.equal(Object.values(mem.progressLog.drill)[0].C.count, 2);
});
```

- [x] **Step 2: Run** `node --test tests/core/progress-log.test.js` — expect FAIL (module not found).
- [x] **Step 3: Implement `src/core/progress-log.js`.** Pure except `updateProgressLog`. Windows built by stepping calendar dates (as `currentStreak` does), not by subtracting milliseconds. Faster sort: `afterMs / beforeMs` ascending, tie-break `chordId`. Loops sorted by date; sections by date.
- [x] **Step 4: Run** `node --test tests/core/progress-log.test.js` — expect PASS. Then `npm test` — all pass.
- [x] **Step 5: Commit** `feat(progress): progress log and weekly gains`

---

### Task 2: Record progress from the three screens

**Files:**
- Modify: `src/views/studio-logic.js` (add `sectionEarned`)
- Modify: `src/views/studio.js:477-490` (renderSteps chords `done`)
- Modify: `src/views/drill.js:176-180` (correct-answer path)
- Modify: `src/views/progressions.js:384` (`endOfRound`)
- Test: `tests/views/studio-logic.test.js`, `tests/views/progressions-logic.test.js`

**Interfaces:**
- Consumes: `updateProgressLog`, `addDrillTime`, `markLoopLearned`, `markSectionFinished` from Task 1.
- Produces: `sectionEarned(round) -> boolean` in `studio-logic.js`. Slot shape as at `studio.js:243`.

- [x] **Step 1: Write the failing tests**

```js
// studio-logic.test.js
const slot = (status, extra = {}) => ({ target: { chord: { id: 'C' } }, status, revealed: status === 'revealed', preset: false, ...extra });
test('sectionEarned: all locked and more than half played', () => {
  assert.equal(sectionEarned([slot('right'), slot('right'), slot('revealed')]), true);
  assert.equal(sectionEarned([slot('right'), slot('revealed')]), false);        // exactly half
  assert.equal(sectionEarned([slot('right'), slot('right'), slot('wrong')]), false); // not all locked
  assert.equal(sectionEarned([slot('right', { overridden: true }), slot('right')]), true); // override counts as played
  assert.equal(sectionEarned([{ target: { chord: null }, status: 'right', preset: true }]), false); // nothing playable
  assert.equal(sectionEarned([{ target: { chord: null }, status: 'right', preset: true }, slot('right')]), true); // presets ignored
});
// progressions-logic.test.js
test('a loop already solid is not newly learned', () => {
  // stats with prog:axis:chords solid before and after recording -> isSolid before === true, so no mark
});
```

- [x] **Step 2: Run** `node --test tests/views/` — expect FAIL (`sectionEarned` not exported).
- [x] **Step 3: Implement `sectionEarned` in `studio-logic.js`.** Playable = slots with `target.chord` and not `preset`. False when none playable or any slot not `right`/`revealed`. True when `played * 2 > playable.length`, played = `status === 'right' && !revealed`.
- [x] **Step 4: Hook Studio.** In `renderSteps`, when `step === 'chords' && done && sectionEarned(round)`, call `updateProgressLog(ctx.store, (l) => markSectionFinished(l, song.id, info.name, new Date()))` once per section per visit (a `Set` of section names on the page), chained on a page-level promise, `.catch` → `console.error`. Skip if `!ctx.store`.
- [x] **Step 5: Hook Drill.** In the correct-answer path (`drill.js:178`), when `timed && !state.usedHint`, add the time with `addDrillTime(l, state.current.id, ms, new Date())`, chained like `slipWrite`. Not in `finish` (skips go through it).
- [x] **Step 6: Hook Name That Progression.** In `endOfRound`, when `cur.scored && cur.mode === 'chords'`: read `wasSolid = isSolid(readNtp().stats, loopKey(id, 'chords'))` before `recordStat`; if `!wasSolid && isSolid(newStats, …)` call `markLoopLearned`. Write via `ctx.store` the same chained way.
- [x] **Step 7: Run** `npm test` — all pass.
- [x] **Step 8: Commit** `feat(progress): record drill times, learned loops and finished sections`

---

### Task 3: Home card

**Files:**
- Create: `src/ui/gains.js`
- Modify: `src/views/home.js` (after the calendar block)
- Modify: `style.css` (next to `.calendar`, line ~222)

**Interfaces:**
- Consumes: `weeklyGains`, `normalizeLog`, `KV_KEY` (Task 1); `CORE_LOOPS` from `src/views/progressions-logic.js` for loop labels; `ctx.library.songs` for titles.
- Produces: `renderGains(gains, { loopLabel: (id) => string, songTitle: (id) => string | null }) -> HTMLElement`.

- [x] **Step 1: Implement `renderGains`** with `h` from `views/dom.js`. Heading "What got better · last 7 days". Three rows:
  - Faster chords: `Am7 1.8s → 1.2s` (one decimal). Empty: "Drill a chord in two different weeks to see it speed up."
  - Loops learned: labels. Empty: "Loops you get solid in Name That Progression show up here."
  - Sections finished: `Title · Section`; rows whose `songTitle` is null are skipped. Empty: "Work out a Studio section mostly by ear and it shows up here."
- [x] **Step 2: Wire into `home.js`** in a new `h2.section` "What got better" after Recent: read `ctx.store.get(KV_KEY)` in the existing async block with the same try/catch and `alive` guard; `weeklyGains(normalizeLog(raw), new Date())`.
- [x] **Step 3: Style** `.gains` like `.calendar` (panel, border, radius, shadow); rows as label + muted values.
- [x] **Step 4: Verify in the browser.** `npm run dev` from the worktree on a free port, open Home: card shows three empty hints. In DevTools, set a sample `progressLog` in IndexedDB `practice-hub` → `kv` covering all three rows (one chord faster, one loop, one section of an existing song, one section of a missing song id), reload: rows show, missing song skipped, no console errors.
- [x] **Step 5: Run** `npm test` — all pass.
- [x] **Step 6: Commit** `feat(home): weekly what-got-better card`
