# Chord Slips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Log which notes were missing/extra when a Chord Drill attempt is wrong, and show the most common slip per chord quality on the home page.

**Architecture:** A pure `chordDiff()` beside `matches()` names missing/extra tones by role. A pure `src/core/slips.js` turns slips into display items, aggregates them per quality, and appends to kv `chordSlips`. Drill feeds Studio's `createChordCapture` from `note` events; home reads `chordSlips`.

**Tech Stack:** Vanilla ES modules, `node --test`, IndexedDB-backed `ctx.store` (`get`/`set`).

**Spec:** `docs/superpowers/specs/2026-11-29-chord-slips-design.md`

## Global Constraints

- Slip record: `{ chordId, quality, missing: string[], extra: string[], wrongBass: boolean, at: ISO string }`.
- kv key `chordSlips`, read-modify-write, keep the latest 500.
- Attempt = full release with ≥ 2 notes, chord not yet solved, `matches()` false. Voice-lead reject is not a slip.
- Home: section "Common slips" after Recent; qualities with ≥ 3 slips; max 5 rows; most misses first; row = quality symbol, top item, "N of M misses". Empty: "Miss a chord in Chord Drill and the usual slip shows up here."
- Swap: a missing and an extra role a semitone apart → one item `"<extra> instead of <missing>"`.
- Drill scoring and timing are unchanged. Song Studio logs nothing.

## Review Focus

1. Chord held through the 350 ms auto-advance, then released → must not log a slip against the *new* chord (capture resets in `nextChord`). Covered by manual check in Task 3.
2. `chordDiff` and `matches` disagreeing (a "wrong" chord with empty diff, or vice versa) → property test over every pool chord in Task 1.
3. Several quick wrong releases → each slip saved; no lost writes from overlapping read-modify-writes (writes chained in Task 3; `appendSlip` test in Task 2).
4. `chordSlips` missing, not an array, or store unavailable → home shows the empty state, drill keeps working (Task 2 test, Task 4 try/catch).
5. Lenient on with a dropped 5th in a 4-note chord, or a rootless extended voicing → not counted as missing (Task 1 tests).

---

### Task 0: Bring in Song Studio

The worktree branched before Studio merged; `createChordCapture` exists only on `main`.

