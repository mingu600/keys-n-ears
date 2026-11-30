import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formOf, marksFor, stamp, nextUnmarked, loopRange, sectionKey,
  buildSlots, checkKey, checkBass, checkChord, checkRound,
  createChordCapture, slotScore, applyStats, sectionEarned, makeFlag, upsertFlag, removeFlag, flagsText, validFlag, issueUrl, repoOwnerFromHost,
} from '../../src/views/studio-logic.js';

const song = (extra = {}) => ({
  id: 's1', timeSignature: [4, 4], key: { tonic: 'C', mode: 'major' },
  sections: [{ name: 'Verse', bars: [['C']] }, { name: 'Chorus', bars: [['G']] }],
  ...extra,
});

test('formOf returns song.form mapped', () => {
  const s = song({ form: [{ section: 'Chorus', chordTimes: [1] }, { section: 'Verse' }] });
  assert.deepEqual(formOf(s), [{ section: 'Chorus' }, { section: 'Verse' }]);
});
test('formOf falls back to one entry per section', () => {
  assert.deepEqual(formOf(song()), [{ section: 'Verse' }, { section: 'Chorus' }]);
  assert.deepEqual(formOf(song({ form: [] })), [{ section: 'Verse' }, { section: 'Chorus' }]);
});
test('marksFor is all-null on youtubeId mismatch or no entry', () => {
  const s = song({ youtube: { id: 'abc' } });
  assert.deepEqual(marksFor({ s1: { youtubeId: 'zzz', starts: [1, 2] } }, s), [null, null]);
  assert.deepEqual(marksFor({}, s), [null, null]);
});
test('marksFor pads short starts and truncates long ones', () => {
  const s = song({ youtube: { id: 'abc' } });
  assert.deepEqual(marksFor({ s1: { youtubeId: 'abc', starts: [5] } }, s), [5, null]);
  assert.deepEqual(marksFor({ s1: { youtubeId: 'abc', starts: [5, 6, 7] } }, s), [5, 6]);
});
test('stamp copies and sets', () => {
  const a = [1, null];
  assert.deepEqual(stamp(a, 1, 9), [1, 9]);
  assert.deepEqual(a, [1, null]);
});
test('loopRange ends at the next later start greater than a', () => {
  assert.deepEqual(loopRange([10, null, 40, 30], 0, 200), { a: 10, b: 40 });
  assert.deepEqual(loopRange([10, null, 40, 30], 2, 200), { a: 40, b: 200 });
  assert.equal(loopRange([10, null, 40, 30], 1, 200), null);
});
test('nextUnmarked finds first null at or after from', () => {
  assert.equal(nextUnmarked([1, null, 3, null], 2), 3);
  assert.equal(nextUnmarked([1, 2, 3], 0), -1);
});
test('buildSlots collapses consecutive duplicate symbols', () => {
  const s = song({ sections: [{ name: 'A', bars: [['C'], ['C', 'G'], ['Am', 'F'], ['C']] }] });
  assert.deepEqual(buildSlots(s, 'A').map(x => x.symbol), ['C', 'G', 'Am', 'F', 'C']);
});
test('buildSlots bassPc for slash and null for unparseable', () => {
  const s = song({ sections: [{ name: 'A', bars: [['C/E', 'Bbmaj7#11', 'D']] }] });
  const slots = buildSlots(s, 'A');
  assert.equal(slots[0].bassPc, 4);
  assert.equal(slots[1].chord, null);
  assert.equal(slots[1].bassPc, null);
  assert.equal(slots[2].bassPc, 2);
});
test('sectionKey prefers section key, then song key, else null', () => {
  const sec = { tonic: 'D', mode: 'minor' };
  const s = song({ sections: [{ name: 'A', key: sec, bars: [] }, { name: 'B', bars: [] }, { name: 'C', key: { tonic: 'H', mode: 'x' }, bars: [] }] });
  assert.deepEqual(sectionKey(s, 'A'), sec);
  assert.deepEqual(sectionKey(s, 'B'), s.key);
  assert.deepEqual(sectionKey(s, 'C'), s.key);
  assert.equal(sectionKey({ ...s, key: null }, 'B'), null);
});
test('checkKey matches tonic pitch class in any octave', () => {
  const k = { tonic: 'Eb', mode: 'major' };
  assert.ok(checkKey(k, 63));
  assert.ok(checkKey(k, 51));
  assert.ok(!checkKey(k, 64));
});
test('checkBass compares pitch class', () => {
  const [slot] = buildSlots(song({ sections: [{ name: 'A', bars: [['C/E']] }] }), 'A');
  assert.ok(checkBass(slot, 40));
  assert.ok(!checkBass(slot, 48));
});
test('checkChord accepts C major voicing, rejects wrong notes, null chord', () => {
  const [slot] = buildSlots(song(), 'Verse');
  assert.ok(checkChord(slot, [48, 64, 67], { strict: false }));
  assert.ok(!checkChord(slot, [48, 62, 67], { strict: false }));
  assert.ok(!checkChord({ symbol: '?', chord: null, bassPc: null }, [48], { strict: false }));
});
test('checkChord strict requires the 5th of a 9th chord', () => {
  const [slot] = buildSlots(song({ sections: [{ name: 'A', bars: [['C9']] }] }), 'A');
  const notes = [48, 52, 58, 62];
  assert.ok(checkChord(slot, notes, { strict: false }));
  assert.ok(!checkChord(slot, notes, { strict: true }));
});
test('checkRound maps right, wrong and empty', () => {
  const slots = [1, 2, 3];
  assert.deepEqual(checkRound(slots, [1, 9, undefined], (s, a) => s === a), ['right', 'wrong', 'empty']);
  assert.deepEqual(checkRound(slots, [null], () => true), ['empty', 'empty', 'empty']);
});

