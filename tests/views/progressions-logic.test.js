import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_LOOPS, MAJOR_TONICS, MINOR_TONICS, pickTonic, buildLoop, slotsFromChords,
  matchCoreLoop, promptVoicing, sequenceEvents,
  isSolid, openLoops, loopMode, loopKey, songKey, loopStatus, songPool, promptSlots,
  roundScore, QUALITY_LEVELS, openQualities, nameItScore, QUALITY_LABELS,
  pickSingleChord, roundMode, scoredRound, loopLibrary, clearTarget, newlyLearned,
} from '../../src/views/progressions-logic.js';
import { makeChord } from '../../src/theory/chords.js';
import { toRoman } from '../../src/theory/roman.js';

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
    ['I–V–vi–IV', 'vi–IV–I–V', 'I–vi–IV–V', 'I–IV–V', 'ii–V–I', 'I–vi–ii–V', 'i–VII–VI–VII', 'i–VI–III–VII']);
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

const solid = { n: 3, ema: 0.2 };
const bassOf = (...ids) => Object.fromEntries(ids.map((i) => [`prog:${i}:bass`, solid]));
const mkSong = (bars, extra = {}) => ({
  id: 's1', timeSignature: [4, 4], key: { tonic: 'C', mode: 'major' }, sections: [{ name: 'A', bars }], ...extra,
});

test('isSolid and keys', () => {
  assert.equal(isSolid({ k: solid }, 'k'), true);
  assert.equal(isSolid({ k: { n: 2, ema: 0.1 } }, 'k'), false);
  assert.equal(isSolid({ k: { n: 3, ema: 0.5 } }, 'k'), false);
  assert.equal(isSolid({}, 'k'), false);
  assert.equal(loopKey('axis', 'bass'), 'prog:axis:bass');
  assert.equal(songKey('s1', 'Verse', 'chords'), 'prog:song:s1/Verse:chords');
});

test('openLoops pacing', () => {
  assert.deepEqual(openLoops({}).map((l) => l.id), ['axis', 'axis-minor', 'fifties']);
  assert.equal(openLoops(bassOf('axis', 'axis-minor', 'fifties')).length, 4);
  const weak = { ...bassOf('axis', 'fifties'), 'prog:axis-minor:bass': { n: 3, ema: 0.5 } };
  assert.equal(openLoops(weak).length, 3);
  assert.equal(openLoops({}, { all: true }).length, 8);
});

test('loopMode', () => {
  assert.equal(loopMode({}, 'axis'), 'bass');
  assert.equal(loopMode(bassOf('axis'), 'axis'), 'chords');
});

test('loopStatus', () => {
  const st = loopStatus({});
  assert.equal(st.filter((s) => s.status === 'bass').length, 3);
  assert.equal(st.filter((s) => s.status === 'locked').length, 5);
  const s2 = loopStatus({ ...bassOf('axis'), 'prog:fifties:chords': solid });
  assert.equal(s2[0].status, 'chords');
  assert.equal(s2[2].status, 'solid');
  assert.deepEqual(Object.keys(s2[0]).sort(), ['id', 'label', 'status']);
  assert.equal(loopStatus({}, { all: true }).filter((s) => s.status === 'locked').length, 0);
});

test('songPool', () => {
  assert.deepEqual(songPool([]), []);
  assert.deepEqual(songPool([mkSong([['C']])]), []);
  assert.deepEqual(songPool([mkSong([['C'], ['Zzz']])]), []);
  const rep = songPool([mkSong([['C'], ['G'], ['C'], ['G']])]);
  assert.equal(rep.length, 1);
  assert.deepEqual(rep[0].slots.map((s) => s.symbol), ['C', 'G']);
  assert.equal(rep[0].section, 'A');
  const four = songPool([mkSong([['C'], ['G'], ['Am'], ['F']])]);
  assert.equal(four.length, 1);
  assert.equal(four[0].key.tonic, 'C');
  assert.equal(four[0].slots.length, 4);
});

test('promptSlots keeps non-repeating slots', () => {
  const slots = songPool([mkSong([['C'], ['G'], ['Am']])])[0].slots;
  assert.equal(promptSlots(slots), slots);
});

test('roundScore', () => {
  assert.equal(roundScore({ slots: [1, 2, 3, 4], wrongOnFirstCheck: 1 }), 0.25);
  assert.equal(roundScore({ slots: [1, 2, 3, 4], wrongOnFirstCheck: 1, helped: true }), 0.7);
  assert.equal(roundScore({ slots: [1, 2, 3, 4], wrongOnFirstCheck: 1, revealed: true }), 1);
});

test('qualities', () => {
  assert.deepEqual(openQualities({}), ['maj', 'm']);
  const st = { 'earchord:maj': solid, 'earchord:m': solid };
  assert.equal(openQualities(st).length, 7);
  assert.equal(openQualities({ 'earchord:maj': solid }).length, 2);
  assert.equal(openQualities({}, { all: true }).length, QUALITY_LEVELS.flat().length);
  assert.equal(QUALITY_LABELS['7#9'], '7♯9');
  assert.equal(Object.keys(QUALITY_LABELS).length, 16);
});

test('nameItScore', () => {
  assert.ok(Math.abs(nameItScore(1, false) - 1 / 3) < 1e-9);
  assert.equal(nameItScore(5, false), 1);
  assert.equal(nameItScore(0, true), 1);
});

