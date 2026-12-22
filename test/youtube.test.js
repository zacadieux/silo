// YouTube channels with a stand-in for yt-dlp (test/fixtures/fake-ytdlp.cjs): first check, naming,
// replacing watched videos with new uploads, failures, and removing a channel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-yt-'));
process.env.SILO_DATA_DIR = path.join(tmp, 'data');
process.env.SILO_YOUTUBE_DIR = path.join(tmp, 'youtube');
process.env.SILO_YTDLP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-ytdlp.cjs');
process.env.FAKE_YT_STATE = path.join(tmp, 'state.json');

const uploads = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => {
  const n = to - i; // newest first
  return { id: `vid${String(n).padStart(8, '0')}`, title: `Video ${n}`, date: `2026${String(Math.ceil(n / 28)).padStart(2, '0')}${String((n % 28) + 1).padStart(2, '0')}` };
});
const state = { channel: 'Test: Channel', channelId: 'UCxxxxxxxxxxxxxxxxxxxxxx', uploads: uploads(1, 15) };
const save = () => fs.writeFileSync(process.env.FAKE_YT_STATE, JSON.stringify(state));
save();

const { q } = await import('../src/db.js');
const { createUser } = await import('../src/auth.js');
const yt = await import('../src/youtube.js');
yt.hooks.rescan = () => {}; // the stand-in files aren't real videos
const { parseEpisode } = await import('../src/parse.js');

