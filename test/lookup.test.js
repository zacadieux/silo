// Online artwork lookup against stand-ins for TMDB, TVmaze and Wikipedia.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-look-'));
process.env.SILO_DATA_DIR = tmp;
delete process.env.TMDB_API_KEY;
const { q, setSetting } = await import('../src/db.js');
const meta = await import('../src/metadata.js');
const { tuning } = await import('../src/polite.js');
Object.assign(tuning, { gaps: false, retry: 5, cache: 0, ladder: [5, 10_000_000] });
Object.assign(meta.tuning, { again: -1000, margin: 0 });

const KEY = 'k'.repeat(32);
const calls = [];
let down = false;
let busy = 0;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const heat = { id: 949, title: 'Heat', release_date: '1995-12-15', overview: 'Cops and robbers.', poster_path: '/heat.jpg', backdrop_path: '/heatb.jpg' };
const heat86 = { id: 11, title: 'Heat', release_date: '1986-11-13', overview: 'Vegas.', poster_path: '/h86.jpg' };
const shows = [{ score: 1, show: { id: 82, name: 'Game of Thrones', premiered: '2011-04-17', summary: '<p>Seven &amp; kingdoms.</p>', image: { medium: 'https://static.tvmaze.com/m.jpg', original: 'https://static.tvmaze.com/o.jpg' }, genres: ['Drama', 'Fantasy'], rating: { average: 8.9 } } }];
const routes = [
  [/api\.themoviedb\.org\/3\/configuration/, () => json({})],
  [/\/search\/movie\?query=Heat&year=1995/, () => json({ results: [heat] })],
  [/\/search\/movie\?query=Heat&year=1986/, () => json({ results: [] })],
  [/\/search\/movie\?query=Heat&/, () => json({ results: [heat, heat86] })],
  [/\/search\/movie\?query=The\+Thing/, () => json({ results: [{ id: 1, title: 'Thing-Fish', release_date: '1982-01-01' }, { id: 2, title: 'The Thing', release_date: '2011-10-12', poster_path: '/t11.jpg' }, { id: 3, title: 'The Thing', release_date: '1982-06-25', poster_path: '/t82.jpg' }] })],
  [/\/search\/(movie|tv)/, () => json({ results: [] })],
  [/\/movie\/949\/images/, () => json({ posters: [{ file_path: '/a.jpg', width: 2000, height: 3000, iso_639_1: null, vote_average: 9 }, { file_path: '/b.jpg', width: 1000, height: 1500, iso_639_1: 'en', vote_average: 5 }], backdrops: [{ file_path: '/c.jpg', width: 3840, height: 2160, iso_639_1: null, vote_average: 5 }] })],
  [/\/movie\/949/, () => json({ ...heat, genres: [{ name: 'Crime' }], vote_average: 7.9, credits: { cast: [{ name: 'Al Pacino' }] } })],
  [/\/movie\/3\?/, () => json({ id: 3, title: 'The Thing', release_date: '1982-06-25', poster_path: '/t82.jpg', credits: {} })],
  [/tvmaze\.com\/search\/shows\?q=(Game|Shameless)/, () => json(shows)],
  [/tvmaze\.com\/search/, () => json([])],
  [/tvmaze\.com\/shows\/82\/seasons/, () => json([{ id: 5, number: 1, image: { original: 'https://static.tvmaze.com/s1.jpg', medium: 'x' }, summary: '' }])],
  [/tvmaze\.com\/shows\/82\/episodes/, () => json([{ id: 7, season: 1, number: 1, name: 'Winter Is Coming', airdate: '2011-04-17', summary: '<p>Ned.</p>', rating: { average: 8 }, image: { original: 'https://static.tvmaze.com/e1.jpg' } }])],
  [/tvmaze\.com\/shows\/82\/images/, () => json([{ type: 'poster', main: true, resolutions: { original: { url: 'https://static.tvmaze.com/p.jpg', width: 680, height: 1000 }, medium: { url: 'https://static.tvmaze.com/pm.jpg' } } }])],
  [/tvmaze\.com\/shows\/82/, () => json({ ...shows[0].show, _embedded: { cast: [{ person: { name: 'Sean Bean' } }], images: [{ type: 'background', main: true, resolutions: { original: { url: 'https://static.tvmaze.com/bg.jpg' } } }] } })],
  [/wikipedia\.org.*gsrsearch=Heat/, () => json({ query: { pages: [{ pageid: 3, index: 1, title: 'Heat', description: 'Energy in transit' }, { pageid: 4, index: 3, title: 'Heat (1995 film)', description: '1995 American crime film by Michael Mann', extract: 'Heat is a film.', original: { source: 'https://upload.wikimedia.org/heat.jpg', width: 250, height: 370 } }] } })],
  [/wikipedia\.org.*pageids=4/, () => json({ query: { pages: [{ pageid: 4, title: 'Heat (1995 film)', description: '1995 American crime film by Michael Mann', extract: 'Heat is a film.', original: { source: 'https://upload.wikimedia.org/heat.jpg', width: 250, height: 370 } }] } })],
  [/wikipedia\.org/, () => json({ batchcomplete: true })],
  [/image\.tmdb\.org|static\.tvmaze|upload\.wikimedia/, (u) => new Response(Buffer.alloc(900, u), { headers: { 'content-type': 'image/jpeg' } })],
];
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async (u) => {
    const url = decodeURI(String(u));
    calls.push(url);
    if (down) throw new TypeError('fetch failed');
    if (busy > 0) { busy--; return json({}, 429); }
    const r = routes.find(([re]) => re.test(url));
    assert.ok(r, `unexpected request ${url}`);
    return r[1](url);
  };
});
after(() => { globalThis.fetch = realFetch; });

