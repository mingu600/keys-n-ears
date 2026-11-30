// What got better: per-day Chord Drill times plus first-time dates for learned loops and finished Studio sections.
// Pure except updateProgressLog. Stored in kv `progressLog`:
// { drill: { 'YYYY-MM-DD': { chordId: { sumMs, count } } }, loops: { loopId: iso }, sections: { 'songId|section': iso } }
import { dayKey } from './practice-log.js';

export const KV_KEY = 'progressLog';
export const KEEP_DAYS = 56; // drill days kept; first-time maps are never pruned
const FASTER_RATIO = 0.85; // at least 15% faster
const MIN_ANSWERS = 3; // timed answers needed in each window
const MAX_FASTER = 5;

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const daysBefore = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - n);

export function normalizeLog(raw) {
  const r = isMap(raw) ? raw : {};
  return {
    drill: isMap(r.drill) ? r.drill : {},
    loops: isMap(r.loops) ? r.loops : {},
    sections: isMap(r.sections) ? r.sections : {},
  };
}

export function addDrillTime(log, chordId, ms, at) {
  const key = dayKey(at);
  const dayMap = log.drill[key] ?? {};
  const prev = dayMap[chordId] ?? { sumMs: 0, count: 0 };
  return { ...log, drill: { ...log.drill, [key]: { ...dayMap, [chordId]: { sumMs: prev.sumMs + ms, count: prev.count + 1 } } } };
}

function markFirst(log, field, key, at) {
  if (log[field][key]) return log;
  return { ...log, [field]: { ...log[field], [key]: at.toISOString() } };
}
export const markLoopLearned = (log, id, at) => markFirst(log, 'loops', id, at);
// Loops already solid when tracking starts get the epoch as their date: never inside a window, and a later
// dip below solid and recovery can't count them as newly learned.
export function seedLearnedLoops(log, ids) {
  const missing = ids.filter((id) => !log.loops[id]);
  if (!missing.length) return log;
  const epoch = new Date(0).toISOString();
  return { ...log, loops: { ...log.loops, ...Object.fromEntries(missing.map((id) => [id, epoch])) } };
}
export const markSectionFinished = (log, songId, section, at) => markFirst(log, 'sections', `${songId}|${section}`, at);

export function pruneLog(log, now) {
  const cutoff = dayKey(daysBefore(now, KEEP_DAYS));
  return { ...log, drill: Object.fromEntries(Object.entries(log.drill).filter(([k]) => k >= cutoff)) };
}

// Day keys of the 7-day window ending `daysBack` days before `now` (calendar steps, so DST cannot shift it).
function windowKeys(now, daysBack) {
  return new Set(Array.from({ length: 7 }, (_, i) => dayKey(daysBefore(now, daysBack + i))));
}

function averages(drill, keys) {
  const sums = new Map();
  for (const k of keys) {
    for (const [id, v] of Object.entries(drill[k] ?? {})) {
      if (!isMap(v) || !(v.count > 0)) continue;
      const s = sums.get(id) ?? { sumMs: 0, count: 0 };
      sums.set(id, { sumMs: s.sumMs + v.sumMs, count: s.count + v.count });
    }
  }
  return sums;
}

const inWindow = (map, keys) => Object.entries(map)
  .filter(([, iso]) => typeof iso === 'string' && keys.has(dayKey(new Date(iso))))
  .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  .map(([k]) => k);

// Last 7 days (today included) against the 7 days before.
export function weeklyGains(log, now) {
  const thisWeek = windowKeys(now, 0);
  const lastWeek = windowKeys(now, 7);
  const before = averages(log.drill, lastWeek);
  const after = averages(log.drill, thisWeek);
  const faster = [];
  for (const [chordId, a] of after) {
    const b = before.get(chordId);
    if (!b || a.count < MIN_ANSWERS || b.count < MIN_ANSWERS) continue;
    const beforeMs = b.sumMs / b.count;
    const afterMs = a.sumMs / a.count;
    if (afterMs <= beforeMs * FASTER_RATIO) faster.push({ chordId, beforeMs, afterMs });
  }
  faster.sort((x, y) => x.afterMs / x.beforeMs - y.afterMs / y.beforeMs || (x.chordId < y.chordId ? -1 : 1));
  return {
    faster: faster.slice(0, MAX_FASTER),
    loops: inWindow(log.loops, thisWeek),
    sections: inWindow(log.sections, thisWeek).map((k) => {
      const bar = k.indexOf('|');
      return { songId: k.slice(0, bar), section: k.slice(bar + 1) };
    }),
  };
}

// Read-modify-write against a store ({get, set}); re-reads right before writing.
export async function updateProgressLog(store, fn) {
  const next = pruneLog(fn(normalizeLog(await store.get(KV_KEY))), new Date());
  await store.set(KV_KEY, next);
  return next;
}
