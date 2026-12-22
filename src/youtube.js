// YouTube channels: Silo checks each channel on a schedule and downloads new uploads with yt-dlp into a
// TV library, one show per channel ("Channel/Season 2026/Channel - S2026E03 - Title [id].mp4", with .nfo,
// thumbnail and subtitles), so they play in every Silo app like any other show. The .nfo files always have a
// plot, which keeps Silo's online metadata lookup from matching a channel to an unrelated TV show.
//
// Each channel keeps its latest N videos (5 by default). When newer videos arrive, the oldest ones that
// someone has watched are deleted to make room; videos nobody has watched yet are never deleted.
//
// yt-dlp: SILO_YTDLP if set, otherwise Silo downloads the official build into <data>/bin and keeps it up
// to date (YouTube changes often). Silo's own Node.js is given to yt-dlp as its JavaScript runtime.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { db, q, getSetting, setSetting } from './db.js';
import { queueScan } from './scanner.js';
import { diskSpace } from './disk.js';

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
  status TEXT NOT NULL,      -- downloaded | skipped (older than the first check) | removed | failed
  file TEXT,
  season INTEGER,
  episode INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, video_id)
);
`);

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
export const youtubeState = { running: false, channel: null, video: null, progress: null, queue: [], lastError: null };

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
export async function ytdlpPath() {
  if (env.SILO_YTDLP) return env.SILO_YTDLP;
  if (fs.existsSync(managedPath)) return managedPath;
  installing ||= (async () => {
    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${releaseAsset()}`;
    console.log(`[youtube] Downloading yt-dlp from ${url}`);
    const r = await fetch(url, { redirect: 'follow' });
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
  const a = ['--js-runtimes', `node:${process.execPath}`, '--no-progress', '--ignore-config'];
  if (path.isAbsolute(config.ffmpeg)) a.push('--ffmpeg-location', path.dirname(config.ffmpeg));
  return a;
}