let n = 0;
const add = (o) => {
  const r = { library_id: 1, key: `k${++n}`, sort_title: o.title, added_at: n, ...o };
  return Number(q(`INSERT INTO items (${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`).run(...Object.values(r)).lastInsertRowid);
};
const row = (id) => q('SELECT * FROM items WHERE id = ?').get(id);
q("INSERT INTO libraries (id, name, type, created_at) VALUES (1, 'Movies', 'movies', 0), (2, 'TV', 'tv', 0)").run();
const idle = async () => { do await new Promise((r) => setTimeout(r, 10)); while (meta.lookupState.running); };

test('matching wants the title and the year to fit', () => {
  const m = (t, y, r) => meta.bestMatch(t, y, r)?.id;
  assert.equal(m('The Thing', 1982, [{ id: 1, title: 'Thing-Fish', year: 1982 }, { id: 2, title: 'The Thing', year: 2011 }, { id: 3, title: 'The Thing', year: 1982 }]), 3);
  assert.equal(m('Heat', 1986, [{ id: 1, title: 'Heat', year: 1995 }]), undefined);
  assert.equal(m('Heat', 1996, [{ id: 1, title: 'Heat', year: 1995 }]), 1, 'a year off by one is fine');
  assert.equal(m('Fast and Furious', null, [{ id: 1, title: 'Fast & Furious', year: 2009 }]), 1);
  assert.equal(m('Amelie', 2001, [{ id: 1, title: 'Le Fabuleux Destin', original: 'Amélie', year: 2001 }]), 1);
  assert.equal(m('Das Boot', 1981, [{ id: 1, title: 'The Boat', year: 1981 }]), 1, 'the only result, same year: another language');
  assert.equal(m('Home Videos 2019', null, [{ id: 1, title: 'Home', year: 2015 }]), undefined);
  assert.deepEqual(meta.idsInPath('/m/Heat (1995) {tmdb-949}/Heat.mkv'), { tmdb: '949', imdb: null });
  assert.deepEqual(meta.idsInPath('/m/Heat (1995) [imdbid-tt0113277].mkv'), { tmdb: null, imdb: 'tt0113277' });
});

