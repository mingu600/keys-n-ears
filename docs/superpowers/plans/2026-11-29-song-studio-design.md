# Song Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Song Studio: open a real song's recording, mark its sections once, and work out key, bass and chords by ear on the piano, with round-based checking.

**Architecture:** One pure logic module (`src/views/studio-logic.js`, unit-tested) holds form/marks, slot building, checking, chord capture, scoring and flag formatting. One view (`src/views/studio.js`) wires it to the existing YouTube wrapper, MIDI, sound engine, store and library. Small edits to `mergeLibrary`, home, library and router. YouTube links go into the seed files.

**Tech Stack:** plain ES modules, no build step, `node --test`, YouTube IFrame API via `src/core/youtube.js`, Web MIDI via `src/core/midi.js`, IndexedDB kv via `src/core/store.js`.

**Spec:** `docs/superpowers/specs/2026-11-29-song-studio-design.md` (parent: `2026-11-18-practice-hub-design.md`). Read both.

## Global Constraints

- Before Task 1: `git checkout -b song-studio` from `main`. Work only on that branch. Do not merge to `main` until the user has tested and approved (fast-forward only, no merge commits; rebase first if needed).
- No build step; no new dependencies. Tests: `npm test` (`node --test tests/`). All existing tests keep passing.
- Studio never writes to the `songs` store (it must not turn songs into user edits). Its data lives in kv `sectionMarks` and `chartFlags`.
- Round-based feedback is the default; per-slot instant feedback only with "Help me" on, which counts as a hint.
- Chord matching: `matches(chord, notes, { lenient: true, strict })`, `strict` read from Chord Drill's saved settings (localStorage `chord-drill:v2`, `.settings.strict`, default false).
- Laptop Chrome only; QWERTY/mouse fallback must work (dev box has no piano). No iPad layout work.
- Cozy pastel theme: reuse existing classes in `style.css`; add only what Studio needs.
- Home tile copy: `Work out real songs by ear.`

## Review Focus

1. **Song with no `form`** (some seeds lack it): Studio must still list sections and allow marking. Test in Task 2 (`formOf` fallback).
2. **Same section appearing several times in the form, marked out of order or partially:** looping uses the next *later marked* start, never an earlier one. Test in Task 2 (`loopRange` skips nulls and non-increasing starts).
3. **Chord changes that repeat across a bar line (`[['C'],['C']]`) or within a bar:** collapse to one slot; a non-adjacent repeat stays. Test in Task 3.
4. **Typing in a text field while Studio listens for Space/Backspace/Enter:** must not stamp marks or clear slots. Use `isTextEntryTarget` from `src/core/midi.js`. Covered in Task 5's manual check list; logic test not possible.
5. **Chord Drill open in another tab or mounted later with stale in-memory stats:** Studio's stat writes must read-modify-write the current localStorage value and keep `settings`. Test in Task 4 (`applyStats` keeps settings and other keys).

---

### Task 1: Checked YouTube links in the seed files

**Files:**
- Create: `scripts/check-youtube.mjs`
- Modify: `data/seeds/*.json` (`youtube.id`, `youtube.offset` per song)
- Modify: `tests/library/seeds.test.js:20` (currently asserts `youtube.id === null`)

**Interfaces:**
- Produces: seeds where `youtube.id` is an 11-char id (`/^[A-Za-z0-9_-]{11}$/`) or `null`.

- [ ] **Step 1: Change the seed test.** Replace the `null` assertion with: `assert.ok(song.youtube.id === null || /^[A-Za-z0-9_-]{11}$/.test(song.youtube.id), raw.id)`, and a new test `'most seeds have a YouTube link'` asserting at least 90% of seed songs have a non-null id.
- [ ] **Step 2: Run** `node --test tests/library/seeds.test.js`. Expected: the new 90% test FAILS.
- [ ] **Step 3: Write `scripts/check-youtube.mjs`** (Node 18+, dev-only, not loaded by the app). For every song in `data/seeds/*.json` with a `youtube.id`, GET `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=<id>&format=json`. Print one line per song: `OK  <id> <song title> | <oembed title> — <author_name>`, or `FAIL <id> <song title> <http status>` (401 = embedding disabled, 404 = missing). Exit 1 if any FAIL.
- [ ] **Step 4: Find a link for each song** with web search. Prefer the official video, then official audio ("Topic" channel), then a well-known official live version. Write the id into the seed. Set `offset` only if the video has a long non-music intro (seconds to the first note).
- [ ] **Step 5: Run** `node scripts/check-youtube.mjs`. For every FAIL, or OK whose oEmbed title/author clearly isn't the song, find another or set `null`. Repeat until it exits 0.
- [ ] **Step 6: Run** `npm test`. Expected: all pass.
- [ ] **Step 7: Commit** `git add data/seeds scripts tests/library/seeds.test.js && git commit -m "feat(data): checked YouTube links for seed songs"`, with a commit body listing every song left at `null` and why.

