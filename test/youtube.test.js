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
const watch = (userId, file, libId, days = 3) => {
  const r = q('INSERT INTO items (library_id, type, key, title, sort_title, path, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(libId, 'episode', `file:${file}`, 'x', 'x', file, Date.now());
  q('INSERT INTO progress (user_id, item_id, position, played, updated_at) VALUES (?, ?, 0, 1, ?)').run(userId, Number(r.lastInsertRowid), Date.now() - days * 86_400_000);
};

test('channel addresses', () => {
  assert.equal(yt.channelUrl('@SomeOne'), 'https://www.youtube.com/@SomeOne');
  assert.equal(yt.channelUrl('youtube.com/@SomeOne/videos'), 'https://www.youtube.com/@SomeOne');
  assert.equal(yt.channelUrl('https://m.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa?x=1'), 'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(yt.channelUrl('UCaaaaaaaaaaaaaaaaaaaaaa'), 'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa');
  assert.throws(() => yt.channelUrl('https://vimeo.com/x'));
  assert.throws(() => yt.channelUrl('https://www.youtube.com/watch?v=abc'));
  assert.equal(yt.parseInput('https://youtu.be/dQw4w9WgXcQ?t=3').url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.parseInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabcdefghijk').kind, 'video');
  assert.equal(yt.parseInput('youtube.com/shorts/dQw4w9WgXcQ').kind, 'video');
  assert.equal(yt.parseInput('https://www.youtube.com/playlist?list=PLabcdefghijk').kind, 'playlist');
  assert.equal(yt.parseInput('m.youtube.com/@Some.One/streams').url, 'https://www.youtube.com/@Some.One');
  assert.deepEqual(yt.parseInput(' this old house '), { kind: 'search', text: 'this old house' });
  assert.equal(yt.parseInput('A.J. / Tools').kind, 'search');
  assert.throws(() => yt.parseInput('https://vimeo.com/123'), /YouTube link/);
  assert.throws(() => yt.parseInput('vimeo.com/123'), /YouTube link/);
  assert.throws(() => yt.parseInput('https://notyoutube.com/@x'), /YouTube link/);
  assert.throws(() => yt.parseInput('  '));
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

Object.assign(yt.pace, { request: 0, subtitles: 0, video: [0, 0], channel: [0, 0] });
const row = (id) => q('SELECT status, attempts, error FROM youtube_videos WHERE video_id = ?').get(id);
const fresh = (more = {}) => {
  for (const k of Object.keys(state)) if (!['channel', 'channelId'].includes(k)) delete state[k];
  Object.assign(state, { uploads: uploads(1, 15) }, more);
  save();
};
/** videoAction() hands the download to Silo's own queue: wait for that instead of checking alongside it. */
const idle = async () => { do await new Promise((r) => setTimeout(r, 20)); while (yt.youtubeState.running || yt.youtubeState.queue.length); };
const get = (id) => q('SELECT * FROM youtube_channels WHERE id = ?').get(id);

test('finding a channel: by name, by a video or playlist link', async () => {
  fresh({ found: [{ channel_id: 'UCyyyyyyyyyyyyyyyyyyyyyy', channel: 'This Old House', uploader_id: '@thisoldhouse', channel_follower_count: 2500000, description: 'Homes', channel_is_verified: true,
    thumbnails: [{ url: '//yt3.ggpht.com/small', width: 88, height: 88 }, { url: '//yt3.ggpht.com/big', width: 176, height: 176 }] }, { id: 'a video', title: 'not a channel' }] });
  const r = await yt.lookup('old house');
  assert.equal(r.channels.length, 1);
  assert.deepEqual([r.channels[0].name, r.channels[0].handle, r.channels[0].avatar, r.channels[0].added], ['This Old House', '@thisoldhouse', 'https://yt3.ggpht.com/big', false]);
  for (const link of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/playlist?list=PLabcdefghijk']) {
    const c = (await yt.lookup(link)).channel;
    assert.equal(c.channelId, state.channelId);
    assert.equal(c.name, 'Test: Channel');
    assert.equal(c.videos.length, 6);
    assert.equal(c.subscribers, 1234567);
  }
});

test('filters leave videos out, and do not use up the first downloads', async () => {
  fresh();
  state.uploads[0].title = 'LIVE: giveaway';
  state.uploads[1].duration = 45;
  state.uploads[2].availability = 'subscriber_only';
  save();
  const ch = await yt.addChannel({ url: '@test', keep: 3, minMinutes: 2, skipWords: 'live:, trailer', maxHeight: 720, check: false });
  await yt.checkChannel(ch.id);
  assert.deepEqual(files(ch).map((f) => f.video_id), ['vid00000010', 'vid00000011', 'vid00000012']);
  assert.match(row('vid00000015').error, /live:/);
  assert.match(row('vid00000014').error, /Shorter than 2 min/);
  assert.equal(row('vid00000013'), undefined, 'members-only: not noted, so it downloads if it opens up');
  assert.match(fs.readFileSync(process.env.FAKE_YT_STATE + '.log', 'utf8'), /height<=720/);

  // Any of them can still be fetched by hand, and deleted again.
  assert.ok(yt.videoAction(ch.id, 'vid00000014', 'get'));
  await idle();
  assert.equal(row('vid00000014').status, 'downloaded');
  const list = (await yt.channelVideos(ch.id)).videos;
  assert.equal(list[0].id, 'vid00000014');
  assert.ok(list[0].size > 0);
  const file = files(ch).at(-1).file;
  yt.videoAction(ch.id, 'vid00000014', 'delete');
  assert.equal(row('vid00000014').status, 'removed');
  assert.ok(!fs.existsSync(file));

  // Changing settings keeps the ones that weren't given.
  const now = yt.updateChannel(ch.id, { onlyWords: 'Roof ,  deck' });
  assert.deepEqual([now.keep, now.max_height, now.min_seconds, now.only_words, now.skip_words], [3, 720, 120, 'Roof, deck', 'live:, trailer']);
  assert.equal(yt.leftOut(now, { title: 'A new DECK' }), null);
  assert.ok(yt.leftOut(now, { title: 'A new door' }));
  yt.removeChannel(ch.id, true);
});

test('older videos can be listed and downloaded', async () => {
  fresh({ uploads: uploads(1, 60) });
  const ch = await yt.addChannel({ url: '@test', keep: 2, check: false });
  await yt.checkChannel(ch.id);
  assert.equal((await yt.channelVideos(ch.id)).videos.length, 15);
  state.uploads = [...uploads(61, 61), ...state.uploads];
  save();
  const r = await yt.channelVideos(ch.id, 50);
  assert.equal(r.videos.length, 49);
  assert.equal(r.more, true);
  assert.equal(row('vid00000061'), undefined, 'a new upload is left for the next check');
  yt.videoAction(ch.id, 'vid00000020', 'get');
  await idle();
  assert.equal(row('vid00000020').status, 'downloaded');
  assert.equal(row('vid00000061').status, 'downloaded');
  yt.removeChannel(ch.id, true);
});

test('live streams: on request, or when a channel has nothing else', async () => {
  const day = (n) => 1_790_000_000 + n * 86_400;
  fresh({ uploads: uploads(1, 4).map((v, i) => ({ ...v, at: day(10 - i * 2) })), streams: [{ id: 'strm0000001', title: 'Stream', date: '20260301', at: day(9) }, { id: 'strm0000002', title: 'On now', live: 'is_live', at: day(11) }] });
  const a = await yt.addChannel({ url: '@test', keep: 2, streams: true, check: false });
  await yt.checkChannel(a.id);
  assert.deepEqual(files(a).map((f) => f.video_id).sort(), ['strm0000001', 'vid00000004']);
  yt.removeChannel(a.id, true);
  state.noVideos = true;
  save();
  const b = await yt.addChannel({ url: '@test', check: false });
  assert.equal(get(b.id).streams, 1);
  await yt.checkChannel(b.id);
  assert.deepEqual(files(b).map((f) => f.video_id), ['strm0000001']);
  yt.removeChannel(b.id, true);
  delete state.streams;
  save();
  await assert.rejects(yt.addChannel({ url: '@test', check: false }), /no videos or live streams/);
});

test('failures: for good, not yet, and when YouTube blocks the server', async () => {
  fresh();
  state.uploads[0].fail = 'Join this channel to get access to members-only content';
  state.uploads[1].fail = 'Premieres in 5 hours';
  save();
  const ch = await yt.addChannel({ url: '@test', keep: 3, check: false });
  let r = await yt.checkChannel(ch.id);
  assert.equal(r.error, null);
  assert.deepEqual([row('vid00000015').status, row('vid00000014').status, row('vid00000014').attempts, row('vid00000013').status], ['skipped', 'failed', 0, 'downloaded']);
  state.uploads = [...uploads(16, 18), ...state.uploads];
  for (const u of state.uploads.slice(0, 3)) u.fail = "Sign in to confirm you're not a bot. Use --cookies";
  save();
  r = await yt.checkChannel(ch.id);
  assert.match(r.error, /prove it isn't a bot/);
  // From here YouTube is left alone: no other channel, no search, no "check now".
  const lines = () => fs.readFileSync(process.env.FAKE_YT_STATE + '.log', 'utf8').split('\n').length;
  const before = lines();
  assert.match(yt.youtubePaused(), /slow down/);
  yt.queueYouTube([ch.id]);
  await assert.rejects(yt.lookup('something new'), /slow down/);
  assert.match((await yt.checkChannel(ch.id)).error, /slow down/);
  assert.equal(lines(), before);
  assert.deepEqual(yt.youtubeState.queue, [ch.id], 'waits its turn');
  yt.youtubeState.queue.length = 0;
  // New cookies end the pause.
  fs.writeFileSync(path.join(process.env.SILO_DATA_DIR, 'youtube-cookies.txt'), '# Netscape HTTP Cookie File');
  fs.utimesSync(path.join(process.env.SILO_DATA_DIR, 'youtube-cookies.txt'), new Date(), new Date(Date.now() + 1000));
  assert.equal(yt.youtubePaused(), null);
  assert.deepEqual([16, 17, 18].map((n) => row(`vid000000${n}`).attempts), [0, 0, 0]);
  for (const u of state.uploads) delete u.fail;
  save();
  await yt.checkChannel(ch.id);
  assert.equal(row('vid00000018').status, 'downloaded');
  yt.removeChannel(ch.id, true);
});

test('subtitles that are refused do not cost the video', async () => {
  fresh({ subsBlocked: true });
  const ch = await yt.addChannel({ url: '@test', keep: 1, check: false });
  assert.equal((await yt.checkChannel(ch.id)).error, null);
  assert.equal(files(ch).length, 1);
  assert.equal(yt.youtubePaused(), null);
  yt.removeChannel(ch.id, true);
});

test('sponsor segments are optional and never stop a download', async () => {
  fresh({ sponsorDown: true });
  const ch = await yt.addChannel({ url: '@test', keep: 1, sponsors: true, check: false });
  assert.equal((await yt.checkChannel(ch.id)).error, null);
  assert.equal(files(ch).length, 1);
  assert.match(fs.readFileSync(process.env.FAKE_YT_STATE + '.log', 'utf8'), /--sponsorblock-chapter-title Sponsor/);
  yt.removeChannel(ch.id, true);
});

test('adding many: known names need no lookup, same names get their own folders', async () => {
  fresh({ others: [{ channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', channel: 'Tools', uploads: uploads(101, 103) }, { channelId: 'UCbbbbbbbbbbbbbbbbbbbbbb', channel: 'Tools', uploads: uploads(201, 203) }] });
  const lines = () => fs.readFileSync(process.env.FAKE_YT_STATE + '.log', 'utf8').split('\n').length;
  const before = lines();
  const a = await yt.addChannel({ known: { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Tools' }, keep: 1, check: false });
  const b = await yt.addChannel({ known: { channelId: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Tools' }, keep: 1, check: false });
  assert.equal(lines(), before);
  assert.notEqual(a.folder, b.folder);
  await assert.rejects(yt.addChannel({ known: { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Other' }, check: false }), /already added/);
  await yt.checkChannel(b.id);
  assert.deepEqual(files(b).map((f) => f.video_id), ['vid00000203']);
  assert.match(fs.readFileSync(path.join(b.folder, 'tvshow.nfo'), 'utf8'), /A channel about tests/);
  yt.removeChannel(a.id, true);
  yt.removeChannel(b.id, true);
});

test('removing a channel stops its download', async () => {
  fresh({ slow: 20_000 });
  const ch = await yt.addChannel({ url: '@test', keep: 2, check: false });
  const t = Date.now();
  const checking = yt.checkChannel(ch.id);
  while (yt.youtubeState.progress == null) await new Promise((r) => setTimeout(r, 50));
  assert.equal(Math.round(yt.youtubeState.progress), 38);
  yt.removeChannel(ch.id, true);
  await checking;
  assert.ok(Date.now() - t < 10_000);
  assert.ok(!fs.existsSync(ch.folder));
});

test('an unplugged drive does not lose what was downloaded', async () => {
  fresh();
  const ch = await yt.addChannel({ url: '@test', keep: 2, check: false });
  await yt.checkChannel(ch.id);
  assert.equal(files(ch).length, 2);
  const root = path.dirname(ch.folder);
  fs.renameSync(root, `${root}-away`);
  fs.mkdirSync(root); // an unplugged drive leaves its empty folder behind
  assert.match((await yt.checkChannel(ch.id)).error, /drive/);
  assert.equal(files(ch).length, 2);
  assert.deepEqual(fs.readdirSync(root), []);
  fs.rmdirSync(root);
  fs.renameSync(`${root}-away`, root);
  assert.equal((await yt.checkChannel(ch.id)).error, null);
  yt.removeChannel(ch.id, true);
});

test('smaller files: a channel option that asks YouTube for its AV1 or VP9 copy', () => {
  const ch = q('SELECT * FROM youtube_channels').get() || q('SELECT * FROM youtube_channels WHERE id = ?').get(1);
  const sort = (c) => yt.formatArgs(c)[3];
  assert.equal(sort({ max_height: 1080 }), 'res,fps,hdr:sdr,vcodec:h264');
  assert.equal(sort({ max_height: 1080, small: 1 }), 'res,fps,hdr:sdr,vcodec:av01,+br');
  // Never more than 1080p, also for a channel set to 4K before there was a limit.
  assert.match(yt.formatArgs({ max_height: 2160 })[1], /^bv\[height<=1080\]/);
  assert.match(yt.formatArgs({ max_height: 720 })[1], /^bv\[height<=720\]/);
  if (!ch) return;
  assert.equal(yt.updateChannel(ch.id, { small: true }).small, 1);
  assert.equal(yt.updateChannel(ch.id, { keep: ch.keep }).small, 1); // kept when not mentioned
  assert.equal(yt.channelsOut().find((c) => c.id === ch.id).small, true);
  assert.equal(yt.updateChannel(ch.id, { small: false }).small, 0);
  assert.equal(yt.updateChannel(ch.id, { maxHeight: 2160 }).max_height, 1080);
});

test('room for newer videos: watched ones after 2 days, unwatched ones after a week', () => {
  const lib = q('SELECT id FROM libraries').get().id;
  const folder = path.join(tmp, 'week');
  fs.mkdirSync(folder, { recursive: true });
  const id = Number(q("INSERT INTO youtube_channels (library_id, url, name, folder, keep, created_at) VALUES (?, 'x:week', 'Week', ?, 9, 0)").run(lib, folder).lastInsertRowid);
  const ch = (keep) => ({ ...q('SELECT * FROM youtube_channels WHERE id = ?').get(id), keep });
  assert.deepEqual([ch(1).watched_days, ch(1).unwatched_days], [2, 7]); // also for channels from before these settings
  const one = createUser('week-one', 'pass1234', false);
  const two = createUser('week-two', 'pass1234', false);
  const add = (n, days) => {
    const file = path.join(folder, `v${n}.mp4`);
    fs.writeFileSync(file, 'x');
    q("INSERT INTO youtube_videos (channel_id, video_id, status, file, season, episode, updated_at) VALUES (?, ?, 'downloaded', ?, 2026, ?, ?)").run(id, `week-v${n}`, file, n, Date.now() - days * 86_400_000);
    return file;
  };
  const [ignored, justWatched, shared, watched, fresh] = [add(1, 8), add(2, 20), add(3, 20), add(4, 5), add(5, 1)];
  watch(one, justWatched, lib, 1);
  watch(one, shared, lib, 10);
  watch(one, watched, lib, 3);
  q('INSERT INTO progress (user_id, item_id, position, played, updated_at) VALUES (?, (SELECT id FROM items WHERE key = ?), 60, 0, ?)').run(two, `file:${shared}`, Date.now());
  const here = () => [ignored, justWatched, shared, watched, fresh].map((f) => fs.existsSync(f));

  assert.equal(yt.trimChannel(ch(5)), 0); // nothing newer came in: everything stays
  assert.equal(yt.trimChannel(ch(4)), 1);
  assert.deepEqual(here(), [true, true, true, false, true]); // a watched one goes before an older unwatched one
  assert.equal(yt.trimChannel({ ...ch(1), unwatched_days: 0 }), 0); // unwatched ones never
  assert.equal(yt.trimChannel(ch(1)), 1);
  assert.deepEqual(here(), [false, true, true, false, true]); // watched yesterday, someone in the middle of it, new: safe
  assert.equal(q("SELECT status FROM youtube_videos WHERE video_id = 'week-v1'").get().status, 'removed'); // so it isn't downloaded again
  const set = yt.updateChannel(id, { watchedDays: 4, unwatchedDays: 0 });
  assert.deepEqual([set.watched_days, set.unwatched_days], [4, 0]);
});
