// Server features that don't need media files: bad addresses, similar titles, genres, specials, preferences and backups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-lib-'));
process.env.SILO_DATA_DIR = tmp;
process.env.SILO_BACKUP_KEEP = '2';
const { createServer } = await import('../src/server.js');
const { q, setSetting } = await import('../src/db.js');
const { createUser } = await import('../src/auth.js');
const backup = await import('../src/backup.js');

let server;
let port;
let token;
const call = async (p, { method = 'GET', body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
};
let n = 0;
const add = (lib, type, title, extra = {}) => {
  const r = { library_id: lib, type, title, sort_title: title, key: `k${++n}`, added_at: n, ...extra };
  return Number(q(`INSERT INTO items (${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`).run(...Object.values(r)).lastInsertRowid);
};
const ids = {};

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  createUser('admin', 'password123', true);
  const lib = (name, type) => Number(q('INSERT INTO libraries (name, type, created_at) VALUES (?, ?, 0)').run(name, type).lastInsertRowid);
  ids.movies = lib('Movies', 'movies');
  ids.tv = lib('TV', 'tv');
  ids.heist = add(ids.movies, 'movie', 'Heist One', { genres: 'Crime, Drama', people: 'Ada Quill, Bo Reed', year: 2001 });
  ids.heist2 = add(ids.movies, 'movie', 'Heist Two', { genres: 'Crime, Drama', people: 'Ada Quill', year: 2003 });
  ids.drama = add(ids.movies, 'movie', 'Quiet House', { genres: 'Drama', year: 1980 });
  ids.adult = add(ids.movies, 'movie', 'Late Night', { genres: 'Crime, Thriller', rating_level: 4 });
  add(ids.movies, 'movie', 'Big Tears', { genres: 'Melodrama' });
  add(ids.movies, 'movie', 'Space 100%', { genres: 'Sci-Fi' });
  // A show whose specials (season 0) sort first by number.
  ids.show = add(ids.tv, 'series', 'Show', { genres: 'Drama' });
  for (const [s, eps] of [[0, 2], [1, 2]]) {
    const sid = add(ids.tv, 'season', s ? `Season ${s}` : 'Specials', { parent_id: ids.show, index_number: s, sort_title: String(s).padStart(4, '0') });
    for (let e = 1; e <= eps; e++) ids[`s${s}e${e}`] = add(ids.tv, 'episode', `Ep ${s}x${e}`, { parent_id: sid, index_number: e, parent_index: s, sort_title: `${String(s).padStart(4, '0')}-${String(e).padStart(5, '0')}` });
  }
  token = (await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'password123', device: 'test' } })).data.token;
});
after(() => server.close());

