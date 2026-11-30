# Daily warm-up from weak chords

## Why

Opening the app should offer a one-tap start, so practice feels easy to begin instead of like homework. A Warm-up button on Home runs a 3-minute Chord Drill. Part 1 drills your weakest chords. Part 2 plays one progression from a song you've marked "learning".

## Goals

- One tap from Home, at a "Warm-up" tile, starts the session. There's nothing to configure.
- The session lasts 3 minutes and has two parts:
  - **Part 1, about 2 minutes:** weak chords.
  - **Part 2, about 1 minute:** one learning-song progression in voice-leading mode.
- The session ends on a "Warm-up done" card that shows:
  - the number of chords played
  - which of today's weak chords got faster
  - **Keep going** and **Home** buttons

## Non-goals and anti-goals

- No settings for the warm-up: no length, chord count or song picker.
- The warm-up must not change the drill's saved settings, in particular `chord-drill:v2.settings.mode`. Afterwards, the normal drill opens exactly as you left it.
- It must not feel like a chore. There's no streak pressure and no failure state.

## Approaches considered

1. **Warm-up as a route into the existing Chord Drill, `#/drill/warmup` (picked).** It reuses the drill's MIDI input, chord checking, scoring and voice-leading mode. It adds about 100 lines to `src/views/drill.js`.
2. **A separate Warm-up view.** It reads cleaner on its own, but it would duplicate about 200 lines of MIDI and answer-checking code, and every later drill fix would need making twice. Rejected.

Of the session shapes, we picked a two-part session that ends on music. Two others were rejected:
- Interleaving the progression with single chords breaks up the progression's flow.
- Pooling the progression's chords as single chords means you never play it as a progression.

## Design

**Route**
- Add `/drill/:mode` to `src/main.js`. `drill.js` `mount` checks `params.mode === 'warmup'`. Any other value, or none, behaves as today.
- Home gets a "Warm-up" tile linking to `#/drill/warmup`, placed first in `TILES` (`src/views/home.js`).

**Part 1: weak-chord pool**
- Take the 8 chord stats with the highest `ema`, using `weakest(stats, { prefix: 'chord:', count: 8 })` from `src/core/scheduler.js`.
- Resolve each id to a chord object. Skip any that don't resolve.
- If fewer than 8 resolve, fill the gap with chords from `buildPool(state.settings)` that have no stats yet, chosen at random.
- Picking within the pool uses the normal `pickNext`.
- The watch line from Fix my slips still works. Slip logging and clean-run counting are unchanged.

**Part 2: progression**
- Use songs from `ctx.library.songs`, genre-filtered as today, whose `songStatus` entry has `status === 'learning'` and whose `progressionPrompt(song)` has at least 2 chords.
- Pick the one with the oldest `lastPracticed`, so songs rotate from day to day.
- Loop its first section in the existing `lead` (voice-leading) flow.
- Mark the song practiced through `markPracticed`, as lead mode already does.
- If no learning song qualifies, Part 1 runs for the full 3 minutes. The drill shows a one-line note: "Mark a song Learning to add a progression."

**Timer**
- The total is 180 s, with Part 2 starting at 120 s.
- There's a visible countdown, and the current part is labelled.
- The timer pauses while the window is away. The drill's existing `onAway` already detects this.
- At zero, you finish the current chord. Then the end card shows.

**End card**
- **Chords played:** the session's count.
- **Got faster:** each Part 1 chord whose `ema` is lower at the end than when the warm-up started. The start values are snapshotted at the start. If none got faster, the line is left out.
- **Keep going** navigates to `#/drill`, the normal drill with saved settings.
- **Home** navigates to `#/`.

**Side effects**
- Stats, `progressLog` drill times, slips and song status record exactly as in the normal drill.
- Settings are never saved in warm-up mode.

## Testing

Pure logic goes in a new `src/views/warmup-logic.js`, tested in `tests/views/warmup-logic.test.js` with `node --test`. It covers:
- building the weak pool, including the fill and skipping unresolvable ids
- choosing the learning song
- the phase for an elapsed time
- the "got faster" list

The DOM wiring in `drill.js` and `home.js` is checked by hand in the browser, the same as the existing views.

## Left to the builder

- How chord ids resolve to chord objects. Some ids come from song chords, like `F/G`, that aren't in `buildPool`. `parseChordSymbol` is a likely route.
- The exact countdown and end-card markup and styling. It should match the existing drill panels.
- How the timer pause is plumbed into the existing `onAway` handling.
