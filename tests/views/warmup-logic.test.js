import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPool, inversionTarget } from '../../src/theory/chords.js';
import { progressionPrompt } from '../../src/views/drill-logic.js';
import {
  WARMUP_MS, SONG_AT_MS, WEAK_COUNT,
  weakPool, pickWarmupSong, warmupPhase, emaSnapshot, gotFaster, clock, advanceElapsed,
  warmupFallback, warmupNote,
} from '../../src/views/warmup-logic.js';

const triads = () => buildPool({ families: ['triads'], slash: false });
const st = (ema) => ({ n: 3, ema, lastMs: 1000, lastAt: 0 });

test('constants match the spec', () => {
  assert.equal(WARMUP_MS, 180000);
  assert.equal(SONG_AT_MS, 120000);
  assert.equal(WEAK_COUNT, 8);
});

test('weakPool returns the 8 highest-ema chords in ema order', () => {
  const ids = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'Cm', 'Dm', 'Em'];
  const stats = Object.fromEntries(ids.map((id, i) => ['chord:' + id, st(0.1 + i * 0.05)]));
  const pool = weakPool(stats, triads(), { rand: () => 0 });
  assert.deepEqual(pool.map((c) => c.id), ['Em', 'Dm', 'Cm', 'B', 'A', 'G', 'F', 'E']);
});

test('weakPool skips unresolvable ids and fills with unseen chords', () => {
  const stats = { 'chord:C': st(0.9), 'chord:Zz9': st(1) };
  const pool = weakPool(stats, triads(), { rand: () => 0.5 });
  const ids = pool.map((c) => c.id);
  assert.equal(pool.length, 8);
  assert.ok(ids.includes('C'));
  assert.ok(!ids.includes('Zz9'));
  assert.equal(new Set(ids).size, 8);
  for (const id of ids.filter((x) => x !== 'C')) assert.equal(stats['chord:' + id], undefined);
});

test('weakPool with empty stats returns 8 distinct fallback chords', () => {
  const fallback = triads();
  const pool = weakPool({}, fallback, { rand: () => 0 });
  assert.equal(pool.length, 8);
  assert.equal(new Set(pool.map((c) => c.id)).size, 8);
  const fallbackIds = new Set(fallback.map((c) => c.id));
  for (const c of pool) assert.ok(fallbackIds.has(c.id));
});

test('weakPool resolves slash-chord ids from song chords', () => {
  const pool = weakPool({ 'chord:F/G': st(0.9) }, [], {});
  assert.deepEqual(pool.map((c) => c.id), ['F/G']);
});

test('weakPool never exceeds 8 when every fallback chord has stats', () => {
  const fallback = triads();
  const stats = Object.fromEntries(fallback.map((c, i) => ['chord:' + c.id, st(i === 0 || i === 1 ? 0.9 : 0.05)]));
  const pool = weakPool(stats, fallback, { rand: () => 0 });
  assert.equal(pool.length, 8);
  assert.deepEqual(pool.slice(0, 2).map((c) => c.id).sort(), [fallback[0].id, fallback[1].id].sort());
});

const song = (id, bars) => ({ id, title: id, timeSignature: [4, 4], sections: [{ name: 'A', bars }] });
const good = (id) => song(id, [['C', 'G'], ['Am', 'F']]);

test('pickWarmupSong picks the learning song practiced longest ago', () => {
  const songs = [good('a'), good('b')];
  const map = {
    a: { status: 'learning', lastPracticed: '2026-11-29T10:00:00.000Z' },
    b: { status: 'learning', lastPracticed: '2026-11-20T10:00:00.000Z' },
  };
  const pick = pickWarmupSong(songs, map);
  assert.equal(pick.song.id, 'b');
  assert.deepEqual(pick.chords.map((c) => c.id), progressionPrompt(songs[1]).map((c) => c.id));
});

test('pickWarmupSong prefers a learning song never practiced', () => {
  const songs = [good('a'), good('b')];
  const map = { a: { status: 'learning', lastPracticed: '2026-01-01T00:00:00.000Z' }, b: { status: 'learning' } };
  assert.equal(pickWarmupSong(songs, map).song.id, 'b');
});