### Task 2: Edited songs inherit the seed's link

**Files:**
- Modify: `src/library/library.js` (`mergeLibrary`, user-song loop)
- Test: `tests/library/library.test.js`

**Interfaces:**
- Produces: `mergeLibrary(seeds, packs, userSongs)`; a user song whose `youtube?.id` is null takes `youtube` (`id` and `offset`) from the seed/pack song with the same id, if that has an id.

- [ ] **Step 1: Write failing tests** `'mergeLibrary: edited song with no link inherits seed link'` (seed `{id:'a', youtube:{id:'AAAAAAAAAAA', offset:3}}`, user `{id:'a', youtube:{id:null, offset:0}}` → merged `youtube` deep-equals `{id:'AAAAAAAAAAA', offset:3}`, `source === 'seed-edited'`), and `'mergeLibrary: user link wins'` (user id `'BBBBBBBBBBB'` stays). Also: user song with no `youtube` field at all inherits too.
- [ ] **Step 2: Run** `node --test tests/library/library.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** in the user-song loop of `mergeLibrary`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(library): edited seed songs inherit the checked YouTube link`.

### Task 3: Studio logic — form, marks, slots, checking

**Files:**
- Create: `src/views/studio-logic.js`
- Test: `tests/views/studio-logic.test.js`

**Interfaces:**
- Consumes: `sectionChords(song, name)` (`schema.js`) → `{symbol, chord|null, bar, beat, beats}[]`; `parseNote(name).pc`, `matches` (`chords.js`); `validKey` (`schema.js`).
- Produces:
  - `formOf(song) -> { section: string }[]` — `song.form` if a non-empty array, else one entry per section in order.
  - `marksFor(marksMap, song) -> (number|null)[]` — `marksMap[song.id].starts` padded/truncated to `formOf(song).length`; all-null if no entry or `entry.youtubeId !== song.youtube?.id`.
  - `stamp(starts, index, t) -> (number|null)[]` — copy with `starts[index] = t`.
  - `nextUnmarked(starts, from) -> number` — first index ≥ `from` that is null, or `-1`.
  - `loopRange(starts, index, duration) -> { a: number, b: number } | null` — null if `starts[index]` is null; `b` = first later index's non-null start that is `> a`, else `duration`.
  - `sectionKey(song, sectionName) -> {tonic, mode} | null` — section `key` if valid, else song `key` if valid, else null.
  - `buildSlots(song, sectionName) -> Slot[]`, `Slot = { symbol, chord|null, bassPc: number|null }`. Collapses consecutive entries with the same `symbol`. `bassPc` = `chord.bassPc ?? parseNote(chord.root).pc`; null when `chord` is null.
  - `checkKey(key, note) -> boolean` — `note % 12 === parseNote(key.tonic).pc`.
  - `checkBass(slot, note) -> boolean` — `note % 12 === slot.bassPc`.
  - `checkChord(slot, notes: number[], { strict }) -> boolean` — `matches(slot.chord, notes, { lenient: true, strict })`; false if `slot.chord` null.
  - `checkRound(slots, answers, checkOne) -> ('right'|'wrong'|'empty')[]` — `answers[i]` undefined/null → `'empty'`.

