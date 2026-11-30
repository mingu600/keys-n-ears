// Pure logic for Song Studio: form, marks, slots and answer checking.
import { sectionChords, validKey } from '../library/schema.js';
import { parseNote, matches } from '../theory/chords.js';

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
