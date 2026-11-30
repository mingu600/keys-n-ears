// Song Studio: song picker (#/studio) and song page (#/studio/:id) with player, section marks, loops
// and the key / bass / chord rounds for the selected section.
import { createYouTube } from '../core/youtube.js';
import { isTextEntryTarget } from '../core/midi.js';
import { filterByGenre } from '../library/library.js';
import { updateSongStatus } from '../core/practice-log.js';
import { revealVoicing, parseNote } from '../theory/chords.js';
import { toRoman } from '../theory/roman.js';
import { songProgressions } from '../library/schema.js';
import {
  formOf, marksFor, stamp, nextUnmarked, loopRange, sectionKey, buildSlots,
  checkKey, checkBass, checkChord, checkRound, createChordCapture, slotScore, applyStats, makeFlag, upsertFlag, sectionEarned,
} from './studio-logic.js';
import { h, put } from './dom.js';
import { updateProgressLog, markSectionFinished } from '../core/progress-log.js';

const RATES = [0.5, 0.75, 1];
const PIANO_GAP_MS = 1000;
const LEARNING_WEIGHT = 3;
const DRILL_KEY = 'chord-drill:v2'; // Chord Drill's localStorage: { settings: { strict, ... }, stats }
const STEPS = [['key', 'Key'], ['bass', 'Bass'], ['chords', 'Chords']];
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n) => SHARPS[((n % 12) + 12) % 12];
// Plain sharp names by pitch class, low to high, duplicates removed.
const heardNames = (notes) => [...new Set([...notes].sort((a, b) => a - b).map(noteName))];

const badge = (text, cls = '') => h('span', { class: `badge ${cls}` }, text);
const blurActive = () => document.activeElement?.blur?.();
const searchUrl = (song) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.artist ?? ''} ${song.title ?? ''}`.trim())}`;

// TheoryTab's own search (a plain link, opened in the user's browser): an answer key after working a section out.
const theoryTabUrl = (song) =>
  `https://www.hooktheory.com/theorytab/search?q=${encodeURIComponent(`${song.title ?? ''} ${song.artist ?? ''}`.trim())}`;

async function readKv(store, key, fallback) {
  try { return (await store.get(key)) ?? fallback; } catch { return fallback; }
}

function drillStrict() {
  try { return JSON.parse(localStorage.getItem(DRILL_KEY))?.settings?.strict === true; } catch { return false; }
}

function progressionsOf(song) {
  try { return songProgressions(song); } catch { return []; }
}

export function mount(el, params, ctx) {
  const root = h('div', { class: 'studio' });
  el.appendChild(root);
  if (!ctx.store || !ctx.library) {
    root.append(h('p', { class: 'err' }, 'The song store could not be opened in this browser.'));
    return () => {};
  }
  return params.id ? songPage(root, params.id, ctx) : picker(root, ctx);
}

