import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spellInterval, makeChord, buildPool, matches, revealVoicing, QUALITIES, FAMILIES, chordDiff, inversionTarget, buildInversionPool } from '../../src/theory/chords.js';
import { parseChordSymbol } from '../../src/theory/parse.js';

test('spells chord tones with correct letters', () => {
  assert.equal(spellInterval('E♭', 3, 2), 'G♭');
  assert.equal(spellInterval('F♯', 4, 2), 'A♯');
  assert.equal(spellInterval('B♭', 11, 6), 'A');
  assert.equal(spellInterval('C', 10, 6), 'B♭');
  assert.equal(spellInterval('G♯', 6, 4), 'D');
});

test('slash chord symbols use the spelled bass note', () => {
  assert.equal(makeChord('D', 'maj', 1).symbol, 'D/F♯');
  assert.equal(makeChord('C', 'm', 1).symbol, 'Cm/E♭');
  assert.equal(makeChord('E♭', 'maj7', 3).symbol, 'E♭maj7/D');
  assert.equal(makeChord('G', '7', 0).symbol, 'G7');
});

test('matches root position and any inversion for plain chords', () => {
  const c = makeChord('C', 'maj');
  assert.ok(matches(c, [60, 64, 67]));
  assert.ok(matches(c, [64, 67, 72]));
  assert.ok(matches(c, [48, 60, 64, 67, 72])); // doublings
});

test('rejects missing or extra notes', () => {
  const c = makeChord('C', 'maj');
  assert.ok(!matches(c, [60, 64]));
  assert.ok(!matches(c, [60, 64, 67, 69]));
  assert.ok(!matches(c, []));
});

test('lenient mode lets 7th chords drop the 5th', () => {
  const g7 = makeChord('G', '7');
  assert.ok(matches(g7, [43, 59, 65])); // G B F
  assert.ok(!matches(g7, [43, 59, 65], { lenient: false }));
  assert.ok(!matches(makeChord('C', 'maj'), [60, 64])); // triads still need the 5th
});

test('diminished 5th is never optional', () => {
  const bm7b5 = makeChord('B', 'm7b5');
  assert.ok(!matches(bm7b5, [59, 62, 69])); // B D A, missing F
  assert.ok(matches(bm7b5, [59, 62, 65, 69]));
});

test('slash chords need the slash note lowest', () => {
  const dOverFs = makeChord('D', 'maj', 1);
  assert.ok(matches(dOverFs, [54, 62, 66, 69]));
  assert.ok(!matches(dOverFs, [50, 54, 57]));
});

test('enharmonic input still matches (pitch classes only)', () => {
  assert.ok(matches(makeChord('F♯', 'maj'), [66, 70, 73]));
});

test('reveal voicing is a valid answer', () => {
  for (const chord of buildPool({ families: ['triads', 'sevenths', 'color', 'diminished'], slash: true })) {
    assert.ok(matches(chord, revealVoicing(chord), { lenient: false }), chord.symbol);
  }
});

test('pool sizes', () => {
  assert.equal(buildPool({ families: ['triads'], slash: false }).length, 24);
  assert.equal(buildPool({ families: ['triads'], slash: true }).length, 72);
  assert.equal(buildPool({ families: ['sevenths'], slash: true }).length, 144);
});

test('extended chords accept shell/rootless voicings', () => {
  const g9 = parseChordSymbol('G9');                  // G B D F A
  assert.ok(matches(g9, [59, 65, 69]));               // B F A rootless
  assert.ok(!matches(g9, [43, 59, 65]));              // missing the 9th
  assert.ok(!matches(g9, [59, 65, 69], { strict: true }));
  assert.ok(!matches(g9, [59, 65, 69, 72]));          // C is outside the chord
});

test('foreign-bass slash chord', () => {
  const fg = parseChordSymbol('F/G');
  assert.ok(matches(fg, [43, 65, 69, 72]));
  assert.ok(!matches(fg, [53, 65, 69, 72]));          // G missing
  assert.ok(!matches(fg, [65, 67, 69, 72]));          // G not lowest
});

test('every quality spells and reveals validly', () => {
  for (const q of Object.keys(QUALITIES)) {
    const c = makeChord('E♭', q);
    assert.ok(matches(c, revealVoicing(c), { strict: true }), q);
  }
});

