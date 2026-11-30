// Pure helpers for the drill's song-based pool and voice-leading mode.
import { createChordCapture } from './studio-logic.js';
import { sectionChords } from '../library/schema.js';
import { upperVoiceMove } from '../theory/voicing.js';
import { inversionTarget, isInvertible, QUALITIES } from '../theory/chords.js';

// Unique chords (by id) across every section of the songs; unparseable symbols are skipped.
export function poolFromSongs(songs) {
  const seen = new Map();
  for (const song of songs) {
    for (const sec of song.sections ?? []) {
      for (const c of sectionChords(song, sec.name)) {
        if (c.chord && !seen.has(c.chord.id)) seen.set(c.chord.id, c.chord);
      }
    }
  }
  return [...seen.values()];
}

// The first section's parseable chords, in order.
export function progressionPrompt(song) {
  const first = (song.sections ?? [])[0];
  if (!first) return [];
  const out = [];
  for (const c of sectionChords(song, first.name).map((x) => x.chord).filter(Boolean)) {
    if (out.length && out[out.length - 1].id === c.id) continue; // repeated chord: nothing new to play
    out.push(c);
  }
  return out;
}

export function voiceLeadOk(prevNotes, nextNotes, maxMove = 4) {
  return upperVoiceMove(prevNotes, nextNotes) <= maxMove;
}

// Chord capture for slip logging. `reset(held)` starts a new chord: notes still held count in the next
// attempt, but releasing them without pressing anything new is not an attempt.
export function createSlipCapture() {
  let inner = createChordCapture();
  let pressed = false;
  return {
    reset(held) {
      inner = createChordCapture();
      for (const n of held) inner.on(n);
      pressed = false;
    },
    on(note) {
      pressed = true;
      inner.on(note);
    },
    off(note) {
      const out = inner.off(note);
      if (!out) return null;
      const attempt = pressed;
      pressed = false;
      return attempt ? out : null;
    },
  };
}

// Every inversion of each invertible root+quality found in the songs.
export function inversionPoolFromSongs(songs) {
  const seen = new Set();
  const out = [];
  for (const c of poolFromSongs(songs)) {
    const key = c.root + '|' + c.quality;
    if (!isInvertible(c.quality) || seen.has(key)) continue;
    seen.add(key);
    for (let inv = 0; inv < QUALITIES[c.quality].tones.length; inv++) out.push(inversionTarget(c.root, c.quality, inv));
  }
  return out;
}

// Answers that feed Home's "what got better" card. Voice-leading times include the smoother-move retry, so they
// would make a chord look slower or faster depending on mode, not skill.
export const logsDrillTime = ({ timed, usedHint, voiceLeading }) => timed && !usedHint && !voiceLeading;
