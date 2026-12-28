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
    fs.writeFileSync(path.join(dir, 'movie.nfo'), `<movie><title>${name}</title><plot>Part of the saga.</plot><genre>Western</genre><set><name>The Saga</name></set><actor><name>Ada Quill</name></actor></movie>`);
  }
  // A Blu-ray style rip with a picture subtitle track (a white box from 0.5 s to 5 s), with Spanish and English audio.
  const extras = path.join(media, 'extras', 'Subbed (2021)');
  fs.mkdirSync(extras, { recursive: true });
  const { writeSup } = await import('./pgs.js');
  writeSup(path.join(tmp, 'subs.sup'), { width: 320, height: 240, box: [40, 40, 120, 60], from: 0.5, to: 5 });
  ff('-f', 'lavfi', '-i', 'color=c=black:size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine', '-f', 'lavfi', '-i', 'sine=f=880', '-i', path.join(tmp, 'subs.sup'), '-t', '6',
    '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'copy',
    '-metadata:s:a:0', 'language=spa', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=eng', path.join(extras, 'Subbed (2021).mkv'));
  // Chapters on the picture-subtitle file: a recap and an intro the player can skip.
  fs.writeFileSync(path.join(tmp, 'ch.txt'), ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=Recap\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2000\nEND=4000\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=4000\nEND=6000\ntitle=Part One\n');
  const sub = path.join(extras, 'Subbed (2021).mkv');
  ff('-i', sub, '-i', path.join(tmp, 'ch.txt'), '-map', '0', '-map_chapters', '1', '-c', 'copy', sub + '.tmp.mkv');
  fs.renameSync(sub + '.tmp.mkv', sub);
  // A song with synced lyrics next to it.
  const album = path.join(media, 'music', 'Band', 'Album');
  fs.mkdirSync(album, { recursive: true });
  ff('-f', 'lavfi', '-i', 'sine', '-t', '4', '-c:a', 'libmp3lame', '-metadata', 'title=Song', '-metadata', 'artist=Band', '-metadata', 'album=Album', path.join(album, '01 Song.mp3'));
  fs.writeFileSync(path.join(album, '01 Song.lrc'), '[ar:Band]\n[00:00.50]First line\n[00:02.00]Second line\n');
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

  // Search also finds cast, genre and description, after title matches, and says why.
  const byCast = (await call('/api/search?q=ada%20quill')).data.results;
  assert.deepEqual(byCast.map((r) => [r.title, r.matched]), [['Saga One', 'cast'], ['Saga Two', 'cast']]);
  assert.deepEqual((await call('/api/search?q=western')).data.results.map((r) => r.matched), ['genre', 'genre']);
  assert.deepEqual((await call('/api/search?q=saga')).data.results.map((r) => r.matched), ['title', 'title']);
  assert.equal((await call('/api/search?q=the%20saga.')).data.results[0].matched, 'plot');
  const one = (await call('/api/libraries/1/items?collection=The%20Saga&sort=oldest')).data.items[0];
  assert.deepEqual((await call(`/api/items/${one.id}`)).data.people, ['Ada Quill']);

  // Editing an .nfo is picked up by the next scan even though the video file didn't change.
  const nfo = path.join(media, 'movies', 'Saga Two (2003)', 'movie.nfo');
  fs.writeFileSync(nfo, fs.readFileSync(nfo, 'utf8').replace('Part of the saga.', 'The saga ends.'));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(nfo, later, later);
  await call('/api/libraries/1/scan', { method: 'POST' });
  await waitScan();
  const two = (await call('/api/libraries/1/items?collection=The%20Saga&sort=oldest')).data.items[1];
  assert.equal((await call(`/api/items/${two.id}`)).data.overview, 'The saga ends.');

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
  assert.equal((await fetch(base + pb.shareUrl.replace(/sig=(.)/, (_, c) => `sig=${c === 'x' ? 'y' : 'x'}`))).status, 401);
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

test('picture subtitles, language preferences, favorites and lyrics', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const lib = (await call('/api/libraries', { method: 'POST', body: { name: 'X', type: 'movies', paths: [path.join(media, 'extras')] } })).data;
  const mus = (await call('/api/libraries', { method: 'POST', body: { name: 'Music', type: 'music', paths: [path.join(media, 'music')] } })).data;
  await waitScan();
  const mv = (await call(`/api/libraries/${lib.id}/items`)).data.items[0];
  const info = (await call(`/api/items/${mv.id}`)).data;
  const sub = info.subtitles.find((x) => x.kind === 'burn');
  assert.ok(sub, 'picture subtitle is offered');
  assert.equal(sub.language, 'eng');

  // Burned into an adaptive stream: segment 0 at 1 s shows the white box, a stream without it doesn't.
  const frameAt = async (burn) => {
    const pb = (await call(`/api/items/${mv.id}/playback?mode=hls&s=b${burn ?? 'n'}${burn !== undefined ? `&burn=${burn}` : ''}`)).data;
    const master = new TextDecoder().decode((await call(pb.url)).data);
    const variant = master.split('\n').find((l) => l.startsWith('240/'));
    const segUrl = `/api/items/${mv.id}/hls/${variant.replace('index.m3u8', '0.ts')}`;
    const segRes = await call(segUrl);
    assert.ok(segRes.data instanceof ArrayBuffer, JSON.stringify(segRes.data));
    const ts = Buffer.from(segRes.data);
    await call('/api/hls/stop', { method: 'POST', body: { s: `b${burn ?? 'n'}` } });
    const f = path.join(tmp, `seg-${burn ?? 'n'}.ts`);
    fs.writeFileSync(f, ts);
    const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', f, '-ss', '1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    let white = 0;
    for (let y = 50; y < 90; y++) for (let x = 50; x < 150; x++) if (raw[y * 320 + x] > 200) white++;
    return white;
  };
  assert.ok((await frameAt(sub.index)) > 3500, 'subtitle drawn into the picture');
  assert.equal(await frameAt(undefined), 0);
  // Progressive transcode honours it too, and never stream-copies when burning.
  const pt = (await call(`/api/items/${mv.id}/playback?burn=${sub.index}`)).data;
  assert.equal(pt.method, 'transcode');
  assert.match(pt.url, /burn=0/);

  // Language preferences are stored per user and validated.
  const prefs = (await call('/api/me/prefs', { method: 'PUT', body: { audioLanguage: 'ENG', subtitleMode: 'bogus' } })).data;
  assert.deepEqual(prefs, { audioLanguage: 'eng', subtitleLanguage: '', subtitleMode: 'auto', autoplayNext: true, homeLanguage: 'eng', theme: 'auto', animations: true });
  assert.equal((await call('/api/me')).data.prefs.audioLanguage, 'eng');

  // Favorites: toggle, flag on items, home shelf, library filter.
  assert.equal((await call(`/api/items/${mv.id}/favorite`, { method: 'PUT', body: { favorite: true } })).data.favorite, true);
  assert.equal((await call(`/api/items/${mv.id}`)).data.favorite, true);
  assert.deepEqual((await call('/api/home')).data.favorites.map((f) => f.id), [mv.id]);
  assert.equal((await call(`/api/libraries/1/items?favorites=1`)).data.total, 0);
  assert.equal((await call(`/api/libraries/${lib.id}/items?favorites=1`)).data.total, 1);
  await call(`/api/items/${mv.id}/favorite`, { method: 'PUT', body: { favorite: false } });
  assert.equal((await call('/api/favorites')).data.items.length, 0);

  // Lyrics from a sidecar .lrc.
  const artist = (await call(`/api/libraries/${mus.id}/items`)).data.items[0];
  const track = (await call(`/api/items/${artist.id}/tracks`)).data[0];
  const ly = (await call(`/api/items/${track.id}/lyrics`)).data;
  assert.equal(ly.synced, true);
  assert.deepEqual(ly.lines.map((l) => [l.t, l.text]), [[0.5, 'First line'], [2, 'Second line']]);
});

test('chapters, compression and home spotlight', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const lib = (await call('/api/libraries')).data.find((l) => l.name === 'X');
  const mv = (await call(`/api/libraries/${lib.id}/items`)).data.items[0];
  const { chapters } = (await call(`/api/items/${mv.id}/chapters`)).data;
  assert.deepEqual(chapters.map((c) => [c.title, c.skip]), [['Recap', 'recap'], ['Opening', 'intro'], ['Part One', null]]);
  assert.equal(chapters[1].start, 2);

  // Big JSON and the app's scripts are compressed for clients that accept it.
  const res = await fetch(`${base}/api/libraries/1/items`, { headers: { authorization: `Bearer ${token}`, 'accept-encoding': 'gzip' } });
  const raw = await fetch(`${base}/api/libraries/1/items`, { headers: { authorization: `Bearer ${token}`, 'accept-encoding': 'identity' } });
  assert.equal(raw.headers.get('content-encoding'), null);
  const plain = await raw.text();
  if (plain.length > 1024) assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.deepEqual(await res.json(), JSON.parse(plain));
  const js = await fetch(`${base}/app.js`, { headers: { 'accept-encoding': 'br' } });
  assert.equal(js.headers.get('content-encoding'), 'br');
  const again = await fetch(`${base}/app.js`, { headers: { 'accept-encoding': 'br', 'if-none-match': js.headers.get('etag') } });
  assert.equal(again.status, 304);

  // Batched grid data matches single-item detail.
  const shows = (await call('/api/libraries/2/items')).data.items;
  const detail = (await call(`/api/items/${shows[0].id}`)).data;
  assert.equal(shows[0].childCount, detail.childCount);
  assert.equal(shows[0].unplayed, detail.unplayed);
  const home = (await call('/api/home')).data;
  assert.ok(Array.isArray(home.spotlight));
  assert.ok(home.latest.find((l) => l.type === 'tv').items.length >= 1);
});

