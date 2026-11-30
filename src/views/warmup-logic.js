// Pure helpers for the daily warm-up: a 3-minute Chord Drill on your weakest chords,
// then a loop of one learning song's progression. Tested in tests/views/warmup-logic.test.js.
import { weakest } from '../core/scheduler.js';
import { parseChordSymbol } from '../theory/parse.js';
import { buildPool, inversionTarget, INVERSION_NAMES } from '../theory/chords.js';
import { progressionPrompt } from './drill-logic.js';

export const WARMUP_MS = 180000;
export const SONG_AT_MS = 120000;
export const WEAK_COUNT = 8;

const PREFIX = 'chord:';

// Chord ids are plain symbols ("C", "F/G") or Inversions-mode targets ("C/E (1st inv)").
const INV_RE = /^(.+) \((.+)\)$/;
function resolveChord(id) {
  const m = INV_RE.exec(id);
  if (!m) return parseChordSymbol(id);
  const inv = INVERSION_NAMES.indexOf(m[2]);
  const base = parseChordSymbol(m[1]);
  if (inv < 0 || !base) return null;
  try {
    return inversionTarget(base.root, base.quality, inv);
  } catch {
    return null; // e.g. a 3rd inversion of a triad
  }
}

// The `count` slowest chords you've played, topped up with chords you haven't tried yet.
export function weakPool(stats, fallbackPool, { count = WEAK_COUNT, rand = Math.random } = {}) {
  const chosen = new Map();
  for (const { key } of weakest(stats, { prefix: PREFIX, count: Infinity })) {
    if (chosen.size >= count) break;
    const chord = resolveChord(key.slice(PREFIX.length));
    if (chord && !chosen.has(chord.id)) chosen.set(chord.id, chord);
  }
  const unseen = fallbackPool.filter((c) => !stats[PREFIX + c.id] && !chosen.has(c.id));
  for (let i = unseen.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [unseen[i], unseen[j]] = [unseen[j], unseen[i]];
  }
  for (const c of unseen) {
    if (chosen.size >= count) break;
    chosen.set(c.id, c);
  }
  return [...chosen.values()];
}

// The learning song practiced longest ago (never practiced counts as oldest) with a usable progression.
export function pickWarmupSong(songs, statusMap) {
  if (!statusMap || typeof statusMap !== 'object') return null;
  const candidates = [];
  for (const song of songs ?? []) {
    const entry = statusMap[song?.id];
    if (entry?.status !== 'learning') continue;
    const chords = progressionPrompt(song);
    if (chords.length < 2) continue;
    candidates.push({ song, chords, at: typeof entry.lastPracticed === 'string' ? entry.lastPracticed : '' });
  }
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.at < a.at ? b : a));
  return { song: best.song, chords: best.chords };
}

export function warmupPhase(elapsedMs, { hasSong }) {
  if (elapsedMs >= WARMUP_MS) return 'done';
  return hasSong && elapsedMs >= SONG_AT_MS ? 'song' : 'weak';
}

export function emaSnapshot(stats, chords) {
  const out = {};
  for (const c of chords) {
    const s = stats[PREFIX + c.id];
    if (s) out[c.id] = s.ema;
  }
  return out;
}

export function gotFaster(startEmas, stats) {
  return Object.entries(startEmas)
    .map(([id, before]) => ({ id, drop: before - (stats[PREFIX + id]?.ema ?? before) }))
    .filter((x) => x.drop > 0)
    .sort((a, b) => b.drop - a.drop)
    .map((x) => x.id);
}

export function clock(remainingMs) {
  const s = Math.max(0, Math.ceil(remainingMs / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// One clock step: only time spent in the app counts, and a single step is capped so a laptop
// waking from sleep (or a long stall) doesn't jump the warm-up to the end.
const MAX_STEP_MS = 1000;
export function advanceElapsed(elapsedMs, dtMs, active) {
  return active ? elapsedMs + Math.min(Math.max(dtMs, 0), MAX_STEP_MS) : elapsedMs;
}

// Chords to top up the weak pool from: the saved families, or triads if those give nothing
// (empty or unknown families in old/corrupt storage).
export function warmupFallback(settings) {
  const pool = buildPool({ families: Array.isArray(settings.families) ? settings.families : [], slash: !!settings.slash });
  return pool.length ? pool : buildPool({ families: ['triads'], slash: false });
}

// The muted line under the clock. A failed status load says nothing rather than blaming the user.
export function warmupNote({ ending, songLoaded, songFailed, hasSong }) {
  if (ending) return 'Time! Finish this chord to wrap up (Enter skips).';
  if (songLoaded && !songFailed && !hasSong) return 'Mark a song Learning to add a progression.';
  return '';
}
