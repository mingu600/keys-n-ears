import { buildPool, buildInversionPool, matches, chordDiff, revealVoicing, FAMILIES } from '../theory/chords.js';
import { record, pickNext, weakest, answerScore, SKIP_SCORE, TARGETS, UNTIMED_AFTER_MS } from '../core/scheduler.js';
import { isTextEntryTarget } from '../core/midi.js';
import { createKeyboard } from '../ui/keyboard.js';
import { filterByGenre } from '../library/library.js';
import { updateSongStatus } from '../core/practice-log.js';
import { poolFromSongs, inversionPoolFromSongs, progressionPrompt, voiceLeadOk, createSlipCapture, logsDrillTime } from './drill-logic.js';
import { makeSlip, appendSlip, activeSlips, watchText, bumpRun, updateRun, RUNS_KEY, FIX_AFTER } from '../core/slips.js';
import { updateProgressLog, addDrillTime } from '../core/progress-log.js';
import { weakPool, pickWarmupSong, warmupPhase, emaSnapshot, gotFaster, clock, advanceElapsed, warmupFallback, warmupNote, WARMUP_MS } from './warmup-logic.js';
import { h, put } from './dom.js';

const STORE_KEY = 'chord-drill:v2';
const ADVANCE_DELAY_MS = 350;
const DRILL_HTML = `
    <section class="stage">
      <div id="warmup" class="warmup" hidden>
        <span id="warm-part" class="warm-part"></span><span id="warm-clock" class="warm-clock"></span>
        <p id="warm-note" class="muted"></p>
      </div>
      <div class="chordrow"><div id="chord" class="chord">…</div><span id="next" class="next muted"></span></div>
      <p id="watch" class="watch"></p>
      <div class="meta">
        <span id="feedback" class="feedback"></span>
      </div>
      <div id="tones" class="tones"></div>
      <div class="actions">
        <button id="hint" type="button">Hint <kbd>Space</kbd></button>
        <button id="skip" type="button">Skip <kbd>Enter</kbd></button>
        <button id="clear" type="button">Release all <kbd>Esc</kbd></button>
      </div>
    </section>

    <div id="keyboard" class="keyboard" aria-label="Piano keyboard"></div>
    <p class="help">No piano? Lower row <kbd>Z</kbd>–<kbd>M</kbd> = C3–B3 (black keys on <kbd>S D G H J</kbd>), upper row <kbd>Q</kbd>–<kbd>P</kbd> = C4–E5 (black keys on number row). Or click keys to toggle them.</p>

    <section class="panels">
      <div class="panel">
        <h2>Chords</h2>
        <div id="families" class="checks"></div>
        <label><input type="checkbox" id="slash"> Slash chords (D/F♯, Cmaj7/B)</label>
        <label><input type="checkbox" id="lenient"> Allow dropping the 5th in 4-note chords</label>
        <label><input type="checkbox" id="strict"> Strict voicing (every chord tone)</label>
        <label>Chords from <select id="source"><option value="all">All chords</option><option value="songs">From my songs</option></select></label>
        <label>Mode <select id="mode"><option value="single">Single chords</option><option value="lead">Voice leading</option><option value="inversions">Inversions</option><option value="fix">Fix my slips</option></select></label>
        <p id="pool-size" class="muted"></p>
      </div>
      <div class="panel">
        <h2>Progress</h2>
        <p id="session"></p>
        <h3>Slowest chords (all time)</h3>
        <ol id="slowest" class="slowest"></ol>
        <button id="reset" type="button" class="quiet">Reset timings</button>
      </div>
    </section>
`;