test('hand edits survive rescans, artwork upload, history and cache', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  // The extras library (its folder is still plugged in; the movies one was "unplugged" above).
  const lib = (await call('/api/libraries')).data.find((l) => l.name === 'X');
  const tm = (await call(`/api/libraries/${lib.id}/items`)).data.items[0];
  const original = tm.title;
  const edited = (await call(`/api/items/${tm.id}/metadata`, { method: 'PUT', body: { title: 'My Movie', year: 1999, overview: 'Hand written.', genres: 'Drama, Mystery', rating: 7.5 } })).data;
  assert.equal(edited.title, 'My Movie');
  assert.deepEqual(edited.edited.sort(), ['genres', 'overview', 'rating', 'sort_title', 'title', 'year']);
  assert.equal((await call(`/api/items/${tm.id}/metadata`, { method: 'PUT', body: { year: 1500 } })).status, 400);
  // A full rescan that re-reads the file keeps the edits.
  const { db } = await import('../src/db.js');
  db.prepare('UPDATE items SET mtime = 0 WHERE id = ?').run(tm.id);
  await call(`/api/libraries/${lib.id}/scan`, { method: 'POST' });
  await waitScan();
  const after = (await call(`/api/items/${tm.id}`)).data;
  assert.equal(after.title, 'My Movie');
  assert.equal(after.year, 1999);
  assert.equal(after.overview, 'Hand written.');

  // Custom poster from an upload (a 1x1 PNG made by ffmpeg).
  const png = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=40x60', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);
  assert.equal((await call(`/api/items/${tm.id}/artwork`, { method: 'POST', body: { type: 'poster', data: `data:image/png;base64,${png.toString('base64')}` } })).status, 200);
  assert.equal((await call(`/api/items/${tm.id}/artwork`, { method: 'POST', body: { type: 'poster', data: Buffer.from('not an image').toString('base64') } })).status, 400);
  const art = await fetch(`${base}/api/items/${tm.id}/image`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(art.headers.get('content-type'), 'image/png');
  assert.ok((await call(`/api/items/${tm.id}`)).data.artv);

  // Undo edits brings back the file's own details after the rescan.
  await call(`/api/items/${tm.id}/metadata`, { method: 'DELETE' });
  await waitScan();
  const reset = (await call(`/api/items/${tm.id}`)).data;
  assert.equal(reset.title, original);
  assert.equal(reset.year, 2021);
  assert.equal(reset.edited.length, 0);

  // Continue watching removal and history.
  await call(`/api/items/${tm.id}/progress`, { method: 'POST', body: { position: 3, played: false } });
  const hist = (await call('/api/history')).data;
  assert.ok(hist.items.some((i) => i.id === tm.id && i.watchedAt));
  await call(`/api/items/${tm.id}/progress`, { method: 'DELETE' });
  assert.equal((await call(`/api/items/${tm.id}`)).data.position, 0);

  // Cache stats and pruning.
  const stats = (await call('/api/cache')).data;
  assert.ok(stats.kinds.find((k) => k.kind === 'img'));
  const { pruneCache } = await import('../src/cache.js');
  const before = stats.total;
  const r = pruneCache(1);
  if (before > 1) assert.ok(r.removed > 0);
  assert.equal((await call('/api/cache/nope', { method: 'DELETE' })).status, 404);
});

