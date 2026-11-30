# Fix my slips: a Chord Drill mode built from your slips (design)

Card: "Drill built from your chord slips". Size: small change.

## Intent

The home page shows the usual slip per chord quality ("m7: missing ♭7"), but nothing lets you practise those
mistakes directly. Add a "Fix my slips" mode to Chord Drill that only serves chord qualities whose slip is still
active, and shows a warning about that slip ("watch the ♭7") with each prompt. A slip stops being active once you
have shown it's fixed.

## Goals / non-goals

- Goal: new mode option "Fix my slips" in Chord Drill's Mode menu.
- Goal: a quality's slip retires after 3 clean hits in a row on that quality; a new slip makes it active again.
- Non-goal: changing the home page's "Common slips" section (it keeps showing the raw log).
- Non-goal: changing scoring, timing, or how slips are logged.
- Anti-goal: a drill that keeps nagging about habits already fixed.

## Approaches

- **When a slip stops being active** (user picked A): A. after 3 clean hits in a row on that quality;
  B. only slips from the last N days (no notion of "fixed"); C. never (nags about fixed habits).
- **Which chords** (user picked A): A. every chord of the slipped quality (all roots: trains the habit, not one
  hand shape; matches the home page grouping); B. only the exact chords missed (tiny, repetitive pool).
- **Where clean-hit runs live** (user picked 1): 1. new kv key `chordSlipRuns`, `{ [quality]: { clean: n } }`;
  2. hit events in the `chordSlips` log (would push real slips out of the 500 cap); 3. the drill's
  localStorage stats (splits data across stores, lost per browser).

## Decided

- **Active slip:** a quality with ≥ 3 slips in the log (same `min` as `commonSlips`) whose run in
  `chordSlipRuns` is < 3. Its warning item is the one `commonSlips` would show for it.
- **Runs:** a clean solve (matched, no hint used, no slip logged for this prompt) adds 1 to that quality's run;
  a logged slip sets it to 0. Counted in every Chord Drill mode, not only Fix my slips (Claude's call).
  Skips change nothing (Claude's call: a skip is not evidence either way).
- **Pool:** chords from `buildPool` across all families whose quality is active, respecting the slash / lenient /
  strict toggles (Claude's call). Picked with the usual `pickNext` weighting.
- **Warning:** shown in the stage above/beside the chord, rewritten from the slip item:
  "missing X" → "watch the X"; "X instead of Y" → "Y, not X"; "extra X" → "no X"; "wrong bass" → "watch the bass".
- **Retiring mid-session:** when a quality's run hits 3, it leaves the pool from the next prompt, with feedback
  "m7 slip fixed" (Claude's call).
- **Nothing active:** pool-size note "No slips to fix right now, using single chords." and the drill falls back
  to Single chords, like Voice leading does with no songs.

## Left to the builder

- Exact placement/styling of the warning line (reuse `.next`/`.muted` styles where possible).
- Helper names and shape in `src/core/slips.js` (pure, tested: active qualities + warning text; run update).
- Write chaining for `chordSlipRuns` (chain like `slipWrite` so quick solves don't overwrite each other).