test('chord capture returns peak set on full release', () => {
  const c = createChordCapture();
  c.on(60); c.on(64); c.on(67);
  assert.equal(c.off(67), null);
  assert.equal(c.off(64), null);
  assert.deepEqual(c.off(60), [60, 64, 67]);
});

test('chord capture ties go to latest; off of unheld note is null', () => {
  const c = createChordCapture();
  assert.equal(c.off(1), null);
  c.on(60); c.on(64);
  assert.equal(c.off(64), null);
  c.on(65);
  assert.equal(c.off(60), null);
  assert.deepEqual(c.off(65), [60, 65]);
});

test('slotScore', () => {
  assert.equal(slotScore({ firstCheck: 'right', overridden: true }), null);
  assert.equal(slotScore({ firstCheck: 'right', revealed: true }), 1);
  assert.equal(slotScore({ firstCheck: 'wrong' }), 0.7);
  assert.equal(slotScore({ firstCheck: 'right', helped: true }), 0.7);
  assert.equal(slotScore({ firstCheck: 'right' }), 0.2);
});

test('applyStats keeps settings and handles bad input', () => {
  const e = [{ chordId: 'C', score: 0.2 }];
  const a = JSON.parse(applyStats('{"settings":{"strict":true},"stats":{}}', e, 5));
  assert.equal(a.settings.strict, true);
  assert.equal(a.stats['chord:C'].n, 1);
  assert.equal(JSON.parse(applyStats(null, e, 5)).stats['chord:C'].n, 1);
  assert.equal(JSON.parse(applyStats('not json', e, 5)).stats['chord:C'].n, 1);
});

test('applyStats keeps an existing lastMs for that key', () => {
  const raw = JSON.stringify({ stats: { 'chord:C': { n: 3, ema: 0.4, lastMs: 1500, lastAt: 1 } } });
  const out = JSON.parse(applyStats(raw, [{ chordId: 'C', score: 0.2 }], 5));
  assert.equal(out.stats['chord:C'].lastMs, 1500);
  assert.equal(out.stats['chord:C'].n, 4);
  assert.equal(JSON.parse(applyStats(null, [{ chordId: 'C', score: 0.2 }], 5)).stats['chord:C'].lastMs, null);
});

const flagArgs = () => ({
  song: { id: 's1', title: 'Let It Be', artist: 'The Beatles', youtube: null },
  section: 'Verse', step: 'chords', slotIndex: 2, slot: { symbol: 'Am' }, heard: ['A', 'C', 'E', 'G'],
});

test('flags: make, upsert, remove, text', () => {
  const f = makeFlag(flagArgs(), new Date('2026-11-29T10:00:00Z'));
  assert.equal(f.id, 's1|Verse|chords|2');
  assert.equal(f.step, 'chords');
  assert.equal(f.youtubeId, null);
  assert.equal(f.at, '2026-11-29T10:00:00.000Z');
  const g = { ...f, heard: ['A'] };
  assert.deepEqual(upsertFlag([f], g), [g]);
  assert.equal(upsertFlag([f], { ...f, id: 'x' }).length, 2);
  assert.deepEqual(removeFlag([f], f.id), []);
  assert.equal(flagsText([f]),
    'Chart flags from Song Studio (please check these charts):\n' +
    'Let It Be — The Beatles | Verse chord 3: chart Am, heard A C E G | youtube none | 2026-11-29');
});

