// Name That Progression: loop catalogue, spelling, matching and playback voicing. Pure functions.
import { makeChord, spellInterval, parseNote } from '../theory/chords.js';
import { triadClass, loopOf } from '../theory/roman.js';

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
