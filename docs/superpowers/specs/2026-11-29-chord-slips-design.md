# Chord slips: why a chord was missed (design)

Card: "Chord mistakes by wrong note". Size: small change.

## Intent

When a Chord Drill attempt is wrong, record which notes were missing or extra (by role, e.g. "missing ♭7"),
and show the most common slip per chord quality on the home page. Knowing *why* a chord is missed helps more
than knowing *that* it was.

## Goals / non-goals

- Goal: log slips from Chord Drill; home page shows the usual slip per quality.
- Non-goal: Song Studio wrong chords (ear mistakes, a different cause). Not logged.
- Non-goal: changing drill scoring or timing. Slips are logged alongside; scores are untouched.
- Anti-goal: logging hand-searching as mistakes (passing notes while building a chord).

## Approaches

- **What counts as a miss** (user picked A): A. releasing every key on a non-matching chord;
  B. only on Skip, with held notes (logs too little); C. any wrong set held ~0.5s (logs mid-search noise).
- **Storage** (user picked A): A. raw slip events, latest 500 kept (shows current habits, supports later views);
  B. running totals per quality+slip (tiny, but fixed habits never fade, no per-chord/recent views).

## Decided

- **Attempt:** Drill feeds `createChordCapture` (`src/views/studio-logic.js`) from `midi.on('note')`. When it
  returns a peak set on full release: if the chord is not yet solved, the set has ≥ 2 notes, and
  `matches()` is false for it, log a slip. "Right chord, smoother move?" (voice-leading reject) is not a slip.
  The capture resets on each new chord.
- **Diff:** a pure helper beside `matches()` in `src/theory/chords.js`, using the same lenient/strict/essential
  rules: missing = required tones not held (lenient-droppable 5th and non-essential extended tones are not
  missing); extra = held pitch classes outside the chord (and not the slash bass); `wrongBass` = slash chord whose
  lowest note isn't the bass. Roles are named relative to the root (root, ♭3, 3, 4, ♭5, 5, ♯5, 6, ♭7, 7, 9 …).
- **Record:** `{ chordId, quality, missing: string[], extra: string[], wrongBass: boolean, at: ISO }` appended to
  kv `chordSlips` (read-modify-write, keep latest 500).
- **Home:** "Common slips" section after Recent. One row per quality with ≥ 3 slips: quality symbol, its most
  common slip item, "N of M misses". Most misses first, max 5 rows. Empty state:
  "Miss a chord in Chord Drill and the usual slip shows up here."
- **Swap:** in one slip, a missing and an extra note a semitone apart show as one item, "5 instead of ♭5"
  (Claude's call).

## Left to the builder

- Exact role-label table for extra notes; tie-breaking between equally common slips (latest wins is fine).
- Where the aggregation helper lives (pure, tested; e.g. `src/core/slips.js`).