export function mount(el, params, ctx) {
  const { midi, sound } = ctx;
  el.innerHTML = DRILL_HTML;
  const $ = (id) => el.querySelector('#' + id);
  let advanceTimer = null;
  const capture = createSlipCapture(); // notes held together, emitted when every key is released
  let slipWrite = Promise.resolve(); // chained so quick slips don't overwrite each other
  let progressWrite = Promise.resolve(); // same for the weekly progress log
  let disposed = false;

  const saved = load();
  const state = {
    settings: { families: ['triads'], slash: false, lenient: true, strict: false, source: 'all', mode: 'single', ...saved.settings },
    stats: saved.stats ?? {},
    pool: [],
    current: null,
    shownAt: 0,
    usedHint: false,
    untimed: false, // this chord's time won't count (first chord, or player looked away)
    untimedNext: true, // the chord after opening the drill or changing settings is a warm-up
    solved: false,
    held: new Set(),
    session: { count: 0, timedCount: 0, totalMs: 0 },
    poolNote: '',
    lead: null, // { song, chords, idx, prevNotes } while walking a progression
    slipLog: [], // chordSlips, kept in memory for Fix my slips
    runs: {}, // chordSlipRuns: clean hits in a row per quality
    slipsLoaded: false,
    slipped: false, // a slip was logged on the current prompt
    fixing: false, // the Fix my slips pool is in use
    watch: new Map(), // quality -> reminder text while fixing
    warm: null, // daily warm-up (#/drill/warmup) state, see below
  };

  // Daily warm-up: settings are overridden in memory only; save() keeps writing the saved ones.
  const warmup = params?.mode === 'warmup';
  const savedSettings = state.settings;
  let warmTick = null;
  if (warmup) {
    state.settings = { ...savedSettings, mode: 'single', source: 'all' };
    const pool = weakPool(state.stats, warmupFallback(state.settings));
    state.warm = {
      elapsed: 0, // ms counted only while the app is visible and focused
      lastTick: 0,
      pool,
      start: emaSnapshot(state.stats, pool), // for "faster today"
      song: null, // { song, chords } from pickWarmupSong, once songStatus loads
      songLoaded: false,
      songFailed: false, // status load failed: don't tell the user to mark a song
      marked: false,
      phase: 'weak',
      ending: false, // time is up: finish the current chord, then show the end card
      done: false,
    };
  }

  // ---------- persistence (per-browser only) ----------
  function load() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
    } catch {
      return {};
    }
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ settings: warmup ? savedSettings : state.settings, stats: state.stats }));
    } catch {
      /* storage unavailable: drill still works, stats just won't persist */
    }
  }

  // ---------- drill flow ----------
  function rebuildPool() {
    if (state.settings.families.length === 0) state.settings.families = ['triads'];
    state.poolNote = '';
    state.fixing = false;
    state.watch = new Map();
    if (warmup) {
      state.pool = state.warm.pool;
      $('pool-size').textContent = `${state.pool.length} chords in rotation.`;
      return;
    }
    if (state.settings.mode === 'fix') {
      const active = activeSlips(state.slipLog, state.runs);
      const qualities = new Set(active.map((a) => a.quality));
      const pool = buildPool({ families: Object.keys(FAMILIES), slash: state.settings.slash }).filter((c) => qualities.has(c.quality));
      if (pool.length) {
        state.fixing = true;
        state.watch = new Map(active.map((a) => [a.quality, watchText(a.item)]));
        state.pool = pool;
        $('pool-size').textContent = `${pool.length} chords in rotation.`;
        return;
      }
      if (state.slipsLoaded) state.poolNote = 'No slips to fix right now, using single chords.';
    }
    const inversions = state.settings.mode === 'inversions';
    let pool = null;
    if (state.settings.source === 'songs') {
      const songs = filterByGenre(ctx.library?.songs ?? [], ctx.settings.genres);
      pool = inversions ? inversionPoolFromSongs(songs) : poolFromSongs(songs);
      if (!pool.length) {
        pool = null;
        state.poolNote = 'No chords found in your songs for the current genre filter, so using All chords.';
      }
    }
    if (!pool && inversions) {
      const built = buildInversionPool(state.settings.families);
      pool = built.pool;
      if (built.fellBack) state.poolNote = `${state.poolNote} Inversions use triads and 7ths, so using triads.`.trim();
    }
    state.pool = pool ?? buildPool(state.settings);
    $('pool-size').textContent = `${state.pool.length} chords in rotation. ${state.poolNote}`.trim();
  }

  // Voice-leading mode: advance along the song's progression, starting a new song when it ends.
  function nextLeadChord() {
    if (warmup && state.warm.song) {
      // Warm-up: loop the learning song's progression; carry the last voicing into the restart.
      const { song, chords } = state.warm.song;
      if (!state.lead || state.lead.idx + 1 >= chords.length) state.lead = { song, chords, idx: 0, prevNotes: state.lead?.prevNotes ?? null };
      else state.lead.idx++;
      if (!state.warm.marked) {
        state.warm.marked = true;
        markPracticed(song.id);
      }
    } else if (!state.lead || state.lead.idx + 1 >= state.lead.chords.length) {
      const candidates = filterByGenre(ctx.library?.songs ?? [], ctx.settings.genres)
        .map((song) => ({ song, chords: progressionPrompt(song) }))
        .filter((c) => c.chords.length >= 2);
      if (!candidates.length) return false;
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      state.lead = { song: pick.song, chords: pick.chords, idx: 0, prevNotes: null };
      markPracticed(pick.song.id);
    } else {
      state.lead.idx++;
    }
    state.current = state.lead.chords[state.lead.idx];
    return true;
  }

  async function markPracticed(id) {
    if (!ctx.store || !id) return;
    try {
      await updateSongStatus(ctx.store, id, new Date());
    } catch (e) {
      console.error('song status not saved', e);
    }
  }

  function nextChord() {
    capture.reset(state.held); // held notes count toward the new chord, but releasing them alone isn't an attempt
    const leading = state.settings.mode === 'lead' && nextLeadChord();
    if (!leading) state.lead = null;
    if (state.settings.mode === 'lead' && !leading) {
      state.poolNote = 'No songs with a usable progression, using single chords.';
      $('pool-size').textContent = `${state.pool.length} chords in rotation. ${state.poolNote}`;
    }
    const upNext = leading ? (state.lead.chords[state.lead.idx + 1] ?? (warmup ? state.lead.chords[0] : null)) : null;
    $('next').textContent = upNext?.symbol ?? '';
    if (!leading) state.current = pickNext(state.pool, state.stats, state.current, {
      keyOf: (c) => 'chord:' + c.id,
      // Avoid back-to-back chords with the same root and quality (e.g. C then C/E),
      // so a still-held previous chord can't count as the answer.
      tooSimilar: (a, b) => !!b && a.root === b.root && a.quality === b.quality,
    });
    state.shownAt = performance.now();
    state.usedHint = false;
    state.untimed = state.untimedNext;
    state.untimedNext = false;
    state.solved = false;
    state.slipped = false;
    $('chord').textContent = state.current.symbol;
    $('watch').textContent = leading ? '' : state.fixing ? (state.watch.get(state.current.quality) ?? '') : warmup ? warmupWatch(state.current.quality) : '';
    $('chord').className = 'chord';
    $('feedback').textContent = '';
    render();
    // The player may already be holding the answer (rare, but possible).
    // Not in voice-leading mode: a repeated chord would otherwise count with zero movement.
    if (!leading) check();
  }

  function check() {
    if (state.solved || !state.current) return;
    if (!matches(state.current, state.held, { lenient: state.settings.lenient, strict: state.settings.strict })) return;
    if (state.lead?.prevNotes && !voiceLeadOk(state.lead.prevNotes, [...state.held])) {
      $('feedback').textContent = 'Right chord, smoother move?';
      return;
    }
    if (state.lead) state.lead.prevNotes = [...state.held];
    const ms = performance.now() - state.shownAt;
    const { timed, score } = answerScore(ms, TARGETS.chord, { untimed: state.untimed, usedHint: state.usedHint });
    const fixed = countClean();
    if (fixed && state.settings.mode === 'fix') rebuildPool(); // retired: out of the pool from the next chord
    const message = fixed ? `${fixed} slip fixed` : state.usedHint ? 'Got it (hint used)' : timed ? `${(ms / 1000).toFixed(2)}s` : 'Got it (not timed)';
    if (logsDrillTime({ timed, usedHint: state.usedHint, voiceLeading: !!state.lead })) logTime(state.current.id, ms);
    finish(score, timed ? ms : null, message);
  }

  // Feeds Home's "what got better" card (see logsDrillTime). Skips never come through here.
  function logTime(chordId, ms) {
    if (!ctx.store) return;
    const at = new Date();
    progressWrite = progressWrite.then(() => updateProgressLog(ctx.store, (l) => addDrillTime(l, chordId, ms, at)))
      .catch((e) => console.error('drill time not saved', e));
  }

  // A clean solve (no hint, no slip on this prompt) extends the quality's run.
  // Returns the quality's label when this hit retired an active slip.
  function countClean() {
    const q = state.current.quality;
    if (state.usedHint || state.slipped || !q) return null;
    const wasActive = activeSlips(state.slipLog, state.runs).find((a) => a.quality === q);
    state.runs = bumpRun(state.runs, q, true);
    if (ctx.store) slipWrite = slipWrite.then(() => updateRun(ctx.store, q, true)).catch((e) => console.error('slip run not saved', e));
    return wasActive && state.runs[q].clean === FIX_AFTER ? wasActive.label : null;
  }

  // score null = don't touch the stats; rawMs null = untimed, kept out of the average.
  function finish(score, rawMs, message) {
    state.solved = true;
    if (score != null) state.stats = record(state.stats, 'chord:' + state.current.id, score, rawMs);
    state.session.count++;
    if (rawMs != null) {
      state.session.timedCount++;
      state.session.totalMs += rawMs;
    }
    save();
    $('chord').className = 'chord correct';
    $('feedback').textContent = message;
    renderStats();
    advanceTimer = setTimeout(state.warm?.ending ? showWarmupEnd : nextChord, ADVANCE_DELAY_MS);
  }

  // ---------- daily warm-up ----------
  // Slip reminders still show for weak chords whose quality has an active slip.
  function warmupWatch(quality) {
    const slip = activeSlips(state.slipLog, state.runs).find((a) => a.quality === quality);
    return slip ? watchText(slip.item) : '';
  }

  function startWarmup() {
    $('warmup').hidden = false;
    el.querySelector('.panels .panel').hidden = true; // chord settings don't apply to the warm-up
    state.warm.lastTick = performance.now();
    warmTick = setInterval(warmupTick, 250);
    renderWarmup();
    loadWarmupSong();
  }

  async function loadWarmupSong() {
    try {
      const map = ctx.store ? await ctx.store.get('songStatus') : null;
      if (disposed) return;
      state.warm.song = pickWarmupSong(filterByGenre(ctx.library?.songs ?? [], ctx.settings.genres), map);
    } catch (e) {
      console.error('song status not loaded', e);
      state.warm.songFailed = true;
    }
    if (disposed) return;
    state.warm.songLoaded = true;
    renderWarmup();
  }

  function warmupTick() {
    const now = performance.now();
    state.warm.elapsed = advanceElapsed(state.warm.elapsed, now - state.warm.lastTick, document.visibilityState === 'visible' && document.hasFocus());
    state.warm.lastTick = now;
    const phase = warmupPhase(state.warm.elapsed, { hasSong: !!state.warm.song });
    if (phase === 'song' && state.warm.phase === 'weak') {
      state.settings.mode = 'lead'; // takes effect from the next chord; the current one is finished first
      state.lead = null;
    }
    state.warm.phase = phase;
    if (phase === 'done') {
      clearInterval(warmTick);
      warmTick = null;
      state.warm.ending = true;
      if (state.solved) {
        clearTimeout(advanceTimer);
        showWarmupEnd();
      }
    }
    renderWarmup();
  }

  function renderWarmup() {
    const w = state.warm;
    if (w.done) return; // the end card replaced the stage
    $('warm-part').textContent = w.phase === 'song' && w.song ? w.song.song.title : 'Weak chords';
    $('warm-clock').textContent = clock(WARMUP_MS - w.elapsed);
    $('warm-note').textContent = warmupNote({ ending: w.ending, songLoaded: w.songLoaded, songFailed: w.songFailed, hasSong: !!w.song });
  }

  function showWarmupEnd() {
    if (state.warm.done) return;
    state.warm.done = true;
    state.solved = true; // stops check, hint and skip
    const faster = gotFaster(state.warm.start, state.stats);
    const n = state.session.count;
    const stage = el.querySelector('.stage');
    stage.innerHTML = '';
    put(stage, h('div', { class: 'warm-end panel' },
      h('h2', {}, 'Warm-up done'),
      h('p', {}, `${n} ${n === 1 ? 'chord' : 'chords'}`),
      faster.length ? h('p', {}, `Faster today: ${faster.join(', ')}`) : null,
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: () => ctx.navigate('#/drill') }, 'Keep going'),
        h('button', { type: 'button', onclick: () => ctx.navigate('#/') }, 'Home'))));
  }

  function hint() {
    if (state.solved) return;
    state.usedHint = true;
    if (state.lead) state.lead.prevNotes = null; // hinted: don't compare the next chord against stale notes
    sound.playNotes(revealVoicing(state.current));
    render();
  }

  function skip() {
    if (state.solved) return;
    if (state.lead) state.lead.prevNotes = null; // skipped: no reference for the next chord
    const ms = performance.now() - state.shownAt;
    const timed = !state.untimed && ms <= UNTIMED_AFTER_MS;
    finish(SKIP_SCORE, timed ? ms : null, `Skipped: ${state.current.tones.map((t) => t.name).join(' ')}`);
  }

  // ---------- rendering ----------
  function render() {
    const hintNotes = state.usedHint && state.current ? revealVoicing(state.current) : [];
    keyboard.render(state.held, hintNotes);
    if (state.warm?.done) return; // the warm-up end card replaced the stage
    $('tones').textContent = state.usedHint ? state.current.tones.map((t) => t.name).join(' – ') : '';
  }

  function renderStats() {
    const { count, timedCount, totalMs } = state.session;
    const avg = timedCount ? ` · avg ${(totalMs / timedCount / 1000).toFixed(2)}s` : '';
    $('session').textContent = count ? `${count} chords${avg}` : 'No chords yet';
    const list = $('slowest');
    list.innerHTML = '';
    for (const s of weakest(state.stats, { prefix: 'chord:', count: 5 })) {
      const li = document.createElement('li');
      const last = s.lastMs == null ? '—' : `${(s.lastMs / 1000).toFixed(1)}s`;
      li.innerHTML = `<span>${s.key.slice('chord:'.length)}</span><span>${last}</span>`;
      list.appendChild(li);
    }
    if (!list.children.length) list.innerHTML = '<li class="muted">Play a few chords first</li>';
  }

  function renderSettings() {
    const box = $('families');
    box.innerHTML = '';
    for (const [key, label] of Object.entries(FAMILIES)) {
      const id = `fam-${key}`;
      const wrap = document.createElement('label');
      wrap.innerHTML = `<input type="checkbox" id="${id}"> ${label}`;
      const input = wrap.querySelector('input');
      input.checked = state.settings.families.includes(key);
      input.addEventListener('change', () => {
        const fams = new Set(state.settings.families);
        input.checked ? fams.add(key) : fams.delete(key);
        state.settings.families = [...fams];
        if (fams.size === 0) input.checked = true; // keep at least one family on
        input.blur();
        applySettings();
      });
      box.appendChild(wrap);
    }
    bindToggle('slash', 'slash');
    bindToggle('lenient', 'lenient');
    bindToggle('strict', 'strict');
    for (const key of ['source', 'mode']) {
      const sel = $(key);
      sel.value = state.settings[key];
      sel.addEventListener('change', () => {
        state.settings[key] = sel.value;
        if (key === 'mode') state.lead = null;
        sel.blur();
        applySettings();
      });
    }
  }

  function bindToggle(id, key) {
    const el = $(id);
    el.checked = state.settings[key];
    el.addEventListener('change', () => {
      state.settings[key] = el.checked;
      el.blur();
      applySettings();
    });
  }

  function applySettings() {
    rebuildPool();
    save();
    state.untimedNext = true; // the player was just fiddling with settings
    nextChord();
  }

  // ---------- wiring ----------
  const keyboard = createKeyboard($('keyboard'), { onClick: (note) => midi.toggle(note) });

  // A wrong chord released in full is a slip: log which notes were missing or extra.
  function logSlip(notes) {
    if (state.solved || !state.current || notes.length < 2) return;
    const opts = { lenient: state.settings.lenient, strict: state.settings.strict };
    if (matches(state.current, notes, opts)) return; // right notes (e.g. a voice-leading reject): not a slip
    const slip = makeSlip(state.current, chordDiff(state.current, notes, opts), new Date());
    state.slipped = true;
    state.slipLog = [...state.slipLog, slip].slice(-500);
    state.runs = bumpRun(state.runs, slip.quality, false);
    if (state.settings.mode === 'fix' && state.slipsLoaded) rebuildPool(); // a new slip can make a quality active again
    if (!ctx.store) return;
    slipWrite = slipWrite
      .then(() => appendSlip(ctx.store, slip))
      .then(() => updateRun(ctx.store, slip.quality, false))
      .catch((e) => console.error('chord slip not saved', e));
  }

  const offNote = midi.on('note', ({ type, note }) => {
    if (type === 'on') capture.on(note);
    else if (type === 'off') {
      const notes = capture.off(note);
      if (notes) logSlip(notes);
    }
  });

  const offChange = midi.on('change', ({ held, source }) => {
    state.held = held;
    if (source !== 'midi') sound.echo(held);
    render();
    check();
  });

  $('hint').addEventListener('click', hint);
  $('skip').addEventListener('click', skip);
  $('clear').addEventListener('click', () => midi.clear());
  $('reset').addEventListener('click', () => {
    if (!confirm('Reset all saved chord timings?')) return;
    state.stats = {};
    save();
    renderStats();
  });
  const onKeydown = (e) => {
    const t = e.target;
    if (isTextEntryTarget(t)) return;
    if (e.key === ' ') {
      e.preventDefault();
      hint();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      skip();
    } else if (e.key === 'Escape') {
      midi.clear();
    }
  };
  window.addEventListener('keydown', onKeydown);
  const onGenres = () => {
    if (warmup) return; // the warm-up keeps the song it picked
    if (state.settings.source === 'songs' || state.settings.mode === 'lead') {
      state.lead = null;
      applySettings();
    }
  };
  window.addEventListener('hub:genres', onGenres);
  // Switching to another tab or app mid-chord: that chord's time no longer means anything.
  const onAway = () => {
    if (document.visibilityState === 'hidden' || !document.hasFocus()) state.untimed = true;
  };
  window.addEventListener('blur', onAway);
  document.addEventListener('visibilitychange', onAway);

  renderSettings();
  rebuildPool();
  renderStats();
  nextChord();
  loadSlips();
  if (warmup) startWarmup();

  // Slip log and clean runs come from the async store; Fix my slips waits for them.
  async function loadSlips() {
    try {
      if (ctx.store) {
        const log = await ctx.store.get('chordSlips');
        state.slipLog = [...(Array.isArray(log) ? log : []), ...state.slipLog].slice(-500);
        await slipWrite; // runs written before the load finished are already in the store: it is the source of truth
        const runs = await ctx.store.get(RUNS_KEY);
        if (runs && typeof runs === 'object' && !Array.isArray(runs)) state.runs = runs;
      }
    } catch (e) {
      console.error('chord slips not loaded', e);
    }
    if (disposed) return;
    state.slipsLoaded = true;
    if (state.settings.mode === 'fix') {
      clearTimeout(advanceTimer); // a solve during the load would otherwise advance twice
      applySettings();
    }
  }

  return () => {
    disposed = true;
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('hub:genres', onGenres);
    window.removeEventListener('blur', onAway);
    document.removeEventListener('visibilitychange', onAway);
    offChange();
    offNote();
    clearTimeout(advanceTimer);
    clearInterval(warmTick);
    midi.clear();
  };
}
