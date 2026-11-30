import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_LOOPS, MAJOR_TONICS, MINOR_TONICS, pickTonic, buildLoop, slotsFromChords,
  matchCoreLoop, promptVoicing, sequenceEvents,
} from '../../src/views/progressions-logic.js';
import { makeChord } from '../../src/theory/chords.js';

const loop = (id) => CORE_LOOPS.find((l) => l.id === id);
const syms = (id, tonic) => buildLoop(loop(id), tonic).map((c) => c.symbol);
const chordsOf = (...pairs) => pairs.map(([r, q]) => makeChord(r, q));

test('CORE_LOOPS ids and modes', () => {
  assert.equal(CORE_LOOPS.length, 8);
  assert.deepEqual(CORE_LOOPS.map((l) => l.id),
    ['axis', 'axis-minor', 'fifties', 'three-chord', 'two-five-one', 'turnaround', 'aeolian-vamp', 'minor-climb']);
  assert.deepEqual(CORE_LOOPS.map((l) => l.mode),
    ['major', 'major', 'major', 'major', 'major', 'major', 'minor', 'minor']);
  assert.deepEqual(CORE_LOOPS.map((l) => l.label),
    ['I–V–vi–IV', 'vi–IV–I–V', 'I–vi–IV–V', 'I–IV–V', 'ii–V–I', 'I–vi–ii–V', 'i–♭VII–♭VI–♭VII', 'i–♭VI–♭III–♭VII']);
});

test('buildLoop spells from the tonic', () => {
  assert.deepEqual(syms('axis', 'E♭'), ['E♭', 'B♭', 'Cm', 'A♭']);
  assert.deepEqual(syms('minor-climb', 'F♯'), ['F♯m', 'D', 'A', 'E']);
  assert.deepEqual(syms('two-five-one', 'B♭'), ['Cm7', 'F7', 'B♭maj7']);
});

test('no double accidentals in any loop and tonic', () => {
  for (const l of CORE_LOOPS) {
    for (const t of l.mode === 'major' ? MAJOR_TONICS : MINOR_TONICS) {
      for (const c of buildLoop(l, t)) assert.ok(!/𝄪|♭♭|##|♯♯/.test(c.root), `${l.id} ${t}: ${c.root}`);
    }
  }
});

test('pickTonic never repeats previous', () => {
  assert.notEqual(pickTonic('major', 'C', () => 0), 'C');
  const seen = new Set();
  let prev = null;
  for (let i = 0; i < 200; i++) { prev = pickTonic('major', prev, Math.random); seen.add(prev); }
  assert.ok(seen.size >= 10);
});

test('matchCoreLoop', () => {
  const C = { tonic: 'C', mode: 'major' }, A = { tonic: 'A', mode: 'minor' };
  assert.equal(matchCoreLoop(chordsOf(['C', 'maj'], ['G', 'maj'], ['A', 'm'], ['F', 'maj']), C), 'axis');
  assert.equal(matchCoreLoop(chordsOf(['A', 'm'], ['F', 'maj'], ['C', 'maj'], ['G', 'maj']), C), 'axis-minor');
  assert.equal(matchCoreLoop(chordsOf(['A', 'm'], ['F', 'maj'], ['C', 'maj'], ['G', 'maj']), A), 'minor-climb');
  assert.equal(matchCoreLoop(chordsOf(['C', 'maj'], ['G', 'maj'], ['C', 'maj'], ['G', 'maj']), C), null);
  assert.equal(matchCoreLoop(chordsOf(['C', 'maj'], ['G', 'maj'], ['A', 'm'], ['F', 'maj'], ['C', 'maj'], ['G', 'maj'], ['A', 'm'], ['F', 'maj']), C), 'axis');
});

test('slotsFromChords collapses repeats', () => {
  const slots = slotsFromChords(chordsOf(['C', 'maj'], ['C', 'maj'], ['G', 'maj']));
  assert.equal(slots.length, 2);
  assert.deepEqual(slots.map((s) => [s.symbol, s.bassPc]), [['C', 0], ['G', 7]]);
});

test('promptVoicing', () => {
  const v = promptVoicing(makeChord('C', '9'));
  assert.ok(v.includes(36) && v.includes(74));
  assert.deepEqual([...promptVoicing(makeChord('C', 'maj'))].sort((a, b) => a - b), [36, 60, 64, 67]);
  assert.equal(new Set(v).size, v.length);
});

test('sequenceEvents', () => {
  const ev = sequenceEvents(chordsOf(['C', 'maj'], ['G', 'maj'], ['A', 'm'], ['F', 'maj']));
  assert.equal(ev.length, 8);
  assert.equal(ev[0].time, 2);
  assert.ok(Math.abs(ev[4].time - (2 + 4 * 1.6)) < 1e-9);
  assert.ok(Math.abs(ev[0].duration - 1.6 * 0.95) < 1e-9);
});
