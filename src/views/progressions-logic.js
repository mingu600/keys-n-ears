// Name That Progression: loop catalogue, spelling, matching and playback voicing. Pure functions.
import { makeChord, spellInterval, parseNote } from '../theory/chords.js';
import { triadClass, loopOf } from '../theory/roman.js';
import { buildSlots, sectionKey } from './studio-logic.js';
import { withHint, SKIP_SCORE } from '../core/scheduler.js';

export const CORE_LOOPS = [
  { id: 'axis', label: 'I–V–vi–IV', mode: 'major', chords: [[0, 'maj'], [7, 'maj'], [9, 'm'], [5, 'maj']] },
  { id: 'axis-minor', label: 'vi–IV–I–V', mode: 'major', chords: [[9, 'm'], [5, 'maj'], [0, 'maj'], [7, 'maj']] },
  { id: 'fifties', label: 'I–vi–IV–V', mode: 'major', chords: [[0, 'maj'], [9, 'm'], [5, 'maj'], [7, 'maj']] },
  { id: 'three-chord', label: 'I–IV–V', mode: 'major', chords: [[0, 'maj'], [5, 'maj'], [7, 'maj']] },
  { id: 'two-five-one', label: 'ii–V–I', mode: 'major', chords: [[2, 'm7'], [7, '7'], [0, 'maj7']] },
  { id: 'turnaround', label: 'I–vi–ii–V', mode: 'major', chords: [[0, 'maj'], [9, 'm'], [2, 'm'], [7, 'maj']] },
  { id: 'aeolian-vamp', label: 'i–♭VII–♭VI–♭VII', mode: 'minor', chords: [[0, 'm'], [10, 'maj'], [8, 'maj'], [10, 'maj']] },
  { id: 'minor-climb', label: 'i–♭VI–♭III–♭VII', mode: 'minor', chords: [[0, 'm'], [8, 'maj'], [3, 'maj'], [10, 'maj']] },
];

export const MAJOR_TONICS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const MINOR_TONICS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

// Letter steps above the tonic for each semitone interval used by the loops.
const STEPS = { 0: 0, 2: 1, 3: 2, 4: 2, 5: 3, 7: 4, 8: 5, 9: 5, 10: 6, 11: 6 };

export function pickTonic(mode, previous, rand = Math.random) {
  const list = (mode === 'minor' ? MINOR_TONICS : MAJOR_TONICS).filter((t) => t !== previous);
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
}

export function buildLoop(loop, tonic) {
  return loop.chords.map(([semis, quality]) => makeChord(spellInterval(tonic, semis, STEPS[semis]), quality));
}

export function slotsFromChords(chords) {
  const slots = [];
  for (const chord of chords) {
    if (slots.length && slots[slots.length - 1].symbol === chord.symbol) continue;
    slots.push({ symbol: chord.symbol, chord, bassPc: chord.bassPc ?? parseNote(chord.root).pc });
  }
  return slots;
}

export function matchCoreLoop(chords, key) {
  const tonicPc = parseNote(key.tonic).pc;
  const mapped = loopOf(chords).map((c) => [(parseNote(c.root).pc - tonicPc + 12) % 12, triadClass(c.quality)]);
  for (const l of CORE_LOOPS) {
    if (l.mode !== key.mode || l.chords.length !== mapped.length) continue;
    const ref = l.chords.map(([semis, q]) => [semis, triadClass(q)]);
    if (ref.every(([s, c], i) => s === mapped[i][0] && c === mapped[i][1])) return l.id;
  }
  return null;
}

export function promptVoicing(chord) {
  const rootPc = parseNote(chord.root).pc;
  const bassPc = chord.bassPc ?? rootPc;
  const notes = [36 + bassPc, ...chord.tones.map((t) => 60 + rootPc + t.semis)];
  return [...new Set(notes)];
}

