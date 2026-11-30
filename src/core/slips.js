// Chord slips: what was missing or extra when a Chord Drill attempt was wrong. Pure, except appendSlip (store I/O).
// Slip: { chordId, quality, missing: string[], extra: string[], wrongBass: boolean, at: ISO string }
import { ROLE_PC, QUALITIES } from '../theory/chords.js';

const KV_KEY = 'chordSlips';

export function makeSlip(chord, diff, at) {
  return {
    chordId: chord.id,
    quality: chord.quality,
    missing: [...diff.missing],
    extra: [...diff.extra],
    wrongBass: !!diff.wrongBass,
    at: at.toISOString(),
  };
}

const semitoneApart = (a, b) => {
  const d = Math.abs(ROLE_PC[a] - ROLE_PC[b]);
  return d === 1 || d === 11;
};

// Display items for one slip: swaps first ("5 instead of ♭5"), then missing, extra, wrong bass.
export function slipItems(slip) {
  const extras = [...(slip.extra ?? [])];
  const swaps = [];
  const missing = [];
  for (const m of slip.missing ?? []) {
    const i = extras.findIndex((e) => semitoneApart(e, m));
    if (i >= 0) swaps.push(`${extras.splice(i, 1)[0]} instead of ${m}`);
    else missing.push(`missing ${m}`);
  }
  return [...swaps, ...missing, ...extras.map((e) => `extra ${e}`), ...(slip.wrongBass ? ['wrong bass'] : [])];
}

// Most common slip item per chord quality. Ties go to the item seen most recently.
export function commonSlips(slips, { min = 3, max = 5 } = {}) {
  if (!Array.isArray(slips)) return [];
  const byQuality = new Map();
  for (const s of slips) {
    if (!s || typeof s.quality !== 'string' || !QUALITIES[s.quality]) continue;
    const q = byQuality.get(s.quality) ?? { total: 0, items: new Map() };
    q.total++;
    for (const item of new Set(slipItems(s))) {
      const prev = q.items.get(item) ?? { count: 0, last: '' };
      q.items.set(item, { count: prev.count + 1, last: s.at > prev.last ? s.at : prev.last });
    }
    byQuality.set(s.quality, q);
  }
  const rows = [];
  for (const [quality, q] of byQuality) {
    if (q.total < min || !q.items.size) continue;
    const [item, best] = [...q.items].sort((a, b) => b[1].count - a[1].count || (a[1].last < b[1].last ? 1 : -1))[0];
    rows.push({ quality, label: QUALITIES[quality].symbol || 'maj', item, count: best.count, total: q.total });
  }
  return rows.sort((a, b) => b.total - a.total).slice(0, max);
}

// Read-modify-write against a store ({get, set}); keeps the latest `cap` slips.
export async function appendSlip(store, slip, cap = 500) {
  const current = await store.get(KV_KEY);
  const next = [...(Array.isArray(current) ? current : []), slip].slice(-cap);
  await store.set(KV_KEY, next);
  return next;
}

// ---------- Fix my slips: per-quality clean runs retire a slip ----------
export const RUNS_KEY = 'chordSlipRuns'; // { [quality]: { clean: number } }
export const FIX_AFTER = 3;

const cleanOf = (runs, quality) => {
  const n = runs && typeof runs === 'object' ? runs[quality]?.clean : 0;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

// Qualities whose usual slip is still active: ≥ `min` slips logged and fewer than `fixAfter` clean hits since.
export function activeSlips(slips, runs, { min = 3, fixAfter = FIX_AFTER } = {}) {
  return commonSlips(slips, { min, max: Infinity })
    .filter((r) => cleanOf(runs, r.quality) < fixAfter)
    .map(({ quality, label, item }) => ({ quality, label, item }));
}

// A slip item as a reminder shown before the prompt.
export function watchText(item) {
  if (item === 'wrong bass') return 'watch the bass';
  let m;
  if ((m = /^missing (.+)$/.exec(item))) return `watch the ${m[1]}`;
  if ((m = /^extra (.+)$/.exec(item))) return `no ${m[1]}`;
  if ((m = /^(.+) instead of (.+)$/.exec(item))) return `${m[2]}, not ${m[1]}`;
  return item;
}

// Clean hit adds one to the quality's run; a slip resets it.
export function bumpRun(runs, quality, clean) {
  const base = runs && typeof runs === 'object' && !Array.isArray(runs) ? runs : {};
  return { ...base, [quality]: { clean: clean ? cleanOf(base, quality) + 1 : 0 } };
}

export async function updateRun(store, quality, clean) {
  const next = bumpRun(await store.get(RUNS_KEY), quality, clean);
  await store.set(RUNS_KEY, next);
  return next;
}
