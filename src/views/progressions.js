// Name That Progression (#/progressions, #/progressions/:tab with tab loops | songs | chords).
// Hear a progression in a given key, then play it back: one bass note per chord, or each chord.
//
// ---------- Round controller (shared by every tab in this file) ----------
// const rc = createRoundController(ctx)  — one per tab mount; owns MIDI, Enter/Backspace and playback.
//   rc.el                     the slots + Check / Clear last / Reveal / Play again / Help me area; append it once.
//   rc.startRound(prompt)     starts a new round (stops the previous prompt, resets the chord capture), where
//     prompt = {
//       slots,                [{ symbol, chord, bassPc }] (slotsFromChords / songPool entry slots)
//       mode,                 'bass' (note-ons fill slots, checkBass) | 'chords' (createChordCapture, checkChord)
//       key,                  { tonic, mode } (for the caller's display; carried into the result)
//       play(),               starts the prompt and returns { stop }; called now and on Play again
//       onEnd(result),        called exactly once when every slot is right or the round is revealed, with
//                             result = { slots, mode, key, wrongOnFirstCheck, revealed, helped, score } (score = roundScore)
//       onNext(),             optional: Enter after the round ended calls it (the tab's Next)
//     }
//   rc.state                  { slots, mode, key, answers, firstCheck, locked, status, helped, revealed, ended } or null
//   rc.check() / rc.reveal() / rc.endRound() / rc.clearLast() / rc.replay() / rc.stop() / rc.destroy()
// The caller renders the key line, mode line and the round-end panel; it records stats in onEnd.
import { isTextEntryTarget } from '../core/midi.js';
import { createYouTube } from '../core/youtube.js';
import { record, pickNext } from '../core/scheduler.js';
import { filterByGenre } from '../library/library.js';
import { parseNote, makeChord } from '../theory/chords.js';
import { toRoman } from '../theory/roman.js';
import { checkBass, checkChord, checkRound, createChordCapture, formOf, marksFor, loopRange } from './studio-logic.js';
import {
  CORE_LOOPS, pickTonic, buildLoop, slotsFromChords, matchCoreLoop, sequenceEvents,
  loopKey, openLoops, loopMode, loopStatus, songPool, songKey, isSolid, roundScore,
  openQualities, QUALITY_LEVELS, QUALITY_LABELS, nameItScore, promptVoicing,
  roundMode, scoredRound, loopLibrary, clearTarget, pickSingleChord, MINOR_LIKE, newlyLearned,
} from './progressions-logic.js';
import { updateProgressLog, markLoopLearned, seedLearnedLoops } from '../core/progress-log.js';
import { h, put } from './dom.js';

const NTP_KEY = 'ntp:v1'; // { settings: { allLoops, allLevels, drone, nameIt }, stats }
const DRILL_KEY = 'chord-drill:v2'; // Chord Drill's localStorage: { settings: { strict, ... }, stats }
const DEFAULT_SETTINGS = { allLoops: false, allLevels: false, drone: false, nameIt: false };
const DRONE_MS = 2000; // the drone sounds alone for 2 s; sequenceEvents starts the loop at 2 s
const TABS = [['loops', 'Loops'], ['songs', 'Songs'], ['chords', 'Single chords']];
const MODE_LINE = { bass: 'Bass mode: play one bass note per chord', chords: 'Chords mode: play each chord' };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n) => SHARPS[((n % 12) + 12) % 12];
const heardNames = (notes) => [...new Set([...notes].sort((a, b) => a - b).map(noteName))];
const blurActive = () => document.activeElement?.blur?.();

// ---------- storage ----------
export function readNtp() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(NTP_KEY)); } catch { /* unreadable: defaults */ }
  const base = raw && typeof raw === 'object' ? raw : {};
  const settings = { ...DEFAULT_SETTINGS, ...(base.settings && typeof base.settings === 'object' ? base.settings : {}) };
  const stats = base.stats && typeof base.stats === 'object' ? base.stats : {};
  return { ...base, settings, stats };
}

// Read-modify-write: fn gets the freshly read data and returns the new data.
function writeNtp(fn) {
  const next = fn(readNtp());
  try { localStorage.setItem(NTP_KEY, JSON.stringify(next)); } catch (e) { console.warn('Name That Progression data not saved', e); }
  return next;
}
const saveSetting = (name, value) => writeNtp((d) => ({ ...d, settings: { ...d.settings, [name]: value } })).settings;
const recordStat = (key, score) => writeNtp((d) => ({ ...d, stats: record(d.stats, key, score, null) })).stats;

