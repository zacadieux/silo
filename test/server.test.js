// End-to-end: start the server on a temp data dir, scan generated media, stream it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-test-'));
process.env.SILO_DATA_DIR = path.join(tmp, 'data');
const media = path.join(tmp, 'media');
let server;
let base;
let token;

const call = async (p, { method = 'GET', body } = {}) => {
  const res = await fetch(base + p, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer() };
};

const waitScan = async () => {
  for (let i = 0; i < 100; i++) {
    const s = (await call('/api/scan/status')).data;
    if (!s.running && !s.queue.length) return;
    await new Promise((r) => setTimeout(r, 100));
  }
};

before(async () => {
  if (!hasFfmpeg) return;
  const ff = (...a) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  fs.mkdirSync(path.join(media, 'movies', 'Test Movie (2020)'), { recursive: true });
  fs.mkdirSync(path.join(media, 'tv', 'Show', 'Season 1'), { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(media, 'movies', 'Test Movie (2020)', 'Test Movie (2020).mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', path.join(media, 'tv', 'Show', 'Season 1', 'Show S01E01.mkv'));
  // Two movies in one NFO collection
  for (const [name, year] of [['Saga One', 2001], ['Saga Two', 2003]]) {
    const dir = path.join(media, 'movies', `${name} (${year})`);
    fs.mkdirSync(dir, { recursive: true });
    ff('-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=24', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, `${name} (${year}).mp4`));
    fs.writeFileSync(path.join(dir, 'movie.nfo'), `<movie><title>${name}</title><plot>Part of the saga.</plot><set><name>The Saga</name></set></movie>`);
  }
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  (await import('../src/watcher.js')).stopWatchers();
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('setup, scan, browse, stream', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const setup = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'secret' }) });
  token = (await setup.json()).token;
  assert.ok(token);
  assert.equal((await fetch(base + '/api/me')).status, 401);

  assert.equal((await call('/api/libraries', { method: 'POST', body: { name: 'M', type: 'movies', paths: [path.join(media, 'movies')] } })).status, 200);
  assert.equal((await call('/api/libraries', { method: 'POST', body: { name: 'T', type: 'tv', paths: [path.join(media, 'tv')] } })).status, 200);
  await waitScan();

  const movies = (await call('/api/libraries/1/items')).data;
  assert.equal(movies.total, 3);
  const tm = movies.items.find((m) => m.title === 'Test Movie');
  assert.equal(tm.year, 2020);
  const movie = (await call(`/api/items/${tm.id}`)).data;
  assert.equal(movie.playback.mode, 'direct');

  const shows = (await call('/api/libraries/2/items')).data;
  assert.equal(shows.items[0].title, 'Show');
  const ep = (await call(`/api/libraries/2/items?type=episode`)).data.items[0];
  const epInfo = (await call(`/api/items/${ep.id}`)).data;
  assert.equal(epInfo.playback.mode, 'remux');

  const range = await fetch(`${base}/api/items/${movie.id}/stream`, { headers: { authorization: `Bearer ${token}`, range: 'bytes=0-99' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 100);

  const pb = (await call(`/api/items/${ep.id}/playback?start=2`)).data;
  assert.equal(pb.method, 'remux');
  const tc = await call(pb.url);
  assert.equal(tc.status, 200);
  assert.ok(tc.data.byteLength > 1000);

  const prog = (await call(`/api/items/${movie.id}/progress`, { method: 'POST', body: { position: 5.8 } })).data;
  assert.equal(prog.played, true);
});

