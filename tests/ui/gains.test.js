import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainRows } from '../../src/ui/gains.js';

const names = { loopLabel: (id) => ({ axis: 'I–V–vi–IV' })[id] ?? id, songTitle: (id) => ({ s1: 'Let It Be' })[id] ?? null };

test('gainRows formats each line', () => {
  const rows = gainRows({
    faster: [{ chordId: 'Am7', beforeMs: 1840, afterMs: 1210 }],
    loops: ['axis'],
    sections: [{ songId: 's1', section: 'Verse' }],
  }, names);
  assert.deepEqual(rows, { faster: ['Am7 1.8s → 1.2s'], loops: ['I–V–vi–IV'], sections: ['Let It Be · Verse'] });
});

test('gainRows skips sections whose song is gone', () => {
  const rows = gainRows({ faster: [], loops: [], sections: [{ songId: 'gone', section: 'Verse' }] }, names);
  assert.deepEqual(rows.sections, []);
});
