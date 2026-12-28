// YouTube channels: Silo checks each channel on a schedule and downloads new uploads with yt-dlp into a
// TV library, one show per channel ("Channel/Season 2026/Channel - S2026E03 - Title [id].mp4", with .nfo,
// thumbnail and subtitles), so they play in every Silo app like any other show. The .nfo files always have a
// plot, which keeps Silo's online metadata lookup from matching a channel to an unrelated TV show.
//
// Each channel keeps its latest N videos (5 by default). When newer videos arrive, older ones are deleted to
// make room: first those watched at least 2 days ago, then those nobody has watched a week after their download (both
// are settings). Without newer videos nothing is deleted.
//
// yt-dlp: SILO_YTDLP if set, otherwise Silo downloads the official build into <data>/bin and keeps it up
// to date (YouTube changes often). Silo's own Node.js is given to yt-dlp as its JavaScript runtime.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { db, q, getSetting, setSetting } from './db.js';
import { queueScan } from './scanner.js';
import { diskSpace } from './disk.js';
import { fold } from './fold.js';
import { polite, rest, answered, wake, restingUntil, restingSince, restError } from './polite.js';

db.exec(`
CREATE TABLE IF NOT EXISTS youtube_channels (
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  channel_id TEXT,
  name TEXT NOT NULL,
  folder TEXT NOT NULL,
  keep INTEGER NOT NULL DEFAULT 5,
  max_height INTEGER NOT NULL DEFAULT 1080,
  last_checked INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS youtube_videos (
  channel_id INTEGER NOT NULL REFERENCES youtube_channels(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  title TEXT,
  status TEXT NOT NULL,      -- downloaded | skipped (older than the first check, or left out by a filter) | removed | failed (waiting for a try)
  file TEXT,
  season INTEGER,
  episode INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, video_id)
);
`);
{
  const addColumns = (table, cols) => {
    const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const [name, def] of Object.entries(cols)) if (!have.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  };
  addColumns('youtube_channels', {
    streams: 'INTEGER NOT NULL DEFAULT 0', // also finished live streams
    min_seconds: 'INTEGER NOT NULL DEFAULT 0', // leave out shorter videos
    only_words: 'TEXT', // only titles with one of these (comma separated)
    skip_words: 'TEXT', // leave out titles with one of these
    sponsors: 'INTEGER NOT NULL DEFAULT 0', // mark sponsor segments (SponsorBlock), for a "Skip sponsor" button
    small: 'INTEGER NOT NULL DEFAULT 0', // take YouTube's smaller copy (AV1 or VP9) instead of H.264
    // How long a video is safe from being deleted for a newer one:
    watched_days: 'INTEGER NOT NULL DEFAULT 2', // days after it was watched
    unwatched_days: 'INTEGER NOT NULL DEFAULT 7', // days after the download when nobody has watched it (0: always safe)
  });
  addColumns('youtube_videos', { size: 'INTEGER', duration: 'INTEGER' });
}

const env = process.env;
const CHECK_HOURS = Number(env.SILO_YOUTUBE_HOURS) || 6;
const MAX_ATTEMPTS = 3;
/** Downloads pause when the drive has less than this free. */
export const minFree = () => (Number(env.SILO_YOUTUBE_MIN_FREE_GB ?? 5) || 0) * 1e9;
const gb = (b) => `${(b / 1e9).toFixed(1)} GB`;
export const youtubeDir = path.resolve(env.SILO_YOUTUBE_DIR || path.join(config.dataDir, 'youtube'));

/** Rescans a library after files change (replaceable in tests). */
export const hooks = { rescan: (ids) => queueScan(ids) };

/** What the dashboard shows while the downloader works. */
export const youtubeState = { running: false, channelId: null, channel: null, video: null, videoId: null, progress: null, queue: [], lastError: null };

/** The download in progress, so removing its channel can stop it. */
let current = null; // { channelId, proc }

// ---------- yt-dlp ----------

function releaseAsset() {
  const { platform, arch } = process;
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  const musl = ['/lib/ld-musl-x86_64.so.1', '/lib/ld-musl-aarch64.so.1'].some((f) => fs.existsSync(f));
  if (arch === 'arm64') return musl ? 'yt-dlp_musllinux_aarch64' : 'yt-dlp_linux_aarch64';
  return musl ? 'yt-dlp_musllinux' : 'yt-dlp_linux';
}

const managedPath = path.join(config.dataDir, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
let installing = null;

/** Path to yt-dlp, downloading the official build the first time it's needed. */
async function ytdlpPath() {
  if (env.SILO_YTDLP) return env.SILO_YTDLP;
  if (fs.existsSync(managedPath)) return managedPath;
  installing ||= (async () => {
    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${releaseAsset()}`;
    console.log(`[youtube] Downloading yt-dlp from ${url}`);
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) });
    if (!r.ok) throw new Error(`Couldn't download yt-dlp (${r.status})`);
    fs.mkdirSync(path.dirname(managedPath), { recursive: true });
    const tmp = `${managedPath}.part`;
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, managedPath);
    setSetting('ytdlp_updated', String(Date.now()));
  })().finally(() => { installing = null; });
  await installing;
  return managedPath;
}

/** Keeps Silo's own copy of yt-dlp current; YouTube changes break old versions. At most once a day. */
async function updateYtdlp() {
  if (env.SILO_YTDLP || !fs.existsSync(managedPath)) return;
  if (Date.now() - Number(getSetting('ytdlp_updated') || 0) < 86_400_000) return;
  const r = await run(['-U'], { timeout: 120_000 }).catch((e) => ({ code: 1, stderr: e.message }));
  if (r.code === 0) setSetting('ytdlp_updated', String(Date.now()));
  else console.warn(`[youtube] yt-dlp update failed: ${String(r.stderr).trim().split('\n').pop()}`);
}

function baseArgs() {
  const a = ['--js-runtimes', `node:${process.execPath}`, '--ignore-config'];
  const cookies = env.SILO_YOUTUBE_COOKIES || path.join(config.dataDir, 'youtube-cookies.txt');
  if (fs.existsSync(cookies)) a.push('--cookies', cookies);
  if (path.isAbsolute(config.ffmpeg)) a.push('--ffmpeg-location', path.dirname(config.ffmpeg));
  return a;
}

