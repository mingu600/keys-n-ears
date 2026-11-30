# Name That Progression: Design

Date: 2026-11-30
Status: reviewed, awaiting user approval
Parent spec: `2026-11-18-practice-hub-design.md` (section 6.3; build order step 5)

## 1. Intent

The user, a classically trained pianist learning pop by ear, wants to hear a chord progression and know it, the way a reader knows a word. The method agreed in conversation:

- in pop, the **bass note's scale degree mostly tells you the chord** (1 → I, 2 → ii, 4 → IV, 5 → V, 6 → vi), so hearing bass degrees is the first skill;
- about **8 common loops** cover a large share of pop, and they should become single, instantly recognised sounds through repetition in all keys;
- real songs then become "oh, it's that loop" moments, which also serves the hub's second purpose: exposure to famous music.

Name That Progression drills exactly this. It also carries a **single-chord** tab for hearing chord quality, which no other mode trains (parent spec 6.3).

## 2. Goals, non-goals, anti-goals

**Goals**
- Level 1 (core loops): drill 8 fixed loops in random keys, introduced a few at a time, until each is automatic.
- Level 2 (songs): drill real song sections from the library, then reveal the song.
- Answer on the piano: bass notes first; a loop moves to full chords once its bass is solid.
- Single chords: hear one chord, play it back or name its quality, with levels.
- Guess the whole answer, then check (parent spec "ear-mode feedback rule").
- Weak loops, sections and chord qualities come back more often (existing scheduler).

**Non-goals**
- Rhythm or timing scoring (answers are untimed; only notes are checked).
- Melody (Melody Echo does that).
- Editing loops or adding custom loops (fixed list in code for v1).
- Refactoring Song Studio's round UI into a shared component (deferred to Melody Echo; see Approaches).

**Anti-goals**
- All 8 loops thrown at a beginner at once.
- Hunting for green: instant per-note marks as the default.
- A forced sequence: Level 2 and single chords are always reachable; unlocking only paces Level 1.

## 3. Constraints

- Laptop Chrome + P-515 USB MIDI; QWERTY/mouse fallback must work (dev box has no piano).
- No build step; plain ES modules; `node --test` for pure logic.
- Reuse existing pieces:
  - `src/core/sound.js`: `playSequence(events)` (returns `{stop}`), `playNotes`, `drone.start(pc)/stop()`; output follows the user's piano/browser setting.
  - `src/views/studio-logic.js`: `checkBass(slot, note)`, `checkChord(slot, notes, {strict})`, `checkRound`, `createChordCapture`, `buildSlots(song, section)`, `sectionKey`, `marksFor`, `loopRange`.
  - `src/theory/chords.js`: `makeChord`, `spellInterval`, `parseNote`, `revealVoicing`, `QUALITIES`.
  - `src/theory/roman.js`: `toRoman`, `loopOf`, `loopFamily`.
  - `src/core/scheduler.js`: `record`, `pickNext`, `weightFor`, `withHint`, `SKIP_SCORE`.
  - `src/core/youtube.js` for recording clips; kv `sectionMarks` from Song Studio.
- Song Studio's files are not modified (only imported from).

## 4. Approaches

**What to drill** (user picked A)
- **A. Core loops first, then songs.** Chosen: repetition builds the vocabulary; songs give the payoff.
- B. Songs only (parent spec as written). Rejected: the 49 seed songs have 90 sections spread over 54 different loop families, most appearing once, so weak items barely repeat.
- C. Core loops only. Rejected: loses the song reveal and exposure to music.

**How progressions are answered** (user picked A)
- **A. Bass first, then chords per loop.** Chosen: trains the bass-degree skill first.
- B. Always full chords. Rejected: too hard at the start.
- C. A per-session switch. Rejected: the step-up should follow progress, not memory.

**How it gets built** (user picked A)
- **A. New screen + own pure logic, importing Studio's tested checkers.** Chosen: Studio stays untouched while the user is first testing it. Cost: about 150 lines of round-UI code similar to Studio's.
- B. Extract Studio's round UI into a shared component first. Deferred to Melody Echo, when three screens would share it and Studio has been tested.

## 5. Design

### 5.1 The core loops (Level 1)

Fixed list, in introduction order. Each chord is a degree (semitones above the tonic) and a quality. Ids are stable (they key the stats).

