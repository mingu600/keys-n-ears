# Name That Progression Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Name That Progression: hear a progression (8 core loops, then real song sections) or a single chord, and play it back on the piano, bass first, with guess-then-check rounds.

**Architecture:** A pure logic module `src/views/progressions-logic.js` (unit-tested) holds the loop catalogue, chord building and spelling, voicing, pacing rules, pools and scoring. One view `src/views/progressions.js` with three tabs wires it to the sound engine, MIDI, scheduler and library. It imports Song Studio's tested checkers from `src/views/studio-logic.js` and does not modify Studio.

**Tech Stack:** plain ES modules, no build, `node --test`, Web MIDI via `src/core/midi.js`, Web Audio via `src/core/sound.js`, YouTube via `src/core/youtube.js`.

**Spec:** `docs/superpowers/specs/2026-11-30-name-that-progression-design.md` (parent: `2026-11-18-practice-hub-design.md` §6.3). Read both.

## Global Constraints

- Before Task 1: `git checkout -b name-that-progression` from `main`. Work only on that branch. Merge to `main` only after the user approves (fast-forward only, no merge commits).
- No build step, no new dependencies. `npm test` passes, all existing tests included.
- Do not modify Song Studio files (`src/views/studio.js`, `src/views/studio-logic.js`); import from them only.
- Stats and settings live in localStorage `ntp:v1` as `{ settings, stats }`; never write Chord Drill's `chord-drill:v2`. Read `chord-drill:v2`.settings.strict (default false) for chord checking.
- Stats keys: `prog:<loopId>:bass`, `prog:<loopId>:chords`, `prog:song:<songId>/<section>:bass|chords`, `earchord:<quality>`.
- Solid = `n >= 3 && ema <= 0.3`.
- Playback: 2 s drone, then the progression twice, one chord every 1.6 s.
- Guess-then-check is the default; "Help me" (off by default) gives instant marks and counts as a hint.
- Route `#/progressions`; home tile title `Name That Progression`, desc `Hear a progression, play it back.`
- QWERTY/mouse fallback must work. Keys handled by the view are ignored when `isTextEntryTarget(e.target)`.
- Cozy pastel theme: reuse `style.css` classes; add only what's needed.

## Review Focus

