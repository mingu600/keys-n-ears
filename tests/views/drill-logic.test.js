import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolFromSongs, progressionPrompt, voiceLeadOk, createSlipCapture, inversionPoolFromSongs, logsDrillTime } from '../../src/views/drill-logic.js';

test('poolFromSongs dedupes and skips bad symbols', () => {
  const songs = [{ sections: [{ name: 'V', bars: [['C', 'G'], ['C', 'Bbmaj7#11']] }], timeSignature: [4, 4] }];
  assert.deepEqual(poolFromSongs(songs).map(c => c.id).sort(), ['C', 'G']);
});
test('progressionPrompt returns the first section chords, skipping unparseable', () => {
  const song = { timeSignature: [4, 4], sections: [
    { name: 'A', bars: [['C', 'G'], ['Am', 'Bbmaj7#11'], ['F']] },
    { name: 'B', bars: [['Dm']] },
  ] };
  assert.deepEqual(progressionPrompt(song).map(c => c.id), ['C', 'G', 'Am', 'F']);
  assert.deepEqual(progressionPrompt({ sections: [] }), []);
});
test('voiceLeadOk threshold', () => {
  assert.ok(voiceLeadOk([48, 64, 67, 72], [53, 65, 69, 72]));
  assert.ok(!voiceLeadOk([60, 64, 67], [62, 74, 77]));
});

test('progressionPrompt collapses consecutive repeated chords', () => {
  const song = { timeSignature: [4, 4], sections: [{ name: 'A', bars: [['C', 'C'], ['C', 'G'], ['G', 'C']] }] };
  assert.deepEqual(progressionPrompt(song).map(c => c.id), ['C', 'G', 'C']);
});

test('slip capture: notes held across a chord change count in the next attempt', () => {
  const c = createSlipCapture();
  c.reset([60, 64]); // C and E still held when the new chord appears
  c.on(71); // wrong B pressed
  assert.equal(c.off(71), null);
  assert.equal(c.off(64), null);
  assert.deepEqual(c.off(60), [60, 64, 71]);
});

test('slip capture: a chord held through the advance and released untouched is not an attempt', () => {
  const c = createSlipCapture();
  c.on(60); c.on(64); c.on(67);
  c.reset([60, 64, 67]);
  assert.equal(c.off(60), null);
  assert.equal(c.off(64), null);
  assert.equal(c.off(67), null);
  c.on(62); c.on(65);
  c.off(62);
  assert.deepEqual(c.off(65), [62, 65]); // next real attempt still reported
});

test('inversionPoolFromSongs expands invertible song chords', () => {
  const songs = [{ timeSignature: [4, 4], sections: [{ name: 'V', bars: [['C', 'C/E'], ['F/G', 'C9']] }] }];
  assert.deepEqual(inversionPoolFromSongs(songs).map(c => c.id).sort(),
    ['C (root pos.)', 'C/E (1st inv)', 'C/G (2nd inv)', 'F (root pos.)', 'F/A (1st inv)', 'F/C (2nd inv)'].sort());
});

test('logsDrillTime: only timed, unhinted answers outside voice-leading mode', () => {
  assert.equal(logsDrillTime({ timed: true, usedHint: false, voiceLeading: false }), true);
  assert.equal(logsDrillTime({ timed: false, usedHint: false, voiceLeading: false }), false);
  assert.equal(logsDrillTime({ timed: true, usedHint: true, voiceLeading: false }), false);
  assert.equal(logsDrillTime({ timed: true, usedHint: false, voiceLeading: true }), false);
});