test('profiles: own history and favorites, kids rating limits, PINs and permissions', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  // A library with rated movies: G, R (with another country's rating too) and one with no rating.
  const kdir = path.join(media, 'rated');
  const ff = (...a) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  for (const [name, mpaa] of [['Cartoon', 'Rated G'], ['Thriller', 'US:R / GB:15'], ['Plain', null]]) {
    const dir = path.join(kdir, `${name} (2019)`);
    fs.mkdirSync(dir, { recursive: true });
    ff('-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=24', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, `${name} (2019).mp4`));
    if (mpaa) fs.writeFileSync(path.join(dir, `${name} (2019).nfo`), `<movie><title>${name}</title><mpaa>${mpaa}</mpaa></movie>`);
  }
  const lib = (await call('/api/libraries', { method: 'POST', body: { name: 'Rated', type: 'movies', paths: [kdir] } })).data;
  await waitScan();
  const all = (await call(`/api/libraries/${lib.id}/items`)).data.items;
  assert.equal(all.length, 3);
  const byTitle = Object.fromEntries(all.map((m) => [m.title, m]));
  assert.equal(byTitle.Thriller.contentRating, 'R');
  assert.equal(byTitle.Cartoon.contentRating, 'G');

  // The main profile manages profiles. Only accounts show up as users.
  const list0 = (await call('/api/profiles')).data;
  assert.equal(list0.canManage, true);
  assert.equal(list0.profiles.length, 1);
  assert.ok(list0.profiles[0].isAccount && list0.profiles[0].current);
  const kid = (await call('/api/profiles', { method: 'POST', body: { name: 'Mia', avatar: '🦊', color: '#4f8df5', kid: true } })).data;
  assert.equal(kid.kid, true);
  assert.equal(kid.maxLevel, 1);
  assert.equal(kid.allowUnrated, false);
  const sam = (await call('/api/profiles', { method: 'POST', body: { name: 'Sam', pin: '4321' } })).data;
  assert.equal(sam.hasPin, true);
  assert.equal((await call('/api/profiles', { method: 'POST', body: { name: 'Bad', pin: '12' } })).status, 400);
  assert.equal((await call('/api/profiles', { method: 'POST', body: { name: 'Bad', avatar: '<b>' } })).status, 400);
  assert.ok(!(await call('/api/users')).data.some((u) => u.username.startsWith('profile:')));
  assert.equal((await call('/api/users')).data.find((u) => u.username === 'admin').profiles, 2);

  // Favorite something as the main profile.
  await call(`/api/items/${byTitle.Thriller.id}/favorite`, { method: 'PUT', body: { favorite: true } });
  await call(`/api/items/${byTitle.Thriller.id}/progress`, { method: 'POST', body: { position: 0.4 } });

  // Switching: profiles without a PIN need none; a wrong PIN is refused.
  const { createProfileSession } = await import('../src/auth.js');
  const { db } = await import('../src/db.js');
  const adminId = (await call('/api/me')).data.id;
  const spare = () => createProfileSession(adminId, adminId);
  const as = (tok) => (p, { method = 'GET', body } = {}) => fetch(base + p, {
    method, headers: { authorization: `Bearer ${tok}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  const t1 = spare();
  assert.equal((await as(t1)(`/api/profiles/${sam.id}/select`, { method: 'POST', body: { pin: '0000' } })).status, 401);
  const samSel = await as(t1)(`/api/profiles/${sam.id}/select`, { method: 'POST', body: { pin: '4321' } });
  assert.equal(samSel.status, 200);
  assert.equal((await as(t1)('/api/me')).status, 401); // the old session is gone
  const asSam = as(samSel.data.token);
  const samMe = (await asSam('/api/me')).data;
  assert.equal(samMe.displayName, 'Sam');
  assert.equal(samMe.isProfile, true);
  assert.equal(samMe.isAdmin, false);
  // Sam has their own favorites, history and preferences.
  assert.equal((await asSam('/api/favorites')).data.items.length, 0);
  assert.equal((await asSam(`/api/items/${byTitle.Thriller.id}`)).data.favorite, false);
  await asSam('/api/me/prefs', { method: 'PUT', body: { audioLanguage: 'fre' } });
  assert.notEqual((await call('/api/me')).data.prefs.audioLanguage, 'fre');
  assert.equal((await asSam('/api/users')).status, 403);
  assert.equal((await asSam('/api/me/password', { method: 'PUT', body: { current: 'x', password: 'yyyy' } })).status, 403);
  // Profiles other than the main one can rename themselves but not manage others.
  assert.equal((await asSam(`/api/profiles/${sam.id}`, { method: 'PUT', body: { name: 'Samuel' } })).status, 200);
  assert.equal((await asSam(`/api/profiles/${sam.id}`, { method: 'PUT', body: { pin: '' } })).status, 403);
  assert.equal((await asSam('/api/profiles', { method: 'POST', body: { name: 'Extra' } })).status, 403);
  assert.equal((await asSam(`/api/profiles/${kid.id}`, { method: 'DELETE' })).status, 403);

  // Kids profile: only titles rated within the limit.
  const kidSel = await asSam(`/api/profiles/${kid.id}/select`, { method: 'POST' });
  assert.equal(kidSel.status, 200);
  const asKid = as(kidSel.data.token);
  const seen = (await asKid(`/api/libraries/${lib.id}/items`)).data.items.map((m) => m.title);
  assert.deepEqual(seen, ['Cartoon']);
  assert.equal((await asKid(`/api/items/${byTitle.Thriller.id}`)).status, 404);
  assert.equal((await asKid(`/api/items/${byTitle.Thriller.id}/stream`)).status, 404);
  assert.ok(!(await asKid('/api/search?q=Thriller')).data.results.length);
  assert.ok(!(await asKid('/api/home')).data.spotlight.some((s) => s.title === 'Thriller'));
  // The main profile's PIN guards it from the kids profile.
  await call(`/api/profiles/${adminId}`, { method: 'PUT', body: { pin: '1111' } });
  assert.equal((await asKid(`/api/profiles/${adminId}/select`, { method: 'POST' })).status, 401);
  // Unrated titles appear once allowed; a hand-set rating hides a title.
  await call(`/api/profiles/${kid.id}`, { method: 'PUT', body: { allowUnrated: true } });
  assert.deepEqual((await asKid(`/api/libraries/${lib.id}/items`)).data.items.map((m) => m.title).sort(), ['Cartoon', 'Plain']);
  await call(`/api/items/${byTitle.Plain.id}/metadata`, { method: 'PUT', body: { contentRating: 'PG-13' } });
  assert.deepEqual((await asKid(`/api/libraries/${lib.id}/items`)).data.items.map((m) => m.title), ['Cartoon']);
  // The rating survives a rescan.
  db.prepare('UPDATE items SET mtime = 0 WHERE library_id = ?').run(lib.id);
  await call(`/api/libraries/${lib.id}/scan`, { method: 'POST' });
  await waitScan();
  assert.equal((await call(`/api/items/${byTitle.Plain.id}`)).data.contentRating, 'PG-13');
  assert.equal((await asKid(`/api/items/${byTitle.Plain.id}`)).status, 404);

  // Deleting a profile removes its sessions and data.
  assert.equal((await call(`/api/profiles/${adminId}`, { method: 'DELETE' })).status, 400);
  assert.equal((await call(`/api/profiles/${kid.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await asKid('/api/me')).status, 401);
  assert.equal((await call('/api/profiles')).data.profiles.length, 2);
});

