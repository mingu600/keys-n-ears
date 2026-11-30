import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeLibrary, parsePack, filterByGenre, buildExport, parseImport } from '../../src/library/library.js';

test('mergeLibrary overlays seeds with user songs', () => {
  const { songs } = mergeLibrary([{ id: 'a', title: 'B' }, { id: 'b', title: 'A' }], [], [{ id: 'a', title: 'B2' }, { id: 'c', title: 'C' }]);
  assert.deepEqual(songs.map(s => [s.id, s.source ?? null]), [['b', null], ['a', 'seed-edited'], ['c', 'user']]);
});
test('mergeLibrary packs: hooks merge by name, later pack wins, user edit wins', () => {
  const seeds = [{ id: 'a', title: 'A', hooks: [{ name: 'Chorus', notes: [] }] }];
  const h = (name, n) => ({ name, notes: Array.from({ length: n }, (_, i) => [60 + i, i, 1]) });
  const p1 = { id: 'p1', createdAt: '2026-11-01', songs: [], hooks: { a: [h('Chorus', 5), h('Riff', 4)], zzz: [h('X', 4)] } };
  const p2 = { id: 'p2', createdAt: '2026-11-02', songs: [], hooks: { a: [h('Chorus', 6)] } };
  const r = mergeLibrary(seeds, [p2, p1], []);
  const a = r.songs[0];
  assert.deepEqual(a.hooks.map(x => [x.name, x.notes.length]), [['Chorus', 6], ['Riff', 4]]);
  assert.match(r.warnings[0], /pack p1: no song "zzz"/);
  assert.equal(seeds[0].hooks.length, 1);
  assert.equal(seeds[0].hooks[0].notes.length, 0);
  const r2 = mergeLibrary(seeds, [p1], [{ id: 'a', title: 'A', hooks: [] }]);
  assert.deepEqual(r2.songs[0].hooks, []);
});
test('mergeLibrary pack songs replace seeds with source pack', () => {
  const r = mergeLibrary([{ id: 'a', title: 'A' }], [{ id: 'p', createdAt: '1', songs: [{ id: 'a', title: 'A pack' }, { id: 'n', title: 'N' }], hooks: {} }], []);
  assert.deepEqual(r.songs.map(s => [s.id, s.source]), [['a', 'pack'], ['n', 'pack']]);
});
test('mergeLibrary: edited song with no link inherits seed link', () => {
  const seeds = [{ id: 'a', title: 'A', youtube: { id: 'AAAAAAAAAAA', offset: 3 } }];
  const users = [{ id: 'a', title: 'A', youtube: { id: null, offset: 0 } }, { id: 'a2', title: 'Z' }];
  const r = mergeLibrary(seeds, [], users);
  const a = r.songs.find(s => s.id === 'a');
  assert.deepEqual(a.youtube, { id: 'AAAAAAAAAAA', offset: 3 });
  assert.equal(a.source, 'seed-edited');
  assert.equal(users[0].youtube.id, null);
  assert.equal(seeds[0].youtube.offset, 3);
  const r2 = mergeLibrary(seeds, [], [{ id: 'a', title: 'A' }]);
  assert.deepEqual(r2.songs[0].youtube, { id: 'AAAAAAAAAAA', offset: 3 });
  const r3 = mergeLibrary([], [{ id: 'p', createdAt: '1', songs: [{ id: 'a', title: 'A', youtube: { id: 'PPPPPPPPPPP' } }], hooks: {} }], [{ id: 'a', title: 'A', youtube: { id: null } }]);
  assert.deepEqual(r3.songs[0].youtube, { id: 'PPPPPPPPPPP', offset: 0 });
});
test('mergeLibrary: user link wins', () => {
  const seeds = [{ id: 'a', title: 'A', youtube: { id: 'AAAAAAAAAAA', offset: 3 } }];
  const r = mergeLibrary(seeds, [], [{ id: 'a', title: 'A', youtube: { id: 'BBBBBBBBBBB', offset: 1 } }]);
  assert.deepEqual(r.songs[0].youtube, { id: 'BBBBBBBBBBB', offset: 1 });
});
test('parsePack rejects bad packs and drops bad hooks', () => {
  assert.equal(parsePack('{').ok, false);
  assert.equal(parsePack('{"app":"practice-hub","kind":"backup","version":1,"id":"x"}').ok, false);
  assert.equal(parsePack('{"app":"practice-hub","kind":"pack","version":2,"id":"x"}').ok, false);
  assert.equal(parsePack('{"app":"practice-hub","kind":"pack","version":1}').ok, false);
  const long = { name: 'L', notes: Array.from({ length: 30 }, (_, i) => [60, i, 1]) };
  const r = parsePack(JSON.stringify({ app: 'practice-hub', kind: 'pack', version: 1, id: 'x', createdAt: '2026-11-18', songs: [], hooks: { a: [long] } }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.pack.hooks.a, []);
  assert.equal(r.warnings.length, 1);
});
test('parsePack keeps songs with errors and warns', () => {
  const r = parsePack(JSON.stringify({ app: 'practice-hub', kind: 'pack', version: 1, id: 'x', createdAt: '1', songs: [{ id: 's' }], hooks: {} }));
  assert.equal(r.ok, true);
  assert.equal(r.pack.songs.length, 1);
  assert.ok(r.warnings.length >= 1);
});
test('filterByGenre', () => {
  const songs = [{ id: 1, genres: ['Pop'] }, { id: 2, genres: ['Jazz', 'Rock'] }];
  assert.equal(filterByGenre(songs, []).length, 2);
  assert.deepEqual(filterByGenre(songs, ['Rock']).map(s => s.id), [2]);
  const all = ['Pop', 'Rock', 'R&B/Soul', 'Jazz', 'K-pop', 'J-pop/Anime', 'Game'];
  assert.equal(filterByGenre(songs, all).length, 2);
});
test('parseImport rejects bad input', () => {
  assert.equal(parseImport('not json').ok, false);
  assert.equal(parseImport('{"app":"other","version":1}').ok, false);
  assert.equal(parseImport('{"app":"practice-hub","version":99,"songs":[],"kv":{}}').ok, false);
  assert.equal(parseImport('{"app":"practice-hub","version":1,"songs":{},"kv":{}}').ok, false);
  const e = buildExport({ songs: [], kv: {} });
  assert.equal(e.app, 'practice-hub');
  assert.equal(parseImport(JSON.stringify(e)).ok, true);
});
test('mergeLibrary skips malformed packs with a warning', () => {
  const good = { id: 'g', createdAt: '2', songs: [{ id: 'n', title: 'N' }], hooks: {} };
  const r = mergeLibrary([{ id: 'a', title: 'A' }], [null, { id: 'bad', createdAt: '1', songs: 5, hooks: 'x' }, { id: 'bad2' }, good], []);
  assert.ok(r.warnings.some(w => /bad/.test(w)));
  assert.deepEqual(r.songs.map(s => s.id), ['a', 'n']);
});
test('mergeLibrary skips id-less pack songs individually', () => {
  const pack = { id: 'p', createdAt: '1', songs: [null, { title: 'no id' }, { id: 'ok', title: 'OK' }],
    hooks: { ok: [{ name: 'H', notes: [[60, 0, 1], [61, 1, 1], [62, 2, 1], [63, 3, 1]] }] } };
  const r = mergeLibrary([], [pack], []);
  assert.deepEqual(r.songs.map(s => s.id), ['ok']);
  assert.equal(r.warnings.filter(w => w === 'pack p: song without id skipped').length, 2);
  assert.equal(r.songs[0].hooks.length, 1);
});

import { withoutToken, keepToken } from '../../src/library/library.js';
test('withoutToken omits contentSync.token from an export', () => {
  const d = { app: 'practice-hub', songs: [], kv: { contentSync: { owner: 'o', repo: 'r', token: 'secret' }, x: 1 } };
  const out = withoutToken(d);
  assert.deepEqual(out.kv.contentSync, { owner: 'o', repo: 'r' });
  assert.equal(out.kv.x, 1);
  assert.equal(d.kv.contentSync.token, 'secret'); // input untouched
  assert.deepEqual(withoutToken({ kv: {} }).kv, {});
});
test('keepToken preserves the current token on import', () => {
  const cur = { owner: 'o', repo: 'r', token: 'secret' };
  const merged = keepToken({ kv: { contentSync: { owner: 'o2', repo: 'r2' } } }, cur);
  assert.deepEqual(merged.kv.contentSync, { owner: 'o2', repo: 'r2', token: 'secret' });
  const none = keepToken({ kv: {} }, cur);
  assert.equal(none.kv.contentSync.token, 'secret');
  const noCur = keepToken({ kv: { a: 1 } }, undefined);
  assert.deepEqual(noCur.kv, { a: 1 });
});

import { pickLocal } from '../../src/library/library.js';
test('backup carries the local section and still accepts older backups', () => {
  const local = { 'chord-drill:v2': { stats: { C: [1] } }, 'other': { x: 1 } };
  const e = buildExport({ songs: [], kv: {}, local });
  const r = parseImport(JSON.stringify(e));
  assert.equal(r.ok, true);
  assert.deepEqual(pickLocal(r.data.local), { 'chord-drill:v2': { stats: { C: [1] } } });
  assert.equal(parseImport(JSON.stringify(buildExport({ songs: [], kv: {} }))).ok, true);
  assert.deepEqual(pickLocal(undefined), {});
  assert.deepEqual(pickLocal({ 'ntp:v1': { stats: {} }, x: {} }), { 'ntp:v1': { stats: {} } });
  assert.equal(parseImport(JSON.stringify({ ...e, local: [] })).ok, false);
});