- [ ] **Step 1: Write failing tests** (one `test()` each):
  - `formOf` returns `song.form` mapped; with no `form`, `[{section:'Verse'},{section:'Chorus'}]` for two sections.
  - `marksFor` all-null on youtubeId mismatch; pads short `starts` with null; truncates long ones.
  - `loopRange([10, null, 40, 30], 0, 200)` → `{a:10, b:40}`; `loopRange([10,null,40,30], 2, 200)` → `{a:40, b:200}` (30 is not > 40); index with null start → `null`.
  - `nextUnmarked([1,null,3,null], 2)` → `3`; all marked → `-1`.
  - `buildSlots` on bars `[['C'],['C','G'],['Am','F'],['C']]` → symbols `['C','G','Am','F','C']`; `'C/E'` slot has `bassPc` 4; unparseable symbol gives `chord: null, bassPc: null`.
  - `sectionKey` prefers a valid section key; falls back to song key; null when neither valid.
  - `checkKey({tonic:'Eb',mode:'major'}, 63)` and `(…, 51)` true; `64` false.
  - `checkChord` C major slot with `[48,64,67]` true, `[48,62,67]` false; `{strict:true}` on a 9th chord missing the 5th is false.
  - `checkRound` gives `['right','wrong','empty']` for three slots.
- [ ] **Step 2: Run** `node --test tests/views/studio-logic.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the functions above in `src/views/studio-logic.js` (pure; no DOM, no storage).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(studio): pure logic for form, marks, slots and checking`.

### Task 4: Studio logic — chord capture, scoring, stats, flags

**Files:**
- Modify: `src/views/studio-logic.js`
- Test: `tests/views/studio-logic.test.js`

**Interfaces:**
- Consumes: `record`, `withHint`, `SKIP_SCORE` (`scheduler.js`).
- Produces:
  - `createChordCapture() -> { on(note): void, off(note): number[] | null }` — tracks the notes held together since the last emit; `off` returns the sorted peak set (all notes that were down together at the moment of the largest simultaneous count; ties: latest) when the last note is released, else `null`.
  - `slotScore({ firstCheck: 'right'|'wrong'|'empty', revealed, overridden, helped }) -> number | null` — `overridden` → `null`; `revealed` → `SKIP_SCORE`; `firstCheck !== 'right'` → `withHint(0.5)`; `helped` → `withHint(0.2)`; else `0.2`.
  - `applyStats(raw: string|null, entries: { chordId: string, score: number }[], now: number) -> string` — parses `chord-drill:v2` JSON (bad/missing → `{}`), applies `record(stats, 'chord:' + chordId, score, null, now)` per entry, keeps `settings` and every other key, returns JSON.
  - `makeFlag({ song, section, slotIndex, slot, heard: string[] }, at: Date) -> Flag` — `Flag = { id: \`${songId}|${section}|${slotIndex}\`, songId, title, artist, youtubeId, section, slotIndex, chartSymbol, heard, at: ISO string }`.
  - `upsertFlag(flags: Flag[], flag) -> Flag[]` (same id replaces) and `removeFlag(flags, id) -> Flag[]`.
  - `flagsText(flags: Flag[]) -> string` — one line per flag: `"<title> — <artist> | <section> chord <slotIndex+1>: chart <chartSymbol>, heard <heard joined by space> | youtube <id or none> | <YYYY-MM-DD>"`, preceded by the header line `Chart flags from Song Studio (please check these charts):`.

- [ ] **Step 1: Write failing tests:**
  - capture: on 60, on 64, on 67, off 67, off 64 → `null` each; off 60 → `[60,64,67]`. Partial release then re-press (on 60, on 64, off 64, on 65, off 60 → `null`, off 65) → `[60,65]` (peak count ties at 2; latest wins).
  - `slotScore` cases: overridden → null; revealed → 1; first wrong → 0.7; helped → 0.7; clean → 0.2.
  - `applyStats('{"settings":{"strict":true},"stats":{}}', [{chordId:'C',score:0.2}], 5)` → parsed has `settings.strict === true` and `stats['chord:C'].n === 1`; `applyStats(null, …)` works; `applyStats('not json', …)` works.
  - `upsertFlag` replaces same id; `flagsText` exact string for one flag (title `Let It Be`, artist `The Beatles`, section `Verse`, slotIndex 2, chartSymbol `Am`, heard `['A','C','E','G']`, youtubeId null, at `2026-11-29T10:00:00Z`).
- [ ] **Step 2: Run** `node --test tests/views/studio-logic.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(studio): chord capture, scoring, stats and chart flags`.

### Task 5: Studio view — picker, player, section marking, loops