test('TV apps: link with a code, device sessions, profile switching and device playback', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const anon = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Roku/DVP-13.0' }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, data: await r.json() }));
  const as = (tok) => (p, { method = 'GET', body } = {}) => fetch(base + p, {
    method, headers: { authorization: `Bearer ${tok}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));

  // The TV asks for a code; until someone links it, polling says pending. A wrong secret can't collect it.
  const pair = (await anon('/api/devices/pair', { device: 'Roku Ultra' })).data;
  assert.match(pair.code, /^[A-Z2-9]{6}$/);
  assert.equal((await anon('/api/devices/pair/poll', { code: pair.code, secret: pair.secret })).data.status, 'pending');
  assert.equal((await anon('/api/devices/pair/poll', { code: pair.code, secret: 'nope' })).status, 404);
  assert.equal((await call('/api/devices/link', { method: 'POST', body: { code: 'ZZZZZZ' } })).status, 404);
  const linked = await call('/api/devices/link', { method: 'POST', body: { code: pair.code.toLowerCase() } });
  assert.equal(linked.status, 200);
  assert.equal(linked.data.device, 'Roku Ultra');
  const done = (await anon('/api/devices/pair/poll', { code: pair.code, secret: pair.secret })).data;
  assert.equal(done.status, 'linked');
  assert.ok(done.token);
  assert.equal((await anon('/api/devices/pair/poll', { code: pair.code, secret: pair.secret })).status, 404); // one use
  const tv = as(done.token);
  assert.equal((await tv('/api/me')).data.username, 'admin');

  // A device session (as /api/login opens when it's sent a device name; that address is locked out by the rate-limit test)
  // lasts long and shows in Devices.
  const { createProfileSession } = await import('../src/auth.js');
  const adminId = (await call('/api/me')).data.id;
  const tok2 = createProfileSession(adminId, adminId, 'Bedroom Roku');
  const { db } = await import('../src/db.js');
  const row = db.prepare('SELECT expires_at, device FROM sessions WHERE token = ?').get(tok2);
  assert.equal(row.device, 'Bedroom Roku');
  assert.ok(row.expires_at - Date.now() > 300 * 86400_000);
  const devices = (await call('/api/devices')).data;
  assert.deepEqual(devices.map((d) => d.name).sort(), ['Bedroom Roku', 'Roku Ultra']);

  // Switching profile on the TV keeps it a device session.
  const sam = (await call('/api/profiles')).data.profiles.find((p) => p.name === 'Samuel');
  const sel = await tv(`/api/profiles/${sam.id}/select`, { method: 'POST', body: { pin: '4321' } });
  assert.equal(sel.status, 200);
  assert.equal(db.prepare('SELECT device FROM sessions WHERE token = ?').get(sel.data.token).device, 'Roku Ultra');
  const samTv = as(sel.data.token);
  assert.equal((await samTv('/api/me')).data.displayName, 'Samuel');
  assert.ok((await call('/api/devices')).data.some((d) => d.name === 'Roku Ultra' && d.profile === 'Samuel'));

  // Device playback: files the TV decodes play as they are, the rest via HLS. Links are signed for the item.
  const caps = 'containers=mp4,mkv,mov&video=h264,hevc&audioCodecs=aac,ac3,eac3,mp3,flac';
  const ep = (await call('/api/libraries/2/items?type=episode')).data.items[0];
  const pbEp = (await samTv(`/api/items/${ep.id}/playback?${caps}`)).data;
  assert.equal(pbEp.method, 'direct'); // mkv + h264 + ac3: remux for browsers, direct for a TV
  assert.equal(pbEp.container, 'mkv');
  assert.ok(pbEp.sig);
  assert.equal((await fetch(base + pbEp.url, { headers: { range: 'bytes=0-9' } })).status, 206);
  const pbHls = (await samTv(`/api/items/${ep.id}/playback?containers=mp4&video=h264&audioCodecs=aac`)).data;
  assert.equal(pbHls.method, 'hls');
  const master = await fetch(base + pbHls.url);
  assert.equal(master.status, 200);
  assert.match(await master.text(), /index\.m3u8\?.*sig=/);
  // Subtitles open with the same signature.
  const subbed = (await call('/api/search?q=Subbed')).data.results.find((r) => r.type === 'movie');
  if (subbed) {
    const pbS = (await call(`/api/items/${subbed.id}/playback?${caps}`)).data;
    assert.equal(pbS.method, 'direct');
  }

  // Seek thumbnails for TVs come as a BIF file.
  const bif = await fetch(base + `/api/items/${ep.id}/trickplay.bif?` + pbEp.sig);
  assert.equal(bif.status, 200);
  const bytes = Buffer.from(await bif.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x42, 0x49, 0x46]);
  const frames = bytes.readUInt32LE(12);
  assert.ok(frames >= 1);
  assert.equal(bytes.readUInt32LE(16), 10_000);
  const firstOffset = bytes.readUInt32LE(68);
  assert.deepEqual([...bytes.subarray(firstOffset, firstOffset + 2)], [0xff, 0xd8]); // a JPEG

  // Signing a device out from the web ends its session.
  const bedroom = (await call('/api/devices')).data.find((d) => d.name === 'Bedroom Roku');
  assert.equal((await samTv(`/api/devices/${bedroom.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await as(tok2)('/api/me')).status, 401);
  assert.equal((await call('/api/devices/99999', { method: 'DELETE' })).status, 404);
});

test('every YouTube channel option is saved through the API', async () => {
  const { q } = await import('../src/db.js');
  const lib = q("SELECT id FROM libraries WHERE type = 'tv'").get().id;
  const id = Number(q("INSERT INTO youtube_channels (library_id, url, name, folder, last_checked, created_at) VALUES (?, 'x:api', 'Api', ?, ?, 0)").run(lib, path.join(tmp, 'api-channel'), Date.now()).lastInsertRowid);
  const want = { keep: 7, maxHeight: 720, streams: true, sponsors: true, small: true, watchedDays: 4, unwatchedDays: 0, minMinutes: 3, onlyWords: 'a', skipWords: 'b' };
  assert.equal((await call(`/api/youtube/${id}`, { method: 'PUT', body: want })).status, 200);
  const c = (await call('/api/youtube')).data.channels.find((x) => x.id === id);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, c[k]])), want);
  q('DELETE FROM youtube_channels WHERE id = ?').run(id);
});

test("the web app's scripts have no syntax errors", () => {
  const dir = path.join(import.meta.dirname, '..', 'public');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(dir, f)), stdio: ['pipe', 'ignore', 'pipe'] });
  }
});
