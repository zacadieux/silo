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
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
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
  assert.equal(movies.total, 1);
  assert.equal(movies.items[0].title, 'Test Movie');
  assert.equal(movies.items[0].year, 2020);
  const movie = (await call(`/api/items/${movies.items[0].id}`)).data;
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

test('unplugged drive keeps items', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const moved = path.join(tmp, 'moved');
  fs.renameSync(path.join(media, 'movies'), moved);
  fs.mkdirSync(path.join(media, 'movies')); // empty mount point, like an unplugged drive
  await call('/api/libraries/1/scan', { method: 'POST', body: {} });
  await waitScan();
  assert.equal((await call('/api/libraries/1/items')).data.total, 1);
  const lib = (await call('/api/libraries')).data.find((l) => l.id === 1);
  assert.equal(lib.offline.length, 1);
});
