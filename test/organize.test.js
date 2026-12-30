// Hiding duplicates and putting misnumbered episodes in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SILO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-tidy-'));
const { q, setSetting } = await import('../src/db.js');
const { hideDuplicates, edition, planOrder, orderShow, saveList, tidyLibrary, decide, duplicateReport, readName, repairTitles, repairSeasons } = await import('../src/organize.js');

q("INSERT INTO libraries (id, name, type, created_at) VALUES (1, 'Movies', 'movies', 0), (2, 'TV', 'tv', 0)").run();
const [movies, tv] = [1, 2].map((id) => q('SELECT * FROM libraries WHERE id = ?').get(id));
const { parseEpisode } = await import('../src/parse.js');
let n = 0;
const add = (o) => {
  const r = { library_id: 1, key: `k${++n}`, title: 'X', added_at: n, ...o };
  r.sort_title ??= r.title;
  return Number(q(`INSERT INTO items (${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`).run(...Object.values(r)).lastInsertRowid);
};
const row = (id) => q('SELECT * FROM items WHERE id = ?').get(id);
const film = (file, height, o = {}) => add({ type: 'movie', title: 'Alien', year: 1979, path: `/m/${file}`, height, width: Math.round((height * 16) / 9), duration: 7000, size: height * 4e6, video_codec: 'h264', ...o });

test('the best file stays; other cuts, halves and different lengths are not duplicates', () => {
  const sd = film('Alien (1979) 480p.mkv', 480);
  const hd = film('Alien (1979) 1080p.mkv', 1080, { duration: 7010 });
  const wide = film('Alien (1979) 1080p x265.mkv', 800, { width: 1920, size: 3.6e9, video_codec: 'hevc' });
  const cut = film("Alien (1979) Director's Cut 720p.mkv", 720);
  const cd1 = film('Alien (1979) CD1.avi', 480, { duration: 3500 });
  const cd2 = film('Alien (1979) CD2.avi', 480, { duration: 3500 });
  const other = film('Alien (1979) trailer.mkv', 480, { duration: 130 });
  const named = film('Alien 1.mkv', 480, { title: 'Alien Un', year: null, match: 'tmdb:348' });
  q("UPDATE items SET match = 'tmdb:348' WHERE id = ?").run(hd);
  hideDuplicates(movies);
  assert.deepEqual([sd, hd, wide, cut, cd1, cd2, other, named].map((id) => row(id).dup_of), [wide, wide, null, null, null, null, null, wide]);
  assert.notEqual(edition('/x/Blade Runner {edition-Final Cut}.mkv'), edition('/x/Blade Runner.mkv'));
  const r = duplicateReport();
  assert.equal(r.hidden[0].kept.id, wide);
  assert.equal(r.hidden[0].hidden.length, 3);

  setSetting('auto_duplicates', '0');
  hideDuplicates(movies);
  assert.equal(row(sd).dup_of, null);
  setSetting('auto_duplicates', '1');
  hideDuplicates(movies);
  assert.equal(row(sd).dup_of, wide);
  q('DELETE FROM items WHERE id = ?').run(wide);
  hideDuplicates(movies);
  assert.equal(row(sd).dup_of, hd, 'when the best file goes, the next best is shown');
});

const LIST = [[1, 1, 'The Train Job', '2002-09-20'], [1, 2, 'Bushwhacked', '2002-09-27'], [1, 3, 'Our Mrs. Reynolds', '2002-10-04'], [2, 1, 'Jaynestown', '2003-01-10'], [2, 2, 'Out of Gas', '2003-01-17'], [2, 3, 'Shindig', '2003-01-24']]
  .map(([season, number, title, date]) => ({ season, number, title, date }));
const plan = (...files) => planOrder('Firefly', files.map((p, i) => (typeof p === 'string' ? { id: i, path: `/tv/Firefly/${p}` } : { id: i, ...p, path: `/tv/Firefly/${p.path}` })), LIST)
  .map((p) => `${p.id}>${p.to.s}x${p.to.e}${p.sure ? '' : '?'}`);

