# Weekly "what got better" card: design

Short design (small change). Agreed in conversation on 2026-11-30.

## Why

The practice calendar shows how much you played. This card shows what you gained: progress you can name makes practice feel rewarding.

## What it shows

A card on Home, under Recent next to the calendar, comparing the last 7 days with the 7 days before (rolling, not calendar weeks):

```
What got better · last 7 days
Faster chords      Am7  1.8s → 1.2s   F/A  2.4s → 1.6s   …(top 5)
Loops learned      I–V–vi–IV
Sections finished  Let It Be · Verse
```

Each line has its own empty-state hint (like Common slips), e.g. "Drill a chord on two different weeks to see it speed up."

## Definitions

- **Faster chord:** average Chord Drill time this window at least 15% below the previous window, with at least 3 timed answers in each window. Top 5 by improvement. Hinted, skipped and warm-up (untimed) answers don't count.
- **Loop learned:** a Name That Progression core loop reaching `solid` (its chords key becomes solid). The bass-to-chords step doesn't count.
- **Section finished:** a Studio chords step where every slot is locked and the player played more than half the slots themselves (not revealed). Counted the first time only per song + section.

## Approaches

1. **Progress log in IndexedDB kv (picked).** Each screen writes when the event happens; the card reads one log. Travels in Export/Import automatically.
2. Weekly snapshots of existing stats taken on Home: misses weeks Home isn't opened, and Studio still needs an event record. Rejected.
3. Same log in localStorage: needs adding to `LOCAL_KEYS`, a third storage spot for no gain. Rejected.

## Data

One kv key, `progressLog`, written read-modify-write (like `songStatus`):

- `drill`: `{ 'YYYY-MM-DD': { chordId: { sumMs, count } } }`, local-day keys.
- `loops`: `{ loopId: iso }` and `sections`: `{ 'songId|section': iso }`, first-time dates, never pruned (keeps "first time only" true; both stay tiny).
- Drill days older than 56 days are pruned on write.

Pure logic (record, prune, compare windows) goes in a new core module with node tests, matching `practice-log.js`.

## Constraints

- No history exists today: the card fills in from the first recorded week; "faster" needs two weeks of data.
- No build step, no dependencies; follow existing `h`/`put` DOM helpers and the home.js async-load pattern.

## Left to the builder

Exact copy, styling, the "faster" sort order tie-breaks, and where in each screen the write hook sits.