**Files:**
- Create: `src/views/studio.js`
- Modify: `src/main.js` (routes), `style.css`

**Interfaces:**
- Consumes: Task 3 functions; `createYouTube(el)` → `{ load(id,start), play, pause, seek, setRate, time, setLoop(a,b), clearLoop, on('state'|'error', fn), destroy }` (no `duration()`: add `duration() { return player.getDuration(); }` to `src/core/youtube.js`); `ctx.store.get/set`, `ctx.library.songs`, `ctx.settings.genres`, `filterByGenre`; `isTextEntryTarget`; view contract `mount(el, params, ctx) -> cleanup()` as in `src/views/drill.js`.
- Produces: routes `#/studio` and `#/studio/:id`; in-view state `{ song, form, starts, selected: number|null }` used by Task 6.

- [ ] **Step 1: Add routes** `['/studio', …]` and `['/studio/:id', …]` both importing `./views/studio.js`.
- [ ] **Step 2: Picker (`#/studio`):** songs from `filterByGenre(ctx.library.songs, ctx.settings.genres)`, each row: title, artist, status (kv `songStatus`), "needs marking" when `marksFor` is all null, link to `#/studio/<id>`. A "Surprise me" button picks a random song, `learning` songs weighted 3×.
- [ ] **Step 3: Song page (`#/studio/:id`):** header (title, artist, `unverified` badge when `!song.verified`, `flagged` badge when any `chartFlags` entry has this `songId`), the player, speed select `0.5 / 0.75 / 1×` → `setRate`, form chips from `formOf`.
- [ ] **Step 4: Marking flow** (starts automatically when all marks are null and the song has a link; also via "Re-mark sections"): play from `youtube.offset`; highlight `nextUnmarked`; Space or "Mark" button stamps `player.time()`; Backspace undoes the last stamp; "Done" or the last stamp saves `{ youtubeId, starts }` into kv `sectionMarks[song.id]` (read-modify-write the map). Ignore keys when `isTextEntryTarget(e.target)`.
- [ ] **Step 5: Loops:** clicking a marked chip selects it and calls `setLoop` with `loopRange(starts, i, player.duration())`, then seeks to `a` and plays. Unmarked chips show "mark first" and do nothing else.
- [ ] **Step 6: No link or `not-embeddable`:** hide the player, show "Open on YouTube" (`https://www.youtube.com/results?search_query=<artist title>` when no id, else the watch URL) and a "Play on piano" button that plays the selected section's slots in order with `ctx.sound.playNotes(revealVoicing(slot.chord))` about 1 s apart (skip null chords). Chips stay selectable without marks in this mode.
- [ ] **Step 7: Opening a song** calls `updateSongStatus(ctx.store, id, new Date())` (touch only).
- [ ] **Step 8: Verify manually** with `npm run dev` on `localhost:8000/#/studio`: picker lists songs; a song plays; marking with Space works and survives reload; Space inside the genre select or a text field does nothing; loop repeats the chosen section; a song with `youtube.id: null` (temporarily, in devtools) shows the fallback. Run `npm test`: PASS.
- [ ] **Step 9: Commit** `feat(studio): song picker, player, section marking and loops`.

### Task 6: Studio view — steps, rounds, reveal, solved panel, flags, progress

**Files:**
- Modify: `src/views/studio.js`, `style.css`

**Interfaces:**
- Consumes: Task 3 and 4 functions; `ctx.midi.on('note', fn)` (payload `{type:'on'|'off', note}`) — subscribe on mount, unsubscribe in cleanup; `toRoman(chord, key)`, `loopFamily(loopOf(chords), key)`, `songProgressions(song)`; `parseNote`; `updateSongStatus`.
- Produces: kv `chartFlags` (array of `Flag`), localStorage `chord-drill:v2` stats updates.