function drillStrict() {
  try { return JSON.parse(localStorage.getItem(DRILL_KEY))?.settings?.strict === true; } catch { return false; }
}

const romanOf = (chord, key) => { try { return toRoman(chord, key); } catch { return null; } };

function toggle(label, checked, onChange) {
  return h('label', { class: 'studio-help' },
    h('input', { type: 'checkbox', checked, onchange: (e) => { e.target.blur(); onChange(e.target.checked); } }),
    ` ${label}`);
}

// ---------- round controller ----------
export function createRoundController(ctx) {
  const el = h('div', { class: 'ntp-round' });
  let prompt = null;
  let state = null;
  let playing = null; // { stop } of the current prompt playback
  let capture = createChordCapture();
  let helpMe = false;
  let msg = '';
  let alive = true;

  const isLocked = (i) => state.status[i] === 'right' || state.status[i] === 'revealed';

  function setStatus(i, status) {
    state.status[i] = status;
    state.locked[i] = status === 'right' || status === 'revealed';
  }

  function stop() {
    try { playing?.stop(); } catch (e) { console.warn(e); }
    playing = null;
  }

  function replay() {
    if (!prompt) return;
    stop();
    playing = prompt.play() ?? null;
  }

  function startRound(p) {
    stop();
    prompt = p;
    const n = p.slots.length;
    state = {
      slots: p.slots, mode: p.mode, key: p.key,
      answers: Array(n).fill(null), played: Array(n).fill(null), firstCheck: Array(n).fill(null),
      locked: Array(n).fill(false), status: Array(n).fill('empty'),
      helped: false, revealed: false, ended: false,
    };
    capture = createChordCapture();
    msg = '';
    render();
    replay();
  }

  function checker() {
    if (state.mode === 'bass') return checkBass;
    const strict = drillStrict();
    return (slot, notes) => checkChord(slot, notes, { strict });
  }

  // Checks the filled slots in `idx`: right ones lock, wrong ones clear for a retry.
  function checkSlots(idx, { helped = false } = {}) {
    const pending = idx.filter((i) => state.status[i] === 'filled');
    const results = checkRound(pending.map((i) => state.slots[i]), pending.map((i) => state.answers[i]), checker());
    let right = 0;
    pending.forEach((i, k) => {
      const res = results[k];
      if (helped) state.helped = true;
      if (state.firstCheck[i] == null) state.firstCheck[i] = res;
      if (res === 'right') { setStatus(i, 'right'); right++; }
      else { setStatus(i, 'wrong'); state.played[i] = state.answers[i]; state.answers[i] = null; }
    });
    return { checked: pending.length, right };
  }

  function afterCheck() {
    if (state.locked.every(Boolean)) endRound();
    else render();
  }

  function fill(value) {
    if (!state || state.ended) return;
    const i = state.slots.findIndex((_, k) => !isLocked(k) && state.answers[k] == null);
    if (i < 0) return;
    state.answers[i] = value;
    state.played[i] = null;
    setStatus(i, 'filled');
    msg = '';
    if (helpMe) { checkSlots([i], { helped: true }); afterCheck(); return; }
    render();
  }

  function check() {
    if (!state || state.ended) return;
    const { checked, right } = checkSlots(state.slots.map((_, i) => i));
    if (!checked) msg = 'Play your answer first, then Check.';
    else if (right === checked) msg = state.locked.every(Boolean) ? 'All right!' : `${right} right. Keep going.`;
    else msg = `${right} right, ${checked - right} wrong. Play the wrong ones again.`;
    afterCheck();
  }

  function clearLast() {
    if (!state || state.ended) return;
    const i = clearTarget(state.status);
    if (i < 0 || isLocked(i)) return;
    state.answers[i] = null;
    state.played[i] = null;
    setStatus(i, 'empty');
    capture = createChordCapture();
    render();
  }

  function reveal() {
    if (!state || state.ended) return;
    state.slots.forEach((_, i) => { if (!isLocked(i)) { setStatus(i, 'revealed'); state.answers[i] = null; } });
    state.revealed = true;
    msg = '';
    endRound();
  }

  // Ends the round once: the tab's onEnd records stats and shows the round-end panel.
  function endRound() {
    if (!state || state.ended) return;
    state.ended = true;
    const wrongOnFirstCheck = state.firstCheck.filter((r) => r === 'wrong').length;
    const result = {
      slots: state.slots, mode: state.mode, key: state.key,
      wrongOnFirstCheck, revealed: state.revealed, helped: state.helped,
      score: roundScore({ slots: state.slots, wrongOnFirstCheck, revealed: state.revealed, helped: state.helped }),
    };
    render();
    prompt.onEnd?.(result);
  }

  function answerText(i) {
    const slot = state.slots[i];
    if (state.mode === 'bass' && slot.chord) return slot.chord.bassName ?? parseNote(slot.chord.root).name;
    return slot.symbol;
  }

  function slotView(i, isNext) {
    const status = state.status[i];
    let body;
    if (status === 'filled') body = [state.mode === 'chords' ? '✓ played' : noteName(state.answers[i])];
    else if (status === 'right') body = [h('span', { class: 'slot-mark' }, '✓ '), h('span', { class: 'slot-answer' }, answerText(i))];
    else if (status === 'revealed') body = [h('span', { class: 'slot-answer' }, answerText(i)), h('span', { class: 'slot-note' }, 'revealed')];
    else if (status === 'wrong') {
      const p = state.played[i];
      body = [h('span', { class: 'slot-mark' }, '✗ '), p == null ? '' : (state.mode === 'chords' ? heardNames(p).join(' ') : noteName(p))];
    } else body = [h('span', { class: 'muted' }, '…')];
    return h('div', { class: ['slot', status, isNext ? 'next' : ''].filter(Boolean).join(' '), 'aria-label': `slot ${i + 1}: ${status}` },
      h('span', { class: 'slot-num' }, String(i + 1)), h('span', { class: 'slot-body' }, body));
  }

  function render() {
    el.replaceChildren();
    if (!state) return;
    const done = state.ended;
    const nextIdx = done ? -1 : state.slots.findIndex((_, k) => !isLocked(k) && state.answers[k] == null);
    put(el,
      h('div', { class: 'studio-slots' }, state.slots.map((_, i) => slotView(i, i === nextIdx))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', disabled: done, onclick: () => { blurActive(); check(); } }, 'Check ', h('kbd', {}, 'Enter')),
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); clearLast(); } }, 'Clear last ', h('kbd', {}, '⌫')),
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); reveal(); } }, 'Reveal'),
        h('button', { type: 'button', onclick: () => { blurActive(); replay(); } }, '▶ Play again'),
        toggle('Help me', helpMe, (v) => { helpMe = v; })),
      msg ? h('p', { role: 'status', class: 'muted' }, msg) : null);
  }

  const offNote = ctx.midi.on('note', ({ type, note }) => {
    if (!alive || !state || state.ended) return;
    if (state.mode === 'chords') {
      if (type === 'on') capture.on(note);
      else if (type === 'off') { const notes = capture.off(note); if (notes) fill(notes); }
    } else if (type === 'on') fill(note);
  });

  // Enter = Check (or Next once the round ended), Backspace = clear last.
  const onKey = (e) => {
    if (!state || isTextEntryTarget(e.target)) return;
    if (e.key !== 'Enter' && e.key !== 'Backspace') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = String(e.target?.tagName ?? '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'SUMMARY') return;
    if (e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A')) return; // a focused control keeps Enter
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter') {
      if (state.ended) prompt.onNext?.();
      else check();
    } else clearLast();
  };
  document.addEventListener('keydown', onKey);

  function destroy() {
    alive = false;
    stop();
    offNote();
    document.removeEventListener('keydown', onKey);
    prompt = null;
    state = null;
  }

  return {
    el, startRound, check, reveal, endRound, clearLast, replay, stop, destroy,
    get state() { return state; },
  };
}