/** Asks yt-dlp to stop (it passes that on to its own helpers), and insists a few seconds later. */
function stop(proc) {
  proc.kill('SIGTERM');
  setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL'); }, 5000).unref();
}

/** Runs yt-dlp; resolves with { code, stdout, stderr }. onLine gets each line of output as it comes. */
export async function run(args, { timeout = 3 * 3600_000, onLine, onStart } = {}) {
  const bin = await ytdlpPath();
  return new Promise((resolve, reject) => {
    const p = spawn(bin, [...(args[0] === '-U' ? [] : baseArgs()), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    onStart?.(p);
    // Downloads give way to whatever is playing.
    try { os.setPriority(p.pid, 10); } catch {}
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => stop(p), timeout);
    const lines = (chunk) => { if (onLine) for (const l of chunk.split(/\r?\n|\r/)) if (l.trim()) onLine(l); };
    p.stdout.on('data', (d) => { const s = d.toString(); stdout += s; lines(s); });
    p.stderr.on('data', (d) => { const s = d.toString(); stderr += s; lines(s); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

function lastLine(text) {
  const l = String(text || '').trim().split('\n').filter((x) => /ERROR|error/.test(x)).pop() || String(text || '').trim().split('\n').pop() || '';
  return l.replace(/^ERROR:\s*/, '').slice(0, 300);
}

/** yt-dlp's message in words that say what to do about it. */
function explain(message) {
  const m = String(message || '');
  if (/not a bot|HTTP Error 429|Too Many Requests/i.test(m)) return 'YouTube is asking this server to prove it isn\'t a bot. It usually passes by itself after some hours. If it doesn\'t, see "YouTube asks to sign in" in Silo\'s README.';
  if (/members-only|Join this channel|available to this channel's members/i.test(m)) return 'For paying members of the channel only';
  if (/confirm your age|age-restricted|inappropriate for some users/i.test(m)) return 'Age-restricted: YouTube wants a signed-in account';
  if (/Premieres in|will begin in|live event will begin/i.test(m)) return "Hasn't started yet";
  if (/Private video/i.test(m)) return 'Private video';
  if (/getaddrinfo|resolve host|name resolution|timed out|Network is unreachable|Connection refused/i.test(m)) return "Couldn't reach YouTube. Check the server's internet connection.";
  return m.replace(/^\[[\w:+]+\]\s*(?:[\w@.-]+:\s*)?/, '');
}
const forGood = (m) => /members-only|Join this channel|this channel's members|confirm your age|age-restricted|Private video/i.test(m);
const notYet = (m) => /Premieres in|will begin in|live event will begin/i.test(m);
const blocked = (m) => /not a bot|HTTP Error 429|Too Many Requests/i.test(m);

// ---------- channel URLs and names ----------

/** "@handle", "youtube.com/@handle", ".../channel/UC…", ".../c/Name", ".../user/Name" → the channel's base URL. */
export function channelUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Enter a channel address or @handle');
  if (/^@[\w.\-\u00b7-\uffff]+$/u.test(s)) return `https://www.youtube.com/${s}`;
  if (/^UC[\w-]{22}$/.test(s)) return `https://www.youtube.com/channel/${s}`;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a YouTube channel address"); }
  if (!/(^|\.)youtube\.com$/i.test(u.hostname)) throw new Error('Only YouTube channel addresses are supported');
  const m = u.pathname.match(/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/);
  if (!m) throw new Error('Use the channel’s address, like https://www.youtube.com/@name');
  return `https://www.youtube.com/${decodeURIComponent(m[1])}`;
}

/**
 * What someone typed or pasted: a channel (@handle, id or address), a link to one of its videos or playlists
 * (Silo finds the channel), or plain words to search for. → { kind: 'channel' | 'video' | 'playlist' | 'search', url | text }
 */
export function parseInput(input) {
  const s = String(input || '').trim();
  if (!s) throw new Error('Type a channel\'s name, or paste a link');
  if (/^@[\w.\-\u00b7-\uffff]+$/u.test(s) || /^UC[\w-]{22}$/.test(s)) return { kind: 'channel', url: channelUrl(s) };
  if (!/^https?:\/\//i.test(s) && !/^([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(s)) {
    if (/^[\w-]+(\.[\w-]+)+\/\S*$/.test(s)) throw new Error('That isn\'t a YouTube link');
    return { kind: 'search', text: s.slice(0, 100) };
  }
  let u;
  try { u = new URL(/^https?:/i.test(s) ? s : `https://${s}`); } catch { throw new Error("That doesn't look like a YouTube link"); }
  const host = u.hostname.toLowerCase();
  const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0]
    : /(^|\.)youtube\.com$/.test(host) ? u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1] : undefined;
  if (id === undefined && !/(^|\.)youtube\.com$/.test(host)) throw new Error('That isn\'t a YouTube link');
  if (id && /^[\w-]{6,20}$/.test(id)) return { kind: 'video', url: `https://www.youtube.com/watch?v=${id}` };
  const list = u.searchParams.get('list');
  if (list && /^[\w-]{10,60}$/.test(list)) return { kind: 'playlist', url: `https://www.youtube.com/playlist?list=${list}` };
  return { kind: 'channel', url: channelUrl(s) };
}

/** Characters that aren't allowed in file names on Windows/Linux/macOS, and trailing dots/spaces. */
export function safeName(s, max = 120) {
  return String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '') || 'Untitled';
}

const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function json(args) {
  if (youtubePaused()) throw restError('YouTube');
  const r = await run(['-J', ...args], { timeout: 180_000 });
  if (r.code !== 0) {
    if (blocked(r.stderr)) { backOff(); throw restError('YouTube'); }
    throw Object.assign(new Error(explain(lastLine(r.stderr)) || 'yt-dlp failed'), { raw: r.stderr });
  }
  answered('YouTube');
  return JSON.parse(r.stdout);
}

const https = (u) => (u ? String(u).replace(/^\/\//, 'https://') : null);
/** The channel's picture and banner from yt-dlp's list of thumbnails. */
function artOf(thumbs = []) {
  const pick = (id) => thumbs.find((t) => t.id === id)?.url;
  const widest = (test) => thumbs.filter((t) => t.width && test(t)).sort((a, b) => b.width - a.width)[0]?.url;
  return {
    avatar: https(pick('avatar_uncropped') || widest((t) => t.width === t.height)),
    banner: https(pick('banner_uncropped') || widest((t) => t.width > (t.height || 0) * 2)),
  };
}

const missingTab = (e) => /does not have a \w+ tab/i.test(e.raw || e.message);

/** One of a channel's tabs ("videos", "streams"), newest first; null when the channel doesn't have it. */
async function tab(url, name, count) {
  try {
    // approximate_date: dates from "3 days ago", enough to put videos and streams in order.
    return await json(['--flat-playlist', '--playlist-end', String(count), '--extractor-args', 'youtubetab:approximate_date', `${url}/${name}`]);
  } catch (e) {
    if (missingTab(e)) return null;
    throw e;
  }
}

/** The channel a video or playlist belongs to. */
async function ownerOf(target) {
  if (target.kind === 'video') {
    // YouTube's own small lookup is much quicker than yt-dlp; yt-dlp is the fallback.
    const r = await polite(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(target.url)}`, { tries: 1, timeout: 10_000 }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    try { if (r?.author_url) return channelUrl(r.author_url); } catch {}
  }
  const info = await json([...(target.kind === 'playlist' ? ['--flat-playlist', '--playlist-end', '1'] : ['--no-playlist']), target.url]);
  if (!info.channel_id) throw new Error(target.kind === 'playlist' ? "That playlist doesn't belong to a channel" : "Couldn't find that video's channel");
  return `https://www.youtube.com/channel/${info.channel_id}`;
}

const videoOut = (e) => ({ id: e.id, title: e.title || e.id, duration: e.duration || null, at: e.timestamp ? e.timestamp * 1000 : null });

/** Looks a channel up from anything parseInput() takes except a search: name, id, description, artwork, newest videos. */
async function resolveChannel(input, { videos = 1 } = {}) {
  const target = parseInput(input);
  if (target.kind === 'search') throw new Error('Enter a channel address or @handle');
  const url = target.kind === 'channel' ? target.url : await ownerOf(target);
  let info = await tab(url, 'videos', videos);
  const streamsOnly = !info;
  if (!info) info = await tab(url, 'streams', videos);
  if (!info) throw new Error("This channel has no videos or live streams (Silo doesn't download Shorts)");
  const name = info.channel || info.uploader || String(info.title || '').replace(/ - (Videos|Live)$/, '') || url.split('/').pop();
  return {
    url, name, channelId: info.channel_id || info.id || null, description: info.description || '', ...artOf(info.thumbnails),
    subscribers: info.channel_follower_count || null, streamsOnly, videos: (info.entries || []).filter((e) => e?.id).map(videoOut),
  };
}

const addedAs = (url, channelId) => q('SELECT id FROM youtube_channels WHERE url = ? OR (channel_id IS NOT NULL AND channel_id = ?)').get(url, channelId)?.id || null;

const found = new Map(); // search text -> { at, list }
/** Channels that match some words, best first. */
async function searchChannels(text) {
  const key = text.toLowerCase();
  let hit = found.get(key);
  if (!hit || Date.now() - hit.at > 600_000) {
    // sp=EgIQAg== is YouTube's own "Type: Channel" filter.
    const info = await json(['--flat-playlist', '--playlist-end', '12', `https://www.youtube.com/results?search_query=${encodeURIComponent(text)}&sp=EgIQAg%3D%3D`]);
    const list = (info.entries || []).filter((e) => /^UC[\w-]{22}$/.test(e?.channel_id || '')).map((e) => ({
      url: `https://www.youtube.com/channel/${e.channel_id}`, channelId: e.channel_id, name: e.channel || e.title, handle: e.uploader_id || null,
      description: e.description || '', subscribers: e.channel_follower_count || null, verified: !!e.channel_is_verified, avatar: artOf(e.thumbnails).avatar || https(e.thumbnails?.at(-1)?.url),
    }));
    hit = { at: Date.now(), list };
    if (found.size > 100) found.clear();
    found.set(key, hit);
  }
  return hit.list.map((c) => ({ ...c, added: !!addedAs(c.url, c.channelId) }));
}

/** For the Add dialog: a list of channels for words, one channel with its newest videos for a link. */
export async function lookup(input) {
  const target = parseInput(input);
  if (target.kind === 'search') return { search: target.text, channels: await searchChannels(target.text) };
  const c = await resolveChannel(input, { videos: 6 });
  return { channel: { ...c, added: !!addedAs(c.url, c.channelId) } };
}

/** Comma-separated words that appear in a title, at the start of a word ("live" finds "Live:" and "lives", not "olive"). */
const matching = (list, title) => {
  const t = ` ${fold(title)}`;
  return String(list || '').split(',').map((w) => w.trim()).filter((w) => fold(w) && t.includes(` ${fold(w)}`));
};
/** Why a channel's filters leave a video out, or null when they don't. */
export function leftOut(ch, v) {
  if (ch.min_seconds && v.duration && v.duration < ch.min_seconds) return `Shorter than ${Math.round(ch.min_seconds / 60)} min`;
  if (ch.only_words && !matching(ch.only_words, v.title).length) return 'Title has none of your words';
  const skip = matching(ch.skip_words, v.title)[0];
  return skip ? `Title has “${skip}”` : null;
}

/** The channel's newest uploads (newest first), without live streams still running, premieres and members-only videos. */
async function latestUploads(ch, count) {
  const lists = [await tab(ch.url, 'videos', count)];
  if (ch.streams || !lists[0]) lists.push(await tab(ch.url, 'streams', count));
  if (!lists.some(Boolean)) throw new Error('This channel has no videos any more');
  const seen = new Set();
  const all = lists.filter(Boolean).flatMap((l) => l.entries || [])
    // Video ids become folder names, so only accept ones shaped like YouTube's.
    .filter((e) => e && /^[\w-]{6,20}$/.test(e.id || '') && !['is_live', 'is_upcoming'].includes(e.live_status)
      && !['subscriber_only', 'premium_only', 'private'].includes(e.availability) && !seen.has(e.id) && seen.add(e.id))
    .map(videoOut);
  // Two lists are only put in order when every video has a date.
  return lists.filter(Boolean).length > 1 && all.every((v) => v.at) ? all.sort((a, b) => b.at - a.at) : all;
}

async function saveImage(url, file) {
  if (!url || fs.existsSync(file)) return;
  try {
    // With a time limit: a picture that never arrives must not hold up every download after it.
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (r.ok) fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  } catch { /* tried again at the next check */ }
}

/** Show folder: tvshow.nfo with the channel description, its avatar as poster.jpg and banner as fanart.jpg. */
async function writeShowFiles(ch, info) {
  fs.mkdirSync(ch.folder, { recursive: true });
  const nfo = path.join(ch.folder, 'tvshow.nfo');
  if (!fs.existsSync(nfo)) {
    fs.writeFileSync(nfo, `<?xml version="1.0" encoding="UTF-8"?>\n<tvshow>\n  <title>${xmlEsc(ch.name)}</title>\n  <plot>${xmlEsc(info?.description || `Videos from ${ch.name} on YouTube.`)}</plot>\n  <genre>YouTube</genre>\n  <uniqueid type="youtube">${xmlEsc(ch.channel_id || '')}</uniqueid>\n</tvshow>\n`);
  }
  await saveImage(info?.avatar, path.join(ch.folder, 'poster.jpg'));
  await saveImage(info?.banner, path.join(ch.folder, 'fanart.jpg'));
}

// ---------- downloading one video ----------

function nextEpisode(ch, season) {
  return (q('SELECT MAX(episode) AS n FROM youtube_videos WHERE channel_id = ? AND season = ?').get(ch.id, season)?.n || 0) + 1;
}

const exists = (id) => !!q('SELECT 1 FROM youtube_channels WHERE id = ?').get(id);

/** Never more than 1080p, also for channels set to more before this limit. */
const MAX_HEIGHT = 1080;

/**
 * Which of YouTube's copies to take: the biggest picture up to the chosen quality, then
 * - normally H.264, which every TV and browser plays directly.
 * - for smaller files AV1, else VP9: the same picture in clearly less data, already compressed by YouTube.
 * With AAC sound in MP4 where possible, and never HDR, which older screens can't show.
 */
export function formatArgs(ch) {
  const h = Math.min(ch.max_height || MAX_HEIGHT, MAX_HEIGHT);
  return ['-f', `bv[height<=${h}]+ba[acodec^=mp4a]/bv[height<=${h}]+ba/b[height<=${h}]/b`,
    '-S', `res,fps,hdr:sdr,vcodec:${ch.small ? 'av01,+br' : 'h264'}`];
}

/** Downloads one video into the channel's show folder. Returns the saved video file. */
async function downloadVideo(ch, video) {
  const tmp = path.join(ch.folder, '.incoming', video.id);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  youtubeState.video = video.title;
  youtubeState.videoId = video.id;
  youtubeState.progress = null;
  let part = 0; // video and sound are separate downloads: show them as one, with the video as most of it
  let last = 0;
  const get = ({ sponsors, subs = true }) => run([
    // Take it easy between requests, as yt-dlp advises for servers.
    '--sleep-requests', String(pace.request), '--sleep-subtitles', String(pace.subtitles),
    ...formatArgs(ch), '--merge-output-format', 'mp4',
    '--write-info-json', '--write-thumbnail', '--convert-thumbnails', 'jpg',
    ...(subs ? ['--write-subs', '--sub-langs', 'en,en-US,en-GB', '--convert-subs', 'srt'] : []), '--embed-chapters',
    ...(sponsors ? ['--sponsorblock-mark', 'sponsor', '--sponsorblock-chapter-title', 'Sponsor'] : []),
    '--no-playlist', '--newline', '-o', path.join(tmp, 'video.%(ext)s'),
    `https://www.youtube.com/watch?v=${video.id}`,
  ], {
    onLine: (l) => {
      const m = l.match(/\[download\]\s+([\d.]+)%/);
      if (!m) return;
      const pct = Number(m[1]);
      if (pct < last - 50) part++;
      last = pct;
      youtubeState.progress = part === 0 ? pct * 0.9 : Math.min(99, 90 + pct * 0.09);
    },
    onStart: (proc) => { current = { channelId: ch.id, proc }; },
  }).finally(() => { current = null; });
  try {
    let r = await get({ sponsors: ch.sponsors });
    // Subtitles have their own, stricter limit: do without them rather than lose the video or press on.
    if (r.code !== 0 && /subtitles/i.test(lastLine(r.stderr)) && blocked(r.stderr)) r = await get({ sponsors: ch.sponsors, subs: false });
    // The sponsor list is a separate free service; a video is fine without it.
    if (r.code !== 0 && ch.sponsors && /sponsorblock/i.test(r.stderr)) r = await get({ sponsors: false });
    if (!exists(ch.id)) throw new Error('Channel removed');
    if (r.code !== 0) throw new Error(lastLine(r.stderr) || `yt-dlp exited with ${r.code}`);
    const files = fs.readdirSync(tmp);
    const media = files.find((f) => /^video\.(mp4|mkv|webm|mov)$/i.test(f));
    if (!media) throw new Error('yt-dlp finished without a video file');
    let info = {};
    try { info = JSON.parse(fs.readFileSync(path.join(tmp, 'video.info.json'), 'utf8')); } catch {}

    const d = String(info.upload_date || '');
    const aired = /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
    const season = aired ? Number(d.slice(0, 4)) : new Date().getFullYear();
    const episode = nextEpisode(ch, season);
    const title = info.title || video.title;
    const base = `${safeName(ch.name, 60)} - S${season}E${String(episode).padStart(2, '0')} - ${safeName(title, 100)} [${video.id}]`;
    const dir = path.join(ch.folder, `Season ${season}`);
    fs.mkdirSync(dir, { recursive: true });

    const dest = path.join(dir, base + path.extname(media).toLowerCase());
    fs.renameSync(path.join(tmp, media), dest);
    if (files.includes('video.jpg')) fs.renameSync(path.join(tmp, 'video.jpg'), path.join(dir, `${base}-thumb.jpg`));
    for (const f of files.filter((x) => /^video\..+\.srt$/i.test(x))) {
      fs.renameSync(path.join(tmp, f), path.join(dir, base + f.slice('video'.length)));
    }
    fs.writeFileSync(path.join(dir, `${base}.nfo`), `<?xml version="1.0" encoding="UTF-8"?>\n<episodedetails>\n  <title>${xmlEsc(title)}</title>\n  <season>${season}</season>\n  <episode>${episode}</episode>\n${aired ? `  <aired>${aired}</aired>\n` : ''}  <plot>${xmlEsc(info.description || title)}</plot>\n  <uniqueid type="youtube">${xmlEsc(video.id)}</uniqueid>\n</episodedetails>\n`);
    q('UPDATE youtube_videos SET status = ?, file = ?, season = ?, episode = ?, title = ?, size = ?, duration = ?, error = NULL, updated_at = ? WHERE channel_id = ? AND video_id = ?')
      .run('downloaded', dest, season, episode, title, fs.statSync(dest).size, Math.round(info.duration || video.duration || 0) || null, Date.now(), ch.id, video.id);
    return dest;
  } finally {
    Object.assign(youtubeState, { video: null, videoId: null, progress: null });
    fs.rmSync(tmp, { recursive: true, force: true });
    try { fs.rmdirSync(path.join(ch.folder, '.incoming')); } catch {}
    if (!exists(ch.id)) try { fs.rmdirSync(ch.folder); } catch {}
  }
}

/** Deletes a downloaded video and the files that go with it (thumbnail, .nfo, subtitles). */
function deleteVideoFiles(file) {
  if (!file) return;
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (n === path.basename(file) || n === `${base}-thumb.jpg` || n === `${base}.nfo` || (n.startsWith(`${base}.`) && n.endsWith('.srt'))) {
      fs.rmSync(path.join(dir, n), { force: true });
    }
  }
  try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch {}
}

const DAY = 86_400_000;

/** When someone last finished this file, or null. */
function watchedAt(file) {
  return q('SELECT MAX(p.updated_at) AS at FROM items i JOIN progress p ON p.item_id = i.id WHERE i.key = ? AND p.played = 1').get(`file:${file}`)?.at ?? null;
}
const watched = (file) => watchedAt(file) !== null;

/** Is someone in the middle of it? (Left alone for a week, it counts as given up.) */
function halfway(file) {
  return !!q('SELECT 1 FROM items i JOIN progress p ON p.item_id = i.id WHERE i.key = ? AND p.played = 0 AND p.position > 0 AND p.updated_at > ? LIMIT 1').get(`file:${file}`, Date.now() - 7 * DAY);
}

/**
 * Makes room for newer videos: when a channel has more than `keep`, the extra ones are deleted. First the ones watched at
 * least `watched_days` ago, then the ones nobody has watched `unwatched_days` after their download, oldest first. Videos
 * that are still safe stay for now, and so does one that someone is in the middle of. Returns how many were removed.
 */
export function trimChannel(ch) {
  const rows = q("SELECT video_id, file, updated_at FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded' ORDER BY season, episode").all(ch.id);
  const remove = (row) => q("UPDATE youtube_videos SET status = 'removed', updated_at = ? WHERE channel_id = ? AND video_id = ?").run(Date.now(), ch.id, row.video_id);
  const here = rows.filter((row) => fs.existsSync(row.file) || (remove(row), false)); // deleted outside Silo
  let removed = rows.length - here.length;
  let extra = here.length - ch.keep;
  if (extra <= 0) return removed;
  const now = Date.now();
  const seen = here.map((row) => ({ row, at: watchedAt(row.file) }));
  const done = seen.filter((v) => v.at !== null && v.at <= now - (ch.watched_days ?? 2) * DAY);
  const ignored = ch.unwatched_days ? seen.filter((v) => v.at === null && v.row.updated_at <= now - ch.unwatched_days * DAY) : [];
  for (const { row } of [...done, ...ignored]) {
    if (extra <= 0) break;
    if (halfway(row.file)) continue;
    deleteVideoFiles(row.file);
    remove(row);
    extra--;
    removed++;
  }
  return removed;
}

// ---------- checking channels ----------

/**
 * There are downloads, but the folder that holds the channels is gone or empty: an unplugged drive. Going on would fill the
 * disk underneath, and take everything that was downloaded for deleted.
 */
function driveAway(ch) {
  if (!q("SELECT 1 FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded' LIMIT 1").get(ch.id)) return false;
  try { return !fs.readdirSync(path.dirname(ch.folder)).length; } catch { return true; }
}

/** Looks for new uploads, downloads them, and makes room by deleting watched ones. */
export async function checkChannel(id) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  if (!ch) return;
  youtubeState.channel = ch.name;
  youtubeState.channelId = ch.id;
  let changed = 0;
  let error = null;
  try {
    if (driveAway(ch)) throw new Error('Its folder is empty or missing. Is the drive connected?');
    if (!['tvshow.nfo', 'poster.jpg'].every((f) => fs.existsSync(path.join(ch.folder, f)))) {
      const info = await resolveChannel(ch.url).catch(() => null);
      await writeShowFiles(ch, info);
    }
    const known = new Map(q('SELECT video_id, status FROM youtube_videos WHERE channel_id = ?').all(ch.id).map((r) => [r.video_id, r]));
    const filtered = ch.min_seconds || ch.only_words || ch.skip_words;
    const latest = await latestUploads(ch, (Math.max(ch.keep, 10) + 5) * (filtered ? 3 : 1));
    const firstCheck = known.size === 0;
    const note = (v, status, why = null) => q('INSERT INTO youtube_videos (channel_id, video_id, title, duration, status, error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(ch.id, v.id, v.title, v.duration, status, why, Date.now());
    let take = 0;
    for (const v of latest) {
      if (known.has(v.id)) continue;
      const why = leftOut(ch, v);
      if (why) note(v, 'skipped', why);
      // First check: the newest `keep` videos; the back catalog stays on YouTube unless someone asks for it.
      else if (firstCheck && take >= ch.keep) note(v, 'skipped');
      else { note(v, 'failed'); take++; }
    }
    // Everything waiting for a try, also what has dropped off the channel's front page since. Oldest first, so
    // episode numbers follow upload order.
    const order = new Map(latest.map((v, i) => [v.id, i]));
    const waiting = q("SELECT video_id AS id, title, duration FROM youtube_videos WHERE channel_id = ? AND status = 'failed' AND attempts < ?").all(ch.id, MAX_ATTEMPTS)
      .sort((a, b) => (order.get(b.id) ?? 1e9) - (order.get(a.id) ?? 1e9));
    for (const [i, v] of waiting.entries()) {
      if (i) await breathe(pace.video);
      if (!exists(ch.id)) return { changed, error: null };
      const space = diskSpace(ch.folder);
      if (space && space.free < minFree()) {
        // Leave the rest for the next check (they stay queued, without using up their retries).
        error = `Paused: only ${gb(space.free)} free on the drive (Silo keeps ${gb(minFree())} free). Make room or lower "keep".`;
        break;
      }
      try {
        await downloadVideo(ch, v);
        answered('YouTube');
        changed++;
        if (changed === 1 && waiting.length > 1) hooks.rescan([ch.library_id]); // something to watch while the rest downloads
      } catch (e) {
        if (!exists(ch.id)) return { changed, error: null };
        const set = (status, used) => q('UPDATE youtube_videos SET status = ?, attempts = attempts + ?, error = ?, updated_at = ? WHERE channel_id = ? AND video_id = ?').run(status, used, explain(e.message), Date.now(), ch.id, v.id);
        console.warn(`[youtube] ${ch.name}: ${v.title}: ${e.message}`);
        if (notYet(e.message)) { set('failed', 0); continue; } // a premiere: later
        if (forGood(e.message)) { set('skipped', 0); continue; }
        if (blocked(e.message)) { set('failed', 0); backOff(); error = explain(e.message); break; } // the rest would fail the same way
        error = `${v.title}: ${explain(e.message)}`;
        set('failed', 1);
      }
    }
    changed += trimChannel(ch);
  } catch (e) {
    error = e.message;
    console.warn(`[youtube] ${ch.name}: ${e.message}`);
  }
  q('UPDATE youtube_channels SET last_checked = ?, last_error = ? WHERE id = ?').run(Date.now(), error, ch.id);
  if (changed) hooks.rescan([ch.library_id]);
  return { changed, error };
}

let working = false;

/** Queues channels to check (all that are due, or the ones given) and works through them one at a time. */
export function queueYouTube(ids) {
  const due = ids || q('SELECT id FROM youtube_channels WHERE last_checked IS NULL OR last_checked < ?').all(Date.now() - CHECK_HOURS * 3600_000).map((r) => r.id);
  for (const id of due) if (!youtubeState.queue.includes(id)) youtubeState.queue.push(id);
  if (!working && youtubeState.queue.length && !youtubePaused()) work();
}

/** Seconds between requests, and [least, most] between videos and channels. Changed by tests. */
export const pace = { request: 1, subtitles: 5, video: [15, 30], channel: [5, 12] };
const breathe = ([least, most]) => new Promise((r) => setTimeout(r, (least + Math.random() * (most - least)) * 1000));

/** After YouTube blocks this server: two hours without any request, and longer each time it happens again. */
const backOff = () => rest('YouTube', 0, [2, 6, 12, 24, 48].map((h) => h * 3600_000));

/** Why nothing is asked of YouTube at the moment, or null. New cookies end the pause: they are the way out of a block. */
export function youtubePaused() {
  if (!restingUntil('YouTube')) return null;
  try {
    if (fs.statSync(env.SILO_YOUTUBE_COOKIES || path.join(config.dataDir, 'youtube-cookies.txt')).mtimeMs > restingSince('YouTube') && !cookiesTried.has(restingSince('YouTube'))) {
      cookiesTried.add(restingSince('YouTube'));
      wake('YouTube');
      return null;
    }
  } catch {}
  return restError('YouTube').message;
}
const cookiesTried = new Set(); // yt-dlp also writes to the cookie file, so a pause is ended this way only once

async function work() {
  working = true;
  youtubeState.running = true;
  try {
    await updateYtdlp().catch(() => {});
    for (let first = true; youtubeState.queue.length && !youtubePaused(); first = false) {
      if (!first) await breathe(pace.channel);
      const id = youtubeState.queue.shift();
      if (id === undefined) break;
      const r = await checkChannel(id).catch((e) => ({ error: e.message }));
      youtubeState.lastError = r?.error || null;
    }
  } finally {
    Object.assign(youtubeState, { running: false, channelId: null, channel: null, video: null, videoId: null, progress: null });
    working = false;
  }
}

/** Checks channels that are due every few minutes. */
export function startYouTube() {
  setTimeout(() => queueYouTube(), 60_000).unref();
  setInterval(() => queueYouTube(), 10 * 60_000).unref();
}

// ---------- adding and removing ----------

/** The library a new channel goes into: the one given, or a "YouTube" TV library (created if needed). */
function targetLibrary(libraryId) {
  if (libraryId) {
    const lib = q('SELECT * FROM libraries WHERE id = ?').get(Number(libraryId));
    if (!lib) throw new Error('Library not found');
    if (lib.type !== 'tv') throw new Error('YouTube channels go into a TV shows library');
    return lib;
  }
  const existing = q("SELECT * FROM libraries WHERE type = 'tv'").all().find((l) => JSON.parse(l.paths).includes(youtubeDir));
  if (existing) return existing;
  fs.mkdirSync(youtubeDir, { recursive: true });
  const r = q('INSERT INTO libraries (name, type, paths, created_at) VALUES (?, ?, ?, ?)').run('YouTube', 'tv', JSON.stringify([youtubeDir]), Date.now());
  return q('SELECT * FROM libraries WHERE id = ?').get(Number(r.lastInsertRowid));
}

/** A channel's settings from a request; what isn't given keeps its value (or the default). */
function cleanOptions(o = {}, was = {}) {
  const pick = (v, old, fn) => (v === undefined || v === null ? old : fn(v));
  const text = (v) => String(v).split(',').map((w) => w.trim()).filter(Boolean).join(', ').slice(0, 300) || null;
  return {
    keep: pick(o.keep, was.keep ?? 5, clampKeep),
    max_height: HEIGHTS.includes(Number(o.maxHeight)) ? Number(o.maxHeight) : Math.min(was.max_height ?? MAX_HEIGHT, MAX_HEIGHT),
    streams: pick(o.streams, was.streams ?? 0, (v) => (v ? 1 : 0)),
    sponsors: pick(o.sponsors, was.sponsors ?? 0, (v) => (v ? 1 : 0)),
    watched_days: pick(o.watchedDays, was.watched_days ?? 2, clampDays),
    unwatched_days: pick(o.unwatchedDays, was.unwatched_days ?? 7, clampDays),
    small: pick(o.small, was.small ?? 0, (v) => (v ? 1 : 0)),
    min_seconds: pick(o.minMinutes, was.min_seconds ?? 0, (v) => Math.max(0, Math.min(600, Number(v) || 0)) * 60),
    only_words: pick(o.onlyWords, was.only_words ?? null, text),
    skip_words: pick(o.skipWords, was.skip_words ?? null, text),
  };
}
const clampDays = (v) => Math.max(0, Math.min(365, Math.round(Number(v)) || 0));
const HEIGHTS = [480, 720, 1080];
const OPTION_COLS = ['keep', 'max_height', 'streams', 'sponsors', 'small', 'watched_days', 'unwatched_days', 'min_seconds', 'only_words', 'skip_words'];

export function updateChannel(id, options) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  if (!ch) return null;
  const o = cleanOptions(options, ch);
  q(`UPDATE youtube_channels SET ${OPTION_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...OPTION_COLS.map((c) => o[c]), id);
  const now = { ...ch, ...o };
  if (trimChannel(now)) hooks.rescan([ch.library_id]);
  return now;
}

/** A folder no other channel uses: two channels can have the same name. */
function freeFolder(root, info) {
  const taken = (f) => !!q('SELECT 1 FROM youtube_channels WHERE folder = ? COLLATE NOCASE').get(f);
  const folder = path.join(root, safeName(info.name, 80));
  if (!taken(folder)) return folder;
  const tagged = path.join(root, `${safeName(info.name, 60)} (${safeName(info.channelId || info.url.split('/').pop(), 30)})`);
  if (taken(tagged)) throw new Error(`${info.name} is already added`);
  return tagged;
}

/**
 * Follows a channel. `known` ({ channelId, name }) skips the lookup: search results and Google's list of
 * subscriptions already have both, so many channels can be added at once.
 */
export async function addChannel({ url, libraryId, known, check = true, ...options }) {
  const id = String(known?.channelId || '');
  const info = known && /^UC[\w-]{22}$/.test(id) && String(known.name || '').trim()
    ? { url: `https://www.youtube.com/channel/${id}`, channelId: id, name: String(known.name).trim().slice(0, 120), partial: true }
    : await resolveChannel(url);
  if (addedAs(info.url, info.channelId)) throw new Error(`${info.name} is already added`);
  const lib = targetLibrary(libraryId);
  const root = JSON.parse(lib.paths)[0];
  if (!root) throw new Error('That library has no folder');
  const folder = freeFolder(root, info);
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.accessSync(folder, fs.constants.W_OK);
  } catch { throw new Error(`Silo can't write to ${root}. Choose another library, or give Silo write access to that folder.`); }
  const o = cleanOptions({ ...options, streams: options.streams || info.streamsOnly });
  const cols = ['library_id', 'url', 'channel_id', 'name', 'folder', 'created_at', ...OPTION_COLS];
  const r = q(`INSERT INTO youtube_channels (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(lib.id, info.url, info.channelId, info.name, folder, Date.now(), ...OPTION_COLS.map((c) => o[c]));
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(Number(r.lastInsertRowid));
  // A partial lookup has no description or artwork: the first check gets them.
  if (!info.partial) await writeShowFiles(ch, info).catch(() => {});
  if (check) queueYouTube([ch.id]);
  return ch;
}

// ---------- one channel's videos ----------

/** What Silo knows about a channel's videos, newest first. With `older`, looks that much further back on YouTube. */
export async function channelVideos(id, older = 0) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  if (!ch) return null;
  const rows = () => new Map(q('SELECT * FROM youtube_videos WHERE channel_id = ?').all(id).map((r) => [r.video_id, r]));
  let known = rows();
  let order = [];
  let more = false;
  if (older && ch.last_checked && known.size) {
    const count = Math.min(500, older);
    const list = await latestUploads(ch, count);
    more = list.length >= count * 0.8 && count < 500;
    order = list.map((v) => v.id);
    // Uploads newer than anything Silo knows are left for the next check, which downloads them.
    const from = list.findIndex((v) => known.has(v.id));
    if (from >= 0) for (const v of list.slice(from)) if (!known.has(v.id)) {
      q('INSERT INTO youtube_videos (channel_id, video_id, title, duration, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, v.id, v.title, v.duration, 'skipped', Date.now());
    }
    known = rows();
  }
  const at = new Map(order.map((v, i) => [v, i]));
  // Without YouTube's own order: downloaded ones by episode, then the rest as they were found.
  const list = [...known.values()];
  if (order.length) list.sort((a, b) => (at.get(a.video_id) ?? 1e9) - (at.get(b.video_id) ?? 1e9));
  else {
    const rank = (r) => (r.status === 'failed' ? 0 : r.season ? 1 : 2);
    list.sort((a, b) => rank(a) - rank(b) || (b.season || 0) - (a.season || 0) || (b.episode || 0) - (a.episode || 0));
  }
  const watchedIds = new Set(list.filter((r) => r.status === 'downloaded' && watched(r.file)).map((r) => r.video_id));
  return {
    more: order.length ? more : !!ch.last_checked,
    videos: list.map((r) => ({
      id: r.video_id, title: r.title, duration: r.duration, size: r.status === 'downloaded' ? r.size : null, note: r.status === 'downloaded' ? null : r.error, watched: watchedIds.has(r.video_id),
      status: youtubeState.channelId === id && youtubeState.videoId === r.video_id ? 'downloading' : r.status === 'failed' ? (r.attempts >= MAX_ATTEMPTS ? 'failed' : 'waiting') : r.status,
      itemId: r.status === 'downloaded' ? q('SELECT id FROM items WHERE library_id = ? AND key = ?').get(ch.library_id, `file:${r.file}`)?.id || null : null,
    })),
  };
}

/** "get" downloads a video that was skipped, removed or failed; "delete" removes a downloaded one. */
export function videoAction(id, videoId, action) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  const v = ch && q('SELECT * FROM youtube_videos WHERE channel_id = ? AND video_id = ?').get(id, videoId);
  if (!v) return false;
  const set = (status, attempts) => q('UPDATE youtube_videos SET status = ?, attempts = ?, error = NULL, updated_at = ? WHERE channel_id = ? AND video_id = ?').run(status, attempts, Date.now(), id, videoId);
  if (action === 'get' && v.status !== 'downloaded') {
    set('failed', 0);
    queueYouTube([id]);
  } else if (action === 'delete' && v.status === 'downloaded') {
    deleteVideoFiles(v.file);
    set('removed', v.attempts);
    hooks.rescan([ch.library_id]);
  } else if (action === 'skip' && v.status === 'failed') set('skipped', 0);
  return true;
}

function clampKeep(n) {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 1 ? Math.min(v, 200) : 5;
}

/** Stops following a channel. With deleteFiles, also deletes the videos Silo downloaded for it. */
export function removeChannel(id, deleteFiles) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  if (!ch) return false;
  if (deleteFiles) {
    for (const r of q("SELECT file FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded'").all(id)) deleteVideoFiles(r.file);
    for (const f of ['tvshow.nfo', 'poster.jpg', 'fanart.jpg']) fs.rmSync(path.join(ch.folder, f), { force: true });
    fs.rmSync(path.join(ch.folder, '.incoming'), { recursive: true, force: true });
    try { if (!fs.readdirSync(ch.folder).length) fs.rmdirSync(ch.folder); } catch {}
  }
  q('DELETE FROM youtube_channels WHERE id = ?').run(id);
  youtubeState.queue = youtubeState.queue.filter((x) => x !== id);
  if (current?.channelId === id) stop(current.proc); // its download
  if (deleteFiles) hooks.rescan([ch.library_id]);
  return true;
}

/** The newest downloads, for the Dashboard. */
export function recentDownloads(limit = 12) {
  return q(`SELECT v.title, v.updated_at, v.file, c.name AS channel, c.library_id FROM youtube_videos v JOIN youtube_channels c ON c.id = v.channel_id
            WHERE v.status = 'downloaded' ORDER BY v.updated_at DESC LIMIT ?`).all(limit).map((r) => ({
    title: r.title, channel: r.channel, at: r.updated_at,
    itemId: q('SELECT id FROM items WHERE library_id = ? AND key = ?').get(r.library_id, `file:${r.file}`)?.id || null,
  }));
}

/** Each drive that holds YouTube videos: free space and how much the videos take. */
export function youtubeDisks() {
  const drives = new Map();
  const add = (folder, bytes) => {
    const d = diskSpace(folder);
    if (!d) return;
    const key = `${d.total}:${d.free}`; // same numbers = same drive
    const e = drives.get(key) || { path: folder, free: d.free, total: d.total, used: 0 };
    e.used += bytes;
    drives.set(key, e);
  };
  const chans = q('SELECT * FROM youtube_channels').all();
  if (!chans.length) add(youtubeDir, 0);
  for (const c of chans) {
    // Videos from before Silo noted sizes: measure once.
    for (const r of q("SELECT video_id, file FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded' AND size IS NULL").all(c.id)) {
      try { q('UPDATE youtube_videos SET size = ? WHERE channel_id = ? AND video_id = ?').run(fs.statSync(r.file).size, c.id, r.video_id); } catch {}
    }
    const bytes = q("SELECT COALESCE(SUM(size), 0) AS n FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded'").get(c.id).n;
    add(c.folder, bytes);
  }
  return [...drives.values()].map((d) => ({ ...d, minFree: minFree() }));
}

export function channelsOut() {
  return q('SELECT c.*, l.name AS library_name FROM youtube_channels c LEFT JOIN libraries l ON l.id = c.library_id ORDER BY c.name COLLATE NOCASE').all().map((c) => {
    const seriesId = q("SELECT e.parent_id AS season, s.parent_id AS show FROM youtube_videos v JOIN items e ON e.library_id = ? AND e.key = 'file:' || v.file JOIN items s ON s.id = e.parent_id WHERE v.channel_id = ? AND v.status = 'downloaded' LIMIT 1").get(c.library_id, c.id)?.show || null;
    const bytes = q("SELECT COALESCE(SUM(size), 0) AS n FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded'").get(c.id).n;
    const counts = Object.fromEntries(q('SELECT status, COUNT(*) AS n FROM youtube_videos WHERE channel_id = ? GROUP BY status').all(c.id).map((r) => [r.status, r.n]));
    const failing = q("SELECT title, error FROM youtube_videos WHERE channel_id = ? AND status = 'failed' AND attempts > 0 AND updated_at > ? ORDER BY updated_at DESC LIMIT 1").get(c.id, Date.now() - 14 * 86_400_000);
    return {
      id: c.id, name: c.name, url: c.url, libraryId: c.library_id, libraryName: c.library_name, folder: c.folder, keep: c.keep,
      maxHeight: Math.min(c.max_height, MAX_HEIGHT), lastChecked: c.last_checked, lastError: c.last_error || (failing ? `${failing.title}: ${failing.error}` : null),
      videos: counts.downloaded || 0, removed: counts.removed || 0,
      streams: !!c.streams, sponsors: !!c.sponsors, small: !!c.small, watchedDays: c.watched_days, unwatchedDays: c.unwatched_days, minMinutes: Math.round(c.min_seconds / 60), onlyWords: c.only_words || '', skipWords: c.skip_words || '',
      size: bytes, waiting: counts.failed || 0, seriesId, hasArt: fs.existsSync(path.join(c.folder, 'poster.jpg')),
      checking: youtubeState.channelId === c.id, queued: youtubeState.queue.includes(c.id),
    };
  });
}