/** Runs yt-dlp; resolves with { code, stdout, stderr }. onLine gets each line of output as it comes. */
export async function run(args, { timeout = 3 * 3600_000, onLine } = {}) {
  const bin = await ytdlpPath();
  return new Promise((resolve, reject) => {
    const p = spawn(bin, [...(args[0] === '-U' ? [] : baseArgs()), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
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

// ---------- channel URLs and names ----------

/** "@handle", "youtube.com/@handle", ".../channel/UC…", ".../c/Name", ".../user/Name" → the channel's base URL. */
export function channelUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Enter a channel address or @handle');
  if (/^@[\w.-]+$/.test(s)) return `https://www.youtube.com/${s}`;
  if (/^UC[\w-]{22}$/.test(s)) return `https://www.youtube.com/channel/${s}`;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a YouTube channel address"); }
  if (!/(^|\.)youtube\.com$/i.test(u.hostname)) throw new Error('Only YouTube channel addresses are supported');
  const m = u.pathname.match(/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/);
  if (!m) throw new Error('Use the channel’s address, like https://www.youtube.com/@name');
  return `https://www.youtube.com/${decodeURIComponent(m[1])}`;
}

/** Characters that aren't allowed in file names on Windows/Linux/macOS, and trailing dots/spaces. */
export function safeName(s, max = 120) {
  return String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '') || 'Untitled';
}

const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function json(args) {
  const r = await run(['-J', ...args], { timeout: 180_000 });
  if (r.code !== 0) throw new Error(lastLine(r.stderr) || 'yt-dlp failed');
  return JSON.parse(r.stdout);
}

/** Looks a channel up: its name, id, description and artwork. */
export async function resolveChannel(input) {
  const url = channelUrl(input);
  const info = await json(['--flat-playlist', '--playlist-end', '1', `${url}/videos`]);
  const name = info.channel || info.uploader || String(info.title || '').replace(/ - Videos$/, '') || url.split('/').pop();
  return { url, name, channelId: info.channel_id || info.id || null, description: info.description || '', thumbnails: info.thumbnails || [] };
}

/** The channel's newest uploads (newest first), skipping live streams and premieres that haven't happened. */
async function latestUploads(ch, count) {
  const info = await json(['--flat-playlist', '--playlist-end', String(count), `${ch.url}/videos`]);
  return (info.entries || [])
    // Video ids become folder names, so only accept ones shaped like YouTube's.
    .filter((e) => e && /^[\w-]{6,20}$/.test(e.id || '') && !['is_live', 'is_upcoming'].includes(e.live_status))
    .map((e) => ({ id: e.id, title: e.title || e.id }));
}

async function saveImage(url, file) {
  if (!url || fs.existsSync(file)) return;
  try {
    const r = await fetch(url);
    if (r.ok) fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  } catch {}
}

/** Show folder: tvshow.nfo with the channel description, its avatar as poster.jpg and banner as fanart.jpg. */
async function writeShowFiles(ch, info) {
  fs.mkdirSync(ch.folder, { recursive: true });
  const nfo = path.join(ch.folder, 'tvshow.nfo');
  if (!fs.existsSync(nfo)) {
    fs.writeFileSync(nfo, `<?xml version="1.0" encoding="UTF-8"?>\n<tvshow>\n  <title>${xmlEsc(ch.name)}</title>\n  <plot>${xmlEsc(info?.description || `Videos from ${ch.name} on YouTube.`)}</plot>\n  <genre>YouTube</genre>\n  <uniqueid type="youtube">${xmlEsc(ch.channel_id || '')}</uniqueid>\n</tvshow>\n`);
  }
  const thumbs = info?.thumbnails || [];
  const pick = (id) => thumbs.find((t) => t.id === id)?.url;
  const avatar = pick('avatar_uncropped') || thumbs.filter((t) => t.width && t.width === t.height).sort((a, b) => b.width - a.width)[0]?.url;
  const banner = pick('banner_uncropped') || thumbs.filter((t) => t.width > (t.height || 0) * 2).sort((a, b) => b.width - a.width)[0]?.url;
  await saveImage(avatar, path.join(ch.folder, 'poster.jpg'));
  await saveImage(banner, path.join(ch.folder, 'fanart.jpg'));
}

// ---------- downloading one video ----------

function nextEpisode(ch, season) {
  return (q('SELECT MAX(episode) AS n FROM youtube_videos WHERE channel_id = ? AND season = ?').get(ch.id, season)?.n || 0) + 1;
}

/** Downloads one video into the channel's show folder. Returns the saved video file. */
async function downloadVideo(ch, video) {
  const tmp = path.join(ch.folder, '.incoming', video.id);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const h = ch.max_height || 1080;
  // H.264 + AAC in MP4 when YouTube has it, so TVs and browsers play the file directly.
  const format = `bv*[height<=${h}][vcodec^=avc1]+ba[acodec^=mp4a]/b[height<=${h}][ext=mp4]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
  youtubeState.video = video.title;
  youtubeState.progress = null;
  const r = await run([
    '-f', format, '--merge-output-format', 'mp4',
    '--write-info-json', '--write-thumbnail', '--convert-thumbnails', 'jpg',
    '--write-subs', '--sub-langs', 'en.*,en', '--convert-subs', 'srt', '--embed-chapters',
    '--no-playlist', '--newline', '-o', path.join(tmp, 'video.%(ext)s'),
    `https://www.youtube.com/watch?v=${video.id}`,
  ], {
    onLine: (l) => {
      const m = l.match(/\[download\]\s+([\d.]+)%/);
      if (m) youtubeState.progress = Number(m[1]);
    },
  });
  try {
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
    q('UPDATE youtube_videos SET status = ?, file = ?, season = ?, episode = ?, title = ?, error = NULL, updated_at = ? WHERE channel_id = ? AND video_id = ?')
      .run('downloaded', dest, season, episode, title, Date.now(), ch.id, video.id);
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    try { fs.rmdirSync(path.join(ch.folder, '.incoming')); } catch {}
  }
}

/** Deletes a downloaded video and the files that go with it (thumbnail, .nfo, subtitles). */
function deleteVideoFiles(file) {
  if (!file) return;
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (n === path.basename(file) || n === `${base}-thumb.jpg` || n === `${base}.nfo` || (n.startsWith(`${base}.`) && n.endsWith('.srt'))) {
      fs.rmSync(path.join(dir, n), { force: true });
    }
  }
  try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch {}
}

/** Has anyone finished watching this file? */
function watched(file) {
  return !!q("SELECT 1 FROM items i JOIN progress p ON p.item_id = i.id WHERE i.key = ? AND p.played = 1 LIMIT 1").get(`file:${file}`);
}

/**
 * Keeps the newest `keep` videos. Older ones are deleted once someone has watched them;
 * unwatched ones stay until they're watched. Returns how many were removed.
 */
export function trimChannel(ch) {
  const rows = q("SELECT video_id, file FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded' ORDER BY season DESC, episode DESC").all(ch.id);
  let removed = 0;
  rows.forEach((row, i) => {
    const gone = !fs.existsSync(row.file);
    if (gone || (i >= ch.keep && watched(row.file))) {
      if (!gone) deleteVideoFiles(row.file);
      q("UPDATE youtube_videos SET status = 'removed', updated_at = ? WHERE channel_id = ? AND video_id = ?").run(Date.now(), ch.id, row.video_id);
      removed++;
    }
  });
  return removed;
}

// ---------- checking channels ----------

