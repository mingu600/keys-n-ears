import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSlip, slipItems, commonSlips, appendSlip } from '../../src/core/slips.js';
import { makeChord, chordDiff } from '../../src/theory/chords.js';

const slip = (quality, missing, extra = [], wrongBass = false, at = '2026-11-29T10:00:00Z') =>
  ({ chordId: 'C' + quality, quality, missing, extra, wrongBass, at });

test('makeSlip records the chord and the diff', () => {
  const c = makeChord('C', 'maj7');
  assert.deepEqual(makeSlip(c, chordDiff(c, [60, 64, 67]), new Date('2026-11-29T10:00:00Z')),
    { chordId: 'Cmaj7', quality: 'maj7', missing: ['7'], extra: [], wrongBass: false, at: '2026-11-29T10:00:00.000Z' });
});

test('slipItems pairs semitone-apart roles into swaps', () => {
  assert.deepEqual(slipItems(slip('dim', ['♭5'], ['5'])), ['5 instead of ♭5']);
  assert.deepEqual(slipItems(slip('maj7', ['7'], ['♭3'])), ['missing 7', 'extra ♭3']);
  assert.deepEqual(slipItems(slip('maj', [], [], true)), ['wrong bass']);
});

test('commonSlips: top item per quality, min 3, most misses first, max 5', () => {
  const s = [...Array(4)].map(() => slip('m7', ['♭7'])).concat([slip('m7', ['♭3'])],
    [...Array(3)].map(() => slip('dim', ['♭5'], ['5'])), [slip('maj', ['3']), slip('maj', ['3'])]);
  assert.deepEqual(commonSlips(s), [
    { quality: 'm7', label: 'm7', item: 'missing ♭7', count: 4, total: 5 },
    { quality: 'dim', label: 'dim', item: '5 instead of ♭5', count: 3, total: 3 },
  ]);
  const many = ['m', 'm7', '7', 'dim', 'aug', 'sus2'].flatMap((q) => [...Array(3)].map(() => slip(q, ['root'])));
  assert.equal(commonSlips(many).length, 5);
  assert.equal(commonSlips([...Array(3)].map(() => slip('maj', ['3'])))[0].label, 'maj');
  assert.deepEqual(commonSlips(null), []);
  assert.deepEqual(commonSlips('junk'), []);
});

test('commonSlips tie goes to the most recent item', () => {
  const s = [slip('m', ['5'], [], false, '2026-11-01T00:00:00Z'), slip('m', ['♭3'], [], false, '2026-11-02T00:00:00Z'),
    slip('m', ['5'], [], false, '2026-11-03T00:00:00Z'), slip('m', ['♭3'], [], false, '2026-11-04T00:00:00Z')];
  assert.equal(commonSlips(s)[0].item, 'missing ♭3');
});

test('appendSlip keeps the latest 500 and tolerates bad data', async () => {
  const kv = { chordSlips: 'junk' };
  const store = { get: async (k) => kv[k], set: async (k, v) => { kv[k] = v; } };
  await appendSlip(store, slip('m', ['5']));
  assert.equal(kv.chordSlips.length, 1);
  kv.chordSlips = [...Array(500)].map((_, i) => slip('m', [String(i)]));
  await appendSlip(store, slip('maj', ['3']));
  assert.equal(kv.chordSlips.length, 500);
  assert.equal(kv.chordSlips.at(-1).quality, 'maj');
  assert.deepEqual(kv.chordSlips[0].missing, ['1']);
});
