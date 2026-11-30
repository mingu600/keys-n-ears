import { recentSongIds } from '../core/practice-log.js';
import { renderCalendar } from '../ui/calendar.js';
import { commonSlips } from '../core/slips.js';
import { KV_KEY as PROGRESS_KEY, normalizeLog, weeklyGains } from '../core/progress-log.js';
import { CORE_LOOPS } from './progressions-logic.js';
import { renderGains } from '../ui/gains.js';
import { h, put } from './dom.js';

const TILES = [
  { title: 'Warm-up', desc: "3 minutes on your weakest chords and a song you're learning.", href: '#/drill/warmup' },
  { title: 'Song Studio', desc: 'Work out real songs by ear.', href: '#/studio' },
  { title: 'Name That Progression', desc: 'Hear a progression, play it back.', href: '#/progressions' },
  { title: 'Melody Echo', desc: 'Listen, then play the melody back.' },
  { title: 'Style Lab', desc: 'Same chords, different genres.' },
  { title: 'Lead Sheet Play-Along', desc: 'Play through a chart with a backing track.' },
  { title: 'Chord Drill', desc: 'Play the chord shown, as fast as you can.', href: '#/drill' },
  { title: 'Progression Explorer', desc: 'Browse common progressions by key.' },
  { title: 'Song Library', desc: 'Your songs and charts.', href: '#/library' },
];

export function mount(el, params, ctx) {
  const wrap = document.createElement('div');
  wrap.className = 'home';
  const tiles = TILES.map((t) => {
    const tag = t.href ? 'a' : 'div';
    const attrs = t.href ? `href="${t.href}"` : 'aria-disabled="true"';
    return `<${tag} class="tile${t.href ? '' : ' disabled'}" ${attrs}>
      <h2>${t.title}</h2><p>${t.desc}</p>${t.href ? '' : '<span class="soon">Coming soon</span>'}
    </${tag}>`;
  }).join('');
  wrap.innerHTML = `
    <h2 class="section">Practice</h2>
    <div class="tiles">${tiles}</div>
    <h2 class="section">Recent</h2>`;
  const recent = h('div', { class: 'recent' });
  const gains = h('div', { class: 'gains-wrap' });
  const slips = h('div', { class: 'slips' });
  wrap.append(recent, h('h2', { class: 'section' }, 'What got better'), gains, h('h2', { class: 'section' }, 'Common slips'), slips);
  el.appendChild(wrap);

  let alive = true;
  (async () => {
    let status = {};
    try { status = (await ctx?.store?.get('songStatus')) ?? {}; } catch { /* store unavailable: show empty state */ }
    if (!alive) return;
    const songs = ctx?.library?.songs ?? [];
    const rows = recentSongIds(status, 3)
      .map((id) => ({ song: songs.find((s) => s.id === id), info: status[id] }))
      .filter((r) => r.song);
    put(recent,
      renderCalendar(ctx?.practiceLog ?? {}, new Date()),
      rows.length
        ? h('ul', { class: 'recent-list' }, rows.map((r) => h('li', {}, `${r.song.title ?? '(untitled)'} `, h('span', { class: 'muted' }, `· ${r.info.status}`))))
        : h('p', { class: 'muted' }, 'Songs you practice will show up here.'));

    let progress = null;
    try { progress = await ctx?.store?.get(PROGRESS_KEY); } catch { /* store unavailable: show empty state */ }
    if (!alive) return;
    put(gains, renderGains(weeklyGains(normalizeLog(progress), new Date()), {
      loopLabel: (id) => CORE_LOOPS.find((l) => l.id === id)?.label ?? id,
      songTitle: (id) => { const s = songs.find((x) => x.id === id); return s ? (s.title ?? '(untitled)') : null; },
    }));

    let slipLog = [];
    try { slipLog = (await ctx?.store?.get('chordSlips')) ?? []; } catch { /* store unavailable: show empty state */ }
    if (!alive) return;
    const top = commonSlips(slipLog);
    put(slips, top.length
      ? h('ul', { class: 'recent-list' }, top.map((r) => h('li', {}, h('strong', {}, r.label), ` ${r.item} `, h('span', { class: 'muted' }, `· ${r.count} of ${r.total} misses`))))
      : h('p', { class: 'muted' }, 'Miss a chord in Chord Drill and the usual slip shows up here.'));
  })();
  return () => { alive = false; };
}
