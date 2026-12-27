// Bugs that were found once and must not come back. Stand-ins for ffmpeg and ffprobe, so no media files are needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-reg-'));
const script = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, `#!/bin/sh\n${text}\n`, { mode: 0o755 }); return f; };
process.env.SILO_DATA_DIR = path.join(tmp, 'data');
// Writes its output in two halves, like the real one does with a big file.
process.env.SILO_FFMPEG = script('ffmpeg', 'for out; do :; done\nprintf half > "$out"\nsleep 0.6\nprintf done >> "$out"');
process.env.SILO_FFPROBE = script('ffprobe', `echo '{"format":{"duration":"1200","format_name":"matroska,webm"},"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}'`);
const { createServer } = await import('../src/server.js');
const { q } = await import('../src/db.js');
const { createUser } = await import('../src/auth.js');
const { scanLibrary, hooks } = await import('../src/scanner.js');
const { subtitleFile, imageFor } = await import('../src/stream.js');
const { refreshWatchers, stopWatchers, watchState } = await import('../src/watcher.js');
hooks.lookup = () => {};
hooks.warm = () => {};

let server;
let base;
let token;
const call = async (p, method = 'GET', body) => (await fetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const touch = (...p) => { const f = path.join(tmp, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(Math.random())); return f; };
const library = (name, type, dir) => Number(q('INSERT INTO libraries (name, type, paths, created_at) VALUES (?, ?, ?, 0)').run(name, type, JSON.stringify([path.join(tmp, dir)])).lastInsertRowid);
const item = (title) => q('SELECT * FROM items WHERE title = ?').get(title);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  createUser('admin', 'password123', true);
  token = (await call('/api/login', 'POST', { username: 'admin', password: 'password123', device: 'test' })).token;
});
after(() => { stopWatchers(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('someone asking while a file is being made waits for the whole file', async () => {
  const it = { id: 900, mtime: 1, type: 'movie', path: '/x.mkv', video_codec: 'h264', duration: 100, streams: JSON.stringify({ subtitles: [{ text: true }] }) };
  for (const make of [() => subtitleFile(it, 'embedded', 0), () => imageFor(it, 'poster', 0)]) {
    const first = make();
    await wait(250);
    assert.equal(fs.readFileSync(await make(), 'utf8'), 'halfdone');
    assert.equal(await first, await make());
  }
});

test('a show with a hidden duplicate can be watched to the end', async () => {
  const lib = library('Dups', 'tv', 'dups');
  touch('dups', 'Twice', 'Twice S01E01 720p.mkv');
  touch('dups', 'Twice', 'Twice S01E01 1080p.mkv');
  await scanLibrary(lib);
  assert.equal(q('SELECT COUNT(*) AS n FROM items WHERE library_id = ? AND dup_of IS NOT NULL').get(lib).n, 1);
  await call(`/api/items/${item('Twice').id}/played`, 'POST', {});
  assert.equal((await call(`/api/libraries/${lib}/items?watched=watched`)).total, 1);
  assert.equal((await call(`/api/libraries/${lib}/items?watched=unwatched`)).total, 0);
});

test('undoing the edits of a show brings back its own title and plot', async () => {
  const lib = library('Shows', 'tv', 'shows');
  touch('shows', 'Old Barn', 'Season 1', 'Old Barn S01E01.mkv');
  await scanLibrary(lib);
  const id = item('Old Barn').id;
  await call(`/api/items/${id}/metadata`, 'PUT', { title: 'Wrong Name', overview: 'Made up' });
  q("UPDATE items SET tmdb_id = 7, match = 'tmdb:7', lookup_at = ? WHERE id = ?").run(Date.now(), id);
  await call(`/api/items/${id}/metadata`, 'DELETE');
  for (let i = 0; i < 40 && item('Wrong Name'); i++) await wait(50);
  const now = q('SELECT * FROM items WHERE id = ?').get(id);
  assert.equal(now.title, 'Old Barn');
  assert.equal(now.overview, null);
  assert.equal(now.lookup_at, null); // its poster is fetched again now, not in two weeks
});

test('subtitles with an ending in capitals keep their language', async () => {
  const lib = library('Films', 'movies', 'films');
  touch('films', 'Plain', 'Plain.mkv');
  touch('films', 'Plain', 'Plain.SRT');
  touch('films', 'Tagged', 'Tagged.mkv');
  touch('films', 'Tagged', 'Tagged.de.SRT');
  await scanLibrary(lib);
  const lang = (t) => JSON.parse(item(t).streams).external.map((s) => s.language);
  assert.deepEqual([lang('Plain'), lang('Tagged')], [[null], ['de']]);
});

test('a folder that comes back is no longer listed as a problem', () => {
  const lib = library('Drive', 'movies', 'drive');
  const mine = () => watchState.errors.filter((e) => e.key.startsWith(`${lib}:`)).length;
  refreshWatchers();
  assert.equal(mine(), 1);
  fs.mkdirSync(path.join(tmp, 'drive'));
  refreshWatchers();
  assert.equal(mine(), 0);
});

test('converters stop with Silo, also paused ones', () => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `
    import { spawn } from 'node:child_process';
    const { active } = await import(${JSON.stringify(path.join(SRC, 'stream.js'))});
    const p = spawn('sleep', ['60'], { stdio: 'ignore' }); active.add(p); p.kill('SIGSTOP');
    console.log(p.pid); setTimeout(() => process.exit(0), 100);`], { encoding: 'utf8', env: { ...process.env, SILO_DATA_DIR: path.join(tmp, 'other') } });
  const pid = Number(r.stdout.trim());
  assert.ok(pid > 0, r.stderr);
  // Gone, or dead and waiting to be cleaned up by the system.
  let state = 'gone';
  try { state = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1][0]; } catch { /* gone */ }
  if (state !== 'gone' && state !== 'Z') process.kill(pid, 'SIGKILL');
  assert.match(state, /gone|Z/);
});
