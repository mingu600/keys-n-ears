# Fix my slips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Fix my slips" mode in Chord Drill that serves only chord qualities whose usual slip is still active, with a "watch the ♭7" style warning, retiring a quality after 3 clean hits in a row.

**Architecture:** Pure helpers in `src/core/slips.js` decide which qualities are active (slip log + per-quality clean-run counts) and turn a slip item into warning text; a run store helper does read-modify-write on kv `chordSlipRuns`. `src/views/drill.js` loads the slip log and runs at mount, keeps them in memory, counts clean solves / slips in every mode, and builds the fix pool from `buildPool` across all families.

**Tech Stack:** Vanilla ES modules, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-fix-my-slips-design.md`

## Global Constraints

- Active = quality with ≥ 3 slips in `chordSlips` (same `min` as `commonSlips`) and run in `chordSlipRuns` < 3.
- Runs shape: kv `chordSlipRuns` = `{ [quality]: { clean: number } }`.
- Clean solve (matched, no hint, no slip logged this prompt) → run + 1; logged slip → run = 0; skip → unchanged. Every mode counts.
- Warning copy: "missing X" → "watch the X"; "X instead of Y" → "Y, not X"; "extra X" → "no X"; "wrong bass" → "watch the bass".
- Mode option label: "Fix my slips", value `fix`.
- Retire copy: "<label> slip fixed" (label = `QUALITIES[q].symbol || 'maj'`).
- Nothing active: pool note "No slips to fix right now, using single chords." and single-chords pool.
- Home page and slip logging format unchanged.

## Review Focus

- Store missing or failing (`ctx.store` null / get throws): fix mode falls back to single chords, drill still works, no crash. (Task 2 manual check.)
- Opening the drill with mode already `fix` (saved setting): first chord appears before the async load; once loaded the pool switches to the fix pool. (Task 2 manual check.)
- A slip and a clean solve on the same prompt (slip, then correct): not clean, run stays 0. (Task 2: `state.slipped`.)
- Corrupt `chordSlipRuns` (not an object, or `clean` not a number): treated as 0. (Task 1 test `activeSlips ignores bad runs`.)
- Retiring the last active quality mid-session: next chord comes from single chords with the note, no empty-pool crash. (Task 2 manual check.)

---

### Task 1: Slip helpers

**Files:**
- Modify: `src/core/slips.js`
- Test: `tests/core/slips.test.js`

**Interfaces:**
- Consumes: existing `commonSlips(slips, { min, max })` → `[{ quality, label, item, count, total }]`.
- Produces:
  - `activeSlips(slips, runs, { min = 3, fixAfter = 3 } = {})` → `[{ quality, label, item }]` (all qualities, no max cap; uses `commonSlips(slips, { min, max: Infinity })`, keeps rows where `runs?.[quality]?.clean` (non-number → 0) `< fixAfter`).
  - `watchText(item: string)` → string, per the copy table; unknown item returned unchanged.
  - `bumpRun(runs, quality, clean: boolean)` → new runs object (pure; `clean` true → +1, false → 0; bad input `runs` treated as `{}`).
  - `updateRun(store, quality, clean)` async → new runs; reads kv `chordSlipRuns`, applies `bumpRun`, writes back.
  - `export const RUNS_KEY = 'chordSlipRuns'`, `export const FIX_AFTER = 3`.

- [x] **Step 1: Write failing tests** in `tests/core/slips.test.js` (reuse the file's `slip()` helper):

```js
test('activeSlips: qualities with ≥3 slips and run < 3', () => {
  const s = [...Array(3)].map(() => slip('m7', ['♭7'])).concat([...Array(3)].map(() => slip('dim', ['♭5'], ['5'])));
  assert.deepEqual(activeSlips(s, { dim: { clean: 3 }, m7: { clean: 2 } }),
    [{ quality: 'm7', label: 'm7', item: 'missing ♭7' }]);
  assert.deepEqual(activeSlips(s.slice(0, 2), {}), []);
});
test('activeSlips is not capped at 5', () => {
  const many = ['m', 'm7', '7', 'dim', 'aug', 'sus2'].flatMap((q) => [...Array(3)].map(() => slip(q, ['root'])));
  assert.equal(activeSlips(many, {}).length, 6);
});
test('activeSlips ignores bad runs', () => {
  const s = [...Array(3)].map(() => slip('m7', ['♭7']));
  assert.equal(activeSlips(s, null).length, 1);
  assert.equal(activeSlips(s, { m7: { clean: 'x' } }).length, 1);
});
test('watchText rewrites slip items', () => {
  assert.equal(watchText('missing ♭7'), 'watch the ♭7');
  assert.equal(watchText('5 instead of ♭5'), '♭5, not 5');
  assert.equal(watchText('extra 9'), 'no 9');
  assert.equal(watchText('wrong bass'), 'watch the bass');
});
test('bumpRun counts clean hits and resets on a slip', () => {
  assert.deepEqual(bumpRun({}, 'm7', true), { m7: { clean: 1 } });
  assert.deepEqual(bumpRun({ m7: { clean: 2 }, dim: { clean: 1 } }, 'm7', false), { m7: { clean: 0 }, dim: { clean: 1 } });
  assert.deepEqual(bumpRun(null, 'm7', true), { m7: { clean: 1 } });
});
test('updateRun reads, bumps and writes chordSlipRuns', async () => {
  const kv = new Map([['chordSlipRuns', { m7: { clean: 1 } }]]);
  const store = { get: async (k) => kv.get(k), set: async (k, v) => kv.set(k, v) };
  assert.deepEqual(await updateRun(store, 'm7', true), { m7: { clean: 2 } });
  assert.deepEqual(kv.get('chordSlipRuns'), { m7: { clean: 2 } });
});
```

- [x] **Step 2:** Run `node --test tests/core/slips.test.js` — expect FAIL (imports not exported).
- [x] **Step 3:** Implement the five exports above in `src/core/slips.js`.
- [x] **Step 4:** Run `npm test` — expect all PASS.
- [x] **Step 5:** Commit `feat(slips): active slips, warning text and clean-run counts`.

### Task 2: Fix my slips mode in Chord Drill

**Files:**
- Modify: `src/views/drill.js`, `style.css`
- Test: manual in the browser (view has no unit tests); `npm test` stays green.

**Interfaces:**
- Consumes: Task 1 exports; `buildPool({ families, slash })`, `FAMILIES`, `QUALITIES` from `src/theory/chords.js`.

- [x] **Step 1: Markup.** Add `<option value="fix">Fix my slips</option>` to `#mode`. Add `<p id="watch" class="watch"></p>` directly after `.chordrow` in `.stage`. CSS in `style.css` near `.chordrow`: `.watch { text-align: center; color: var(--lilac-deep); margin: .25rem 0 0; min-height: 1.4em; }` (check the variable exists; use an existing accent variable if not).
- [x] **Step 2: State + load.** Add `state.slipLog = []`, `state.runs = {}`, `state.slipsLoaded = false`, `state.slipped = false`. After the initial `nextChord()`, an async load: read `chordSlips` and `RUNS_KEY` from `ctx.store` (try/catch, `console.error` on failure, keep empty); set `slipsLoaded = true`; if `state.settings.mode === 'fix'`, call `applySettings()`.
- [x] **Step 3: Pool.** In `rebuildPool`, when mode is `fix`: `active = activeSlips(state.slipLog, state.runs)`; pool = `buildPool({ families: Object.keys(FAMILIES), slash: state.settings.slash })` filtered to active qualities; ignores `source` (Claude's call). If `slipsLoaded` and pool is empty → note "No slips to fix right now, using single chords." and fall back to the normal path. Before load, fall back silently. Store `state.watch = new Map(active.map((a) => [a.quality, watchText(a.item)]))`.
- [x] **Step 4: Prompt.** In `nextChord`: reset `state.slipped = false`; set `#watch` text to `state.watch.get(state.current.quality) ?? ''` only when mode is `fix` and the fix pool is in use, else `''`.
- [x] **Step 5: Counting.** In `logSlip`, after the `matches` guard: `state.slipped = true`; push the slip onto `state.slipLog` (keep last 500); `state.runs = bumpRun(state.runs, quality, false)`; chain `updateRun(ctx.store, quality, false)` onto `slipWrite`. In `check()`, at the success point (after the voice-lead check), if `!state.usedHint && !state.slipped`: bump in memory + chain `updateRun(..., true)`; if the new run equals `FIX_AFTER` and the quality was active (in `state.watch` / `activeSlips` before the bump), the `finish` message becomes `"<label> slip fixed"`, and in fix mode call `rebuildPool()` before the next chord.
- [x] **Step 6: Verify.** `npm test` all PASS. Then in the browser (`npm run dev` from this worktree on a free port, e.g. `python3 -m http.server 8011`): seed 3 `m7` slips by playing wrong m7s (or via devtools store), pick "Fix my slips", confirm only m7 chords with "watch the ♭7", play 3 clean → "m7 slip fixed" and fallback note. Reload with mode `fix` saved: no crash, pool switches after load.
- [x] **Step 7:** Commit `feat(drill): fix my slips mode`.