- [ ] **Step 1: Step tabs** Key / Bass / Chords for the selected chip's section (`sectionKey`, `buildSlots`). Key tab disabled when `sectionKey` is null; Bass/Chords disabled when no slot has a chord. Null-chord slots are shown revealed and pre-marked right.
- [ ] **Step 2: Input:** Key and Bass: each note-on fills the next empty slot (Key has one slot). Chords: feed notes to `createChordCapture`; a non-null `off` result fills the next empty slot. Backspace clears the last filled, unchecked-or-wrong slot. Show filled slots as neutral (note names / "chord ✓ played"), not right/wrong, until checked.
- [ ] **Step 3: Check** (button or Enter): `checkRound` with `checkKey`/`checkBass`/`checkChord` (`strict` from `chord-drill:v2` settings). Mark slots right/wrong. Remember each slot's first check result. Wrong slots are cleared for the next round; right slots lock.
- [ ] **Step 4: Help me** switch (off by default): each slot is checked as soon as it is filled; sets `helped` for those slots.
- [ ] **Step 5: Reveal next / Reveal section:** reveal the first wrong-or-empty slot / all; revealed slots lock as revealed.
- [ ] **Step 6: I hear something else:** on a wrong slot (Bass and Chords), button "Use what I played" → slot counts as right, `upsertFlag` a `makeFlag(...)` (heard = note names of the played notes via the chord's spelling or plain sharps) into kv `chartFlags` (read-modify-write).
- [ ] **Step 7: Resolve → stats:** when a Chords slot becomes right, revealed or overridden, compute `slotScore` and, if non-null, `localStorage.setItem('chord-drill:v2', applyStats(localStorage.getItem('chord-drill:v2'), [{chordId: slot.chord.id, score}], Date.now()))` (wrap in try/catch).
- [ ] **Step 8: Solved panel:** when every Chords slot is locked, show the slots' symbols with `toRoman(slot.chord, key)` (skip numerals when key null), the loop family `label`, and "same loop in N other songs" from `songProgressions` across `ctx.library.songs` (match on `family.id`), each a link to `#/studio/<id>`.
- [ ] **Step 9: Footer:** `Learning` / `Can play` buttons → `updateSongStatus(ctx.store, id, new Date(), status)`; "Chart looks wrong" → `#/song/<id>/edit`.
- [ ] **Step 10: Verify manually** on localhost with the QWERTY keys: play a wrong bass line, Check marks the wrong ones only; retry fixes them; Help me gives instant marks; Reveal works; "Use what I played" saves a flag (check kv in devtools: `await ctx.store.get('chartFlags')`); a revealed chord appears in Chord Drill's weak list; Chord Drill's settings are unchanged. `npm test`: PASS.
- [ ] **Step 11: Commit** `feat(studio): key, bass and chord rounds with reveal, flags and progress`.

### Task 7: Home, library and flags list

**Files:**
- Modify: `src/views/home.js` (Song Studio tile), `src/views/library.js`, `style.css`

**Interfaces:**
- Consumes: kv `chartFlags`, `flagsText`, `removeFlag` (Task 4).

- [ ] **Step 1: Home tile:** `{ title: 'Song Studio', desc: 'Work out real songs by ear.', href: '#/studio' }`.
- [ ] **Step 2: Library rows:** add an "Open in Studio" link (`#/studio/<id>`) and a `flagged` badge when the song has flags.
- [ ] **Step 3: Flagged chords section** in the library (hidden when empty): one row per flag (text as in `flagsText`, without the header) with a "Clear" button (`removeFlag`, save), and a **Copy for Claude** button that writes `flagsText(flags)` with `navigator.clipboard.writeText` and shows "Copied" (on failure, show the text in a selectable `<textarea>`).
- [ ] **Step 4: Verify manually:** tile opens the picker; Open in Studio works; a flag from Task 6 shows, copies, clears. `npm test`: PASS.
- [ ] **Step 5: Commit** `feat(library): open in Studio, flagged badge, copy flags for Claude`.

### Task 8: Hand over for the user's test

- [ ] **Step 1:** `npm test` — all pass. Paste the summary line.
- [ ] **Step 2:** Push the branch (`git push -u origin song-studio`). Ask the user how they want to test on the Mac: (a) a local checkout of the branch with `npm run dev`, open `http://localhost:8000/#/studio` in Chrome (Web MIDI works on localhost), or (b) fast-forward `main` and test on the Pages site. Give a 5-item checklist: marks sections for one song; loop + 0.75×; bass round; chord round with one wrong chord; Copy for Claude.
- [ ] **Step 3:** After the user approves: rebase onto `main` if needed, `git checkout main && git merge --ff-only song-studio && git push` (Pages updates), then move the board card to Done.