test('a resolution after the episode number is not a second episode, and old names are repaired', () => {
  const p = (f) => { const e = parseEpisode(`/tv/Show/${f}`); return [e.episode, e.episodeEnd, e.title]; };
  assert.deepEqual(p('Show S01E03 1080p.mkv'), [3, null, null]);
  assert.deepEqual(p('Show.S01E03.720p.WEB-DL.mkv'), [3, null, null]);
  assert.deepEqual(p('Show S01E03-1080p.mkv'), [3, null, null]);
  assert.deepEqual(p('Show S01E05 - 24 Hours.mkv'), [5, null, '24 Hours']);
  assert.deepEqual(p('Show S01E02E03 - Two.mkv'), [2, 3, 'Two']);
  assert.deepEqual(p('Show S01E02-E03.mkv'), [2, 3, null]);
  assert.deepEqual(p('Show S01E02-03 Two.mkv'), [2, 3, 'Two']);
  const bad = add({ library_id: 2, type: 'episode', title: 'p', index_number: 3, tmdb_id: 7, path: '/tv/Show/Show S01E03 1080p.mkv' });
  const good = add({ library_id: 2, type: 'episode', title: 'Real Name', index_number: 4, tmdb_id: 8, path: '/tv/Show/Show S01E04 1080p.mkv' });
  assert.equal(repairTitles(), 1);
  assert.deepEqual([row(bad).title, row(bad).tmdb_id, row(good).title], ['Episode 3', null, 'Real Name']);
  q('DELETE FROM items WHERE id IN (?, ?)').run(bad, good);
});

test('episodes are placed by their title, date or running number', () => {
  assert.deepEqual(plan('Firefly S01E01 - The Train Job.mkv', 'Firefly S01E02 - Bushwhacked.mkv'), []);
  assert.deepEqual(plan('Firefly S01E01 - Bushwhacked.mkv', 'Firefly S01E02 - The Train Job.mkv'), ['0>1x2', '1>1x1'], 'swapped');
  assert.deepEqual(plan('Firefly S01E05 - Our Mrs Reynolds 1080p.mkv'), ['0>1x3']);
  assert.deepEqual(plan('Firefly S01E01.mkv', 'Firefly S01E02.mkv'), [], 'no title, no evidence');
  assert.deepEqual(plan('Firefly S01E01 - Episode 1.mkv', 'Firefly S01E02 - Pt 2.mkv'), []);
  assert.deepEqual(plan('Firefly.2003.01.17.mkv'), ['0>2x2']);
  assert.deepEqual(plan('Firefly - 04.mkv', 'Firefly - 05 [1080p].mkv', 'Firefly - 01.mkv'), ['0>2x1', '1>2x2', '2>1x1'], 'running numbers');
  assert.deepEqual(plan('Firefly S01E01.mkv', 'Firefly S01E04.mkv', 'Firefly S01E06.mkv'), ['1>2x1', '2>2x3'], 'running numbers written as season 1');
  assert.deepEqual(plan('Season 1/Firefly S01E04.mkv', 'Season 2/Firefly S02E01.mkv'), [], 'other seasons exist: leave it');
  assert.deepEqual(plan('Firefly S01E01 - Bushwhacked.mkv', 'Firefly S01E02.mkv'), ['0>1x2?'], 'the place is taken by a file that says nothing: only suggested');
  assert.deepEqual(plan('Firefly S01E01 - Something Else Entirely.mkv'), []);
  assert.deepEqual(plan({ path: 'Firefly S01E01 - Bushwhacked.mkv' }, { path: 'Firefly S01E02 - The Train Job.mkv', state: 'off' }), ['0>1x2?', '1>1x1'], 'half a swap undone: the other half only suggests');
  assert.deepEqual(plan('Season 1/Firefly S01E03 - Jaynestown.mkv'), ['0>2x1?'], 'out of its season folder: only suggested');
  assert.deepEqual(readName('/tv/Show/Show S01E02 - A Title.mkv', 'Show'), { from: { s: 1, e: 2 }, title: 'A Title', absolute: null, date: null });
});

