// Home's "what got better" card: last 7 days against the 7 before (see core/progress-log.js).
import { h } from '../views/dom.js';

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

// Display strings per line. Sections of songs no longer in the library are skipped.
export function gainRows(gains, { loopLabel, songTitle }) {
  return {
    faster: gains.faster.map((f) => `${f.chordId} ${secs(f.beforeMs)} → ${secs(f.afterMs)}`),
    loops: gains.loops.map((id) => loopLabel(id)),
    sections: gains.sections
      .map((s) => ({ title: songTitle(s.songId), section: s.section }))
      .filter((s) => s.title != null)
      .map((s) => `${s.title} · ${s.section}`),
  };
}

const LINES = [
  ['faster', 'Faster chords', 'Drill a chord in two different weeks to see it speed up.'],
  ['loops', 'Loops learned', 'Loops you get solid in Name That Progression show up here.'],
  ['sections', 'Sections finished', 'Work out a Studio section mostly by ear and it shows up here.'],
];

export function renderGains(gains, names) {
  const rows = gainRows(gains, names);
  return h('div', { class: 'gains' },
    h('p', { class: 'gains-head' }, 'Last 7 days, compared with the 7 before'),
    LINES.map(([k, label, empty]) => h('div', { class: 'gains-line' },
      h('span', { class: 'gains-label' }, label),
      rows[k].length
        ? h('ul', { class: 'gains-items' }, rows[k].map((t) => h('li', {}, t)))
        : h('p', { class: 'muted gains-empty' }, empty))));
}
