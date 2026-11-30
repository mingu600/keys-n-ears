process.env.TZ = 'America/New_York'; // pin DST behavior regardless of the machine's zone
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addActivity, minutesOn } from '../../src/core/practice-log.js';

test('addActivity counts unique minutes per day', () => {
  let log = {};
  log = addActivity(log, new Date(2026, 10, 18, 9, 0, 5));
  log = addActivity(log, new Date(2026, 10, 18, 9, 0, 50));
  log = addActivity(log, new Date(2026, 10, 18, 9, 2, 0));
  assert.equal(minutesOn(log, new Date(2026, 10, 18)), 2);
  assert.equal(minutesOn(log, new Date(2026, 10, 19)), 0);
});

import { touchSong, recentSongIds } from '../../src/core/practice-log.js';
test('touchSong keeps status; recentSongIds sorts newest first', () => {
  let m = {};
  m = touchSong(m, 'a', new Date('2026-11-01T10:00:00Z'), 'learning');
  m = touchSong(m, 'b', new Date('2026-11-02T10:00:00Z'));
  m = touchSong(m, 'a', new Date('2026-11-03T10:00:00Z'));
  assert.equal(m.a.status, 'learning');
  assert.equal(m.b.status, 'new');
  assert.deepEqual(recentSongIds(m, 2), ['a', 'b']);
  assert.deepEqual(recentSongIds({ x: { status: 'new' } }), []);
});

import { updateSongStatus } from '../../src/core/practice-log.js';
test('updateSongStatus re-reads kv so other entries survive', async () => {
  const kv = { songStatus: { other: { status: 'can play', lastPracticed: '2026-11-01T00:00:00.000Z' } } };
  const store = { get: async (k) => kv[k], set: async (k, v) => { kv[k] = v; } };
  await updateSongStatus(store, 'a', new Date('2026-11-02T00:00:00Z'), 'learning');
  assert.equal(kv.songStatus.other.status, 'can play');
  assert.equal(kv.songStatus.a.status, 'learning');
  kv.songStatus = { ...kv.songStatus, late: { status: 'new', lastPracticed: '2026-11-03T00:00:00.000Z' } }; // written elsewhere meanwhile
  await updateSongStatus(store, 'a', new Date('2026-11-04T00:00:00Z'));
  assert.ok(kv.songStatus.late && kv.songStatus.other);
  assert.equal(kv.songStatus.a.status, 'learning');
});

import { dayKey, STREAK_MIN, shadeLevel, monthDays, currentStreak } from '../../src/core/practice-log.js';

const withMinutes = (log, date, n) => ({ ...log, [dayKey(date)]: Array.from({ length: n }, (_, i) => i) });

test('shadeLevel steps at 1, 10, 30', () => {
  assert.equal(STREAK_MIN, 10);
  assert.deepEqual([0, 1, 9, 10, 29, 30, 120].map(shadeLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test('monthDays covers the whole month with minutes', () => {
  const log = withMinutes({}, new Date(2026, 10, 12), 14);
  const days = monthDays(log, new Date(2026, 10, 29, 15, 0));
  assert.equal(days.length, 30);
  assert.equal(days[0].date.getDate(), 1);
  assert.equal(days[0].date.getHours(), 0);
  assert.equal(days[11].minutes, 14);
  assert.equal(days[0].minutes, 0);
  assert.equal(monthDays({}, new Date(2028, 1, 10)).length, 29); // leap Feb
});

test('currentStreak counts 10+ min days, ending yesterday if today is short', () => {
  let log = {};
  for (const d of [26, 27, 28]) log = withMinutes(log, new Date(2026, 10, d), 10);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 3); // today 0 min
  log = withMinutes(log, new Date(2026, 10, 29), 5);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 3); // today 5 min
  log = withMinutes(log, new Date(2026, 10, 29), 10);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 4); // today counts
  log = withMinutes(log, new Date(2026, 10, 27), 9);
  assert.equal(currentStreak(log, new Date(2026, 10, 29, 8)), 2); // gap breaks it
  assert.equal(currentStreak({}, new Date(2026, 10, 29)), 0);
});

test('currentStreak crosses month start and DST end', () => {
  let log = {};
  for (const [m, d] of [[9, 30], [9, 31], [10, 1], [10, 2]]) log = withMinutes(log, new Date(2026, m, d), 12);
  assert.equal(currentStreak(log, new Date(2026, 10, 2, 20)), 4);
});

test('currentStreak survives spring-forward (a 23-hour day)', () => {
  let log = {};
  for (const d of [6, 7, 8, 9]) log = withMinutes(log, new Date(2026, 2, d), 12);
  assert.equal(currentStreak(log, new Date(2026, 2, 9, 20)), 4);
});