test('minor loop labels match toRoman in the loop key', () => {
  for (const id of ['aeolian-vamp', 'minor-climb']) {
    const l = loop(id);
    const key = { tonic: 'A', mode: 'minor' };
    assert.equal(buildLoop(l, 'A').map((c) => toRoman(c, key)).join('–'), l.label);
  }
});

test('pickSingleChord: level 1 repeats a quality but never the identical chord', () => {
  let prev = null;
  const trans = new Set();
  for (let i = 0; i < 200; i++) {
    const next = pickSingleChord(['maj', 'm'], {}, prev);
    assert.ok(['maj', 'm'].includes(next.quality));
    if (prev) {
      trans.add(`${prev.quality}>${next.quality}`);
      assert.ok(!(prev.quality === next.quality && prev.root === next.root), 'identical chord twice');
    }
    prev = next;
  }
  assert.ok(trans.has('maj>maj') && trans.has('m>m'), [...trans].join(','));
  const minor = pickSingleChord(['m'], {}, null);
  assert.ok(MINOR_TONICS.includes(minor.root));
  const major = pickSingleChord(['maj'], {}, null);
  assert.ok(MAJOR_TONICS.includes(major.root));
  // rand always 0 would pick the previous root again: it must re-pick another
  const r0 = pickSingleChord(['maj'], {}, { quality: 'maj', root: 'C' }, () => 0);
  assert.notEqual(r0.root, 'C');
});

test('roundMode mixes bass rounds into chords loops while any open loop is in bass mode', () => {
  const st = bassOf('axis'); // axis in chords mode; axis-minor, fifties still bass
  assert.equal(roundMode(st, 'axis', () => 0.29), 'bass');
  assert.equal(roundMode(st, 'axis', () => 0.3), 'chords');
  assert.equal(roundMode(st, 'axis-minor', () => 0), 'bass');
  let bass = 0;
  for (let i = 0; i < 1000; i++) if (roundMode(st, 'axis') === 'bass') bass++;
  assert.ok(bass > 200 && bass < 400, String(bass));
  // pacing always leaves a bass loop open until every loop is past bass: then no mixing
  const four = bassOf('axis', 'axis-minor', 'fifties', 'three-chord');
  assert.equal(roundMode(four, 'axis', () => 0), 'bass'); // two-five-one is now open in bass mode
  const every = bassOf(...CORE_LOOPS.map((l) => l.id));
  assert.equal(roundMode(every, 'axis', () => 0), 'chords');
  assert.equal(roundMode(every, 'axis', () => 0, { all: true }), 'chords');
  // with All loops on, loops locked by pacing count as open
  const three = bassOf('axis', 'axis-minor', 'fifties');
  const allButOne = bassOf(...CORE_LOOPS.slice(0, 7).map((l) => l.id));
  assert.equal(roundMode(allButOne, 'axis', () => 0), 'bass');
  assert.equal(roundMode(three, 'axis', () => 0, { all: true }), 'bass');
});

test('loopLibrary lists exact matches first, then same chord cycle, deduped', () => {
  const exact = mkSong([['C'], ['G'], ['Am'], ['F']], { id: 'exact' });
  const rot = mkSong([['F'], ['C'], ['G'], ['Am']], { id: 'rot' });
  const both = { ...mkSong([['F'], ['C'], ['G'], ['Am']], { id: 'both' }),
    sections: [{ name: 'A', bars: [['F'], ['C'], ['G'], ['Am']] }, { name: 'B', bars: [['C'], ['G'], ['Am'], ['F']] }] };
  const lib = loopLibrary(songPool([rot, exact, both]));
  const axis = lib.get('axis');
  assert.deepEqual(axis.map((e) => [e.song.id, e.exact]), [['exact', true], ['both', true], ['rot', false]]);
  // minor-climb shares the cycle: every one shows there as same chord cycle
  assert.deepEqual(lib.get('minor-climb').map((e) => e.exact), [false, false, false]);
  assert.equal(lib.get('three-chord'), undefined);
});

test('clearTarget prefers the last filled slot over wrong ones', () => {
  assert.equal(clearTarget(['wrong', 'filled', 'wrong', 'empty']), 1);
  assert.equal(clearTarget(['filled', 'wrong', 'right']), 0);
  assert.equal(clearTarget(['wrong', 'right', 'wrong']), 2);
  assert.equal(clearTarget(['right', 'empty', 'revealed']), -1);
});

test('scoredRound: surprise bass rounds on a chords-mode loop are not scored', () => {
  const solid = { n: 3, ema: 0.2 };
  const st = { 'prog:axis:bass': solid };
  assert.equal(scoredRound(st, 'axis', 'bass'), false); // learned loop re-asked in bass: practice only
  assert.equal(scoredRound(st, 'axis', 'chords'), true);
  assert.equal(scoredRound(st, 'fifties', 'bass'), true); // still learning its bass: scored
});

test('newlyLearned: only the step from not solid to solid on the chords key', () => {
  const solidS = { n: 3, ema: 0.2 };
  const weak = { n: 2, ema: 0.2 };
  const k = loopKey('axis', 'chords');
  assert.equal(newlyLearned({ [k]: weak }, { [k]: solidS }, 'axis'), true);
  assert.equal(newlyLearned({}, { [k]: solidS }, 'axis'), true);
  assert.equal(newlyLearned({ [k]: solidS }, { [k]: solidS }, 'axis'), false); // already solid before
  assert.equal(newlyLearned({ [k]: weak }, { [k]: weak }, 'axis'), false);
  const bass = loopKey('axis', 'bass');
  assert.equal(newlyLearned({}, { [bass]: solidS }, 'axis'), false); // bass step does not count
});