export function sequenceEvents(chords, { repeats = 2, step = 1.6, start = 2 } = {}) {
  const events = [];
  for (let r = 0; r < repeats; r++) {
    chords.forEach((chord, i) => {
      events.push({ time: start + (r * chords.length + i) * step, notes: promptVoicing(chord), duration: step * 0.95 });
    });
  }
  return events;
}

export const isSolid = (stats, key) => {
  const s = stats[key];
  return !!s && s.n >= 3 && s.ema <= 0.3;
};

export const loopKey = (id, mode) => `prog:${id}:${mode}`;
export const songKey = (songId, section, mode) => `prog:song:${songId}/${section}:${mode}`;

export function openLoops(stats, { all = false } = {}) {
  if (all) return [...CORE_LOOPS];
  const open = CORE_LOOPS.slice(0, 3);
  for (let k = 3; k < CORE_LOOPS.length; k++) {
    if (!open.every((l) => isSolid(stats, loopKey(l.id, 'bass')))) break;
    open.push(CORE_LOOPS[k]);
  }
  return open;
}

export const loopMode = (stats, id) => (isSolid(stats, loopKey(id, 'bass')) ? 'chords' : 'bass');

export function loopStatus(stats, { all = false } = {}) {
  const open = new Set(openLoops(stats, { all }).map((l) => l.id));
  return CORE_LOOPS.map(({ id, label }) => {
    let status = 'locked';
    if (open.has(id)) {
      if (isSolid(stats, loopKey(id, 'chords'))) status = 'solid';
      else status = loopMode(stats, id);
    }
    return { id, label, status };
  });
}

export function promptSlots(slots) {
  if (slots.length < 2 || slots.some((s) => !s.chord)) return slots;
  const p = loopOf(slots.map((s) => s.chord)).length;
  if (p >= slots.length || slots.length % p !== 0) return slots;
  return slots.every((s, i) => s.symbol === slots[i % p].symbol) ? slots.slice(0, p) : slots;
}

export function songPool(songs) {
  const pool = [];
  for (const song of songs) {
    for (const sec of song.sections ?? []) {
      const key = sectionKey(song, sec.name);
      if (!key) continue;
      const full = buildSlots(song, sec.name);
      if (full.some((s) => !s.chord)) continue;
      const slots = promptSlots(full);
      if (slots.length < 2 || slots.length > 8) continue;
      pool.push({ song, section: sec.name, key, slots });
    }
  }
  return pool;
}

export function roundScore({ slots, wrongOnFirstCheck, revealed, helped }) {
  if (revealed) return SKIP_SCORE;
  const base = wrongOnFirstCheck / (Array.isArray(slots) ? slots.length : slots);
  return helped ? withHint(base) : base;
}

export const QUALITY_LEVELS = [
  ['maj', 'm'],
  ['maj7', '7', 'm7', 'm7b5', 'dim7'],
  ['sus2', 'sus4', 'add9'],
  ['9', 'm9', 'maj9', '13', '7b9', '7#9'],
];

export function openQualities(stats, { all = false } = {}) {
  if (all) return QUALITY_LEVELS.flat();
  const open = [...QUALITY_LEVELS[0]];
  for (let k = 1; k < QUALITY_LEVELS.length; k++) {
    if (!open.every((q) => isSolid(stats, `earchord:${q}`))) break;
    open.push(...QUALITY_LEVELS[k]);
  }
  return open;
}

export const nameItScore = (wrongPicks, revealed) => (revealed ? 1 : Math.min(wrongPicks / 3, 1));

export const QUALITY_LABELS = {
  maj: 'major', m: 'minor', maj7: 'maj7', 7: 'dom 7', m7: 'm7', m7b5: 'half-dim', dim7: 'dim7',
  sus2: 'sus2', sus4: 'sus4', add9: 'add9', 9: '9', m9: 'm9', maj9: 'maj9', 13: '13', '7b9': '7♭9', '7#9': '7♯9',
};