// ---------- screen ----------
export function mount(el, params, ctx) {
  const tab = TABS.some(([k]) => k === params.tab) ? params.tab : 'loops';
  const root = h('div', { class: 'ntp' });
  const body = h('div', { class: 'ntp-body' });
  put(root,
    h('div', { class: 'ntp-head' },
      h('h2', {}, 'Name That Progression'),
      h('nav', { class: 'ntp-tabs', 'aria-label': 'Tabs' }, TABS.map(([k, label]) => h('a', {
        class: `button chip${k === tab ? ' on' : ''}`, href: `#/progressions/${k}`,
        'aria-current': k === tab ? 'page' : null,
      }, label)))),
    body);
  el.appendChild(root);
  // Tabs are routes: switching remounts this view, so the cleanup below stops playback.
  if (tab === 'loops') return loopsTab(body, ctx);
  if (tab === 'songs') return songsTab(body, ctx);
  return chordsTab(body, ctx);
}

// ---------- Loops tab ----------
function loopsTab(root, ctx) {
  let alive = true;
  let settings = readNtp().settings;
  let prevLoop = null;
  let prevTonic = null;
  let cur = null; // { loop, tonic, key, mode, chords }
  let progressWrite = Promise.resolve(); // chained writes to the weekly progress log
  if (ctx.store) { // loops solid before tracking started are not "learned this week" (seedLearnedLoops)
    const stats = readNtp().stats;
    const solid = CORE_LOOPS.filter((l) => isSolid(stats, loopKey(l.id, 'chords'))).map((l) => l.id);
    if (solid.length) progressWrite = updateProgressLog(ctx.store, (l) => seedLearnedLoops(l, solid))
      .catch((e) => console.error('learned loops not seeded', e));
  }
  let droneTimer = null;
  let library = new Map(); // loop id -> [{ song, exact }] in the genre-filtered library (loopLibrary)

  function buildLibrary() {
    let pool = [];
    try { pool = songPool(filterByGenre(ctx.library?.songs ?? [], ctx.settings?.genres ?? [])); } catch (e) { console.warn('song pool failed', e); }
    library = loopLibrary(pool);
  }
  buildLibrary();

  const rc = createRoundController(ctx);
  const keyLine = h('span', { class: 'ntp-key' });
  const modeLine = h('p', { class: 'muted ntp-mode' });
  const settingsRow = h('div', { class: 'row' });
  const endEl = h('div');
  const strip = h('div', { class: 'ntp-strip', 'aria-label': 'Loops' });
  put(root, h('div', { class: 'row' }, keyLine, settingsRow), modeLine, rc.el, endEl, strip);

  const clearDroneTimer = () => { clearTimeout(droneTimer); droneTimer = null; };
  const stopDrone = () => { clearDroneTimer(); ctx.sound.drone.stop(); };

  function playFor(chords, pc) {
    return () => {
      clearDroneTimer();
      ctx.sound.drone.start(pc);
      const seq = ctx.sound.playSequence(sequenceEvents(chords));
      if (!settings.drone || rc.state?.ended) droneTimer = setTimeout(() => { droneTimer = null; ctx.sound.drone.stop(); }, DRONE_MS);
      return { stop() { seq.stop(); stopDrone(); } };
    };
  }

  function renderSettings() {
    settingsRow.replaceChildren(
      toggle('Drone', settings.drone, (v) => {
        settings = saveSetting('drone', v);
        if (!cur || rc.state?.ended) return;
        if (v) { clearDroneTimer(); ctx.sound.drone.start(parseNote(cur.tonic).pc); } else stopDrone();
      }),
      toggle('All loops', settings.allLoops, (v) => { settings = saveSetting('allLoops', v); renderStrip(); }));
  }

  function renderStrip() {
    const stats = readNtp().stats;
    strip.replaceChildren(h('span', { class: 'muted' }, 'Loops:'),
      ...loopStatus(stats, { all: settings.allLoops }).map(({ id, label, status }) => h('span', {
        // the current loop is marked only after the round ends: its label is the answer
        class: `chip ntp-chip ${status}${rc.state?.ended && cur?.loop.id === id ? ' on' : ''}`, title: `${id}: ${status}`,
      }, label, h('span', { class: 'ntp-chip-status' }, status))));
  }

  function nextRound() {
    if (!alive) return;
    const stats = readNtp().stats;
    const loop = pickNext(openLoops(stats, { all: settings.allLoops }), stats, prevLoop, {
      keyOf: (l) => loopKey(l.id, loopMode(stats, l.id)),
      tooSimilar: (a, b) => a?.id === b?.id,
    });
    const tonic = pickTonic(loop.mode, prevTonic);
    prevLoop = loop;
    prevTonic = tonic;
    const chords = buildLoop(loop, tonic);
    const key = { tonic, mode: loop.mode };
    const mode = roundMode(stats, loop.id, Math.random, { all: settings.allLoops });
    cur = { loop, tonic, key, mode, chords, scored: scoredRound(stats, loop.id, mode) };
    keyLine.textContent = `Key: ${tonic} ${loop.mode}`;
    modeLine.textContent = MODE_LINE[mode];
    endEl.replaceChildren();
    rc.startRound({
      slots: slotsFromChords(chords), mode, key,
      play: playFor(chords, parseNote(tonic).pc),
      onEnd: (result) => endOfRound(result),
      onNext: nextRound,
    });
    renderStrip(); // after startRound, so rc.state is the new (not ended) round
  }

  function endOfRound(result) {
    if (!alive || !cur) return;
    if (settings.drone) stopDrone(); // else the 2 s timer (or Play again's stop) already handles it
    if (cur.scored) {
      const before = readNtp().stats;
      const after = recordStat(loopKey(cur.loop.id, cur.mode), result.score);
      if (ctx.store && newlyLearned(before, after, cur.loop.id)) {
        const id = cur.loop.id, at = new Date();
        progressWrite = progressWrite.then(() => updateProgressLog(ctx.store, (l) => markLoopLearned(l, id, at)))
          .catch((e) => console.error('learned loop not saved', e));
      }
    }
    const songs = library.get(cur.loop.id) ?? [];
    put(endEl, h('div', { class: 'panel studio-solved' },
      h('h3', {}, result.revealed ? 'Revealed' : 'Got it!'),
      h('div', { class: 'row' }, result.slots.map((s) => h('span', { class: 'solved-chord' },
        h('b', {}, s.symbol), h('span', { class: 'muted' }, romanOf(s.chord, cur.key) ?? '')))),
      h('p', {}, 'Loop: ', h('b', {}, cur.loop.label)),
      songs.length ? h('div', {},
        h('p', { class: 'ntp-lib' }, 'In your library:'),
        h('ul', { class: 'solved-songs' }, songs.map(({ song: s, exact }) => h('li', {},
          h('a', { href: `#/studio/${encodeURIComponent(s.id)}` }, `${s.title ?? '(untitled)'} — ${s.artist ?? ''}`),
          exact ? null : h('span', { class: 'muted' }, ' (same chord cycle)'))))) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => { blurActive(); nextRound(); } }, 'Next ', h('kbd', {}, 'Enter')))));
    renderStrip();
  }

  const onGenres = () => buildLibrary();
  window.addEventListener('hub:genres', onGenres);

  renderSettings();
  nextRound();

  return () => {
    alive = false;
    rc.destroy();
    stopDrone();
    window.removeEventListener('hub:genres', onGenres);
  };
}