- [ ] **Step 1:** `git rebase main` in the worktree (needs the user's OK if the permission check blocks it).
- [ ] **Step 2:** `npm test` → PASS; `grep -n "export function createChordCapture" src/views/studio-logic.js` → one hit.

### Task 1: `chordDiff` in chords.js

**Files:** Modify `src/theory/chords.js` (after `matches`); Test `tests/theory/chords.test.js`

**Interfaces:**
- Produces: `chordDiff(chord, heldNotes, { lenient = true, strict = false } = {}) -> { missing: string[], extra: string[], wrongBass: boolean }`; `roleLabel(semis: number) -> string`; `ROLE_PC: Record<string, number>` (label → semitone mod 12).

- [ ] **Step 1: Failing tests**

```js
test('chordDiff names missing and extra tones by role', () => {
  const c = makeChord('C', 'maj7');
  assert.deepEqual(chordDiff(c, [60, 64, 67]), { missing: ['7'], extra: [], wrongBass: false });
  assert.deepEqual(chordDiff(makeChord('C', 'dim'), [60, 63, 67]), { missing: ['♭5'], extra: ['5'], wrongBass: false });
  assert.deepEqual(chordDiff(makeChord('C', 'm7'), [60, 64, 67, 70]), { missing: ['♭3'], extra: ['3'], wrongBass: false });
});
test('chordDiff follows lenient, strict and essential rules', () => {
  assert.deepEqual(chordDiff(makeChord('C', 'maj7'), [60, 64, 71]).missing, []);              // lenient drops 5th
  assert.deepEqual(chordDiff(makeChord('C', 'maj7'), [60, 64, 71], { lenient: false }).missing, ['5']);
  assert.deepEqual(chordDiff(makeChord('C', '9'), [64, 70, 74]).missing, []);                   // rootless shell ok
  assert.deepEqual(chordDiff(makeChord('C', '9'), [64, 70, 74], { strict: true }).missing, ['root', '5']);
  assert.deepEqual(chordDiff(makeChord('C', '9'), [60, 64, 70]).missing, ['9']);
});
test('chordDiff flags a wrong bass on slash chords', () => {
  assert.equal(chordDiff(makeChord('C', 'maj', 1), [60, 64, 67]).wrongBass, true);
  assert.equal(chordDiff(makeChord('C', 'maj', 1), [52, 60, 67]).wrongBass, false);
});
test('chordDiff is empty exactly when matches is true', () => {
  const pool = buildPool({ families: Object.keys(FAMILIES), slash: true });
  const sets = [[60, 64, 67], [60, 63, 67, 70], [60, 64, 70], [52, 60, 67], [62, 65, 69, 72], [64, 70, 74]];
  for (const chord of pool) for (const held of sets) for (const opts of [{}, { lenient: false }, { strict: true }]) {
    const d = chordDiff(chord, held, opts);
    const empty = !d.missing.length && !d.extra.length && !d.wrongBass;
    assert.equal(empty, matches(chord, held, opts), `${chord.id} ${held} ${JSON.stringify(opts)}`);
  }
});
```

- [ ] **Step 2:** `node --test tests/theory/chords.test.js` → FAIL (`chordDiff` not exported).
- [ ] **Step 3: Implement.** Mirror `matches()` rule-for-rule: required set = `essential` (unless strict) else all tones minus the lenient-droppable perfect 5th; missing labels come from each missing tone's `semis`; extra = held pcs not in `chord.pcs` and not `bassPc`, labelled `roleLabel((pc - rootPc + 12) % 12)`; `wrongBass` = `bassPc !== null` and lowest held note's pc ≠ `bassPc`. Empty `heldNotes` → every required tone missing. Order labels by semitone. Labels: 0 `root`, 1 `♭2`, 2 `2`, 3 `♭3`, 4 `3`, 5 `4`, 6 `♭5`, 7 `5`, 8 `♯5`, 9 `6`, 10 `♭7`, 11 `7`, 13 `♭9`, 14 `9`, 15 `♯9`, 17 `11`, 21 `13`.
- [ ] **Step 4:** Same command → PASS; `npm test` → PASS.
- [ ] **Step 5:** `git commit -am "feat(theory): chordDiff names missing and extra chord tones"`

### Task 2: `src/core/slips.js`

**Files:** Create `src/core/slips.js`; Test `tests/core/slips.test.js`

**Interfaces:**
- Consumes: `ROLE_PC`, `QUALITIES` from `src/theory/chords.js`.
- Produces:
  - `makeSlip(chord, diff, at: Date) -> Slip`
  - `slipItems(slip) -> string[]` — swaps first (`"5 instead of ♭5"`), then `"missing X"`, `"extra X"`, `"wrong bass"`; each role used at most once.
  - `commonSlips(slips: unknown, { min = 3, max = 5 } = {}) -> { quality, label, item, count, total }[]` — `label` = `QUALITIES[q].symbol || 'maj'`; non-array input → `[]`.
  - `appendSlip(store, slip, cap = 500) -> Promise<Slip[]>` — re-reads `chordSlips` right before writing.

- [ ] **Step 1: Failing tests**

```js
const slip = (quality, missing, extra = [], wrongBass = false, at = '2026-11-29T10:00:00Z') =>
  ({ chordId: 'C' + quality, quality, missing, extra, wrongBass, at });
test('slipItems pairs semitone-apart roles into swaps', () => {
  assert.deepEqual(slipItems(slip('dim', ['♭5'], ['5'])), ['5 instead of ♭5']);
  assert.deepEqual(slipItems(slip('maj7', ['7'], ['♭3'])), ['missing 7', 'extra ♭3']);
  assert.deepEqual(slipItems(slip('maj', [], [], true)), ['wrong bass']);
});
test('commonSlips: top item per quality, min 3, most misses first, max 5', () => {
  const s = [...Array(4)].map(() => slip('m7', ['♭7'])).concat([slip('m7', ['♭3'])],
    [...Array(3)].map(() => slip('dim', ['♭5'], ['5'])), [slip('maj', ['3']), slip('maj', ['3'])]);
  assert.deepEqual(commonSlips(s), [
    { quality: 'm7', label: 'm7', item: 'missing ♭7', count: 4, total: 5 },
    { quality: 'dim', label: 'dim', item: '5 instead of ♭5', count: 3, total: 3 },
  ]);
  assert.deepEqual(commonSlips(null), []);
  assert.deepEqual(commonSlips('junk'), []);
});
test('commonSlips tie goes to the most recent item', () => {
  const s = [slip('m', ['5'], [], false, '2026-11-01T00:00:00Z'), slip('m', ['♭3'], [], false, '2026-11-02T00:00:00Z'),
    slip('m', ['5'], [], false, '2026-11-03T00:00:00Z'), slip('m', ['♭3'], [], false, '2026-11-04T00:00:00Z')];
  assert.equal(commonSlips(s)[0].item, 'missing ♭3');
});
test('appendSlip keeps the latest 500 and tolerates bad data', async () => {
  const kv = { chordSlips: 'junk' };
  const store = { get: async (k) => kv[k], set: async (k, v) => { kv[k] = v; } };
  await appendSlip(store, slip('m', ['5']));
  assert.equal(kv.chordSlips.length, 1);
  kv.chordSlips = [...Array(500)].map((_, i) => slip('m', [String(i)]));
  await appendSlip(store, slip('maj', ['3']));
  assert.equal(kv.chordSlips.length, 500);
  assert.equal(kv.chordSlips.at(-1).quality, 'maj');
  assert.deepEqual(kv.chordSlips[0].missing, ['1']);
});
```

- [ ] **Step 2:** `node --test tests/core/slips.test.js` → FAIL (module missing).
- [ ] **Step 3: Implement** the four functions. Swap test: `Math.abs(ROLE_PC[a] - ROLE_PC[b])` is 1 or 11. `makeSlip` copies `chord.id`, `chord.quality`, diff fields, `at.toISOString()`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** `git add src/core/slips.js tests/core/slips.test.js && git commit -m "feat(core): chord slip items, aggregation and storage"`

### Task 3: Log slips from Chord Drill

**Files:** Modify `src/views/drill.js`

**Interfaces:**
- Consumes: `createChordCapture` (`src/views/studio-logic.js`), `chordDiff`, `matches` (`chords.js`), `makeSlip`, `appendSlip` (`slips.js`), `ctx.midi.on('note', ({ type, note }) => …)`.

- [ ] **Step 1:** `let capture = createChordCapture()`; reset it at the top of `nextChord()`.
- [ ] **Step 2:** Subscribe `midi.on('note')`: `on` → `capture.on(note)`; `off` → `const notes = capture.off(note)`. If `notes && notes.length >= 2 && !state.solved && state.current && !matches(state.current, notes, opts)`, build `makeSlip(state.current, chordDiff(state.current, notes, opts), new Date())` where `opts = { lenient, strict }` from settings. Unsubscribe in the cleanup.
- [ ] **Step 3:** Chain writes: `slipWrite = slipWrite.then(() => appendSlip(ctx.store, slip)).catch((e) => console.error('chord slip not saved', e))`; skip when `!ctx.store`.
- [ ] **Step 4: Manual check** (`npm run dev`, `#/drill`, QWERTY keys): play C–E–G for Cmaj7 and release → `await ctx.store.get('chordSlips')` (devtools console; `window.ctx` exists on localhost) shows `missing: ['7']`. Play a correct chord, keep holding through the advance, release → no new slip. One stray key released alone → no slip. `npm test` → PASS.
- [ ] **Step 5:** `git commit -am "feat(drill): log missing and extra notes on wrong chords"`

### Task 4: Home "Common slips"

**Files:** Modify `src/views/home.js`; Modify `style.css` (only if rows need a class: reuse `recent-list` styling)

**Interfaces:**
- Consumes: `commonSlips` (`slips.js`), `h`, `put` (`dom.js`).

- [ ] **Step 1:** Append `<h2 class="section">Common slips</h2>` and a `div.slips` after Recent. In the existing async block, read `chordSlips` (try/catch → `[]`), render `commonSlips(...)` as `ul.recent-list` rows: `h('li', {}, h('strong', {}, r.label), ` ${r.item} `, h('span', { class: 'muted' }, `· ${r.count} of ${r.total} misses`))`, or the empty-state `p.muted`.
- [ ] **Step 2: Manual check:** after Task 3's misses (≥ 3 for one quality) home shows the row; with an empty store it shows the empty text. `npm test` → PASS.
- [ ] **Step 3:** `git commit -am "feat(home): show the most common chord slip per quality"`
