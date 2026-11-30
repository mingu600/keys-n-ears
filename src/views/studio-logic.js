// Pure logic for Song Studio: form, marks, slots and answer checking.
import { sectionChords, validKey } from '../library/schema.js';
import { parseNote, matches } from '../theory/chords.js';
import { record, withHint, SKIP_SCORE } from '../core/scheduler.js';

export function formOf(song) {
  if (Array.isArray(song.form) && song.form.length) {
    return song.form.map(f => ({ section: f.section }));
  }
  return (song.sections ?? []).filter(Boolean).map(s => ({ section: s.name }));
}

export function marksFor(marksMap, song) {
  const n = formOf(song).length;
  const entry = marksMap?.[song.id];
  const ok = entry && entry.youtubeId === song.youtube?.id && Array.isArray(entry.starts);
  return Array.from({ length: n }, (_, i) => (ok ? entry.starts[i] ?? null : null));
}

export function stamp(starts, index, t) {
  const out = [...starts];
  out[index] = t;
  return out;
}

export function nextUnmarked(starts, from) {
  for (let i = from; i < starts.length; i++) if (starts[i] == null) return i;
  return -1;
}

export function loopRange(starts, index, duration) {
  const a = starts[index];
  if (a == null) return null;
  for (let i = index + 1; i < starts.length; i++) {
    if (starts[i] != null && starts[i] > a) return { a, b: starts[i] };
  }
  return { a, b: duration };
}

export function sectionKey(song, sectionName) {
  const sec = (song.sections ?? []).find(s => s?.name === sectionName);
  if (sec && validKey(sec.key)) return sec.key;
  return validKey(song.key) ? song.key : null;
}

export function buildSlots(song, sectionName) {
  const slots = [];
  for (const e of sectionChords(song, sectionName)) {
    if (slots.length && slots[slots.length - 1].symbol === e.symbol) continue;
    slots.push({
      symbol: e.symbol,
      chord: e.chord,
      bassPc: e.chord ? (e.chord.bassPc ?? parseNote(e.chord.root).pc) : null,
    });
  }
  return slots;
}

export const checkKey = (key, note) => note % 12 === parseNote(key.tonic).pc;
export const checkBass = (slot, note) => note % 12 === slot.bassPc;
export function checkChord(slot, notes, { strict } = {}) {
  if (!slot.chord) return false;
  return matches(slot.chord, notes, { lenient: true, strict });
}

export function checkRound(slots, answers, checkOne) {
  return slots.map((slot, i) => {
    const a = answers[i];
    if (a == null) return 'empty';
    return checkOne(slot, a) ? 'right' : 'wrong';
  });
}

export function createChordCapture() {
  const down = new Set();
  let peak = [];
  return {
    on(note) {
      down.add(note);
      if (down.size >= peak.length) peak = [...down];
    },
    off(note) {
      if (!down.has(note)) return null;
      down.delete(note);
      if (down.size > 0) return null;
      const out = peak.slice().sort((a, b) => a - b);
      peak = [];
      return out;
    },
  };
}

export function slotScore({ firstCheck, revealed, overridden, helped }) {
  if (overridden) return null;
  if (revealed) return SKIP_SCORE;
  if (firstCheck !== 'right') return withHint(0.5);
  if (helped) return withHint(0.2);
  return 0.2;
}

export function applyStats(raw, entries, now) {
  let data = {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
  } catch { /* missing or bad: start fresh */ }
  let stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
  for (const { chordId, score } of entries) {
    const key = 'chord:' + chordId;
    // Studio has no timing: keep Drill's last real time for the chord.
    stats = record(stats, key, score, stats[key]?.lastMs ?? null, now);
  }
  return JSON.stringify({ ...data, stats });
}

// step is 'bass' or 'chords'; flags stored before step existed are treated as chord flags.
export function makeFlag({ song, section, step, slotIndex, slot, heard }, at) {
  return {
    id: `${song.id}|${section}|${step}|${slotIndex}`,
    songId: song.id,
    title: song.title,
    artist: song.artist,
    youtubeId: song.youtube?.id ?? null,
    section,
    step,
    slotIndex,
    chartSymbol: slot.symbol,
    heard,
    at: at.toISOString(),
  };
}

export const upsertFlag = (flags, flag) =>
  flags.some(f => f.id === flag.id) ? flags.map(f => (f.id === flag.id ? flag : f)) : [...flags, flag];
export const removeFlag = (flags, id) => flags.filter(f => f.id !== id);

export function flagsText(flags) {
  const lines = flags.map(f =>
    `${f.title} — ${f.artist} | ${f.section} ${f.step === 'bass' ? 'bass' : 'chord'} ${f.slotIndex + 1}: chart ${f.chartSymbol}, heard ${f.heard.join(' ')} | youtube ${f.youtubeId ?? 'none'} | ${f.at.slice(0, 10)}`);
  return ['Chart flags from Song Studio (please check these charts):', ...lines].join('\n');
}

const ISSUE_BODY_MAX = 6000; // keeps the prefilled URL well under browser/GitHub limits

// A prefilled "new issue" link in the content repo, so flags reach Claude from any computer.
export function issueUrl({ owner, repo }, flags) {
  const newest = flags.reduce((d, f) => (f.at > d ? f.at : d), '').slice(0, 10);
  const n = flags.length;
  const title = `Chart flags: ${n} chord${n === 1 ? '' : 's'} (${newest})`;
  let body = flagsText(flags);
  if (body.length > ISSUE_BODY_MAX) {
    const lines = body.split('\n');
    let kept = lines.length;
    const tail = (k) => `\n…and ${lines.length - k} more — use Export in the app for the full list.`;
    while (kept > 1 && lines.slice(0, kept).join('\n').length + tail(kept).length > ISSUE_BODY_MAX) kept--;
    body = lines.slice(0, kept).join('\n') + tail(kept);
  }
  const q = new URLSearchParams({ title, body, labels: 'chart-flag' });
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/new?${q}`;
}

// "<owner>.github.io" → "<owner>"; anything else → null.
export function repoOwnerFromHost(host) {
  const m = /^([a-z0-9-]+)\.github\.io$/i.exec(String(host));
  return m ? m[1] : null;
}

// A stored flag flagsText can render (imports may bring malformed ones).
export const validFlag = (f) =>
  !!f && typeof f === 'object' && typeof f.id === 'string' && typeof f.songId === 'string' &&
  Array.isArray(f.heard) && typeof f.at === 'string';

// A chords step counts as finished for "what got better" when every slot is locked (right or revealed) and the
// player played more than half of the playable slots (presets such as N.C. don't count either way).
export function sectionEarned(round) {
  const playable = round.filter((r) => r.target?.chord && !r.preset);
  if (!playable.length) return false;
  if (!round.every((r) => r.status === 'right' || r.status === 'revealed')) return false;
  const played = playable.filter((r) => r.status === 'right' && !r.revealed).length;
  return played * 2 > playable.length;
}