// ---------- Songs tab ----------
const watchUrl = (song) => (song.youtube?.id
  ? `https://www.youtube.com/watch?v=${song.youtube.id}`
  : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.artist ?? ''} ${song.title ?? ''}`.trim())}`);

async function readKv(store, key, fallback) {
  try { return (await store.get(key)) ?? fallback; } catch { return fallback; }
}

// The first occurrence of `section` in the song's form that has a marked start, or null.
function clipFor(marksMap, song, section) {
  if (!song.youtube?.id) return null;
  const starts = marksFor(marksMap, song);
  const index = formOf(song).findIndex((f, i) => f.section === section && starts[i] != null);
  return index < 0 ? null : { ytId: song.youtube.id, starts, index };
}

function songsTab(root, ctx) {
  let alive = true;
  let settings = readNtp().settings;
  let pool = [];
  let marks = {};
  let prev = null;
  let cur = null; // { entry, mode, key, chords }
  let rc = null;
  let clip = null; // the "Hear the record" player of this round, created on first click
  let droneTimer = null;

  const keyLine = h('span', { class: 'ntp-key' });
  const modeLine = h('p', { class: 'muted ntp-mode' });
  const settingsRow = h('div', { class: 'row' });
  const recordEl = h('div', { class: 'ntp-record' });
  const endEl = h('div');
  const game = h('div', {}, h('div', { class: 'row' }, keyLine, settingsRow), modeLine);
  const roundBox = h('div');
  const emptyEl = h('div', { hidden: true });
  put(game, roundBox, recordEl, endEl);
  put(root, emptyEl, game);

  const clearDroneTimer = () => { clearTimeout(droneTimer); droneTimer = null; };
  const stopDrone = () => { clearDroneTimer(); ctx.sound.drone.stop(); };

  const modeOf = (stats, entry) => (isSolid(stats, songKey(entry.song.id, entry.section, 'bass')) ? 'chords' : 'bass');

  function buildPool() {
    try { pool = songPool(filterByGenre(ctx.library?.songs ?? [], ctx.settings?.genres ?? [])); } catch (e) { console.warn('song pool failed', e); pool = []; }
  }

  // ---------- record clip ----------
  function destroyClip() {
    if (!clip) return;
    clip.dead = true;
    clearInterval(clip.timer);
    try { clip.player?.destroy(); } catch { /* already gone */ }
    clip.box.remove();
    clip = null;
  }

  function stopClip() {
    if (!clip) return;
    clearInterval(clip.timer);
    try { clip.player?.pause(); } catch { /* player gone */ }
  }

  function clipFailed(c, text) {
    if (clip !== c) return;
    destroyClip();
    recordEl.replaceChildren(h('p', { class: 'muted' }, text, ' ', h('a', { href: watchUrl(cur.entry.song), target: '_blank', rel: 'noopener' }, 'Listen on YouTube')));
  }

  function makeClip(info) {
    const c = { info, dead: false, timer: 0, player: null, box: h('div', { class: 'yt ntp-yt' }) };
    recordEl.append(c.box);
    c.ready = (async () => {
      let p;
      try { p = await createYouTube(c.box); } catch (e) { clipFailed(c, `The YouTube player could not load (${e.message}).`); return null; }
      if (c.dead) { p.destroy(); return null; }
      c.player = p;
      p.on('error', (code) => {
        console.warn('YouTube player error', code);
        clipFailed(c, code === 'not-embeddable' ? "This video can't be embedded here." : "This video can't be played here.");
      });
      // Seeking or playing before the video is cued fails with error 2, so wait for "cued" (5).
      const cued = new Promise((resolve) => {
        const off = p.on('state', (s) => { if (s === 5 || s === 1) { off(); resolve(); } });
      });
      p.load(info.ytId, info.starts[info.index]);
      await cued;
      return c.dead ? null : p;
    })();
    return c;
  }

  // Plays the marked clip once: seek to a, play, pause at b.
  async function hearRecord(info) {
    rc?.stop();
    stopDrone();
    if (!clip) clip = makeClip(info);
    const c = clip;
    const p = await c.ready;
    if (!p || c.dead || clip !== c) return;
    clearInterval(c.timer);
    const r = loopRange(info.starts, info.index, Number(p.duration()) || Infinity);
    if (!r) return;
    p.seek(r.a);
    p.play();
    c.timer = setInterval(() => {
      if (c.dead) { clearInterval(c.timer); return; }
      let t = 0;
      try { t = p.time(); } catch { return; }
      if (t >= r.b) { clearInterval(c.timer); try { p.pause(); } catch { /* gone */ } }
    }, 100);
  }

  function renderRecord() {
    if (!cur) return;
    const info = clipFor(marks, cur.entry.song, cur.entry.section);
    if (!info) { destroyClip(); recordEl.replaceChildren(); return; }
    const box = clip?.box;
    recordEl.replaceChildren(
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { blurActive(); hearRecord(info); } }, '▶ Hear the record')));
    if (box) recordEl.append(box);
  }

  // ---------- rounds ----------
  function renderSettings() {
    settingsRow.replaceChildren(toggle('Drone', settings.drone, (v) => {
      settings = saveSetting('drone', v);
      if (!cur || rc?.state?.ended) return;
      if (v) { clearDroneTimer(); ctx.sound.drone.start(parseNote(cur.key.tonic).pc); } else stopDrone();
    }));
  }

  function playFor(chords, pc) {
    return () => {
      stopClip();
      clearDroneTimer();
      ctx.sound.drone.start(pc);
      const seq = ctx.sound.playSequence(sequenceEvents(chords));
      if (!settings.drone || rc?.state?.ended) droneTimer = setTimeout(() => { droneTimer = null; ctx.sound.drone.stop(); }, DRONE_MS);
      return { stop() { seq.stop(); stopDrone(); } };
    };
  }

  function showEmpty() {
    rc?.destroy();
    rc = null;
    roundBox.replaceChildren();
    destroyClip();
    stopDrone();
    cur = null;
    game.hidden = true;
    emptyEl.hidden = false;
    emptyEl.replaceChildren(
      h('p', {}, 'No songs with a playable section for these genres.'),
      h('p', { class: 'muted' }, 'Pick more genres in the Genres filter at the top of the page.'));
  }

  function nextRound() {
    if (!alive) return;
    if (!pool.length) { showEmpty(); return; }
    emptyEl.hidden = true;
    game.hidden = false;
    if (!rc) { rc = createRoundController(ctx); roundBox.replaceChildren(rc.el); }
    destroyClip();
    const stats = readNtp().stats;
    const entry = pickNext(pool, stats, prev, {
      keyOf: (e) => songKey(e.song.id, e.section, modeOf(stats, e)),
      tooSimilar: (a, b) => a?.song.id === b?.song.id,
    });
    prev = entry;
    const mode = modeOf(stats, entry);
    const chords = entry.slots.map((s) => s.chord);
    cur = { entry, mode, key: entry.key, chords };
    keyLine.textContent = `Key: ${entry.key.tonic} ${entry.key.mode}`;
    modeLine.textContent = MODE_LINE[mode];
    endEl.replaceChildren();
    renderRecord();
    rc.startRound({
      slots: entry.slots, mode, key: entry.key,
      play: playFor(chords, parseNote(entry.key.tonic).pc),
      onEnd: (result) => endOfRound(result),
      onNext: nextRound,
    });
  }

  function endOfRound(result) {
    if (!alive || !cur) return;
    if (settings.drone) stopDrone();
    const { entry } = cur;
    recordStat(songKey(entry.song.id, entry.section, cur.mode), result.score);
    let loopId = null;
    try { loopId = matchCoreLoop(entry.slots.map((s) => s.chord), entry.key); } catch { /* unmatched */ }
    const loop = loopId ? CORE_LOOPS.find((l) => l.id === loopId) : null;
    const song = entry.song;
    put(endEl, h('div', { class: 'panel studio-solved' },
      h('h3', {}, result.revealed ? 'Revealed' : 'Got it!'),
      h('p', { class: 'ntp-song' }, h('b', {}, song.title ?? '(untitled)'), song.artist ? ` — ${song.artist}` : '', ' · ', entry.section),
      h('div', { class: 'row' }, result.slots.map((s) => h('span', { class: 'solved-chord' },
        h('b', {}, s.symbol), h('span', { class: 'muted' }, romanOf(s.chord, entry.key) ?? '')))),
      loop ? h('p', {}, 'Same loop as Level 1: ', h('b', {}, loop.label)) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', onclick: () => { blurActive(); nextRound(); } }, 'Next ', h('kbd', {}, 'Enter')),
        h('a', { class: 'button', href: watchUrl(song), target: '_blank', rel: 'noopener' }, 'Listen'),
        h('a', { class: 'button', href: `#/studio/${encodeURIComponent(song.id)}` }, 'Open in Studio'))));
  }

  const onGenres = () => {
    buildPool();
    if (!pool.length) showEmpty();
    else if (!cur) nextRound();
  };
  window.addEventListener('hub:genres', onGenres);

  renderSettings();
  buildPool();
  nextRound();
  (async () => {
    marks = await readKv(ctx.store, 'sectionMarks', {});
    if (alive) renderRecord();
  })();

  return () => {
    alive = false;
    rc?.destroy();
    rc = null;
    destroyClip();
    stopDrone();
    window.removeEventListener('hub:genres', onGenres);
  };
}