test('pickWarmupSong ignores other statuses, missing songs and short progressions', () => {
  const songs = [good('new1'), good('done'), song('short', [['C', 'C']])];
  const map = {
    new1: { status: 'new', lastPracticed: '2026-01-01T00:00:00.000Z' },
    done: { status: 'can play', lastPracticed: '2026-01-01T00:00:00.000Z' },
    short: { status: 'learning' },
    gone: { status: 'learning' },
  };
  assert.equal(pickWarmupSong(songs, map), null);
  assert.equal(pickWarmupSong(songs, null), null);
});

test('warmupPhase with a song', () => {
  const p = (ms) => warmupPhase(ms, { hasSong: true });
  assert.equal(p(0), 'weak');
  assert.equal(p(119999), 'weak');
  assert.equal(p(120000), 'song');
  assert.equal(p(179999), 'song');
  assert.equal(p(180000), 'done');
});

test('warmupPhase without a song stays on weak chords', () => {
  assert.equal(warmupPhase(150000, { hasSong: false }), 'weak');
  assert.equal(warmupPhase(180000, { hasSong: false }), 'done');
});

test('emaSnapshot only includes chords with stats', () => {
  const [c, d] = triads();
  assert.deepEqual(emaSnapshot({ ['chord:' + c.id]: st(0.6) }, [c, d]), { [c.id]: 0.6 });
});

test('gotFaster lists chords whose ema dropped, biggest drop first', () => {
  const stats = { 'chord:C': st(0.6), 'chord:G': st(0.45), 'chord:D': st(0.5) };
  assert.deepEqual(gotFaster({ C: 0.8, G: 0.5, D: 0.4 }, stats), ['C', 'G']);
  assert.deepEqual(gotFaster({}, stats), []);
});

test('clock formats remaining time as m:ss, rounding up', () => {
  assert.equal(clock(125000), '2:05');
  assert.equal(clock(0), '0:00');
  assert.equal(clock(-5), '0:00');
  assert.equal(clock(179001), '3:00');
});

test('advanceElapsed counts only active time and caps one step at a second (sleep or stall)', () => {
  assert.equal(advanceElapsed(5000, 250, true), 5250);
  assert.equal(advanceElapsed(5000, 250, false), 5000);
  assert.equal(advanceElapsed(5000, 10 * 60 * 1000, true), 6000);
  assert.equal(advanceElapsed(5000, -40, true), 5000);
});

test('weakPool resolves chords practiced as inversions', () => {
  const stats = { 'chord:C/E (1st inv)': st(0.9), 'chord:Am (root pos.)': st(0.8), 'chord:Cmaj7/B (3rd inv)': st(0.7) };
  const pool = weakPool(stats, [], {});
  assert.deepEqual(pool.map((c) => c.id), ['C/E (1st inv)', 'Am (root pos.)', 'Cmaj7/B (3rd inv)']);
  const want = inversionTarget('C', 'maj', 1);
  assert.equal(pool[0].bassName, want.bassName);
  assert.equal(pool[0].inversion, 1);
  assert.equal(pool[2].bassName, 'B');
});

test('warmupFallback falls back to triads when saved families are empty or unknown', () => {
  const base = { slash: false };
  assert.ok(warmupFallback({ ...base, families: [] }).length > 0);
  assert.ok(warmupFallback({ ...base, families: ['bogus'] }).length > 0);
  assert.ok(warmupFallback({ ...base }).length > 0);
  assert.equal(warmupFallback({ ...base, families: ['triads'] }).length, 24);
});

test('warmupNote: finishing hint, no-song hint, and silence when the load failed', () => {
  assert.equal(warmupNote({ ending: true, songLoaded: true, songFailed: false, hasSong: true }), 'Time! Finish this chord to wrap up (Enter skips).');
  assert.equal(warmupNote({ ending: false, songLoaded: true, songFailed: false, hasSong: false }), 'Mark a song Learning to add a progression.');
  assert.equal(warmupNote({ ending: false, songLoaded: true, songFailed: true, hasSong: false }), '');
  assert.equal(warmupNote({ ending: false, songLoaded: false, songFailed: false, hasSong: false }), '');
  assert.equal(warmupNote({ ending: false, songLoaded: true, songFailed: false, hasSong: true }), '');
});
