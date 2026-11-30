# Song Studio: Design

Date: 2026-11-29
Status: reviewed, awaiting user approval
Parent spec: `2026-11-18-practice-hub-design.md` (section 6.2; build order step 4)

## 1. Intent

Song Studio is the main activity of the practice hub. The user, a classically trained pianist, works out a real song **by ear from its recording** on the P-515: first the key, then the bass line, then the chords of one section at a time. It serves goal 1 (play pop by ear) and the "think in function" gap: after a section is worked out, the app shows it as Roman numerals and links it to other songs that use the same loop.

It must feel like playing, not homework: opening a song and hearing it should take one click.

## 2. Goals, non-goals, anti-goals

**Goals**
- Every seed song opens with a working, checked recording (no link pasting).
- Loop any section of the recording with one click, at 0.5×–1× speed.
- Key, bass, and chord steps, each optional, each checked against what the user plays.
- Feedback that rewards listening, not hunting for green notes (section 5.3).
- Show the worked-out section in Roman numerals and its loop family.
- Feed misses into Chord Drill's weak-chord list.
- Let the user disagree with the chart without the app marking good ear-work wrong.

**Non-goals**
- Live check against the recording chord by chord (needs full chord-level tap-sync). Stays in the parent spec as a later bonus; not built now.
- Melody/hook work (that is Melody Echo).
- Editing charts inside Studio (the Song Editor does that).
- iPad layout (dropped 2026-11-29: the user practices on the laptop).

**Anti-goals**
- Setup before playing beyond about 5 key presses per song, once.
- Instant per-note right/wrong as the default (it trains guessing).
- An unverified chart overruling what the user hears, with no way out.

## 3. Constraints

- Laptop Chrome + P-515 over USB MIDI. The QWERTY/mouse fallback must work for development on Linux.
- No build step; plain ES modules; existing `node --test` style for pure logic.
- Reuse what exists: `src/core/youtube.js` (load, rate, `setLoop`, `not-embeddable` error), `src/library/schema.js` (`sectionChords`, `songProgressions`), `src/theory/chords.js` (`matches`), `src/theory/roman.js` (`toRoman`, `loopFamily`), `src/core/practice-log.js` (`updateSongStatus`, `addActivity`), `src/core/scheduler.js` (`record`, `withHint`).
- Packs replace a whole song by id, and a user-edited song is never changed by a pack (`mergeLibrary`). Studio must not turn songs into user edits just by being used.

## 4. Approaches

**Where YouTube links come from** (user picked A)
- **A. Claude finds and checks a link for every seed song.** Chosen. Each link is checked to exist, to be embeddable, and to match title and artist. Every song opens ready.
- B. The user pastes a link on first open. Rejected: a minute of setup per song.

**How Studio knows where sections are in the recording** (user picked A)
- **A. Mark sections while listening:** first visit, the user presses Space as each section of the form starts (about 5 presses). Chosen.
- B. Manual loop start/end every visit. Rejected: repeated setup.
- C. Free loop only, checked against the whole song. Rejected: practising just the chorus gets awkward.

**How it gets built:** one sensible way. A new view that reuses the existing player, library, matching, scheduler and practice log, plus a small pure logic module. Any other structure would duplicate working parts.

## 5. Design