// ---------- picker ----------
function picker(root, ctx) {
  let alive = true;
  let songStatus = {};
  let marks = {};

  const list = h('ul', { class: 'song-list' });
  const message = h('p', { role: 'status', class: 'muted' });
  const visible = () => filterByGenre(ctx.library.songs, ctx.settings.genres);

  function surprise() {
    const songs = visible();
    if (!songs.length) { message.textContent = 'No songs in the selected genres.'; return; }
    const weights = songs.map((s) => (songStatus[s.id]?.status === 'learning' ? LEARNING_WEIGHT : 1));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let i = 0;
    while (i < songs.length - 1 && (r -= weights[i]) >= 0) i++;
    ctx.navigate(`#/studio/${encodeURIComponent(songs[i].id)}`);
  }

  function renderList() {
    const songs = visible();
    list.replaceChildren();
    if (!songs.length) {
      list.append(h('li', { class: 'muted' }, ctx.library.songs.length ? 'No songs in the selected genres.' : 'No songs yet. Add one in the Song Library.'));
      return;
    }
    for (const s of songs) {
      const status = songStatus[s.id]?.status ?? 'new';
      const starts = marksFor(marks, s);
      const needsMarking = s.youtube?.id && starts.length > 0 && starts.every((t) => t == null);
      list.append(h('li', { class: 'song' },
        h('div', {},
          h('h2', {}, s.title ?? '(untitled)'),
          h('div', { class: 'muted' }, s.artist ?? ''),
          h('div', {},
            badge(status, status === 'new' ? '' : 'good'),
            needsMarking ? badge('needs marking', 'warn') : null,
            s.youtube?.id ? null : badge('no video'))),
        h('a', { class: 'button', href: `#/studio/${encodeURIComponent(s.id)}` }, 'Open')));
    }
  }

  root.append(
    h('h2', { class: 'section' }, 'Song Studio'),
    h('div', { class: 'bar' }, h('button', { type: 'button', class: 'primary', onclick: () => { blurActive(); surprise(); } }, 'Surprise me')),
    message,
    list);
  renderList();

  const onGenres = () => renderList();
  window.addEventListener('hub:genres', onGenres);
  (async () => {
    songStatus = await readKv(ctx.store, 'songStatus', {});
    marks = await readKv(ctx.store, 'sectionMarks', {});
    if (alive) renderList();
  })();

  return () => {
    alive = false;
    window.removeEventListener('hub:genres', onGenres);
  };
}