test('strict mode requires every tone including the 5th', () => {
  const g7 = makeChord('G', '7');
  assert.ok(matches(g7, [43, 59, 65]));
  assert.ok(!matches(g7, [43, 59, 65], { strict: true }));
  assert.ok(matches(g7, [43, 59, 62, 65], { strict: true }));
});

test('chordDiff names missing and extra tones by role', () => {
  const c = makeChord('C', 'maj7');
  assert.deepEqual(chordDiff(c, [60, 64, 67]), { missing: ['7'], extra: [], wrongBass: false });
  assert.deepEqual(chordDiff(makeChord('C', 'dim'), [60, 63, 67]), { missing: ['♭5'], extra: ['5'], wrongBass: false });
  assert.deepEqual(chordDiff(makeChord('C', 'm7'), [60, 64, 67, 70]), { missing: ['♭3'], extra: ['3'], wrongBass: false });
});

test('chordDiff follows lenient, strict and essential rules', () => {
  assert.deepEqual(chordDiff(makeChord('C', 'maj7'), [60, 64, 71]).missing, []); // lenient drops 5th
  assert.deepEqual(chordDiff(makeChord('C', 'maj7'), [60, 64, 71], { lenient: false }).missing, ['5']);
  assert.deepEqual(chordDiff(makeChord('C', '9'), [64, 70, 74]).missing, []); // rootless shell ok
  assert.deepEqual(chordDiff(makeChord('C', '9'), [64, 70, 74], { strict: true }).missing, ['root', '5']);
  assert.deepEqual(chordDiff(makeChord('C', '9'), [60, 64, 70]).missing, ['9']);
});

test('chordDiff flags a wrong bass on slash chords', () => {
  assert.equal(chordDiff(makeChord('C', 'maj', 1), [60, 64, 67]).wrongBass, true);
  assert.equal(chordDiff(makeChord('C', 'maj', 1), [52, 60, 67]).wrongBass, false);
});

test('chordDiff is empty exactly when matches is true', () => {
  const pool = buildPool({ families: Object.keys(FAMILIES), slash: true });
  const sets = [[60, 64, 67], [60, 63, 67, 70], [60, 64, 70], [52, 60, 67], [62, 65, 69, 72], [64, 70, 74], []];
  for (const chord of pool) for (const held of sets) for (const opts of [{}, { lenient: false }, { strict: true }]) {
    const d = chordDiff(chord, held, opts);
    const empty = !d.missing.length && !d.extra.length && !d.wrongBass;
    assert.equal(empty, matches(chord, held, opts), `${chord.id} ${held} ${JSON.stringify(opts)}`);
  }
});

test('inversion targets label both forms', () => {
  assert.equal(inversionTarget('C', 'maj', 0).symbol, 'C (root pos.)');
  assert.equal(inversionTarget('C', 'maj', 1).symbol, 'C/E (1st inv)');
  assert.equal(inversionTarget('C', 'maj', 2).symbol, 'C/G (2nd inv)');
  assert.equal(inversionTarget('C', 'maj7', 3).symbol, 'Cmaj7/B (3rd inv)');
  assert.equal(inversionTarget('C', 'maj', 1).id, 'C/E (1st inv)');
});

test('root position target needs the root lowest', () => {
  const c = inversionTarget('C', 'maj', 0);
  assert.ok(matches(c, [48, 64, 67, 72]));
  assert.ok(!matches(c, [64, 67, 72]));
});

test('first inversion target needs the 3rd lowest', () => {
  const c = inversionTarget('C', 'maj', 1);
  assert.ok(matches(c, [52, 60, 67]));
  assert.ok(!matches(c, [48, 64, 67]));
});

test('inversion pool sizes and fallback', () => {
  assert.equal(buildInversionPool(['triads']).pool.length, 72);
  assert.equal(buildInversionPool(['sevenths']).pool.length, 144);
  const fb = buildInversionPool(['color']);
  assert.ok(fb.fellBack);
  assert.equal(fb.pool.length, 72);
  assert.ok(!buildInversionPool(['triads', 'color']).fellBack);
});
