process.env.TZ = 'America/New_York'; // pin DST behavior regardless of the machine's zone
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KV_KEY, normalizeLog, addDrillTime, markLoopLearned, markSectionFinished, pruneLog, weeklyGains, updateProgressLog,
  seedLearnedLoops,
} from '../../src/core/progress-log.js';

const day = (m, d, h = 12) => new Date(2026, m - 1, d, h);
const times = (log, id, ms, n, at) => {
  for (let i = 0; i < n; i++) log = addDrillTime(log, id, ms, at);
  return log;
};

test('normalizeLog fills a missing or malformed log', () => {
  for (const raw of [undefined, null, 5, [], { drill: 'x', loops: [], sections: null }])
    assert.deepEqual(normalizeLog(raw), { drill: {}, loops: {}, sections: {} });
});

test('normalizeLog keeps valid parts', () => {
  const raw = { drill: { '2026-11-30': { C: { sumMs: 10, count: 1 } } }, loops: { axis: 'x' }, sections: {} };
  assert.deepEqual(normalizeLog(raw), raw);
});

test('addDrillTime sums per local day and chord', () => {
  let log = normalizeLog();
  log = addDrillTime(log, 'Am7', 1000, day(11, 30, 9));
  log = addDrillTime(log, 'Am7', 2000, day(11, 30, 22));
  assert.deepEqual(log.drill['2026-11-30'].Am7, { sumMs: 3000, count: 2 });
});

test('markSectionFinished and markLoopLearned keep the first date', () => {
  let log = markSectionFinished(normalizeLog(), 's1', 'Verse', day(11, 1));
  assert.equal(log.sections['s1|Verse'], day(11, 1).toISOString());
  assert.equal(markSectionFinished(log, 's1', 'Verse', day(11, 20)), log);
  log = markLoopLearned(log, 'axis', day(11, 2));
  assert.equal(markLoopLearned(log, 'axis', day(11, 25)), log);
});

test('pruneLog drops drill days older than 56 days', () => {
  const now = day(11, 30);
  let log = addDrillTime(normalizeLog(), 'C', 1000, new Date(2026, 10, 30 - 57, 12));
  log = addDrillTime(log, 'C', 1000, new Date(2026, 10, 30 - 55, 12));
  log = markLoopLearned(log, 'axis', new Date(2026, 0, 1));
  const out = pruneLog(log, now);
  assert.deepEqual(Object.keys(out.drill), ['2026-10-06']);
  assert.ok(out.loops.axis, 'first-time maps are never pruned');
});

test('weeklyGains: faster needs 3+ answers in both windows and a 15% drop', () => {
  const now = day(11, 30);
  let log = normalizeLog();
  log = times(log, 'Am7', 2000, 3, day(11, 20));
  log = times(log, 'Am7', 1500, 3, day(11, 28));
  log = times(log, 'C', 1000, 3, day(11, 17));
  log = times(log, 'C', 900, 3, day(11, 24));
  log = times(log, 'F', 2000, 2, day(11, 23));
  log = times(log, 'F', 1000, 3, day(11, 30));
  log = times(log, 'G', 2000, 3, day(11, 16)); // before last window
  log = times(log, 'G', 1000, 3, day(11, 30));
  assert.deepEqual(weeklyGains(log, now).faster, [{ chordId: 'Am7', beforeMs: 2000, afterMs: 1500 }]);
});

test('weeklyGains: at most 5 faster chords, biggest relative drop first', () => {
  let log = normalizeLog();
  ['A', 'B', 'C', 'D', 'E', 'F'].forEach((id, i) => {
    log = times(log, id, 2000, 3, day(11, 20));
    log = times(log, id, 1000 + i * 100, 3, day(11, 29));
  });
  const faster = weeklyGains(log, day(11, 30)).faster;
  assert.deepEqual(faster.map((f) => f.chordId), ['A', 'B', 'C', 'D', 'E']);
});

test('weeklyGains: loops and sections only from this window', () => {
  let log = normalizeLog();
  log = markLoopLearned(log, 'axis', day(11, 24, 0));
  log = markLoopLearned(log, 'fifties', day(11, 23, 23));
  log = markSectionFinished(log, 's1', 'Verse', day(11, 30));
  const g = weeklyGains(log, day(11, 30));
  assert.deepEqual(g.loops, ['axis']);
  assert.deepEqual(g.sections, [{ songId: 's1', section: 'Verse' }]);
});

test('weeklyGains splits section keys on the first bar only', () => {
  const log = markSectionFinished(normalizeLog(), 's1', 'Verse | 2', day(11, 30));
  assert.deepEqual(weeklyGains(log, day(11, 30)).sections, [{ songId: 's1', section: 'Verse | 2' }]);
});

test('weeklyGains windows count days, not hours, across DST', () => {
  // DST ends 2026-11-01. now = 11-07: this window is 11-01..11-07, last window 10-25..10-31.
  let log = normalizeLog();
  log = times(log, 'C', 2000, 3, new Date(2026, 9, 31, 23, 30));
  log = times(log, 'C', 1000, 3, new Date(2026, 10, 1, 0, 30));
  assert.deepEqual(weeklyGains(log, day(11, 7)).faster, [{ chordId: 'C', beforeMs: 2000, afterMs: 1000 }]);
});

test('weeklyGains on an empty log is empty', () => {
  assert.deepEqual(weeklyGains(normalizeLog(), day(11, 30)), { faster: [], loops: [], sections: [] });
});

test('updateProgressLog: back-to-back calls both land, malformed start is replaced', async () => {
  const mem = { [KV_KEY]: 'garbage' };
  const store = { get: async (k) => mem[k], set: async (k, v) => { mem[k] = v; } };
  await updateProgressLog(store, (l) => addDrillTime(l, 'C', 1000, new Date()));
  await updateProgressLog(store, (l) => addDrillTime(l, 'C', 1000, new Date()));
  assert.equal(KV_KEY, 'progressLog');
  assert.equal(Object.values(mem.progressLog.drill)[0].C.count, 2);
});

test('seedLearnedLoops: loops solid before tracking never count as learned this week', () => {
  let log = markLoopLearned(normalizeLog(), 'fifties', day(11, 29));
  log = seedLearnedLoops(log, ['axis', 'fifties']);
  assert.equal(log.loops.fifties, day(11, 29).toISOString(), 'a real date is kept');
  log = markLoopLearned(log, 'axis', day(11, 30)); // axis dipped and came back: no new entry
  assert.deepEqual(weeklyGains(log, day(11, 30)).loops, ['fifties']);
  assert.equal(seedLearnedLoops(log, ['axis']), log);
});