// ---------- song page ----------
function songPage(root, id, ctx) {
  const song = ctx.library.songs.find((s) => s.id === id);
  if (!song) {
    put(root, h('p', {}, 'Song not found. '), h('a', { href: '#/studio' }, 'Back to Song Studio'));
    return () => {};
  }

  let alive = true;
  const cleanups = [];
  // In-view state shared with the steps area.
  const state = { song, form: formOf(song), starts: marksFor({}, song), selected: null };
  const ytId = song.youtube?.id ?? null;
  const offset = song.youtube?.offset ?? 0;
  let player = null;
  let ready = false; // the video is cued, so seek/play work
  let fallback = !ytId; // no link, not embeddable, or the player failed to load
  let fallbackNote = ytId ? '' : 'This song has no YouTube link yet.';
  let marking = null; // { history: number[], before: starts } while stamping
  let looping = false;
  let playerState = -1; // last YouTube player state (1 = playing)
  let markBtn = null; // the Mark button while marking, so focus can come back from the video
  let pianoTimers = [];

  updateSongStatus(ctx.store, song.id, new Date()).catch((e) => console.error('song status not saved', e));

  // ---------- header ----------
  const badges = h('span', {}, song.verified ? null : badge('unverified', 'warn'));
  const rateSelect = h('select', { 'aria-label': 'Speed', onchange: (e) => {
    player?.setRate(Number(e.target.value));
    e.target.blur();
  } }, RATES.map((r) => h('option', { value: r, selected: r === 1 }, `${r}×`)));
  const header = h('div', { class: 'studio-head' },
    h('h2', {}, `${song.title ?? '(untitled)'} — ${song.artist ?? ''}`),
    badges,
    h('label', { class: 'studio-rate' }, 'speed ', rateSelect));

  // ---------- player / fallback ----------
  const ytBox = h('div', { class: 'yt', hidden: true });
  const fallbackBox = h('div', { class: 'studio-fallback' });
  const msg = h('p', { role: 'status', class: 'muted' });
  const say = (text) => { msg.textContent = text; };

  // ---------- form chips + marking controls ----------
  const chips = h('div', { class: 'studio-form', role: 'group', 'aria-label': 'Form' });
  const controls = h('div', { class: 'row' });
  // Key, bass and chord steps for the selected section render into this container.
  const steps = h('div', { class: 'studio-steps', id: 'studio-steps' });

  // ---------- footer: song status + chart edit ----------
  const footMsg = h('span', { role: 'status', class: 'muted' });
  const setStatus = async (status, label) => {
    blurActive();
    try {
      await updateSongStatus(ctx.store, song.id, new Date(), status);
      if (alive) footMsg.textContent = `Marked as ${label}.`;
    } catch (e) {
      if (alive) footMsg.textContent = `Could not save the status: ${e.message}`;
    }
  };
  const footer = h('div', { class: 'row studio-foot' },
    h('span', { class: 'muted' }, 'This song:'),
    h('button', { type: 'button', onclick: () => setStatus('learning', 'learning') }, 'Learning'),
    h('button', { type: 'button', onclick: () => setStatus('can play', 'can play') }, 'Can play'),
    h('a', { href: theoryTabUrl(song), target: '_blank', rel: 'noopener' }, 'Check on TheoryTab'),
    h('a', { href: `#/song/${encodeURIComponent(song.id)}/edit` }, 'Chart looks wrong'),
    footMsg);

  root.append(h('p', {}, h('a', { href: '#/studio' }, '← All songs')), header, ytBox, fallbackBox, chips, controls, msg, steps, footer);

  const highlighted = () => (marking ? nextUnmarked(state.starts, 0) : -1);

  function renderChips() {
    const next = highlighted();
    chips.replaceChildren(h('span', { class: 'muted' }, 'Form:'));
    if (!state.form.length) { chips.append(h('span', { class: 'muted' }, 'no sections')); return; }
    state.form.forEach((f, i) => {
      const marked = state.starts[i] != null;
      const cls = ['chip', i === state.selected ? 'on' : '', i === next ? 'next' : '', marked || fallback ? '' : 'unmarked']
        .filter(Boolean).join(' ');
      chips.append(h('button', {
        type: 'button', class: cls, 'aria-pressed': String(i === state.selected),
        title: marked || fallback ? '' : 'mark first',
        onclick: () => { blurActive(); pickChip(i); },
      }, f.section ?? '?'));
    });
  }

  function renderControls() {
    controls.replaceChildren();
    if (fallback || !ready) return;
    markBtn = null;
    if (marking) {
      const next = nextUnmarked(state.starts, 0);
      markBtn = h('button', { type: 'button', class: 'primary', disabled: next < 0, onclick: () => { blurActive(); markNow(); } }, 'Mark ', h('kbd', {}, 'Space'));
      put(controls,
        markBtn,
        h('button', { type: 'button', disabled: !marking.history.length, onclick: () => { blurActive(); undoMark(); } }, 'Undo ', h('kbd', {}, '⌫')),
        h('button', { type: 'button', onclick: () => { blurActive(); finishMarking(); } }, 'Done'),
        h('button', { type: 'button', class: 'quiet', onclick: () => { blurActive(); cancelMarking(); } }, 'Cancel'),
        h('span', { class: 'muted' }, next < 0 ? 'All sections marked.' : `Press Space when "${state.form[next].section}" starts.`));
    } else {
      controls.append(h('button', { type: 'button', disabled: !state.form.length, onclick: () => { blurActive(); startMarking(); } }, 'Re-mark sections'));
    }
  }

  function renderFallback() {
    ytBox.hidden = fallback || !player;
    fallbackBox.replaceChildren();
    rateSelect.disabled = fallback;
    if (!fallback) return;
    const hasSection = state.selected != null;
    put(fallbackBox,
      fallbackNote ? h('p', { class: 'muted' }, fallbackNote) : null,
      h('div', { class: 'row' },
        h('a', { class: 'button', target: '_blank', rel: 'noopener', href: ytId ? `https://www.youtube.com/watch?v=${ytId}` : searchUrl(song) }, 'Open on YouTube'),
        h('button', { type: 'button', disabled: !hasSection, onclick: () => { blurActive(); playOnPiano(); } }, 'Play on piano'),
        hasSection ? null : h('span', { class: 'muted' }, 'Pick a section to hear its chords.')));
  }

  // ---------- steps: key, bass, chords ----------
  // A round is one array of slot states per section + step; it lives for this visit.
  // slot state: { target, answer, played, status: empty|filled|wrong|right|revealed, firstCheck, helped, revealed, overridden, preset }
  const rounds = new Map();
  let step = null; // 'key' | 'bass' | 'chords'
  let helpMe = false;
  let capture = createChordCapture();
  let viewKey = '';
  let roundMsg = '';
  const earned = new Set(); // sections already sent to the weekly progress log this visit
  let progressWrite = Promise.resolve();
  const locked = (r) => r.status === 'right' || r.status === 'revealed';
  const fresh = (target) => ({ target, answer: null, played: null, status: 'empty', firstCheck: null, helped: false, revealed: false, overridden: false, preset: false });

  function sectionInfo() {
    if (state.selected == null || marking) return null;
    const name = state.form[state.selected]?.section;
    if (name == null) return null;
    const key = sectionKey(song, name);
    const slots = buildSlots(song, name);
    const enabled = { key: key != null, bass: slots.some((s) => s.chord), chords: slots.some((s) => s.chord) };
    return { name, key, slots, enabled };
  }

  function roundFor(info, kind) {
    const k = `${info.name}|${kind}`;
    if (!rounds.has(k)) {
      rounds.set(k, kind === 'key'
        ? [fresh({ key: info.key })]
        : info.slots.map((t) => {
          const r = fresh(t);
          if (!t.chord) { r.status = 'right'; r.preset = true; } // nothing to play (N.C. etc): shown, counts as right
          return r;
        }));
    }
    return rounds.get(k);
  }

  function current() {
    const info = sectionInfo();
    if (!info || !step || !info.enabled[step]) return null;
    return { info, kind: step, round: roundFor(info, step) };
  }

  function checker(kind) {
    if (kind === 'key') return (t, a) => checkKey(t.key, a);
    if (kind === 'bass') return checkBass;
    const strict = drillStrict();
    return (t, a) => checkChord(t, a, { strict });
  }

  // Chord Drill stats: written once, when a chord slot resolves (right, revealed or overridden).
  function recordStats(kind, resolved) {
    if (kind !== 'chords') return;
    const entries = resolved
      .filter((r) => r.target.chord && !r.preset)
      .map((r) => ({ chordId: r.target.chord.id, score: slotScore(r) }))
      .filter((e) => e.score != null);
    if (!entries.length) return;
    try {
      localStorage.setItem(DRILL_KEY, applyStats(localStorage.getItem(DRILL_KEY), entries, Date.now()));
    } catch (e) { console.warn('Chord Drill stats not saved', e); }
  }

  // Check the filled slots in `list`. Right slots lock; wrong ones keep what was played and empty for the next round.
  function checkSlots(kind, list, { helped = false } = {}) {
    const pending = list.filter((r) => r.status === 'filled');
    const results = checkRound(pending.map((r) => r.target), pending.map((r) => r.answer), checker(kind));
    const resolved = [];
    pending.forEach((r, i) => {
      const res = results[i];
      if (helped) r.helped = true;
      if (r.firstCheck == null) r.firstCheck = res;
      if (res === 'right') { r.status = 'right'; resolved.push(r); }
      else { r.status = 'wrong'; r.played = r.answer; r.answer = null; }
    });
    recordStats(kind, resolved);
    return { checked: pending.length, right: resolved.length };
  }

  function fill(value) {
    const cur = current();
    if (!cur) return;
    const r = cur.round.find((x) => !locked(x) && x.answer == null);
    if (!r) return;
    r.answer = value;
    r.played = null;
    r.status = 'filled';
    roundMsg = '';
    if (helpMe) checkSlots(cur.kind, [r], { helped: true });
    renderSteps();
  }

  function checkNow() {
    const cur = current();
    if (!cur) return;
    const { checked, right } = checkSlots(cur.kind, cur.round);
    if (!checked) roundMsg = cur.round.every(locked) ? 'All done here.' : 'Play your answer first, then Check.';
    else if (right === checked) roundMsg = cur.round.every(locked) ? 'All right!' : `${right} right. Keep going.`;
    else roundMsg = `${right} right, ${checked - right} wrong. Play the wrong ones again.`;
    renderSteps();
  }

  function clearLast() {
    const cur = current();
    if (!cur) return;
    const r = [...cur.round].reverse().find((x) => !locked(x) && (x.status === 'filled' || x.status === 'wrong'));
    if (!r) return;
    r.answer = null;
    r.played = null;
    r.status = 'empty';
    capture = createChordCapture();
    renderSteps();
  }

  function reveal(kind, list) {
    for (const r of list) { r.status = 'revealed'; r.revealed = true; r.answer = null; }
    roundMsg = '';
    recordStats(kind, list);
    renderSteps();
  }
  function revealNext() {
    const cur = current();
    if (!cur) return;
    const open = cur.round.filter((r) => !locked(r));
    const r = open.find((x) => x.status === 'wrong' || x.status === 'empty') ?? open[0];
    if (r) reveal(cur.kind, [r]);
  }
  function revealAll() {
    const cur = current();
    if (cur) reveal(cur.kind, cur.round.filter((r) => !locked(r)));
  }

  function showFlagged() {
    if (!badges.querySelector('.flagged')) badges.append(badge('flagged', 'warn flagged'));
  }

  // "I hear something else": the slot counts as right for this visit and a chart flag is saved.
  async function useWhatIPlayed(kind, sectionName, index, r) {
    if (r.status !== 'wrong' || r.played == null) return;
    const heard = heardNames(kind === 'bass' ? [r.played] : r.played);
    r.status = 'right';
    r.overridden = true;
    recordStats(kind, [r]); // overridden slots score null: nothing is recorded
    roundMsg = 'Using what you played.';
    renderSteps();
    const flag = makeFlag({ song, section: sectionName, step: kind, slotIndex: index, slot: r.target, heard }, new Date());
    const here = viewKey;
    let text;
    try {
      const flags = await ctx.store.get('chartFlags'); // read-modify-write: other flags survive
      await ctx.store.set('chartFlags', upsertFlag(Array.isArray(flags) ? flags : [], flag));
      if (!alive) return;
      showFlagged();
      text = `Flag saved: the chart says ${r.target.symbol}, you heard ${heard.join(' ')}.`;
    } catch (e) {
      if (!alive) return;
      text = `Could not save the flag: ${e.message}`;
    }
    if (viewKey === here) { roundMsg = text; renderSteps(); } else say(text);
  }

  function answerText(kind, t) {
    if (kind === 'key') return `${t.key.tonic} ${t.key.mode}`;
    if (kind === 'bass' && t.chord) return t.chord.bassName ?? parseNote(t.chord.root).name;
    return t.symbol;
  }
  function playedText(kind, v) {
    return kind === 'chords' ? heardNames(v).join(' ') : noteName(v);
  }

  function slotView(kind, sectionName, r, i, isNext) {
    let body;
    if (r.preset) body = [h('span', { class: 'slot-answer' }, r.target.symbol)];
    else if (r.status === 'filled') body = [kind === 'chords' ? '✓ played' : noteName(r.answer)];
    else if (r.status === 'right') body = [h('span', { class: 'slot-mark' }, '✓ '), h('span', { class: 'slot-answer' }, answerText(kind, r.target))];
    else if (r.status === 'revealed') body = [h('span', { class: 'slot-answer' }, answerText(kind, r.target)), h('span', { class: 'slot-note' }, 'revealed')];
    else if (r.status === 'wrong') {
      body = [h('span', { class: 'slot-mark' }, '✗ '), r.played != null ? playedText(kind, r.played) : ''];
      if (kind !== 'key' && r.played != null) {
        body.push(h('button', {
          type: 'button', class: 'quiet slot-use', title: 'I hear something else: count this as right and flag the chart',
          onclick: () => { blurActive(); useWhatIPlayed(kind, sectionName, i, r); },
        }, 'Use what I played'));
      }
    } else body = [h('span', { class: 'muted' }, '…')];
    const cls = ['slot', r.preset ? 'preset' : r.status, isNext ? 'next' : '', r.overridden ? 'overridden' : ''].filter(Boolean).join(' ');
    return h('div', { class: cls, 'aria-label': `slot ${i + 1}: ${r.status}` },
      h('span', { class: 'slot-num' }, String(i + 1)), h('span', { class: 'slot-body' }, body));
  }

  function solvedPanel(info, round) {
    const { name, key } = info;
    const roman = (c) => { try { return toRoman(c, key); } catch { return null; } };
    const chordsRow = h('div', { class: 'row' }, round.map((r) => h('span', { class: 'solved-chord' },
      h('b', {}, r.target.symbol),
      key && r.target.chord ? h('span', { class: 'muted' }, roman(r.target.chord)) : null)));
    const family = progressionsOf(song).find((p) => p.section === name)?.family ?? null;
    let loopLine = null;
    if (family) {
      const others = ctx.library.songs.filter((s) => s.id !== song.id && progressionsOf(s).some((p) => p.family?.id === family.id));
      loopLine = h('div', {},
        h('p', {}, 'Loop: ', h('b', {}, family.label), ` — same loop in ${others.length} other song${others.length === 1 ? '' : 's'} in your library.`),
        others.length ? h('ul', { class: 'solved-songs' }, others.map((s) => h('li', {},
          h('a', { href: `#/studio/${encodeURIComponent(s.id)}` }, `${s.title ?? '(untitled)'} — ${s.artist ?? ''}`)))) : null);
    }
    return h('div', { class: 'panel studio-solved' },
      h('h3', {}, `${name} solved`),
      chordsRow,
      key ? null : h('p', { class: 'muted' }, 'No key set, so no Roman numerals.'),
      loopLine);
  }

  function renderSteps() {
    steps.replaceChildren();
    const info = sectionInfo();
    if (!info) { viewKey = ''; capture = createChordCapture(); return; }
    if (!step || !info.enabled[step]) step = STEPS.map(([k]) => k).find((k) => info.enabled[k]) ?? null;
    const newKey = `${info.name}|${step}`;
    if (newKey !== viewKey) { capture = createChordCapture(); roundMsg = ''; viewKey = newKey; }

    const tabs = h('div', { class: 'studio-tabs', role: 'tablist', 'aria-label': 'Steps' },
      h('span', { class: 'muted' }, `${info.name}:`),
      STEPS.map(([k, label]) => h('button', {
        type: 'button', role: 'tab', class: `chip${k === step ? ' on' : ''}`, 'aria-selected': String(k === step),
        disabled: !info.enabled[k], title: info.enabled[k] ? '' : (k === 'key' ? 'no key set' : 'no chords in this section'),
        onclick: () => { blurActive(); step = k; renderSteps(); },
      }, label)));
    steps.append(tabs);
    if (!step) { steps.append(h('p', { class: 'muted' }, 'Nothing to work out in this section.')); return; }

    const round = roundFor(info, step);
    const nextIdx = round.findIndex((r) => !locked(r) && r.answer == null);
    const prompt = {
      key: "Play the tonic of this section's key (any octave).",
      bass: 'Play the bass note of each chord change, one note per slot (any octave).',
      chords: "Play each chord change; it's captured when you let go.",
    }[step];
    const done = round.every(locked);
    const helpBox = h('input', { type: 'checkbox', checked: helpMe, onchange: (e) => { helpMe = e.target.checked; e.target.blur(); } });
    put(steps,
      h('p', { class: 'muted' }, prompt),
      h('div', { class: 'studio-slots' }, round.map((r, i) => slotView(step, info.name, r, i, i === nextIdx))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', disabled: done, onclick: () => { blurActive(); checkNow(); } }, 'Check ', h('kbd', {}, 'Enter')),
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); clearLast(); } }, 'Clear last ', h('kbd', {}, '⌫')),
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); revealNext(); } }, 'Reveal next'),
        h('button', { type: 'button', disabled: done, onclick: () => { blurActive(); revealAll(); } }, 'Reveal section'),
        h('label', { class: 'studio-help' }, helpBox, ' Help me')),
      roundMsg ? h('p', { role: 'status', class: 'muted' }, roundMsg) : null);
    if (step === 'key' && round[0].status === 'right') steps.append(h('p', {}, `The key is ${answerText('key', round[0].target)}.`));
    if (step === 'chords' && done) steps.append(solvedPanel(info, round));
    if (step === 'chords' && done && ctx.store && !earned.has(info.name) && sectionEarned(round)) {
      earned.add(info.name);
      const name = info.name, at = new Date();
      progressWrite = progressWrite.then(() => updateProgressLog(ctx.store, (l) => markSectionFinished(l, song.id, name, at)))
        .catch((e) => console.error('finished section not saved', e));
    }
  }

  const offNote = ctx.midi.on('note', ({ type, note }) => {
    if (!alive || marking || state.selected == null || !step) return;
    if (step === 'chords') {
      if (type === 'on') capture.on(note);
      else if (type === 'off') { const notes = capture.off(note); if (notes) fill(notes); }
    } else if (type === 'on') fill(note);
  });
  cleanups.push(offNote);

  // Enter = Check, Backspace = clear last. Marking owns the keys while it runs (it uses Backspace for Undo).
  const onStepKey = (e) => {
    if (marking || state.selected == null || !step || isTextEntryTarget(e.target)) return;
    if (e.key !== 'Enter' && e.key !== 'Backspace') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = String(e.target?.tagName ?? '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'SUMMARY') return;
    if (e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A')) return; // a focused control keeps Enter
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter') checkNow();
    else clearLast();
  };
  document.addEventListener('keydown', onStepKey);
  cleanups.push(() => document.removeEventListener('keydown', onStepKey));

  function renderAll() { renderChips(); renderControls(); renderFallback(); }

  // ---------- selection + loops ----------
  function pickChip(i) {
    if (fallback) {
      state.selected = i;
      say('');
      renderAll(); renderSteps();
      return;
    }
    if (marking) { say('Finish marking first.'); return; }
    if (!ready) { say('The video is still loading.'); return; }
    if (state.starts[i] == null) { say(`"${state.form[i].section}": mark first (use Re-mark sections).`); return; }
    if (state.selected === i) { // second click stops the loop
      state.selected = null;
      stopLoop();
      say('');
      renderAll(); renderSteps();
      return;
    }
    state.selected = i;
    startLoop(i);
    renderAll(); renderSteps();
  }

  function startLoop(i) {
    if (!ready) return;
    const d = Number(player.duration()) || Infinity; // 0 until the video metadata loads
    const r = loopRange(state.starts, i, d);
    if (!r) return;
    player.setLoop(r.a, r.b);
    looping = true;
    player.seek(r.a);
    player.play();
    say(`Looping ${state.form[i].section}.`);
  }
  function stopLoop() {
    looping = false;
    player?.clearLoop();
  }

  // ---------- marking ----------
  function startMarking() {
    if (!ready || fallback || !state.form.length) return;
    stopLoop();
    state.selected = null;
    marking = { history: [], before: state.starts };
    state.starts = state.starts.map(() => null);
    player.seek(offset);
    player.play();
    say('');
    renderAll(); renderSteps();
  }

  function markNow() {
    if (!marking) return;
    const i = nextUnmarked(state.starts, 0);
    if (i < 0) return;
    // Autoplay may be blocked: stamping a paused video would give every section the same time.
    if (playerState !== 1) { say('Press play first.'); return; }
    const t = Math.round(player.time() * 100) / 100;
    const prev = state.starts.slice(0, i).filter((x) => x != null).pop();
    if (prev != null && t <= prev) { say("That's before the last mark."); return; }
    say('');
    state.starts = stamp(state.starts, i, t);
    marking.history.push(i);
    if (nextUnmarked(state.starts, 0) < 0) { finishMarking(); return; }
    renderAll();
  }

  function undoMark() {
    if (!marking?.history.length) return;
    state.starts = stamp(state.starts, marking.history.pop(), null);
    renderAll();
  }

  async function finishMarking() {
    if (!marking) return;
    if (!marking.history.length) { cancelMarking(); return; } // nothing stamped: keep the earlier marks
    marking = null;
    renderAll();
    try {
      const map = await readKv(ctx.store, 'sectionMarks', {});
      await ctx.store.set('sectionMarks', { ...map, [song.id]: { youtubeId: ytId, starts: state.starts } });
      if (alive) say('Section marks saved.');
    } catch (e) {
      if (alive) say(`Could not save the marks: ${e.message}`);
    }
  }

  function cancelMarking() {
    if (!marking) return;
    state.starts = marking.before;
    marking = null;
    player?.pause();
    say('Marking cancelled; the earlier marks are kept.');
    renderAll();
  }

  const onKey = (e) => {
    if (!marking || isTextEntryTarget(e.target)) return;
    if (e.code !== 'Space' && e.key !== 'Backspace') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = String(e.target?.tagName ?? '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'SUMMARY') return; // let form controls keep their keys
    e.preventDefault();
    if (tag === 'BUTTON' || tag === 'A') e.target.blur(); // so the focused control is not activated too
    if (e.repeat) return;
    if (e.code === 'Space') markNow();
    else undoMark();
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  // ---------- fallback playback ----------
  function stopPiano() {
    for (const t of pianoTimers) clearTimeout(t);
    pianoTimers = [];
  }
  function playOnPiano() {
    stopPiano();
    if (state.selected == null) return;
    const chords = buildSlots(song, state.form[state.selected].section).map((s) => s.chord).filter(Boolean);
    if (!chords.length) { say('This section has no chords to play.'); return; }
    chords.forEach((c, k) => {
      pianoTimers.push(setTimeout(() => ctx.sound.playNotes(revealVoicing(c), { duration: 0.9 }), k * PIANO_GAP_MS));
    });
  }
  cleanups.push(stopPiano);

  function toFallback(note) {
    if (!alive) return;
    fallback = true;
    fallbackNote = note;
    if (marking) state.starts = marking.before; // keep the earlier marks, as Cancel does
    marking = null;
    stopLoop();
    try { player?.pause(); } catch { /* player gone */ }
    renderAll(); renderSteps();
  }

  // ---------- async setup ----------
  renderAll();
  (async () => {
    const [marks, flags] = await Promise.all([readKv(ctx.store, 'sectionMarks', {}), readKv(ctx.store, 'chartFlags', [])]);
    if (!alive) return;
    if (Array.isArray(flags) && flags.some((f) => f?.songId === song.id)) showFlagged();
    if (!marking) state.starts = marksFor(marks, song);
    renderAll();
    if (!ytId) return;
    try {
      const p = await createYouTube(ytBox);
      if (!alive) { p.destroy(); return; }
      player = p;
    } catch (e) {
      if (alive) toFallback(`The YouTube player could not load (${e.message}).`);
      return;
    }
    player.on('error', (code) => {
      console.warn('YouTube player error', code);
      toFallback(code === 'not-embeddable'
        ? "This video can't be embedded here."
        : "This video can't be played here (it may be private or removed).");
    });
    const offEnded = player.on('state', (s) => {
      if (!alive || !player) return;
      playerState = s;
      // Clicking the video moves focus into the iframe, where Space never reaches this page.
      if (marking && markBtn?.isConnected) markBtn.focus();
      // The loop timer may miss the very end of the video: restart the section when it ends.
      if (s === 0 && looping && state.selected != null && state.starts[state.selected] != null) {
        player.seek(state.starts[state.selected]);
        player.play();
      }
    });
    cleanups.push(offEnded);
    // Seeking or playing before the video is cued fails with error 2, so wait for "cued" (5).
    const cued = new Promise((resolve) => {
      const off = player.on('state', (s) => { if (s === 5 || s === 1) { off(); resolve(); } });
      cleanups.push(off);
    });
    player.load(ytId, offset);
    if (fallback) return;
    renderAll();
    await cued;
    if (!alive || fallback) return;
    ready = true;
    renderAll();
    if (state.form.length && state.starts.every((t) => t == null)) startMarking();
  })();

  return () => {
    alive = false;
    marking = null;
    for (const fn of cleanups) fn();
    try { player?.destroy(); } catch { /* already gone */ }
    player = null;
  };
}