test('collections, playlists and signed links', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const cols = (await call('/api/libraries/1/collections')).data;
  assert.deepEqual(cols.map((c) => [c.name, c.count]), [['The Saga', 2]]);
  const inSaga = (await call('/api/libraries/1/items?collection=The%20Saga&sort=oldest')).data.items.map((i) => i.title);
  assert.deepEqual(inSaga, ['Saga One', 'Saga Two']);

  const series = (await call('/api/libraries/2/items')).data.items[0];
  const pl = (await call('/api/playlists', { method: 'POST', body: { name: 'Mix', itemIds: [series.id] } })).data;
  assert.equal(pl.added, 1);
  const sagaIds = (await call('/api/libraries/1/items?collection=The%20Saga')).data.items.map((i) => i.id);
  await call(`/api/playlists/${pl.id}/items`, { method: 'POST', body: { itemIds: sagaIds } });
  let full = (await call(`/api/playlists/${pl.id}`)).data;
  assert.equal(full.count, 3);
  await call(`/api/playlists/${pl.id}`, { method: 'PUT', body: { order: [...full.items].reverse().map((i) => i.entryId) } });
  full = (await call(`/api/playlists/${pl.id}`)).data;
  assert.equal(full.items[2].type, 'episode');
  await call(`/api/playlists/${pl.id}/items/${full.items[0].entryId}`, { method: 'DELETE' });
  assert.equal((await call(`/api/playlists/${pl.id}`)).data.count, 2);

  // Signed link works with no cookie or token, only for that item, and not when tampered with.
  const pb = (await call(`/api/items/${sagaIds[0]}/playback`)).data;
  assert.equal((await fetch(base + pb.shareUrl, { headers: { range: 'bytes=0-9' } })).status, 206);
  assert.equal((await fetch(base + pb.shareUrl.replace(`/items/${sagaIds[0]}/`, `/items/${sagaIds[1]}/`))).status, 401);
  assert.equal((await fetch(base + pb.shareUrl.replace(/sig=./, 'sig=x'))).status, 401);
  assert.equal((await fetch(base + `/api/items/${sagaIds[0]}?` + pb.shareUrl.split('?')[1])).status, 401);

  // Now playing
  await call(`/api/items/${sagaIds[0]}/progress`, { method: 'POST', body: { position: 1, state: 'playing', method: 'direct' } });
  const act = (await call('/api/activity')).data.sessions;
  assert.equal(act[0].title, 'Saga One');
  await call(`/api/items/${sagaIds[0]}/progress`, { method: 'POST', body: { position: 1, state: 'stopped' } });
  assert.equal((await call('/api/activity')).data.sessions.length, 0);
});

test('adaptive streaming, previews and backup', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const id = (await call('/api/libraries/1/items')).data.items.find((m) => m.title === 'Test Movie').id;
  const pb = (await call(`/api/items/${id}/playback?mode=hls&s=t1`)).data;
  assert.equal(pb.method, 'hls');
  const master = new TextDecoder().decode((await call(pb.url)).data);
  assert.match(master, /240\/index\.m3u8\?s=t1/);
  // Signed playlist works without auth, like a cast device would fetch it.
  const variantPath = master.split('\n').find((l) => l.startsWith('240/'));
  const media = await (await fetch(`${base}/api/items/${id}/hls/${variantPath}`)).text();
  assert.match(media, /#EXT-X-ENDLIST/);
  const seg0 = media.split('\n').find((l) => l.startsWith('0.ts'));
  const seg = await fetch(`${base}/api/items/${id}/hls/240/${seg0}`);
  assert.equal(seg.status, 200);
  assert.equal(seg.headers.get('content-type'), 'video/mp2t');
  assert.ok((await seg.arrayBuffer()).byteLength > 1000);
  await call('/api/hls/stop', { method: 'POST', body: { s: 't1' } });

  const pv = await fetch(`${base}/api/items/${id}/preview?t=3`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(pv.status, 200);
  assert.equal(pv.headers.get('content-type'), 'image/jpeg');

  const bk = await fetch(`${base}/api/backup`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(bk.status, 200);
  const head = Buffer.from(await bk.arrayBuffer()).subarray(0, 15).toString();
  assert.equal(head, 'SQLite format 3');
});

test('library access limits what a user sees', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const created = await call('/api/users', { method: 'POST', body: { username: 'kid', password: 'pass1', libraryIds: [2] } });
  assert.equal(created.status, 200);
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'kid', password: 'pass1' }) });
  const kid = (await login.json()).token;
  const as = (p) => fetch(base + p, { headers: { authorization: `Bearer ${kid}` } });
  assert.deepEqual((await (await as('/api/libraries')).json()).map((l) => l.id), [2]);
  assert.equal((await as('/api/libraries/1/items')).status, 404);
  const movieId = (await call('/api/libraries/1/items')).data.items[0].id;
  assert.equal((await as('/api/playlists')).status, 200);
  assert.equal((await as(`/api/items/${movieId}`)).status, 404);
  assert.equal((await as(`/api/items/${movieId}/stream`)).status, 404);
  assert.equal((await (await as('/api/search?q=Test')).json()).results.length, 0);
  assert.equal((await as('/api/users')).status, 403);
});

test('sign-in rate limit', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const attempt = () => fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'wrong' }) });
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await attempt()).status);
  assert.equal(codes[0], 401);
  assert.equal(codes[10], 429);
});

test('unplugged drive keeps items', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const moved = path.join(tmp, 'moved');
  fs.renameSync(path.join(media, 'movies'), moved);
  fs.mkdirSync(path.join(media, 'movies')); // empty mount point, like an unplugged drive
  await call('/api/libraries/1/scan', { method: 'POST', body: {} });
  await waitScan();
  assert.equal((await call('/api/libraries/1/items')).data.total, 3);
  const lib = (await call('/api/libraries')).data.find((l) => l.id === 1);
  assert.equal(lib.offline.length, 1);
});
