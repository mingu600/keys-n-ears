# Inversion Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an "Inversions" mode to Chord Drill that names a specific inversion and checks the lowest note, root position included.

**Architecture:** A pure `inversionTarget()` in `chords.js` wraps `makeChord` and always sets `bassPc`, so the existing `matches()` lowest-note check enforces every inversion unchanged. Pool builders (all chords / from songs) are pure; `drill.js` only gains a Mode option and a pool branch.

**Tech Stack:** Vanilla ES modules, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-29-inversion-targets-design.md`

## Global Constraints

- Labels: `C (root pos.)`, `C/E (1st inv)`, `C/G (2nd inv)`, `Cmaj7/B (3rd inv)`.
- Invertible qualities: maj, m, maj7, m7, 7 (the existing `INVERTIBLE` set).
- Single chords, Voice leading, and the Slash chords toggle behave exactly as before.

## Review Focus

- Root-position target played as an inversion (E-G-C for `C (root pos.)`) must be rejected — Task 1 test.
- Only non-invertible families checked (e.g. just Color) → pool falls back to triads, not empty — Task 1 test.
- Song chords that are slash chords over a foreign bass (F/G) or extended (C9) → F/G contributes F maj; C9 is dropped — Task 2 test.
- Songs with no invertible chords → "From my songs" falls back to All chords with the existing note — Task 3 manual check.
- Switching Mode back to Single chords restores the normal pool — Task 3 manual check.

---

### Task 1: Inversion targets and pool in chord theory

**Files:**
- Modify: `src/theory/chords.js`
- Test: `tests/theory/chords.test.js`

**Interfaces:**
- Produces: `INVERSION_NAMES = ['root pos.', '1st inv', '2nd inv', '3rd inv']`
- Produces: `inversionTarget(rootName: string, quality: string, inv: number) -> chord` — same shape as `makeChord`, with `bassPc`/`bassName` always set (root's for inv 0), `inversion: inv`, and `id`/`symbol` = `"<makeChord symbol> (<INVERSION_NAMES[inv]>)"`.
- Produces: `isInvertible(quality: string) -> boolean`
- Produces: `buildInversionPool(families: string[]) -> { pool: chord[], fellBack: boolean }` — every invertible quality in `families`, roots from MAJOR_ROOTS / MINOR_ROOTS as `buildPool` does, inversions `0..tones.length-1`. When no invertible quality is in `families`, uses `['triads']` and `fellBack: true`.

- [x] **Step 1: Write failing tests**

```js
test('inversion targets label both forms', () => {
  assert.equal(inversionTarget('C', 'maj', 0).symbol, 'C (root pos.)');
  assert.equal(inversionTarget('C', 'maj', 1).symbol, 'C/E (1st inv)');
  assert.equal(inversionTarget('C', 'maj', 2).symbol, 'C/G (2nd inv)');
  assert.equal(inversionTarget('C', 'maj7', 3).symbol, 'Cmaj7/B (3rd inv)');
});
test('root position target needs the root lowest', () => {
  const c = inversionTarget('C', 'maj', 0);
  assert.ok(matches(c, [48, 64, 67, 72]));
  assert.ok(!matches(c, [64, 67, 72]));
});
test('first inversion target needs the 3rd lowest', () => {
  const c = inversionTarget('C', 'maj', 1);
  assert.ok(matches(c, [52, 60, 67]));
  assert.ok(!matches(c, [48, 64, 67]));
});
test('inversion pool sizes and fallback', () => {
  assert.equal(buildInversionPool(['triads']).pool.length, 72);
  assert.equal(buildInversionPool(['sevenths']).pool.length, 144);
  const fb = buildInversionPool(['color']);
  assert.ok(fb.fellBack);
  assert.equal(fb.pool.length, 72);
  assert.ok(!buildInversionPool(['triads', 'color']).fellBack);
});
```

- [x] **Step 2: Run** `node --test tests/theory/chords.test.js` — expect FAIL (`inversionTarget` not exported).
- [x] **Step 3: Implement** the four exports above in `src/theory/chords.js`.
- [x] **Step 4: Run** `npm test` — expect all PASS.
- [x] **Step 5: Commit** `git commit -am "feat(theory): inversion targets and pool"`

### Task 2: Inversion pool from songs

**Files:**
- Modify: `src/views/drill-logic.js`
- Test: `tests/views/drill-logic.test.js`

**Interfaces:**
- Consumes: `poolFromSongs`, `inversionTarget`, `isInvertible`, `QUALITIES` (Task 1).
- Produces: `inversionPoolFromSongs(songs) -> chord[]` — unique `root+quality` pairs from `poolFromSongs(songs)`, invertible only, expanded to every inversion via `inversionTarget`.

- [x] **Step 1: Write failing test**

```js
test('inversionPoolFromSongs expands invertible song chords', () => {
  const songs = [{ timeSignature: [4, 4], sections: [{ name: 'V', bars: [['C', 'C/E'], ['F/G', 'C9']] }] }];
  assert.deepEqual(inversionPoolFromSongs(songs).map(c => c.id).sort(),
    ['C (root pos.)', 'C/E (1st inv)', 'C/G (2nd inv)', 'F (root pos.)', 'F/A (1st inv)', 'F/C (2nd inv)'].sort());
});
```

- [x] **Step 2: Run** `node --test tests/views/drill-logic.test.js` — expect FAIL.
- [x] **Step 3: Implement** `inversionPoolFromSongs` in `src/views/drill-logic.js`.
- [x] **Step 4: Run** `npm test` — expect all PASS.
- [x] **Step 5: Commit** `git commit -am "feat(drill): inversion pool from songs"`

### Task 3: Inversions mode in the drill view

**Files:**
- Modify: `src/views/drill.js` (Mode `<select>` in `DRILL_HTML`, `rebuildPool`)

**Interfaces:**
- Consumes: `buildInversionPool` (Task 1), `inversionPoolFromSongs` (Task 2).

- [x] **Step 1:** Add `<option value="inversions">Inversions</option>` to the Mode select.
- [x] **Step 2:** In `rebuildPool`, when `state.settings.mode === 'inversions'`: songs source uses `inversionPoolFromSongs` (empty → fall back with the existing note text); otherwise `buildInversionPool(families)`, and when `fellBack`, set `state.poolNote = 'Inversions use triads and 7ths, so using triads.'`. Other modes unchanged. `nextChord` needs no change (mode isn't `lead`, so it uses `pickNext`).
- [x] **Step 3: Run** `npm test` — expect all PASS.
- [ ] **Step 4: Manual check** in the running worktree (`npm run dev` on a spare port): choose Inversions → prompts show labels; playing E-G-C for `C (root pos.)` doesn't count; Color-only shows the fallback note; switching to Single chords shows plain symbols again.
- [x] **Step 5: Commit** `git commit -am "feat(drill): inversions mode"`