test('malformed addresses get a 400 and the server keeps running', async () => {
  const raw = (line) => new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`GET ${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let out = '';
    s.on('data', (d) => { out += d; }).on('end', () => resolve(Number(out.split(' ')[1]))).on('error', reject);
  });
  for (const bad of ['/%E0%A4%A', '/api/items/%E0%A4%A', '//', '/api/%']) assert.equal(await raw(bad), 400, bad);
  assert.equal((await call('/api/status')).status, 200);
});

test('more like this: shared genres and cast, never beyond what a kids profile may see', async () => {
  const titles = async () => (await call(`/api/items/${ids.heist}/similar`)).data.items.map((i) => i.title);
  assert.deepEqual(await titles(), ['Heist Two', 'Quiet House', 'Late Night']);
  assert.deepEqual((await call(`/api/items/${ids.s1e1}/similar`)).data.items, []);
  const kid = (await call('/api/profiles', { method: 'POST', body: { name: 'Kid', kid: true, maxLevel: 1, allowUnrated: true } })).data;
  token = (await call(`/api/profiles/${kid.id}/select`, { method: 'POST', body: {} })).data.token || token;
  assert.equal((await call('/api/me')).data.kid, true);
  assert.deepEqual(await titles(), ['Heist Two', 'Quiet House']);
  assert.ok(!(await call(`/api/libraries/${ids.movies}/genres`)).data.some((g) => g.name === 'Thriller'));
  token = (await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'password123', device: 'test2' } })).data.token;
});

test('the search key follows new, renamed and hand-edited titles', async () => {
  const find = async (t) => (await call(`/api/search?q=${encodeURIComponent(t)}`)).data.results.map((r) => r.id);
  const lib = q("SELECT library_id AS id FROM items WHERE type = 'movie' LIMIT 1").get().id;
  const id = add(lib, 'movie', 'Amélie: Zebra');
  assert.deepEqual(await find('zebra amelie'), [id]);
  q('UPDATE items SET title = ? WHERE id = ?').run('Quagga', id);
  assert.deepEqual(await find('zebra'), []);
  assert.deepEqual(await find('quagga'), [id]);
  q('UPDATE items SET overrides = ? WHERE id = ?').run(JSON.stringify({ title: 'Okapi' }), id);
  assert.deepEqual(await find('okapi'), [id]);
  q('UPDATE items SET title = ? WHERE id = ?').run('Quagga', id); // a rescan: the hand-edited title stays
  assert.deepEqual(await find('okapi'), [id]);
  assert.deepEqual(await find('quagga'), []);
  q('DELETE FROM items WHERE id = ?').run(id);
});

test('a YouTube channel lists its newest first, other shows stay in order', async () => {
  const lib = q("SELECT library_id AS id FROM items WHERE type = 'series' LIMIT 1").get().id;
  const show = add(lib, 'series', 'Chan', { genres: 'YouTube' });
  const seasons = [2025, 2026].map((y) => add(lib, 'season', `Season ${y}`, { parent_id: show, index_number: y, sort_title: String(y) }));
  const eps = [1, 2, 3].map((e) => add(lib, 'episode', `E${e}`, { parent_id: seasons[1], index_number: e, parent_index: 2026, sort_title: `000${e}` }));
  assert.deepEqual((await call(`/api/items/${show}`)).data.children.map((c) => c.id), [seasons[1], seasons[0]]);
  assert.deepEqual((await call(`/api/items/${seasons[1]}`)).data.children.map((c) => c.id), eps.toReversed());
  // Autoplay from the top of that list: on to the older ones, never back to one that was just watched.
  const next = async (id) => (await call(`/api/items/${id}`)).data.next?.id ?? null;
  const done = (id) => call(`/api/items/${id}/played`, { method: 'POST', body: { played: true } });
  assert.equal(await next(eps[0]), eps[1]); // from the oldest: forward
  assert.equal(await next(eps[2]), eps[1]);
  await done(eps[2]);
  assert.equal(await next(eps[1]), eps[0]);
  await done(eps[1]);
  assert.equal(await next(eps[0]), null); // all watched
  await done(eps[0]);
  assert.equal(await next(eps[0]), eps[1]); // watching it all again
  q("UPDATE items SET genres = 'Drama' WHERE id = ?").run(show);
  assert.deepEqual((await call(`/api/items/${seasons[1]}`)).data.children.map((c) => c.id), eps);
  q('DELETE FROM items WHERE id = ?').run(show);
});

test('genre filter matches whole genres; % is a plain character', async () => {
  const list = async (qs) => (await call(`/api/libraries/${ids.movies}/items?${qs}`)).data.items.map((i) => i.title);
  assert.deepEqual(await list('genre=Drama'), ['Heist One', 'Heist Two', 'Quiet House']);
  assert.deepEqual(await list('q=%25'), ['Space 100%']);
});

test('shows start at season 1, specials come last', async () => {
  const s = (await call(`/api/items/${ids.show}`)).data;
  assert.equal(s.nextUp.id, ids.s1e1);
  assert.deepEqual(s.children.map((c) => c.title), ['Season 1', 'Specials']);
  assert.equal((await call(`/api/items/${ids.s0e1}`)).data.next.id, ids.s0e2);
  assert.equal((await call(`/api/items/${ids.s0e2}`)).data.next, null, 'the last special does not lead into season 1');
  assert.equal((await call(`/api/items/${ids.s1e1}`)).data.next.id, ids.s1e2);
});

test('subtitles can be moved earlier or later', async () => {
  const { shiftVtt } = await import('../src/api.js');
  const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.500 line:80%\nFirst\n\n2\n01:00:59.900 --> 01:01:03.000\nSecond at 00:01.000\n';
  assert.equal(shiftVtt(vtt, 0.25), 'WEBVTT\n\n00:00:01.250 --> 00:00:02.750 line:80%\nFirst\n\n2\n01:01:00.150 --> 01:01:03.250\nSecond at 00:01.000\n');
  const early = shiftVtt(vtt, -2);
  assert.match(early, /00:00:00\.000 --> 00:00:00\.500/);
  assert.ok(!shiftVtt(vtt, -3).includes('First'));
});

test('preferences: a TV app that sends only languages keeps the autoplay choice', async () => {
  assert.equal((await call('/api/me')).data.prefs.autoplayNext, true);
  await call('/api/me/prefs', { method: 'PUT', body: { autoplayNext: false } });
  const p = (await call('/api/me/prefs', { method: 'PUT', body: { audioLanguage: 'fre', subtitleLanguage: '', subtitleMode: 'off' } })).data;
  assert.deepEqual([p.autoplayNext, p.audioLanguage, p.subtitleMode], [false, 'fre', 'off']);
});

test('backups: daily when due, rotated, usable, downloadable by admins only', async () => {
  setSetting('marker', 'kept');
  const first = backup.backupIfDue();
  assert.match(first, /-daily\.db$/);
  assert.equal(backup.backupIfDue(), null, 'only one a day');
  const file = path.join(backup.backupDir, first);
  assert.equal(fs.statSync(file).mode & 0o077, 0, 'private to the server');
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare("SELECT value FROM settings WHERE key = 'marker'").get().value, 'kept');
  copy.close();
  // Two older ones: with SILO_BACKUP_KEEP=2 the oldest goes when a new one is made.
  for (const d of ['20260101', '20260102']) {
    const f = path.join(backup.backupDir, `silo-${d}-000000-daily.db`);
    fs.writeFileSync(f, 'old');
    fs.utimesSync(f, new Date(`${d.slice(0, 4)}-01-${d.slice(6)}`), new Date(`${d.slice(0, 4)}-01-${d.slice(6)}`));
  }
  fs.utimesSync(file, new Date(Date.now() - 2 * 86400_000), new Date(Date.now() - 2 * 86400_000));
  await new Promise((r) => setTimeout(r, 1100)); // names carry seconds
  backup.backupIfDue();
  let list = (await call('/api/backups')).data.backups;
  assert.equal(list.length, 2);
  assert.ok(list.some((b) => b.name === first));
  list = (await call('/api/backups', { method: 'POST', body: {} })).data.backups;
  assert.equal(list[0].kind, 'manual');
  const dl = await call(`/api/backups/${list[0].name}`);
  assert.equal(dl.data.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await call('/api/backups/..%2Fsilo.db')).status, 404);
  assert.equal((await call(`/api/backups/${list[0].name}`, { method: 'DELETE' })).data.backups.length, 2);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/backups`)).status, 401);
});