test('fixes are applied to the library, stay after scans, and can be undone', async () => {
  const show = add({ library_id: 2, type: 'series', title: 'Firefly', key: 'series:/tv/firefly', match: 'tvmaze:180' });
  const s1 = add({ library_id: 2, type: 'season', title: 'Season 1', key: 'season:series:/tv/firefly:1', parent_id: show, index_number: 1 });
  const ep = (e, name, o = {}) => add({ library_id: 2, type: 'episode', parent_id: s1, parent_index: 1, index_number: e, title: name || `Episode ${e}`, file_title: name, sort_title: `0001-0000${e}`,
    path: `/tv/Firefly/Firefly S01E0${e}${name ? ` - ${name}` : ''}.mkv`, duration: 2600, height: 720, tmdb_id: 5, ...o });
  const a = ep(1, 'Bushwhacked');
  const b = ep(2, 'The Train Job');
  const c = ep(5, 'Jaynestown');
  await tidyLibrary(tv);
  assert.equal(row(a).index_number, 1, 'nothing happens before the real order is known');
  saveList('tvmaze:180', LIST);
  assert.deepEqual(await tidyLibrary(tv), { moved: 3, hidden: 0 });
  assert.deepEqual([a, b, c].map((id) => [row(id).parent_index, row(id).index_number]), [[1, 2], [1, 1], [2, 1]]);
  assert.deepEqual([row(a).title, row(a).tmdb_id, row(a).sort_title], ['Bushwhacked', null, '0001-00002']);
  assert.deepEqual([row(row(c).parent_id).title, row(row(c).parent_id).parent_id], ['Season 2', show]);
  assert.deepEqual(await tidyLibrary(tv), { moved: 0, hidden: 0 }, 'stable');

  q('UPDATE items SET parent_id = ?, parent_index = 1, index_number = 1 WHERE id = ?').run(s1, a); // the file changed and was read again
  assert.equal(orderShow(row(show)), 1);
  assert.equal(row(a).index_number, 2);

  decide(row(c), 'undo');
  assert.deepEqual([row(c).parent_index, row(c).index_number, row(c).parent_id], [1, 5, s1]);
  assert.equal(q("SELECT COUNT(*) AS n FROM items WHERE type = 'season' AND parent_id = ?").get(show).n, 1, 'the empty season goes');
  await tidyLibrary(tv);
  assert.equal(row(c).index_number, 5, 'an undone fix stays undone');
  decide(row(c), 'apply');
  assert.equal(row(c).parent_index, 2);

  setSetting('auto_order', '0');
  await tidyLibrary(tv);
  assert.deepEqual([row(a).index_number, row(b).index_number, row(c).parent_index], [1, 2, 2], 'off: only what someone applied stays');
  setSetting('auto_order', '1');

  // Two files with one number but different titles are two episodes, not a duplicate.
  const d = ep(6, 'Unknown Story');
  const e = ep(6, 'Another Tale');
  const twin = ep(6, 'Unknown Story', { height: 480 });
  await tidyLibrary(tv);
  assert.deepEqual([d, e, twin].map((id) => row(id).dup_of), [null, null, d]);
});

test('episodes that were lumped into Season 1 go to the season of their folder, once, with their history', async () => {
  const lib = Number(q("INSERT INTO libraries (name, type, paths, created_at) VALUES ('Old', 'tv', ?, 0)").run(JSON.stringify(['/old'])).lastInsertRowid);
  const show = add({ library_id: lib, type: 'series', title: 'The Simpsons', key: 'series:/old/the simpsons' });
  const s1 = add({ library_id: lib, type: 'season', title: 'Season 1', key: 'season:series:/old/the simpsons:1', parent_id: show, index_number: 1 });
  const ep = (p, e, o = {}) => add({ library_id: lib, type: 'episode', parent_id: s1, parent_index: 1, index_number: e, title: 'x', path: `/old/The Simpsons/${p}`, duration: 1300, ...o });
  const a = ep('Season 1/The Simpsons S01E01.mkv', 1);
  const b = ep('Season 2 (1990)/02 - Lisa.mkv', null);
  const c = ep('Season 3 (1991)/The Simpsons 304.mkv', null, { renumber: JSON.stringify({ from: { s: 1, e: null }, to: { s: 1, e: 9 }, state: 'suggested' }) });
  await tidyLibrary({ id: lib, name: 'Old', type: 'tv' });
  assert.deepEqual([a, b, c].map((id) => [row(row(id).parent_id).title, row(id).parent_index, row(id).index_number]), [['Season 1', 1, 1], ['Season 2', 2, 2], ['Season 3', 3, 4]]);
  assert.deepEqual([row(b).title, row(c).title], ['Lisa', 'Episode 4']);
  assert.equal(repairSeasons({ id: lib, type: 'tv' }), 0);
});