1. **Spelling in flat and sharp keys:** E♭ major I–V–vi–IV must read E♭, B♭, Cm, A♭, and F♯ minor ♭VI must read D, not C𝄪/E♭♭. Test in Task 1 (`buildLoop` spelling across all 12 tonics: no double accidentals).
2. **Rotations of one cycle mapping to the wrong loop:** a song section vi–IV–I–V in C must match `axis-minor`, not `axis`; Am–F–C–G in A minor must match `minor-climb`. Test in Task 1 (`matchCoreLoop`).
3. **Leaving the screen or switching tabs mid-playback:** the sequence and drone must stop, with no stuck piano notes. Task 3 manual check, plus cleanup returned from `mount`.
4. **A song with no playable sections after the genre filter:** the Songs tab shows a message, not a crash. Test in Task 2 (`songPool` of an empty or unplayable library is `[]`).
5. **Stats written twice for one round** (Check then Reveal, or Enter pressed twice at round end): exactly one record per round. Test in Task 2 (`roundScore` is pure; Task 3's view records only on the round-end transition, checked manually).

---

### Task 1: Loop catalogue, chord building, matching, voicing

**Files:**
- Create: `src/views/progressions-logic.js`
- Test: `tests/views/progressions-logic.test.js`

**Interfaces:**
- Consumes: `makeChord(rootName, quality)`, `spellInterval(rootName, semis, steps)`, `parseNote` (`src/theory/chords.js`); `triadClass`, `loopOf` (`src/theory/roman.js`).
- Produces:
  - `CORE_LOOPS: { id, label, mode: 'major'|'minor', chords: [semis, quality][] }[]`: the 8 loops of spec §5.1, in that order, with those exact ids, labels and chords.
  - `MAJOR_TONICS = ['C','D♭','D','E♭','E','F','F♯','G','A♭','A','B♭','B']`, `MINOR_TONICS = ['C','C♯','D','E♭','E','F','F♯','G','G♯','A','B♭','B']`.
  - `pickTonic(mode, previous: string|null, rand = Math.random) -> string`: never returns `previous`.
  - `buildLoop(loop, tonic) -> chord[]`: root = `spellInterval(tonic, semis, STEPS[semis])` with `STEPS = {0:0,2:1,3:2,4:2,5:3,7:4,8:5,9:5,10:6,11:6}`, then `makeChord(root, quality)`.
  - `slotsFromChords(chords) -> Slot[]`: `Slot = { symbol, chord, bassPc }` (same shape as Studio's `buildSlots`), `bassPc = chord.bassPc ?? parseNote(chord.root).pc`, consecutive equal symbols collapsed.
  - `matchCoreLoop(chords, key: {tonic, mode}) -> string | null`: reduce with `loopOf`, map each chord to `[(rootPc - tonicPc + 12) % 12, triadClass(quality)]`, and return the id of the core loop with the same `mode` whose chords (mapped the same way) are equal element by element, same start and same length. Else null.
  - `promptVoicing(chord) -> number[]`: bass `36 + bassPc` (36–47) plus upper tones `60 + rootPc + semis` for every tone (not folded, so 9ths, 13ths and altered tones sound above the octave); no duplicate MIDI numbers.
  - `sequenceEvents(chords, { repeats = 2, step = 1.6, start = 2 }) -> { time, notes, duration }[]`: one event per chord per repeat, at `start + i * step` seconds, `duration = step * 0.95`, notes from `promptVoicing`.

- [x] **Step 1: Write failing tests:**
  - `CORE_LOOPS` has 8 entries; ids are exactly `['axis','axis-minor','fifties','three-chord','two-five-one','turnaround','aeolian-vamp','minor-climb']`.
  - `buildLoop(axis, 'E♭')` symbols are `['E♭','B♭','Cm','A♭']`; `buildLoop(minor-climb, 'F♯')` symbols are `['F♯m','D','A','E']`; `buildLoop(two-five-one, 'B♭')` symbols are `['Cm7','F7','B♭maj7']`.
  - For every loop × every tonic of its mode list, no chord root contains `𝄪`, `♭♭` or `##`.
  - `pickTonic('major', 'C', () => 0)` is not `'C'`; 200 random calls cover at least 10 tonics.
  - `matchCoreLoop` on C, G, Am, F in C major → `'axis'`; Am, F, C, G in C major → `'axis-minor'`; Am, F, C, G in A minor → `'minor-climb'`; C G C G (a repeat of C G) in C major → null; C, G, Am, F, C, G, Am, F → `'axis'` (reduced by `loopOf`).
  - `promptVoicing(makeChord('C','9'))` contains 36 and 74 (the 9th above the octave); `promptVoicing(makeChord('C','maj'))` is `[36, 60, 64, 67]` sorted.
  - `sequenceEvents` of 4 chords gives 8 events, the first at time 2, the fifth at 2 + 4 × 1.6.
- [x] **Step 2: Run** `node --test tests/views/progressions-logic.test.js`. Expected: FAIL (module missing).
- [x] **Step 3: Implement** the exports above in `src/views/progressions-logic.js` (pure, no DOM or storage).
- [x] **Step 4: Run** `npm test`. Expected: all PASS.
- [x] **Step 5: Commit** `feat(progressions): loop catalogue, spelling, matching and voicing`.

### Task 2: Pacing, pools and scoring

**Files:**
- Modify: `src/views/progressions-logic.js`
- Test: `tests/views/progressions-logic.test.js`

**Interfaces:**
- Consumes: Task 1 exports; `buildSlots(song, section)`, `sectionKey(song, section)` (`studio-logic.js`); `loopOf` (`roman.js`); `withHint`, `SKIP_SCORE` (`scheduler.js`).
- Produces:
  - `isSolid(stats, key) -> boolean`: `n >= 3 && ema <= 0.3`.
  - `openLoops(stats, { all = false }) -> loop[]`: first 3; then each next loop if every already-open loop has `prog:<id>:bass` solid; `all` → all 8.
  - `loopMode(stats, id) -> 'bass'|'chords'`: chords iff `prog:<id>:bass` solid.
  - `loopKey(id, mode) -> string` and `songKey(songId, section, mode) -> string` per the key formats in Global Constraints.
  - `loopStatus(stats, { all }) -> { id, label, status: 'locked'|'bass'|'chords'|'solid' }[]`: `solid` = chords key solid.
  - `songPool(songs) -> { song, section, key, slots }[]`: for every section with valid `sectionKey`, `slots = promptSlots(buildSlots(song, section.name))`, kept when `2 <= slots.length <= 8` and every slot has a chord.
  - `promptSlots(slots) -> Slot[]`: if `loopOf(slots.map(s => s.chord))` is shorter and the slots are exact repeats of that period (by symbol), return the first period; else `slots`.
  - `roundScore({ slots, wrongOnFirstCheck, revealed, helped }) -> number`: `revealed` → `SKIP_SCORE`; else `wrongOnFirstCheck / slots`, raised by `withHint` when `helped`.
  - `QUALITY_LEVELS = [['maj','m'], ['maj7','7','m7','m7b5','dim7'], ['sus2','sus4','add9'], ['9','m9','maj9','13','7b9','7#9']]`.
  - `openQualities(stats, { all = false }) -> string[]`: level 1; each next level when every quality open so far has `earchord:<q>` solid; `all` → all.
  - `nameItScore(wrongPicks, revealed) -> number`: `revealed` → 1; else `Math.min(wrongPicks / 3, 1)`.
  - `QUALITY_LABELS: Record<string,string>`: `maj 'major', m 'minor', maj7 'maj7', 7 'dom 7', m7 'm7', m7b5 'half-dim', dim7 'dim7', sus2 'sus2', sus4 'sus4', add9 'add9', 9 '9', m9 'm9', maj9 'maj9', 13 '13', 7b9 '7♭9', 7#9 '7♯9'`.

- [x] **Step 1: Write failing tests:**
  - `openLoops({})` ids are the first 3. With `prog:axis:bass`, `prog:axis-minor:bass` and `prog:fifties:bass` all `{ n: 3, ema: 0.2 }`, 4 loops are open. With one of them `{ n: 3, ema: 0.5 }`, still 3. `openLoops({}, { all: true })` gives 8.
  - `loopMode` is `'bass'` for empty stats and `'chords'` once its bass key is solid.
  - `loopStatus({})` shows 3 `bass` and 5 `locked`.
  - `songPool([])` is `[]`. A song whose only section has 1 chord, or an unparseable chord, gives `[]`. A section `[['C'],['G'],['C'],['G']]` yields slots `['C','G']`. A 4-chord section in C yields one entry with `key.tonic === 'C'`.
  - `roundScore({ slots: 4, wrongOnFirstCheck: 1 })` is 0.25; with `helped: true` it is 0.7; with `revealed: true` it is 1.
  - `openQualities({})` is `['maj','m']`; with both solid, level 2 joins (7 qualities).
  - `nameItScore(1, false)` ≈ 0.333; `nameItScore(5, false)` is 1; `nameItScore(0, true)` is 1.
- [x] **Step 2: Run** `node --test tests/views/progressions-logic.test.js`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** `npm test`. Expected: PASS.
- [x] **Step 5: Commit** `feat(progressions): pacing, song pool and scoring`.

### Task 3: Screen, route, home tile and the Loops tab

**Files:**
- Create: `src/views/progressions.js`
- Modify: `src/main.js` (route), `src/views/home.js` (tile), `style.css`

**Interfaces:**
- Consumes: Tasks 1–2; `checkBass`, `checkChord`, `checkRound`, `createChordCapture` (`studio-logic.js`); `record`, `pickNext` (`scheduler.js`); `ctx.sound.playSequence(events) -> {stop}`, `ctx.sound.drone.start(pc)/stop()`, `ctx.midi.on('note', fn) -> unsubscribe`; `isTextEntryTarget` (`midi.js`); `toRoman` (`roman.js`); `h` (`views/dom.js`). Read `src/views/studio.js` for how it reads Chord Drill's strict setting and wires slots/rounds, and copy those patterns.
- Produces: route `#/progressions` (`#/progressions/:tab` optional with tab `loops|songs|chords`); a shared in-view round controller `{ slots, mode, answers, firstCheck, locked, helped, revealed }` with `startRound(prompt)` / `check()` / `reveal()` / `endRound()`, which Tasks 4–5 reuse inside this file; settings in `ntp:v1`.settings: `{ allLoops, allLevels, drone, nameIt }`.

- [x] **Step 1: Route and tile.** Add `['/progressions', …]` and `['/progressions/:tab', …]` to `src/main.js`. Home tile `{ title: 'Name That Progression', desc: 'Hear a progression, play it back.', href: '#/progressions' }`.
- [x] **Step 2: Shell:** three tabs (Loops, Songs, Single chords) and settings persistence (`ntp:v1`, read-modify-write, try/catch). Songs and Single chords tabs show "coming next" placeholders until Tasks 4–5.
- [x] **Step 3: Loops round:** pick with `pickNext(openLoops(stats, {all}), stats, prev, { keyOf: l => loopKey(l.id, loopMode(stats, l.id)) , tooSimilar: (a, b) => a?.id === b?.id })`; tonic via `pickTonic(loop.mode, prevTonic)`; show `Key: <tonic> <mode>` and the mode line (`Bass mode: play one bass note per chord` / `Chords mode: play each chord`); drone 2 s then `playSequence(sequenceEvents(chords))`; Drone toggle keeps the drone on.
- [x] **Step 4: Answering:** bass mode fills slots from note-ons; chords mode from `createChordCapture`. Backspace clears the last filled unlocked slot. Check (button/Enter): `checkRound` with `checkBass` / `checkChord(…, { strict })`, record first-check results, lock right, clear wrong. Help me and Reveal as spec §5.3.
- [x] **Step 5: Round end** (all locked): show each chord's symbol and `toRoman(chord, key)`, the loop label, "In your library:" with songs whose `songPool` entry has `matchCoreLoop(entry.slots.map(s => s.chord), entry.key) === loop.id` (links `#/studio/<id>`), then `record` once with `roundScore` into `ntp:v1` (re-read before writing) and show Next (button/Enter).
- [x] **Step 6: Progress strip** of 8 chips from `loopStatus`, and the All loops toggle.
- [x] **Step 7: Cleanup:** `mount` returns a cleanup that stops the sequence and drone, unsubscribes MIDI and key listeners, and clears timers. Switching tabs stops playback too.
- [ ] **Step 8: Verify manually** with `npm run dev` and Chrome (chrome-devtools MCP): Loops tab plays, bass answers via QWERTY get checked, a wrong round then retry works, Reveal ends the round, Next starts another in a different key, stats appear in `localStorage['ntp:v1']`, leaving the page mid-playback stops sound, no console errors. Stop the server you started (by its PID). `npm test`: PASS.
- [x] **Step 9: Commit** `feat(progressions): screen, home tile and Loops tab`.

### Task 4: Songs tab

**Files:**
- Modify: `src/views/progressions.js`, `style.css`

**Interfaces:**
- Consumes: Task 3's round controller; `songPool`, `songKey`, `matchCoreLoop`, `CORE_LOOPS` (Tasks 1–2); `filterByGenre` (`library.js`); `marksFor`, `loopRange`, `formOf` (`studio-logic.js`); `createYouTube` (`youtube.js`); kv `sectionMarks` via `ctx.store.get`.

- [x] **Step 1: Pool:** `songPool(filterByGenre(ctx.library.songs, ctx.settings.genres))`, rebuilt on `hub:genres`. Empty → "No songs with a playable section for these genres." plus a pointer to the genre filter.
- [x] **Step 2: Round:** pick with `pickNext` keyed `songKey(song.id, section, mode)`; mode = chords iff that section's bass key is solid. Played in the section's own key (`entry.key`). Same answer flow as Task 3.
- [x] **Step 3: "Hear the record":** shown when the song has a video and `marksFor` gives a non-null start for an occurrence of this section (first match in `formOf`); plays that clip once in a small embedded player via `loopRange` (seek to `a`, stop at `b`). Destroy the player on round change, tab switch and unmount.
- [x] **Step 4: Reveal at round end:** title, artist, section, numerals, `same loop as Level 1: <label>` when `matchCoreLoop` finds one, a **Listen** link (YouTube watch URL, or a search when no id) and **Open in Studio** (`#/studio/<id>`). Record once with `roundScore`.
- [ ] **Step 5: Verify manually** (as in Task 3): a song round plays, the reveal shows title and links, "Hear the record" appears only for a marked section (mark one in Studio first to test), genre filter to an empty set shows the message. `npm test`: PASS.
- [x] **Step 6: Commit** `feat(progressions): Songs tab with reveal and record clips`.

### Task 5: Single chords tab

**Files:**
- Modify: `src/views/progressions.js`, `style.css`

**Interfaces:**
- Consumes: `openQualities`, `QUALITY_LABELS`, `nameItScore`, `roundScore`, `promptVoicing`, `MAJOR_TONICS`, `MINOR_TONICS` (Tasks 1–2); `makeChord`; Task 3's round controller (Play it mode, one slot, chords mode).

- [x] **Step 1: Round:** `pickNext` over `openQualities(stats, { all: allLevels })` keyed `earchord:<q>`, not the same quality twice in a row; random root from `MINOR_TONICS` for minor-like qualities (`m, m7, m7b5, dim7, m9`), else `MAJOR_TONICS`; play `promptVoicing(chord)` twice, 1.6 s apart, no drone. Play again is free.
- [x] **Step 2: Play it (default):** show `Root: <root>`; one-slot chords-mode round with Check / Help me / Reveal; record `roundScore`.
- [x] **Step 3: Name it:** one button per open quality labelled with `QUALITY_LABELS`; a right pick ends the round, a wrong pick marks that button and allows another; after 3 wrong picks, or Reveal, show the answer. Record `nameItScore(wrongPicks, revealed)`. No Help me in this mode.
- [x] **Step 4: Level line:** "Level N of 4" and the All levels toggle.
- [ ] **Step 5: Verify manually:** both modes work with QWERTY and mouse; a level 4 chord sounds its 9th; stats land under `earchord:`. `npm test`: PASS.
- [x] **Step 6: Commit** `feat(progressions): single chords tab`.

### Task 6: Hand over for the user's test

- [ ] **Step 1:** `npm test`, all pass; paste the summary line.
- [ ] **Step 2:** Tell the user what to try on the Mac (a 5-item checklist: one Loops round in bass mode with a wrong note on purpose; Play again; a Songs round and its reveal; a Single chords round in each mode; leave mid-playback and confirm silence).
- [ ] **Step 3:** After the user approves: rebase on `main` if needed, `git checkout main && git merge --ff-only name-that-progression && git push`, delete the branch, move the board card to Done.