test('without a key: movies from Wikipedia, shows from TVmaze', async () => {
  const movie = add({ type: 'movie', title: 'Heat', year: 1995 });
  const other = add({ type: 'movie', title: 'My Holiday' });
  const show = add({ library_id: 2, type: 'series', title: 'Game of Thrones' });
  const season = add({ library_id: 2, type: 'season', title: 'Season 1', parent_id: show, index_number: 1 });
  const ep = add({ library_id: 2, type: 'episode', title: 'Episode 1', parent_id: season, index_number: 1 });
  const chan = add({ library_id: 2, type: 'series', title: 'Game of Tools', genres: 'YouTube' });
  meta.queueLookup([1, 2]);
  await idle();
  assert.equal(row(movie).match, 'wikipedia:4');
  assert.ok(fs.existsSync(row(movie).poster));
  assert.deepEqual([row(other).match, row(other).tmdb_id, row(other).poster], [null, 0, null]);
  const s = row(show);
  assert.deepEqual([s.match, s.overview, s.genres, s.people, s.year], ['tvmaze:82', 'Seven & kingdoms.', 'Drama, Fantasy', 'Sean Bean', 2011]);
  assert.ok(s.poster && s.backdrop && row(season).poster);
  assert.deepEqual([row(ep).title, row(ep).overview], ['Winter Is Coming', 'Ned.']);
  assert.ok(row(ep).poster);
  assert.equal(row(chan).tmdb_id, null, 'YouTube channels are left alone');

  // A title that wasn't found isn't asked for on every scan, only later or on request.
  calls.length = 0;
  meta.queueLookup([1]);
  await idle();
  assert.equal(calls.length, 0);
  meta.queueLookup([1], true);
  await idle();
  assert.ok(calls.length > 0);
});

test('a TMDB key: everything matched without one is looked up again', async () => {
  setSetting('tmdb_key', KEY);
  busy = 1; // "too many requests" once: waits and goes on
  meta.relookup();
  await idle();
  const m = q("SELECT * FROM items WHERE title = 'Heat'").get();
  assert.deepEqual([m.match, m.tmdb_id, m.genres, m.people], ['tmdb:949', 949, 'Crime', 'Al Pacino']);
  assert.match(m.poster, /tmdb-m949/);
  assert.equal(q("SELECT match FROM items WHERE title = 'Game of Thrones'").get().match, 'tvmaze:82', 'TMDB had nothing: TVmaze still does');
});

test('own artwork and .nfo text stay; only gaps are filled', async () => {
  const mine = path.join(tmp, 'mine.jpg');
  fs.writeFileSync(mine, 'x');
  const id = add({ type: 'movie', title: 'Heat', year: 1995, tmdb_id: 0, overview: 'My words', genres: 'Mine', backdrop: mine });
  meta.queueLookup([1]);
  await idle();
  const r = row(id);
  assert.deepEqual([r.overview, r.genres, r.backdrop, r.people], ['My words', 'Mine', mine, 'Al Pacino']);
  assert.match(r.poster, /tmdb-m949/);
});

test('episodes without a title in their name get one, also in shows with their own .nfo', async () => {
  const show = add({ library_id: 2, type: 'series', title: 'Game of Thrones', year: 2011, tmdb_id: 0, overview: 'From my .nfo', poster: null });
  const season = add({ library_id: 2, type: 'season', title: 'Season 1', parent_id: show, index_number: 1 });
  const own = path.join(tmp, 'own.jpg');
  fs.writeFileSync(own, 'x');
  q('UPDATE items SET poster = ? WHERE id = ?').run(own, show);
  const ep = (title, path_) => add({ library_id: 2, type: 'episode', title, parent_id: season, index_number: 1, parent_index: 1, path: path_, duration: 100 });
  const bare = ep('Episode 1', '/tv/got/GoT S01E01.mkv');
  meta.queueLookup([2]);
  await idle();
  assert.equal(row(bare).title, 'Winter Is Coming');
  assert.deepEqual([row(show).overview, row(show).poster, row(show).match], ['From my .nfo', own, 'tvmaze:82']);
  // The file changes and is read again: its name is back without a rescan of everything.
  q("UPDATE items SET title = 'Episode 1', tmdb_id = NULL WHERE id = ?").run(bare);
  meta.queueLookup([2]);
  await idle();
  assert.equal(row(bare).title, 'Winter Is Coming');
  // A title in the file name stays.
  const named = ep('My Cut', '/tv/got/GoT S01E01 - My Cut.mkv');
  meta.queueLookup([2]);
  await idle();
  assert.equal(row(named).title, 'My Cut');
});

