// Scanning real files: renames keep history, read errors don't delete anything, old subtitle encodings, HDR.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const have = (cmd) => spawnSync(cmd, ['-version']).status === 0;
const skip = have('ffmpeg') && have('ffprobe') ? false : 'ffmpeg not installed';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-scan-'));
process.env.SILO_DATA_DIR = path.join(tmp, 'data');
const { createServer } = await import('../src/server.js');
const { q } = await import('../src/db.js');
const { createUser } = await import('../src/auth.js');
const { scanLibrary, scanProblems } = await import('../src/scanner.js');
const { fold } = await import('../src/fold.js');
const { legacyText } = await import('../src/charset.js');

const media = path.join(tmp, 'movies');
const f = (...p) => path.join(media, ...p);
let server;
let base;
let token;
let lib;
const call = async (p, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(base + p, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, data: res.headers.get('content-type')?.includes('json') ? JSON.parse(buf) : null };
};
const item = (title) => q('SELECT * FROM items WHERE title = ?').get(title);
const clip = (out, color = 'red', extra = []) => {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:size=160x90:rate=10:duration=2`, ...extra, out]);
};

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  createUser('admin', 'password123', true);
  token = (await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'password123', device: 'test' } })).data.token;
  if (skip) return;
  clip(f('Old Name (2001)', 'Old Name (2001).mkv'));
  clip(f('Steady (2002)', 'Steady (2002).mkv'), 'blue');
  fs.writeFileSync(f('Steady (2002)', 'Steady (2002).fr.srt'), Buffer.from('1\n00:00:00,200 --> 00:00:01,500\nCaf\xe9 d\xe9j\xe0 vu\n', 'latin1'));
  lib = Number(q('INSERT INTO libraries (name, type, paths, created_at) VALUES (?, ?, ?, 0)').run('Movies', 'movies', JSON.stringify([media])).lastInsertRowid);
  await scanLibrary(lib);
});
after(() => { server.close(); server.closeAllConnections(); });

test('a renamed or moved file keeps its item, history and favorites', { skip }, async () => {
  const id = item('Old Name').id;
  await call(`/api/items/${id}/played`, { method: 'POST', body: { played: true } });
  await call(`/api/items/${id}/favorite`, { method: 'PUT', body: {} });
  fs.mkdirSync(f('New Name (2001)'));
  fs.renameSync(f('Old Name (2001)', 'Old Name (2001).mkv'), f('New Name (2001)', 'New Name (2001).mkv'));
  const r = await scanLibrary(lib);
  assert.deepEqual([r.moved, r.added, r.removed], [1, 0, 0]);
  const now = (await call(`/api/items/${id}`)).data;
  assert.deepEqual([now.title, now.played, now.favorite], ['New Name', true, true]);
});

test('a copy of a file is a new item, not a move', { skip }, async () => {
  const src = f('New Name (2001)', 'New Name (2001).mkv');
  const st = fs.statSync(src);
  fs.mkdirSync(f('Copy (2001)'));
  fs.copyFileSync(src, f('Copy (2001)', 'Copy (2001).mkv'));
  fs.utimesSync(f('Copy (2001)', 'Copy (2001).mkv'), st.atime, st.mtime);
  const r = await scanLibrary(lib);
  assert.deepEqual([r.moved, r.added, r.removed], [0, 1, 0]);
});

test('a file that cannot be read is reported, and its item and history stay', { skip }, async () => {
  const id = item('Steady').id;
  await call(`/api/items/${id}/progress`, { method: 'POST', body: { position: 1 } });
  const file = f('Steady (2002)', 'Steady (2002).mkv');
  const good = fs.readFileSync(file);
  fs.writeFileSync(file, 'not a video any more');
  const r = await scanLibrary(lib);
  assert.deepEqual([r.failed, r.removed], [1, 0]);
  assert.equal(item('Steady').id, id);
  assert.equal(scanProblems.get(lib)[0].file, file);
  const { problems } = (await call('/api/health')).data;
  assert.equal(problems[0].library, 'Movies');
  assert.ok(!problems[0].error.includes('Command failed'), problems[0].error);
  fs.writeFileSync(file, good);
  await scanLibrary(lib);
  assert.deepEqual((await call('/api/health')).data.problems, []);
  assert.equal((await call(`/api/items/${id}`)).data.position, 1);
});

test('deleted files are still removed', { skip }, async () => {
  fs.rmSync(f('Copy (2001)'), { recursive: true });
  assert.equal((await scanLibrary(lib)).removed, 1);
});

test('of two files of the same movie one is hidden, with its history kept', { skip }, async () => {
  const first = q("SELECT id FROM items WHERE path LIKE '%Steady (2002)/%'").get().id;
  await call(`/api/items/${first}/played`, { method: 'POST', body: { played: true } });
  clip(f('Steady 2', 'Steady (2002) 1080p.mkv'), 'green');
  await scanLibrary(lib);
  const { duplicates, hidden } = (await call('/api/health')).data;
  assert.equal(duplicates.length, 0);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].title, 'Steady (2002)');
  assert.equal(hidden[0].hidden.length, 1);
  const list = async () => (await call(`/api/libraries/${lib}/items?limit=50`)).data.items.filter((i) => i.title === 'Steady');
  assert.equal((await list()).length, 1);
  assert.equal((await list())[0].played, true, 'watched stays watched, whichever file is shown');
  assert.equal((await call('/api/search?q=steady')).data.results.length, 1);
  const it = (await call(`/api/items/${hidden[0].kept.id}`)).data;
  assert.equal(it.copies.length, 2);

  await call(`/api/items/${hidden[0].hidden[0].id}/tidy`, { method: 'POST', body: { action: 'show-both' } });
  assert.equal((await list()).length, 2);
  await scanLibrary(lib);
  assert.equal((await list()).length, 2, 'a choice survives scans');
  await call(`/api/items/${hidden[0].hidden[0].id}/tidy`, { method: 'POST', body: { action: 'prefer' } });
  assert.deepEqual((await list()).map((i) => i.id), [hidden[0].hidden[0].id]);
  await call(`/api/items/${hidden[0].kept.id}/tidy`, { method: 'POST', body: { action: 'show-both' } });
});

test('subtitles in an old encoding are readable, and a corrected file is picked up', { skip }, async () => {
  const it = q("SELECT * FROM items WHERE path LIKE '%Steady (2002)/%'").get();
  const get = async () => (await call(`/api/items/${it.id}/subtitles/external/0.vtt`)).buf.toString('utf8');
  assert.match(await get(), /Café déjà vu/);
  const srt = f('Steady (2002)', 'Steady (2002).fr.srt');
  fs.writeFileSync(srt, '1\n00:00:00,200 --> 00:00:01,500\nCorrigé\n');
  fs.utimesSync(srt, new Date(), new Date(Date.now() + 5000));
  assert.match(await get(), /Corrigé/);
  assert.equal(legacyText(Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), 'rus'), 'Привет');
  assert.equal(legacyText(Buffer.from('plain'), 'en'), null);
});

test('HDR video is tone mapped when converted, and files scanned earlier are recognised', { skip }, async (t) => {
  if (!/ zscale /.test(execFileSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }))) return t.skip('no zscale');
  const file = f('Bright (2020)', 'Bright (2020).mkv');
  // Red at 203 nits, encoded the way HDR10 stores it.
  const made = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:size=160x90:rate=10:duration=2',
    '-vf', 'format=yuv420p10le,geq=lum=420:cb=418:cr=668', '-c:v', 'libx265', '-x265-params', 'log-level=none:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', file].map((a) => a), { cwd: (fs.mkdirSync(path.dirname(file), { recursive: true }), tmp) });
  if (made.status !== 0) return t.skip('no HDR encoder');
  await scanLibrary(lib);
  const it = item('Bright');
  const s = JSON.parse(it.streams);
  assert.equal(s.video.transfer, 'smpte2084');
  delete s.video.transfer; // as stored by Silo 0.10.0 and earlier
  q('UPDATE items SET streams = ? WHERE id = ?').run(JSON.stringify(s), it.id);
  const res = await call(`/api/items/${it.id}/transcode?mode=transcode`);
  assert.equal(res.status, 200);
  const out = path.join(tmp, 'out.mp4');
  fs.writeFileSync(out, res.buf);
  const [r, g, b] = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', out, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(r > 150 && g < 70 && b < 70, `expected strong red, got ${r},${g},${b}`);
  assert.equal(JSON.parse(item('Bright').streams).video.transfer, 'smpte2084');
  return undefined;
});

test('search ignores accents and punctuation, and finds words in any order', async () => {
  const l = Number(q("INSERT INTO libraries (name, type, paths, created_at) VALUES ('Search', 'movies', '[]', 0)").run().lastInsertRowid);
  for (const [i, title] of ['The Lord of the Rings', 'Amélie', 'Spider-Man: Homecoming', 'Rings', '100% Wolf'].entries()) {
    q("INSERT INTO items (library_id, type, title, sort_title, key, added_at) VALUES (?, 'movie', ?, ?, ?, 0)").run(l, title, title, `s${i}`);
  }
  q("INSERT INTO items (library_id, type, title, sort_title, artist, key, added_at) VALUES (?, 'track', 'Yesterday', 'yesterday', 'The Beatles', 'st', 0)").run(l);
  const find = async (s) => (await call(`/api/search?q=${encodeURIComponent(s)}`)).data.results.map((r) => r.title);
  assert.deepEqual(await find('rings lord'), ['The Lord of the Rings']);
  assert.deepEqual(await find('amelie'), ['Amélie']);
  assert.deepEqual(await find('AMÉLIE'), ['Amélie']);
  assert.deepEqual(await find('spiderman'), ['Spider-Man: Homecoming']);
  assert.deepEqual(await find('spider man'), ['Spider-Man: Homecoming']);
  assert.deepEqual(await find('beatles yesterday'), ['Yesterday']);
  assert.deepEqual(await find('rings'), ['Rings', 'The Lord of the Rings'], 'titles starting with it come first');
  assert.deepEqual(await find('100%'), ['100% Wolf']);
  assert.deepEqual(await find('%%'), []);
  assert.equal(fold('Ægir’s Łódź'), 'aegirs lodz');
});

test('a badly formed cookie from another app does not lock people out', async () => {
  const saved = token;
  token = null;
  assert.equal((await call('/api/me', { headers: { cookie: `other=50%; silo_session=${saved}` } })).status, 200);
  token = saved;
});

test('changing a password signs out devices that use one of the profiles', async () => {
  await call('/api/users', { method: 'POST', body: { username: 'sam', password: 'password123' } });
  const admin = token;
  token = (await call('/api/login', { method: 'POST', body: { username: 'sam', password: 'password123', device: 'TV' } })).data.token;
  const kid = (await call('/api/profiles', { method: 'POST', body: { name: 'Kid' } })).data;
  const tv = (await call(`/api/profiles/${kid.id}/select`, { method: 'POST', body: {} })).data.token;
  token = tv;
  assert.equal((await call('/api/me')).status, 200);
  token = admin;
  const sam = (await call('/api/users')).data.find((u) => u.username === 'sam');
  assert.ok(sam.lastSeen > 0);
  await call(`/api/users/${sam.id}`, { method: 'PUT', body: { password: 'another-one' } });
  token = tv;
  assert.equal((await call('/api/me')).status, 401);
  token = admin;
});