test('flags: bass and chord flags on the same slot are distinct', () => {
  const at = new Date('2026-11-29T10:00:00Z');
  const c = makeFlag(flagArgs(), at);
  const b = makeFlag({ ...flagArgs(), step: 'bass', heard: ['A'] }, at);
  assert.equal(b.id, 's1|Verse|bass|2');
  assert.notEqual(b.id, c.id);
  assert.equal(upsertFlag([c], b).length, 2);
  assert.equal(flagsText([b]).split('\n')[1],
    'Let It Be — The Beatles | Verse bass 3: chart Am, heard A | youtube none | 2026-11-29');
});

test('flags: old stored flags without step render as chord', () => {
  const old = { ...makeFlag(flagArgs(), new Date('2026-11-29T10:00:00Z')), id: 's1|Verse|2' };
  delete old.step;
  assert.equal(flagsText([old]).split('\n')[1],
    'Let It Be — The Beatles | Verse chord 3: chart Am, heard A C E G | youtube none | 2026-11-29');
});

test('validFlag keeps only well-formed flags', () => {
  const f = makeFlag(flagArgs(), new Date('2026-11-29T10:00:00Z'));
  assert.equal(validFlag(f), true);
  assert.equal(validFlag(null), false);
  assert.equal(validFlag('x'), false);
  const { heard, ...noHeard } = f;
  assert.equal(validFlag(noHeard), false);
  const { at, ...noAt } = f;
  assert.equal(validFlag(noAt), false);
  assert.equal(validFlag({ ...f, id: 3 }), false);
  assert.equal(validFlag({ ...f, songId: undefined }), false);
  assert.equal(validFlag({ ...f, heard: 'A' }), false);
});

test('issueUrl builds a prefilled GitHub issue for the flags', () => {
  const f = { id: 'x', songId: 'let-it-be', title: 'Let It Be', artist: 'The Beatles', youtubeId: null,
    section: 'Verse', step: 'chords', slotIndex: 2, chartSymbol: 'Am', heard: ['A', 'C', 'E', 'G'], at: '2026-11-29T10:00:00Z' };
  const url = new URL(issueUrl({ owner: 'me', repo: 'content' }, [f]));
  assert.equal(url.origin + url.pathname, 'https://github.com/me/content/issues/new');
  assert.equal(url.searchParams.get('title'), 'Chart flags: 1 chord (2026-11-29)');
  assert.equal(url.searchParams.get('labels'), 'chart-flag');
  assert.equal(url.searchParams.get('body'), flagsText([f]));
});

test('issueUrl pluralises, dates by the newest flag, and caps the body', () => {
  const mk = (i, at) => ({ id: `f${i}`, songId: 's', title: 'T'.repeat(200), artist: 'A', youtubeId: null,
    section: 'Verse', step: 'bass', slotIndex: i, chartSymbol: 'C', heard: ['C'], at });
  const flags = Array.from({ length: 60 }, (_, i) => mk(i, i === 7 ? '2026-12-02T00:00:00Z' : '2026-11-30T00:00:00Z'));
  const url = new URL(issueUrl({ owner: 'me', repo: 'content' }, flags));
  assert.equal(url.searchParams.get('title'), 'Chart flags: 60 chords (2026-12-02)');
  const body = url.searchParams.get('body');
  assert.ok(body.length <= 6000, String(body.length));
  assert.match(body, /…and \d+ more — use Export in the app for the full list\.$/);
});

test('repoOwnerFromHost reads the owner from a GitHub Pages host', () => {
  assert.equal(repoOwnerFromHost('mingu600.github.io'), 'mingu600');
  assert.equal(repoOwnerFromHost('localhost'), null);
});

const earnSlot = (status, extra = {}) => ({ target: { chord: { id: 'C' } }, status, revealed: status === 'revealed', overridden: false, preset: false, ...extra });
const presetSlot = () => ({ target: { chord: null }, status: 'right', revealed: false, overridden: false, preset: true });
test('sectionEarned: all locked and more than half played by the user', () => {
  assert.equal(sectionEarned([earnSlot('right'), earnSlot('right'), earnSlot('revealed')]), true);
  assert.equal(sectionEarned([earnSlot('right'), earnSlot('revealed')]), false); // exactly half
  assert.equal(sectionEarned([earnSlot('right'), earnSlot('right'), earnSlot('wrong')]), false); // not all locked
  assert.equal(sectionEarned([earnSlot('right', { overridden: true }), earnSlot('right')]), true); // override = played
  assert.equal(sectionEarned([presetSlot()]), false); // nothing playable
  assert.equal(sectionEarned([presetSlot(), earnSlot('right')]), true); // presets ignored
  assert.equal(sectionEarned([]), false);
});