const files = (ch) => q("SELECT video_id, file, season, episode FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded' ORDER BY episode").all(ch.id);
const watch = (userId, file, libId) => {
  const r = q('INSERT INTO items (library_id, type, key, title, sort_title, path, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(libId, 'episode', `file:${file}`, 'x', 'x', file, Date.now());
  q('INSERT INTO progress (user_id, item_id, position, played, updated_at) VALUES (?, ?, 0, 1, ?)').run(userId, Number(r.lastInsertRowid), Date.now());
};

test('channel addresses', () => {
  assert.equal(yt.channelUrl('@SomeOne'), 'https://www.youtube.com/@SomeOne');
  assert.equal(yt.channelUrl('youtube.com/@SomeOne/videos'), 'https://www.youtube.com/@SomeOne');
  assert.equal(yt.channelUrl('https://m.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa?x=1'), 'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(yt.channelUrl('UCaaaaaaaaaaaaaaaaaaaaaa'), 'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  assert.throws(() => yt.channelUrl('https://vimeo.com/x'));
  assert.throws(() => yt.channelUrl('https://www.youtube.com/watch?v=abc'));
  assert.equal(yt.safeName('a/b: c?'), 'a b c');
});

test('year seasons parse', () => {
  const e = parseEpisode('/yt/Chan/Season 2026/Chan - S2026E03 - Title [abc].mp4');
  assert.equal(e.season, 2026);
  assert.equal(e.episode, 3);
  assert.equal(parseEpisode('/tv/Show/Show S01E02.mkv').season, 1);
});

test('first check downloads the latest 5, oldest first, as episodes of a show', async () => {
  const added = await yt.addChannel({ url: '@test', keep: 5, check: false });
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(added.id);
  const lib = q('SELECT * FROM libraries WHERE id = ?').get(ch.library_id);
  assert.equal(lib.name, 'YouTube');
  assert.equal(lib.type, 'tv');
  assert.deepEqual(JSON.parse(lib.paths), [process.env.SILO_YOUTUBE_DIR]);
  assert.equal(ch.folder, path.join(process.env.SILO_YOUTUBE_DIR, 'Test Channel'));
  await yt.checkChannel(ch.id);

  const got = files(ch);
  assert.deepEqual(got.map((f) => f.video_id), ['vid00000011', 'vid00000012', 'vid00000013', 'vid00000014', 'vid00000015']);
  assert.deepEqual(got.map((f) => f.episode), [1, 2, 3, 4, 5]);
  const f = got[0].file;
  assert.equal(path.basename(f), 'Test Channel - S2026E01 - Video 11 [vid00000011].mp4');
  const dir = path.dirname(f);
  assert.equal(path.basename(dir), 'Season 2026');
  assert.ok(fs.existsSync(path.join(dir, 'Test Channel - S2026E01 - Video 11 [vid00000011]-thumb.jpg')));
  assert.ok(fs.existsSync(path.join(dir, 'Test Channel - S2026E01 - Video 11 [vid00000011].en.srt')));
  assert.match(fs.readFileSync(f.replace(/\.mp4$/, '.nfo'), 'utf8'), /<title>Video 11<\/title>[\s\S]*<aired>2026-01-12<\/aired>/);
  assert.match(fs.readFileSync(path.join(ch.folder, 'tvshow.nfo'), 'utf8'), /<title>Test: Channel<\/title>/);
  assert.ok(!fs.existsSync(path.join(ch.folder, '.incoming')));
  // The older back catalog is skipped for good.
  assert.equal(q("SELECT COUNT(*) AS n FROM youtube_videos WHERE channel_id = ? AND status = 'skipped'").get(ch.id).n, 10);
  const parsed = parseEpisode(f);
  assert.deepEqual([parsed.season, parsed.episode], [2026, 1]);
});

test('new uploads replace watched videos; unwatched ones stay', async () => {
  const ch = q('SELECT * FROM youtube_channels').get();
  const user = createUser('viewer', 'pass1234', false);
  const before = files(ch);
  watch(user, before[0].file, ch.library_id);
  watch(user, before[1].file, ch.library_id);

  state.uploads = [...uploads(16, 17), ...state.uploads];
  save();
  await yt.checkChannel(ch.id);
  let now = files(ch);
  assert.deepEqual(now.map((f) => f.video_id), ['vid00000013', 'vid00000014', 'vid00000015', 'vid00000016', 'vid00000017']);
  assert.deepEqual(now.map((f) => f.episode), [3, 4, 5, 6, 7]);
  assert.ok(!fs.existsSync(before[0].file), 'watched video deleted');
  assert.ok(!fs.existsSync(before[0].file.replace(/\.mp4$/, '.nfo')), 'its .nfo too');

  // Nothing watched: a new upload is added without deleting anything.
  state.uploads = [...uploads(18, 18), ...state.uploads];
  save();
  await yt.checkChannel(ch.id);
  now = files(ch);
  assert.equal(now.length, 6);
  assert.equal(now.at(-1).video_id, 'vid00000018');

  // Lowering "keep" only removes watched videos.
  watch(user, now[0].file, ch.library_id);
  yt.trimChannel({ ...ch, keep: 2 });
  assert.equal(files(ch).length, 5);
});

test('a failed download is retried, then reported', async () => {
  const ch = q('SELECT * FROM youtube_channels').get();
  state.uploads = [{ ...uploads(19, 19)[0], fail: true }, ...state.uploads];
  save();
  const r = await yt.checkChannel(ch.id);
  assert.match(r.error, /Video 19: .*Video unavailable/);
  const row = q("SELECT status, attempts FROM youtube_videos WHERE video_id = 'vid00000019'").get();
  assert.deepEqual({ ...row }, { status: 'failed', attempts: 1 });
  const out = yt.channelsOut()[0];
  assert.equal(out.videos, 5);
  assert.match(out.lastError, /Video unavailable/);

  state.uploads[0].fail = false;
  save();
  await yt.checkChannel(ch.id);
  assert.equal(q("SELECT status FROM youtube_videos WHERE video_id = 'vid00000019'").get().status, 'downloaded');
  // yt-dlp is given Silo's Node.js as its JavaScript runtime.
  assert.match(fs.readFileSync(process.env.FAKE_YT_STATE + '.log', 'utf8'), /--js-runtimes node:/);
});

test('downloads pause when the drive is nearly full, and resume later', async () => {
  const ch = q('SELECT * FROM youtube_channels').get();
  state.uploads = [...uploads(20, 20), ...state.uploads];
  save();
  process.env.SILO_YOUTUBE_MIN_FREE_GB = '1e9'; // more than any disk has
  const r = await yt.checkChannel(ch.id);
  assert.match(r.error, /Paused: only .* free/);
  assert.deepEqual({ ...q("SELECT status, attempts FROM youtube_videos WHERE video_id = 'vid00000020'").get() }, { status: 'failed', attempts: 0 });
  delete process.env.SILO_YOUTUBE_MIN_FREE_GB;
  await yt.checkChannel(ch.id);
  assert.equal(q("SELECT status FROM youtube_videos WHERE video_id = 'vid00000020'").get().status, 'downloaded');
  const recent = yt.recentDownloads(3);
  assert.equal(recent[0].title, 'Video 20');
  assert.equal(recent[0].channel, 'Test: Channel');
  const disks = yt.youtubeDisks();
  assert.equal(disks.length, 1);
  assert.ok(disks[0].free > 0 && disks[0].used > 0);
});

test('adding the same channel twice is refused; removing can delete its files', async () => {
  await assert.rejects(yt.addChannel({ url: 'https://www.youtube.com/@test', check: false }), /already added/);
  const ch = q('SELECT * FROM youtube_channels').get();
  yt.removeChannel(ch.id, true);
  assert.equal(q('SELECT COUNT(*) AS n FROM youtube_channels').get().n, 0);
  assert.ok(!fs.existsSync(ch.folder));
});