/** Looks for new uploads, downloads them, and makes room by deleting watched ones. */
export async function checkChannel(id) {
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(id);
  if (!ch) return;
  youtubeState.channel = ch.name;
  let changed = 0;
  let error = null;
  try {
    if (!fs.existsSync(path.join(ch.folder, 'tvshow.nfo'))) {
      const info = await resolveChannel(ch.url).catch(() => null);
      await writeShowFiles(ch, info);
    }
    const known = new Map(q('SELECT video_id, status, attempts FROM youtube_videos WHERE channel_id = ?').all(ch.id).map((r) => [r.video_id, r]));
    const latest = await latestUploads(ch, Math.max(ch.keep, 10) + 5);
    const firstCheck = known.size === 0;
    const wanted = [];
    latest.forEach((v, i) => {
      const k = known.get(v.id);
      if (!k) {
        // First check: the newest `keep` videos; the rest of the back catalog is skipped for good.
        if (firstCheck && i >= ch.keep) {
          q('INSERT INTO youtube_videos (channel_id, video_id, title, status, updated_at) VALUES (?, ?, ?, ?, ?)').run(ch.id, v.id, v.title, 'skipped', Date.now());
        } else {
          q('INSERT INTO youtube_videos (channel_id, video_id, title, status, updated_at) VALUES (?, ?, ?, ?, ?)').run(ch.id, v.id, v.title, 'failed', Date.now());
          wanted.push(v);
        }
      } else if (k.status === 'failed' && k.attempts < MAX_ATTEMPTS) {
        wanted.push(v);
      }
    });
    // Oldest first, so episode numbers follow upload order.
    for (const v of wanted.reverse()) {
      const space = diskSpace(ch.folder);
      if (space && space.free < minFree()) {
        // Leave the rest for the next check (they stay queued, without using up their retries).
        error = `Paused: only ${gb(space.free)} free on the drive (Silo keeps ${gb(minFree())} free). Make room or lower "keep".`;
        break;
      }
      try {
        await downloadVideo(ch, v);
        changed++;
      } catch (e) {
        error = `${v.title}: ${e.message}`;
        q('UPDATE youtube_videos SET status = ?, attempts = attempts + 1, error = ?, updated_at = ? WHERE channel_id = ? AND video_id = ?')
          .run('failed', e.message, Date.now(), ch.id, v.id);
        console.warn(`[youtube] ${ch.name}: ${error}`);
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
  if (!working && youtubeState.queue.length) work();
}

async function work() {
  working = true;
  youtubeState.running = true;
  try {
    await updateYtdlp().catch(() => {});
    while (youtubeState.queue.length) {
      const id = youtubeState.queue.shift();
      const r = await checkChannel(id).catch((e) => ({ error: e.message }));
      youtubeState.lastError = r?.error || null;
    }
  } finally {
    Object.assign(youtubeState, { running: false, channel: null, video: null, progress: null });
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

export async function addChannel({ url, libraryId, keep, check = true }) {
  const info = await resolveChannel(url);
  const dupe = q('SELECT id FROM youtube_channels WHERE url = ? OR (channel_id IS NOT NULL AND channel_id = ?)').get(info.url, info.channelId);
  if (dupe) throw new Error(`${info.name} is already added`);
  const lib = targetLibrary(libraryId);
  const root = JSON.parse(lib.paths)[0];
  if (!root) throw new Error('That library has no folder');
  const folder = path.join(root, safeName(info.name, 80));
  const r = q('INSERT INTO youtube_channels (library_id, url, channel_id, name, folder, keep, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(lib.id, info.url, info.channelId, info.name, folder, clampKeep(keep), Date.now());
  const ch = q('SELECT * FROM youtube_channels WHERE id = ?').get(Number(r.lastInsertRowid));
  await writeShowFiles(ch, info).catch(() => {});
  if (check) queueYouTube([ch.id]);
  return ch;
}

export function clampKeep(n) {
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
    let bytes = 0;
    for (const r of q("SELECT file FROM youtube_videos WHERE channel_id = ? AND status = 'downloaded'").all(c.id)) {
      try { bytes += fs.statSync(r.file).size; } catch {}
    }
    add(c.folder, bytes);
  }
  return [...drives.values()].map((d) => ({ ...d, minFree: minFree() }));
}

export function channelsOut() {
  return q('SELECT c.*, l.name AS library_name FROM youtube_channels c LEFT JOIN libraries l ON l.id = c.library_id ORDER BY c.name COLLATE NOCASE').all().map((c) => {
    const counts = Object.fromEntries(q('SELECT status, COUNT(*) AS n FROM youtube_videos WHERE channel_id = ? GROUP BY status').all(c.id).map((r) => [r.status, r.n]));
    const failing = q("SELECT title, error FROM youtube_videos WHERE channel_id = ? AND status = 'failed' AND attempts > 0 ORDER BY updated_at DESC LIMIT 1").get(c.id);
    return {
      id: c.id, name: c.name, url: c.url, libraryId: c.library_id, libraryName: c.library_name, folder: c.folder, keep: c.keep,
      maxHeight: c.max_height, lastChecked: c.last_checked, lastError: c.last_error || (failing ? `${failing.title}: ${failing.error}` : null),
      videos: counts.downloaded || 0, removed: counts.removed || 0,
      checking: youtubeState.channel === c.name, queued: youtubeState.queue.includes(c.id),
    };
  });
}