test('correcting a wrong match, and choosing artwork', async () => {
  const id = add({ type: 'movie', title: 'The Thing', year: 1982 });
  await meta.lookupItem(row(id));
  assert.equal(row(id).match, 'tmdb:3');
  const hits = await meta.searchMatches(row(id), 'Heat', null);
  assert.deepEqual(hits.filter((h) => h.source === 'tmdb').map((h) => h.id), ['949', '11']);
  await meta.chooseMatch(row(id), 'tmdb', '949');
  assert.deepEqual([row(id).match, row(id).year, row(id).overview, row(id).genres], ['tmdb:949', 1995, 'Cops and robbers.', 'Crime']);
  await assert.rejects(meta.chooseMatch(row(id), 'tvmaze', '82'));
  await assert.rejects(meta.chooseMatch(row(id), 'tmdb', '../x'));
  const o = await meta.artworkOptions({ ...row(id), title: 'Heat' });
  assert.match(o.poster[0].url, /w780\/b\.jpg/, 'a poster with its title on it first');
  assert.equal(o.poster.at(-1).source, 'Wikipedia');
  assert.equal(o.backdrop.length, 1);
  assert.equal(o.match.title, 'Heat');
});

test('when the internet is down nothing is marked as not found', async () => {
  const id = add({ type: 'movie', title: 'The Thing', year: 1982 });
  down = true;
  meta.queueLookup([1]);
  await idle();
  assert.equal(row(id).tmdb_id, null);
  assert.ok(meta.lookupState.lastError);
  down = false;
  meta.queueLookup([1]);
  await idle();
  assert.equal(row(id).match, 'tmdb:3');
  assert.equal(meta.lookupState.lastError, null);
});

test('"slow down" stops everything at that source, keeps what was not done, and goes on later', async () => {
  const { restingUntil, wake } = await import('../src/polite.js');
  const ids = Array.from({ length: 12 }, () => add({ type: 'movie', title: 'Heat', year: 1995 }));
  busy = 99;
  calls.length = 0;
  meta.queueLookup([1]);
  await idle();
  busy = 0;
  assert.ok(calls.length <= 6, `${calls.length} requests before stopping`);
  assert.ok(restingUntil('TMDB') > Date.now());
  assert.match(meta.lookupState.paused, /TMDB asked Silo to slow down/);
  assert.ok(ids.every((id) => row(id).tmdb_id === null && row(id).match === null), 'not marked as missing, and not matched somewhere worse');
  calls.length = 0;
  meta.queueLookup([1], true);
  await idle();
  assert.equal(calls.length, 0, 'not even when someone presses the button');
  await assert.rejects(meta.refreshItem(row(ids[0])), /slow down/);
  wake('TMDB');
  meta.queueLookup([1]);
  await idle();
  assert.ok(ids.every((id) => row(id).match === 'tmdb:949' && row(id).poster));
  assert.equal(meta.lookupState.paused, null);
});

test('turned off, Silo asks nobody', async () => {
  setSetting('tmdb_key', '');
  setSetting('free_sources', '0');
  add({ type: 'movie', title: 'Heat', year: 1995 });
  calls.length = 0;
  meta.queueLookup([1, 2], true);
  await idle();
  assert.equal(calls.length, 0);
});