// ---------- Single chords tab ----------
const chordKey = (q) => `earchord:${q}`;
const MAX_WRONG_PICKS = 3;

function chordsTab(root, ctx) {
  let alive = true;
  let settings = readNtp().settings;
  let prevChord = null;
  let cur = null; // { quality, root, chord, nameIt, wrong: Set, ended, revealed }
  let rc = null; // round controller (Play it mode only)
  let playing = null; // { stop } of the Name it prompt

  const rootLine = h('span', { class: 'ntp-key' });
  const settingsRow = h('div', { class: 'row' });
  const levelLine = h('p', { class: 'muted ntp-mode' });
  const roundBox = h('div');
  const endEl = h('div');
  put(root, h('div', { class: 'row' }, rootLine, settingsRow), levelLine, roundBox, endEl);

  const playChord = (chord) => {
    const notes = promptVoicing(chord);
    return ctx.sound.playSequence([
      { time: 0, notes, duration: 1.5 },
      { time: 1.6, notes, duration: 1.5 },
    ]);
  };

  function stopNameIt() {
    try { playing?.stop(); } catch (e) { console.warn(e); }
    playing = null;
  }
  function replayNameIt() {
    if (!cur) return;
    stopNameIt();
    playing = playChord(cur.chord);
  }

  function renderLevel() {
    const open = openQualities(readNtp().stats, { all: settings.allLevels });
    const n = QUALITY_LEVELS.filter((lvl) => open.includes(lvl[0])).length;
    levelLine.textContent = `Level ${n} of ${QUALITY_LEVELS.length}`;
  }

  function renderSettings() {
    settingsRow.replaceChildren(
      toggle('Name it', settings.nameIt, (v) => { settings = saveSetting('nameIt', v); nextRound(); }),
      toggle('All levels', settings.allLevels, (v) => { settings = saveSetting('allLevels', v); renderLevel(); }));
  }

  function nextRound() {
    if (!alive) return;
    stopNameIt();
    const stats = readNtp().stats;
    const open = openQualities(stats, { all: settings.allLevels });
    const { quality, root: rootName } = pickSingleChord(open, stats, prevChord);
    prevChord = { quality, root: rootName };
    const chord = makeChord(rootName, quality);
    cur = { quality, root: rootName, chord, open, nameIt: settings.nameIt, wrong: new Set(), ended: false, revealed: false };
    endEl.replaceChildren();
    renderLevel();
    if (cur.nameIt) {
      rc?.destroy();
      rc = null;
      rootLine.textContent = 'Name the chord quality';
      renderNameIt();
      replayNameIt();
      return;
    }
    rootLine.textContent = `Root: ${rootName}`;
    if (!rc) { rc = createRoundController(ctx); roundBox.replaceChildren(rc.el); }
    rc.startRound({
      slots: slotsFromChords([chord]), mode: 'chords', key: { tonic: rootName, mode: MINOR_LIKE.has(quality) ? 'minor' : 'major' },
      play: () => playChord(chord),
      onEnd: (result) => endOfRound(result.score, result.revealed),
      onNext: nextRound,
    });
  }

  // ---------- Name it ----------
  function pick(q) {
    if (!cur || cur.ended || cur.wrong.has(q)) return;
    if (q === cur.quality) { finishNameIt(false); return; }
    cur.wrong.add(q);
    if (cur.wrong.size >= MAX_WRONG_PICKS) finishNameIt(true);
    else renderNameIt();
  }

  function finishNameIt(revealed) {
    if (!cur || cur.ended) return;
    cur.ended = true;
    cur.revealed = revealed;
    renderNameIt();
    endOfRound(nameItScore(cur.wrong.size, revealed), revealed);
  }

  function renderNameIt() {
    const done = cur.ended;
    roundBox.replaceChildren(h('div', { class: 'ntp-round' },
      h('div', { class: 'row ntp-qualities' }, cur.open.map((q) => {
        const cls = ['ntp-quality'];
        if (cur.wrong.has(q)) cls.push('wrong');
        if (done && q === cur.quality) cls.push('right');
        return h('button', {
          type: 'button', class: cls.join(' '), disabled: done || cur.wrong.has(q),
          'aria-label': `${QUALITY_LABELS[q] ?? q}${cur.wrong.has(q) ? ' (wrong)' : ''}`,
          onclick: () => { blurActive(); pick(q); },
        }, QUALITY_LABELS[q] ?? q);
      })),
      h('div', { class: 'row' },
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); finishNameIt(true); } }, 'Reveal'),
        h('button', { type: 'button', onclick: () => { blurActive(); replayNameIt(); } }, '▶ Play again')),
      cur.wrong.size && !done ? h('p', { role: 'status', class: 'muted' }, `Not ${[...cur.wrong].map((q) => QUALITY_LABELS[q] ?? q).join(', ')}. Try again.`) : null));
  }

  // Enter = Next once a Name it round ended (Play it rounds use the controller's Enter).
  const onKey = (e) => {
    if (!cur?.nameIt || !cur.ended || isTextEntryTarget(e.target)) return;
    if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = String(e.target?.tagName ?? '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'SUMMARY' || tag === 'BUTTON' || tag === 'A') return;
    e.preventDefault();
    if (e.repeat) return;
    nextRound();
  };
  document.addEventListener('keydown', onKey);

  // ---------- round end ----------
  function endOfRound(score, revealed) {
    if (!alive || !cur) return;
    recordStat(chordKey(cur.quality), score);
    const { chord, quality } = cur;
    put(endEl, h('div', { class: 'panel studio-solved' },
      h('h3', {}, revealed ? 'Revealed' : 'Got it!'),
      h('div', { class: 'row' }, h('span', { class: 'solved-chord' },
        h('b', {}, chord.symbol), h('span', { class: 'muted' }, QUALITY_LABELS[quality] ?? quality))),
      h('p', { class: 'muted' }, 'Notes: ', chord.tones.map((t) => t.name).join(' ')),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => { blurActive(); nextRound(); } }, 'Next ', h('kbd', {}, 'Enter')))));
    renderLevel();
  }

  renderSettings();
  nextRound();

  return () => {
    alive = false;
    rc?.destroy();
    rc = null;
    stopNameIt();
    document.removeEventListener('keydown', onKey);
  };
}
