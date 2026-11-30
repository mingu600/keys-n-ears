// Song Studio: song picker (#/studio) and song page (#/studio/:id) with player, section marks and loops.
import { createYouTube } from '../core/youtube.js';
import { isTextEntryTarget } from '../core/midi.js';
import { filterByGenre } from '../library/library.js';
import { updateSongStatus } from '../core/practice-log.js';
import { revealVoicing } from '../theory/chords.js';
import { formOf, marksFor, stamp, nextUnmarked, loopRange, buildSlots } from './studio-logic.js';
import { h, put } from './dom.js';

const RATES = [0.5, 0.75, 1];
const PIANO_GAP_MS = 1000;
const LEARNING_WEIGHT = 3;

const badge = (text, cls = '') => h('span', { class: `badge ${cls}` }, text);
const blurActive = () => document.activeElement?.blur?.();
const searchUrl = (song) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.artist ?? ''} ${song.title ?? ''}`.trim())}`;

async function readKv(store, key, fallback) {
  try { return (await store.get(key)) ?? fallback; } catch { return fallback; }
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

  root.append(h('p', {}, h('a', { href: '#/studio' }, '← All songs')), header, ytBox, fallbackBox, chips, controls, msg, steps);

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
    if (marking) {
      const next = nextUnmarked(state.starts, 0);
      put(controls,
        h('button', { type: 'button', class: 'primary', disabled: next < 0, onclick: () => { blurActive(); markNow(); } }, 'Mark ', h('kbd', {}, 'Space')),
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

  function renderSteps() {
    // Filled in by the key/bass/chord steps; re-run whenever the selection changes.
  }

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
    const t = Math.round(player.time() * 100) / 100;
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
    if (Array.isArray(flags) && flags.some((f) => f?.songId === song.id)) badges.append(badge('flagged', 'warn'));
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
    player.on('state', (s) => {
      // The loop timer may miss the very end of the video: restart the section when it ends.
      if (s === 0 && looping && state.selected != null && state.starts[state.selected] != null) {
        player.seek(state.starts[state.selected]);
        player.play();
      }
    });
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