### 5.1 YouTube links (data task, done before the view)
- For each seed song, Claude finds the official video (or official audio / a well-known live version if the official one blocks embedding), and checks it via YouTube oEmbed: the video exists, embedding is allowed, and the returned title/author match the song. Any song without a passing link keeps `youtube.id: null` and is listed in the commit message.
- **Where they go (Claude's call):** directly into the seed files (`data/seeds/*.json`) in the public repo. Links are public information, and this avoids a pack copy of each song overriding later seed chord fixes (packs replace whole songs). This revises the parent spec's "YouTube IDs are not guessed": they still aren't guessed; each is checked.
- **Edited seed songs (Claude's call):** a song the user saved in the Song Editor replaces the seed copy completely, so it would keep `youtube.id: null`. When a user-edited song's `youtube.id` is null and the seed (or pack) version of the same id has one, the merged song takes that link and offset. The user's own link always wins when set. Implemented in `mergeLibrary`, with tests.
- `youtube.offset` stays 0 unless the video has a long silent or talking intro (Claude's call per song).

### 5.2 Section marks
- Stored in kv `sectionMarks`, keyed by song id: `{ youtubeId, starts: (number|null)[] }`, one entry per `form` occurrence. Not stored on the song, so packs can still fix chords.
- If the song's current `youtube.id` differs from the stored `youtubeId`, the marks are treated as missing.
- **Marking flow:** on first open (or "Re-mark sections"), the video plays from the start. The form is shown as a row of chips, the next one highlighted. Space (or a button) stamps the current video time on the highlighted occurrence and moves on. Backspace undoes the last stamp. The user can stop early; unmarked occurrences stay `null`. Saved on finish.
- Songs without a `form` treat each section once, in section order, as the form.
- **Looping:** clicking an occurrence loops from its start to the next marked start (or to video end for the last). Unmarked occurrences can't be looped and show "mark first".
- These marks are also what later modes use for recording clips (Name That Progression) and section loops (Play-Along).

### 5.3 The steps and feedback

The chart is hidden. Steps are optional and can be done in any order. Each works on the **selected occurrence's section** (the key step uses the section key, falling back to the song key).

**Round-based feedback (default).** The user plays their whole answer for the step, then presses "Check" (or Enter). Only then does the app mark each slot right or wrong. The user retries only the wrong slots, again as a round. While answering, the loop keeps playing so the recording is the first judge.

**"Help me" switch (off by default):** per-slot instant feedback (the old green/red). Using it counts as a hint for scheduling.

1. **Key:** one slot. The user plays the tonic in any octave. On check: right/wrong; on right, the mode (major/minor) is shown.
2. **Bass:** one slot per chord change in the section (consecutive repeats of the same chord collapse to one). The user plays one note per slot, any octave. The target is the chord's bass: the slash note if there is one, else the root. Notes are captured in the order played; each note-on fills the next empty slot. Backspace clears the last slot.
3. **Chords:** one slot per chord change (same collapsing). The user plays each chord; a slot is filled when notes are released after being held together (builder may tune the grouping). Checked with `matches(chord, notes, { lenient: true })`, honouring Chord Drill's "Strict voicing" setting (read from its saved settings; no hub-wide setting exists). Backspace clears the last slot.

**Reveal:** "Reveal next" shows the first wrong or empty slot's answer; "Reveal section" shows all. Revealed slots count as hints.

### 5.4 After a section is solved
When all chord slots are right (by playing or reveal), show:
- the section's chords with Roman numerals (`toRoman` with the section key), and
- its loop family name plus "same loop in N other songs in your library" (from `songProgressions` / `loopFamily` across the library), each linkable to that song in Studio.

### 5.5 "I hear something else"
- Available on any checked slot marked wrong. The user confirms "use what I played". That slot then counts as right for this session, and a flag is saved to kv `chartFlags`: `{ songId, section, slotIndex, chartSymbol, heard: string[] /* note names */, at }`.
- The song is not edited. The Song Library shows a small "flagged" badge on the song.
- **Getting flags to Claude (Claude's call):** the Song Library has a "Flagged chords" list with a **Copy for Claude** button. It copies a plain-text list (song title, artist, section, chart chord, notes heard, YouTube id, date) to paste into a Claude session. Flags are also in the full Export file. Each flag stores `title` and `youtubeId` too, so the copied list stands on its own. Flags can be cleared one by one once fixed.
- A "Chart looks wrong" link also opens the Song Editor (`#/song/:id/edit`) for a real edit.

### 5.6 Progress
- **Chord Drill link:** stats are written when a slot is resolved (played right, revealed, or overridden), not at the first Check. Every chord slot that was wrong on its first check, or revealed, records `record(stats, 'chord:' + chord.id, withHint(…))` into the same stats Chord Drill uses (localStorage `chord-drill:v2`, read-modify-write so drill settings survive). Chords right on the first check record a low score (Claude's call: 0.2). A slot the user overrode with "I hear something else" records nothing (Claude's call): the chart may be wrong, not the user. No timing scores in Studio: the task isn't timed.
- **Song status:** end of session buttons `Learning` / `Can play` call `updateSongStatus`. Opening a song in Studio touches `lastPracticed`.
- **Practice log:** already handled app-wide (note-on activity is logged in `src/main.js`); Studio adds nothing.

### 5.7 Screen and routes
- Routes: `#/studio` (song picker: library list with genre filter, status, "needs marking" hint, and "Surprise me", which favours `learning` songs) and `#/studio/:songId`.
- Home tile text becomes "Work out real songs by ear." and links to `#/studio`. Library rows get an "Open in Studio" action.

```
┌ Let It Be — The Beatles   [unverified] [flagged]   speed [0.75×▾] ┐
│  ▶ video                                                          │
│  Form: Intro · [Verse] · Chorus · Verse · Chorus …  [Re-mark]     │
│  ① Key  [ ? ]     ② Bass  [C][G][?][?]     ③ Chords [ ][ ][ ][ ]  │
│  [Check]  [Reveal next] [Reveal section]   Help me ○             │
│  — after solving: I  V  vi  IV · "Axis loop" · in 6 other songs → │
└ [Learning] [Can play]                         [Chart looks wrong] ┘
```

### 5.8 Errors and edge cases
- Video won't embed (`not-embeddable`) or no link: show "Open on YouTube" plus a "Play on piano" fallback that plays the section's chords through the sound engine (`sound.playNotes(revealVoicing(chord))`, Chord Drill's hint path), so the steps still work.
- Unparseable chord symbols in a section: that slot is skipped and shown as the symbol, revealed.
- Section with zero parseable chords: bass/chord steps disabled for it.
- Song with no `key`: key step disabled; Roman numerals not shown.

## 6. Left to the builder
- Exact layout and styling (cozy pastel theme already in `style.css`).
- Note grouping for chord slots; the low score for first-time-right chords if 0.2 behaves badly.
- Module layout (suggested: `src/views/studio.js` + pure `src/views/studio-logic.js` with tests for slot building, collapsing, checking, bass targets, mark validity).
- How the song picker sorts.