| # | id | Label | Key mode | Chords (semitones, quality) |
|---|---|---|---|---|
| 1 | `axis` | I–V–vi–IV | major | 0 maj, 7 maj, 9 m, 5 maj |
| 2 | `axis-minor` | vi–IV–I–V | major | 9 m, 5 maj, 0 maj, 7 maj |
| 3 | `fifties` | I–vi–IV–V | major | 0 maj, 9 m, 5 maj, 7 maj |
| 4 | `three-chord` | I–IV–V | major | 0 maj, 5 maj, 7 maj |
| 5 | `two-five-one` | ii–V–I | major | 2 m7, 7 7, 0 maj7 |
| 6 | `turnaround` | I–vi–ii–V | major | 0 maj, 9 m, 2 m, 7 maj |
| 7 | `aeolian-vamp` | i–VII–VI–VII | minor | 0 m, 10 maj, 8 maj, 10 maj |
| 8 | `minor-climb` | i–VI–III–VII | minor | 0 m, 8 maj, 3 maj, 10 maj |

- `buildLoop(loop, tonic) -> chord[]`: real chord objects via `makeChord(rootName, quality)`. Root names are spelled from the tonic (`spellInterval`), so E♭ major gives E♭, B♭, Cm, A♭, not D♯. Displayed labels use the key's own numerals (minor loops in minor-mode numerals, per the parent spec's convention).
- **Same cycle, different home (Claude's call):** `axis`, `axis-minor` and `minor-climb` are rotations of one chord cycle (the existing `loopFamily` gives them the same id). They stay separate loops on purpose: each starts from a different home note, so the bass degrees heard are different (1-5-6-4, 6-4-1-5, and 1-♭6-♭3-♭7 in minor), and songs use all three. Hearing the same cycle from different homes is part of the skill.
- **Matching a song section to a core loop (Claude's call):** not by `loopFamily` id. A section matches a core loop when its chords, reduced to one period with `loopOf`, are exactly the loop's chords relative to the section key (same start, same order, compared as semitones above the tonic plus triad class from `triadClass`), in the matching key mode. Helper: `matchCoreLoop(chords, key) -> loopId | null`, tested on the three rotations above so each maps to its own loop.
- **Random key:** tonic chosen uniformly from the 12 pop-chart spellings (`C D♭ D E♭ E F F♯ G A♭ A B♭ B`; minor loops use `C C♯ D E♭ E F F♯ G G♯ A B♭ B`). Not the same tonic twice in a row.

### 5.2 Pacing: unlocking loops and stepping up to chords

- Stats keys: `prog:<id>:bass` and `prog:<id>:chords`.
- A key is **solid** when `n >= 3` and `ema <= 0.3` (Claude's call; builder may tune).
- **Unlocking:** loops 1–3 are open from the start. The next loop opens when every open loop's bass key is solid. Unlocks are derived from stats each time (no separate saved state).
- **Mode per loop:** a loop is asked in **bass mode** until `prog:<id>:bass` is solid, then in **chords mode**.
- **Picking:** `pickNext` over the open loops, keyed by the loop's current-mode key, never the same loop twice in a row.
- Setting **"All loops"** (default off): opens all 8 regardless of progress. Opened loops still start in bass mode until their bass key is solid (Claude's call).
- **Surprise bass rounds (added 2026-11-30):** while any open loop is still in bass mode, a loop already in chords mode is asked in bass mode 30% of the time, so the mode line doesn't give the loop away. These rounds are practice only and record no score, so a learned loop can never be pushed back to bass or re-lock later loops.
- **No step-down (Claude's call):** mode derives only from the bass key, so a loop in chords mode stays there even if chords answers get worse; weak chords answers just make it come up more often.

### 5.3 A round (both levels)

1. **Key given:** the screen says "Key: E♭ major". The drone (`drone.start(pc)`) plays the tonic for 2 s and stops.
2. **Playback:** the progression plays **twice**, one chord every 1.6 s (Claude's call). Voicing: a bass root in MIDI 36–47 plus the close upper chord from `revealVoicing` (builder may refine). The drone can be kept on while answering with a **Drone** toggle (default off).
3. **Play again** replays (drone + loop) at any time, at no score cost. Playback stops when a new round starts or the screen is left.
4. **Answer slots:** one slot per chord (consecutive repeats collapse, as in Studio):
   - Bass mode: each note-on fills the next empty slot (any octave); checked with `checkBass`.
   - Chords mode: each released group fills the next slot (`createChordCapture`); checked with `checkChord(slot, notes, { strict })`, `strict` read from Chord Drill's saved setting as Studio does.
   - Backspace clears the last filled, unlocked slot. Filled slots show as neutral until checked.
5. **Check** (button or Enter) marks every slot right/wrong; right slots lock, wrong ones clear for retry. **Help me** switch (off) gives instant marks per slot and counts as a hint. **Reveal** shows all answers and ends the round.
   - Level 2 sections with slash chords: bass mode checks the slash note, since that is the note heard (`checkBass` already does this).
6. **Round end** (all slots right or revealed): show the chord names and numerals in this key, and the loop label. Level 1 also lists "In your library: <songs>" (songs whose sections share the loop's `loopFamily` id, linking to Studio). A **Next** button (or Enter) starts the next round.

**Round score** (recorded once at round end): `SKIP_SCORE` if revealed; otherwise `wrongOnFirstCheck / slots`, raised by `withHint` if Help me was on. Recorded into the round's stats key. Stats live in localStorage `ntp:v1` as `{ settings, stats }` (Claude's call: a separate key from Chord Drill's, so the two modes never overwrite each other).

### 5.4 Level 2: songs

- Pool: every section of every song in the genre-filtered library whose `buildSlots` has 2–8 slots and all slots parseable, and whose section has a valid key (`sectionKey`).
- **Prompt length (Claude's call):** if the section's slots are a repeated period (e.g. C G C G, found with `loopOf` on the slot chords), the round uses one period (C G). Otherwise the collapsed slots as they are.
- Played in the **song's own key** (so the reveal's "listen" matches). The key and mode are given as in Level 1.
- **Recording clip:** if the song has section marks for that section (kv `sectionMarks` via `marksFor`, matching an occurrence of that section) and a video, a **"Hear the record"** button plays that clip in a small embedded player (looped once through `loopRange`). The piano rendition stays the default prompt.
- Same bass → chords step-up per section: keys `prog:song:<songId>/<section>:bass|chords`.
- **Reveal after the round:** title, artist, section name, Roman numerals, "same loop as Level 1: <label>" when its `loopFamily` id equals a core loop's family id, plus **Listen** (YouTube link, or the clip) and **Open in Studio**.
- Picking: `pickNext` over the pool by the current-mode key; "Surprise me" is just Next.

### 5.5 Single chords tab

- **Levels** (each adds qualities; Claude's call):
  1. `maj`, `m`
  2. + `maj7`, `7`, `m7`, `m7b5`, `dim7`
  3. + `sus2`, `sus4`, `add9`
  4. + `9`, `m9`, `maj9`, `13`, `7b9`, `7#9`
  - The next level opens when every quality in the current levels is solid (same rule). An "All levels" setting opens all.
- A round: one chord, random root (pop spellings), root position, voiced like 5.3, played twice. No drone. Play again is free.
- **Voicing extended chords (Claude's call):** the prompt sounds every chord tone of the quality (9ths, 13ths and altered tones above the octave, not folded down), so the colour is really there to hear.
- **Answer modes** (setting, default **Play it**):
  - **Play it:** the root name is shown ("Root: F"); the user plays the chord; checked with `checkChord` (lenient, strict setting honoured). One slot, the same Check / Help me / Reveal flow.
  - **Name it:** buttons for the open qualities (human labels: "major", "minor", "maj7", "dom 7", "m7", "half-dim", "dim7", …). One pick, then right/wrong; a wrong pick may be retried; revealed after 3 wrong picks. A Reveal button is also there (score 1). No Help me in this mode (each pick is already instant feedback) (Claude's call).
- Stats keys `earchord:<quality>` with the same round-score rule (Name it: score = wrong picks / 3, capped at 1).

### 5.6 Screen and routes

- Route `#/progressions` with three tabs: **Loops**, **Songs**, **Single chords**. Home tile "Name That Progression" links there (tile text: "Hear a progression, play it back.").
- Settings row per tab: All loops / All levels toggles, Drone toggle, Name it / Play it (single chords).
- Progress strip on the Loops tab: the 8 loops as chips showing locked / bass / chords / solid.

```
┌ Name That Progression      [Loops] [Songs] [Single chords]      ┐
│  Key: E♭ major     ▶ Play again      Drone ○     All loops ○     │
│  Bass mode — play one bass note per chord                       │
│  [ B♭ ] [ G ] [   ] [   ]                                       │
│  [Check]  [Reveal]   Help me ○                                  │
│  Loops: ●axis(chords) ●axis-minor(bass) ●fifties(bass) ○○○○○    │
└─────────────────────────────────────────────────────────────────┘
```

### 5.7 Edge cases
- Practice minutes: already logged app-wide from note activity (`src/main.js`); this screen adds nothing.
- No piano connected: QWERTY/mouse answers work; prompts play through the browser.
- Leaving the screen or switching tabs mid-playback stops the sequence and the drone.
- Empty song pool (genre filter): the Songs tab says so and links to the genre filter.
- A section whose `loopFamily` is null (too long or short) still works; it just shows no loop label.

## 6. Left to the builder
- Exact voicing and timing within the values above; layout and styling in the cozy pastel theme.
- File layout (suggested: `src/views/progressions.js` + pure `src/views/progressions-logic.js` with tests for `buildLoop` spelling, tonic picking, solid/unlock/mode rules, pools, round scoring, single-chord levels).
- Quality button labels.
