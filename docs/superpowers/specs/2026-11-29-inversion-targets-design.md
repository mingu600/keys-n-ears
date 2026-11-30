# Inversion targets in Chord Drill — design

## Why
Playing pop by ear depends on smooth inversions. A classically trained player falls back to root
position unless inversions are drilled on purpose. Today the Slash chords toggle mixes inversions
in with everything else, shows only the slash symbol, and never enforces root position.

## Goals
- A Chord Drill mode where every prompt names a specific inversion and the lowest note is checked.
- Prompts show both forms: `C (root pos.)`, `C/E (1st inv)`, `C/G (2nd inv)`, `Cmaj7/B (3rd inv)`.
- Root position is enforced (lowest note must be the root).

## Non-goals
- No change to Single chords, Voice leading, or the Slash chords toggle.
- No combined inversion + voice-leading mode.

## Approaches
- **A. New "Inversions" option in the Mode dropdown (picked).** Dedicated inversion-only practice,
  existing modes untouched. Trade-off: can't combine with voice leading.
- B. Upgrade the Slash chords toggle. Rejected: no inversion-only drill, changes existing behavior.
- Separate drill page. Rejected: duplicates timer, hint and stats.

## Design
- `src/theory/chords.js`: export `INVERSION_NAMES` and a pure `inversionTarget(root, quality, inv)`
  built on `makeChord`. It always sets `bassPc`/`bassName` (root position uses the root), so the
  existing `matches()` lowest-note check enforces every inversion with no change to `matches()`.
  `symbol` and `id` carry the label (e.g. `C/E (1st inv)`), so stats keys (`chord:<id>`) stay
  distinct from Single-chord stats.
- `buildInversionPool(families)`: invertible qualities (maj, m, maj7, m7, 7) in the checked
  families, every root, every inversion 0..tones-1. If no checked family has invertible
  qualities, fall back to triads and say so in the pool note.
- "From my songs": unique root+quality pairs from song chords, filtered to invertible qualities,
  expanded to all inversions (pure helper in `drill-logic.js`). Empty → All chords, as today.
- `drill.js`: Mode select gains `inversions`. `rebuildPool` picks the inversion pool in that mode;
  `nextChord` uses the normal `pickNext` path (the existing same-root/quality guard stays).
- Hint uses `revealVoicing`, which already puts the bass note in octave 3 below the chord.

## Left to the builder
Exact label strings and pool-note wording; test layout (unit tests for `inversionTarget`,
the pool builders, and that root position rejects a non-root lowest note).
