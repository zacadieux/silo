import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { config } from './config.js';
import { q } from './db.js';
import { burnIndex, videoFilterArgs } from './hls.js';
import { touch } from './cache.js';
import { ensureColor, toneMap } from './hdr.js';
import { legacyText } from './charset.js';

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
  '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv', '.ogv': 'video/ogg', '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.opus': 'audio/ogg', '.wav': 'audio/wav', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff', '.mka': 'audio/x-matroska',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.vtt': 'text/vtt; charset=utf-8', '.srt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

const cacheDir = (sub) => {
  const d = path.join(config.dataDir, 'cache', sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/** Serve a file with HTTP range support (needed for seeking in direct play). */
export function sendFile(req, res, file, { type, cache = 'private, max-age=3600' } = {}) {
  let st;
  try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end('Not found'); }
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = {
    'Content-Type': type || mimeFor(file),
    'Accept-Ranges': 'bytes',
    'Cache-Control': cache,
    'ETag': etag,
    'Last-Modified': st.mtime.toUTCString(),
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  const range = req.headers.range;
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] !== '' ? Number(m[1]) : null;
    let end = m && m[2] !== '' ? Number(m[2]) : null;
    if (start === null && end !== null) { start = Math.max(0, st.size - end); end = st.size - 1; }
    if (start === null) start = 0;
    if (end === null || end >= st.size) end = st.size - 1;
    if (!m || start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return pipe(fs.createReadStream(file, { start, end }), res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  pipe(fs.createReadStream(file), res);
}

function pipe(stream, res) {
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

// ---------- playback decisions ----------

const DIRECT_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const DIRECT_MUSIC = new Set(['mp3', 'aac', 'flac', 'opus', 'vorbis', 'pcm_s16le', 'pcm_s24le', 'pcm_u8']);

export function streamsOf(item) {
  try { return JSON.parse(item.streams || '{}'); } catch { return {}; }
}

/**
 * Describes how a browser can play this item. The client double-checks with canPlayType
 * and falls back to transcoding when direct play fails.
 */
export function playbackInfo(item) {
  const s = streamsOf(item);
  const fmt = item.container || '';
  if (item.type === 'track') {
    const direct = DIRECT_MUSIC.has(item.audio_codec) && !/matroska/.test(fmt);
    return { mode: direct ? 'direct' : 'transcode', mime: mimeFor(item.path), audioCodec: item.audio_codec };
  }
  const isMp4 = /mov|mp4/.test(fmt);
  const isWebm = /webm/.test(fmt) && /matroska/.test(fmt) && ['vp8', 'vp9', 'av1'].includes(item.video_codec);
  const eightBit = !s.video?.pixFmt || /^(yuv420p|yuvj420p|nv12)$/.test(s.video.pixFmt);
  const firstAudio = s.audio?.[0];
  const audioOk = !firstAudio || (DIRECT_AUDIO.has(firstAudio.codec) && (firstAudio.channels || 2) <= 6);
  const direct = (isMp4 || isWebm) && DIRECT_VIDEO.has(item.video_codec) && eightBit && audioOk;
  // Remux: video can be copied, only audio/container change. Cheap on CPU.
  const canCopyVideo = item.video_codec === 'h264' && eightBit;
  return {
    mode: direct ? 'direct' : canCopyVideo ? 'remux' : 'transcode',
    mime: isWebm ? 'video/webm' : 'video/mp4',
    videoCodec: item.video_codec,
    audioCodec: item.audio_codec,
  };
}

// ---------- transcoding ----------

export const active = new Set();
// Converters stop with Silo. One that is paused (hls.js) would otherwise wait forever for someone to wake it.
process.on('exit', () => { for (const p of active) p.kill('SIGKILL'); });
export const transcodeStats = () => ({ active: active.size, max: config.maxTranscodes });

export const HEIGHT_RATE = { 2160: '20M', 1440: '12M', 1080: '8M', 720: '4M', 480: '1500k', 360: '800k' };

export function encoderArgs(maxHeight) {
  const rate = HEIGHT_RATE[maxHeight] || '10M';
  const enc = config.videoEncoder;
  if (enc === 'libx264') {
    return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', rate, '-bufsize', rate.replace(/\d+/, (n) => String(Number(n) * 2)), '-profile:v', 'high', '-level', '4.1'];
  }
  // Hardware encoders (h264_nvenc, h264_qsv, h264_videotoolbox, ...) take a bitrate instead of CRF.
  return ['-c:v', enc, '-b:v', rate, '-maxrate', rate];
}

/** Timestamp of the last video keyframe at or before t (where a stream copy can start). */
export function keyframeBefore(item, t) {
  if (!t || t <= 0) return Promise.resolve(0);
  return new Promise((resolve) => {
    execFile(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${t}%+#1`, '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', item.path],
      { timeout: 15_000 }, (err, stdout) => {
        const line = String(stdout || '').split('\n').find((l) => l.includes('K'));
        const k = line ? Number(line.split(',')[0]) : NaN;
        resolve(!err && Number.isFinite(k) && k <= t + 0.01 ? k : t);
      });
  });
}

/** Whether a transcode request can stream-copy the video track. */
export function canCopy(item, opts) {
  const needScale = Number(opts.maxHeight) && item.height && item.height > Number(opts.maxHeight);
  const info = playbackInfo(item);
  return !needScale && opts.mode !== 'transcode' && (opts.burn === null || opts.burn === undefined || opts.burn === '') && (info.mode === 'remux' || info.mode === 'direct') && item.video_codec === 'h264';
}

export function transcodeVideo(req, res, item, opts) {
  if (active.size >= config.maxTranscodes) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '5' });
    return res.end(JSON.stringify({ error: 'Too many transcodes running. Try again shortly.' }));
  }
  const s = streamsOf(item);
  const start = Math.max(0, Number(opts.start) || 0);
  const audio = Math.max(0, Number(opts.audio) || 0);
  const maxHeight = Number(opts.maxHeight) || 0;
  const needScale = maxHeight && item.height && item.height > maxHeight;
  const burn = burnIndex(item, opts.burn);
  const copy = burn === null && canCopy(item, opts);

  const vaapi = !copy && config.videoEncoder.endsWith('_vaapi');
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (vaapi) args.push('-vaapi_device', config.vaapiDevice);
  // With stream copy, output can only begin on a keyframe. The client asks /playback for that keyframe
  // and passes it as start; seeking slightly past it with noaccurate_seek makes audio and video both
  // begin exactly there (demuxers like Matroska seek a little before the requested time).
  if (start > 0) args.push(...(copy ? ['-noaccurate_seek', '-ss', String(start + 0.2)] : ['-ss', String(start)]));
  if (copy) args.push('-i', item.path, '-map', '0:v:0');
  else args.push('-i', item.path, ...videoFilterArgs(item, needScale ? maxHeight : 0, burn));
  if (s.audio?.length) args.push('-map', `0:a:${Math.min(audio, s.audio.length - 1)}`);
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
  if (copy) {
    args.push('-c:v', 'copy');
  } else {
    args.push(...encoderArgs(maxHeight || item.height));
    args.push('-g', '48', '-keyint_min', '48', '-sc_threshold', '0');
  }
  if (s.audio?.length) args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '2000000', '-f', 'mp4', 'pipe:1');
  runFfmpeg(req, res, args, 'video/mp4', `${copy ? 'remux' : 'transcode'} ${item.title}`);
}

export function transcodeAudio(req, res, item, opts) {
  const start = Math.max(0, Number(opts.start) || 0);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', item.path, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', `${Number(opts.bitrate) || 256}k`, '-f', 'mp3', 'pipe:1');
  runFfmpeg(req, res, args, 'audio/mpeg', `audio ${item.title}`);
}

function runFfmpeg(req, res, args, type, label) {
  const proc = spawn(config.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  active.add(proc);
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Silo-Transcode': label.split(' ')[0] });
  proc.stdout.pipe(res);
  const kill = () => { if (proc.exitCode === null) proc.kill('SIGKILL'); };
  res.on('close', kill);
  proc.on('error', (e) => { active.delete(proc); console.error(`[ffmpeg] ${e.message}`); res.destroy(); });
  proc.on('close', (code, signal) => {
    active.delete(proc);
    if (code && !signal) console.warn(`[ffmpeg] ${label} exited ${code}: ${stderr.trim()}`);
    res.end();
  });
}

// ---------- subtitles ----------

/** The file gets its name only when it is complete, so nobody is sent half of it. */
function ffmpegToFile(args, out) {
  const { dir, name, ext } = path.parse(out);
  const part = path.join(dir, `${name}.part${ext}`);
  return new Promise((resolve, reject) => {
    const p = execFile(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args, part], { timeout: 300_000 }, (err, _o, stderr) => {
      if (err) { fs.rmSync(part, { force: true }); return reject(new Error(stderr || err.message)); }
      try { fs.renameSync(part, out); resolve(out); } catch (e) { reject(e); }
    });
    // Pictures and subtitles give way to video that is being converted for someone.
    if (p.pid) try { os.setPriority(p.pid, 5); } catch { /* not allowed here */ }
  });
}

/** Run at most `n` jobs at once; the rest wait in order. */
function limiter(n) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= n || !waiting.length) return;
    running++;
    const { fn, resolve, reject } = waiting.shift();
    fn().then(resolve, reject).finally(() => { running--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); next(); });
}
// A library grid can request hundreds of posters at once; keep artwork work from swamping the CPU.
const imageJob = limiter(Number(process.env.SILO_IMAGE_JOBS || 3));

const inflight = new Map();
function once(key, fn) {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key);
}

export async function subtitleFile(item, kind, index) {
  const s = streamsOf(item);
  // Files next to the video can be corrected on their own, so their change time counts too.
  let own = '';
  if (kind === 'external') { try { own = `-${Math.floor(fs.statSync(s.external[index].file).mtimeMs)}`; } catch { return null; } }
  const out = path.join(cacheDir('subs'), `${item.id}-${item.mtime}-${kind}-${index}${own}.vtt`);
  if (fs.existsSync(out)) { touch(out); return out; }
  if (kind === 'external') {
    const sub = s.external?.[index];
    if (!sub) return null;
    return once(out, async () => {
      const text = legacyText(await fs.promises.readFile(sub.file), sub.language);
      const vtt = sub.file.toLowerCase().endsWith('.vtt');
      if (text === null) return vtt ? sub.file : ffmpegToFile(['-i', sub.file, '-f', 'webvtt'], out);
      const utf8 = `${out}.utf8${path.extname(sub.file)}`;
      await fs.promises.writeFile(utf8, text);
      if (vtt) { await fs.promises.rename(utf8, out); return out; }
      try { return await ffmpegToFile(['-i', utf8, '-f', 'webvtt'], out); } finally { fs.rmSync(utf8, { force: true }); }
    });
  }
  const sub = s.subtitles?.[index];
  if (!sub || !sub.text) return null;
  return once(out, () => ffmpegToFile(['-i', item.path, '-map', `0:s:${index}`, '-f', 'webvtt'], out));
}

// ---------- images ----------

function hashName(...parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
}

async function resized(src, width) {
  if (!width) return src;
  let st;
  try { st = fs.statSync(src); } catch { return null; }
  const out = path.join(cacheDir('img'), `${hashName(src, st.mtimeMs, width)}.jpg`);
  if (fs.existsSync(out)) { touch(out); return out; }
  try {
    return await once(out, () => imageJob(() => ffmpegToFile(['-threads', '1', '-filter_threads', '1', '-i', src, '-threads', '1', '-vf', `scale='min(${width},iw)':-2`, '-frames:v', '1', '-q:v', '3'], out)));
  } catch {
    return src;
  }
}

async function embeddedCover(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const out = path.join(cacheDir('img'), `cover-${hashName(file, st.mtimeMs)}.jpg`);
  if (fs.existsSync(out)) { touch(out); return out; }
  try {
    return await once(out, () => imageJob(() => ffmpegToFile(['-i', file, '-an', '-map', '0:v:0', '-frames:v', '1', '-q:v', '2'], out)));
  } catch { return null; }
}

async function frameThumb(item) {
  if (!item.path || !item.video_codec) return null;
  const out = path.join(cacheDir('img'), `frame-${item.id}-${item.mtime}.jpg`);
  if (fs.existsSync(out)) { touch(out); return out; }
  const at = item.duration ? Math.min(item.duration * 0.15, 600) : 10;
  await ensureColor(item);
  try {
    return await once(out, () => imageJob(() => ffmpegToFile(['-ss', String(at), '-i', item.path, '-frames:v', '1', '-vf', ["scale='min(640,iw)':-2", ...toneMap(item)].join(','), '-q:v', '3'], out)));
  } catch { return null; }
}

async function resolveImage(item, type, depth = 0) {
  if (!item || depth > 3) return null;
  const src = type === 'backdrop' ? item.backdrop : item.poster;
  if (src) {
    if (src.startsWith('embedded:')) {
      const r = await embeddedCover(src.slice(9));
      if (r) return r;
    } else if (fs.existsSync(src)) return src;
  }
  if (type === 'backdrop') {
    if (item.type === 'episode' || item.type === 'season') return resolveImage(q('SELECT * FROM items WHERE id = ?').get(item.parent_id), 'backdrop', depth + 1);
    if (item.type === 'movie') return frameThumb(item);
    return null;
  }
  switch (item.type) {
    case 'movie': case 'episode': return frameThumb(item);
    case 'season': case 'track': return resolveImage(q('SELECT * FROM items WHERE id = ?').get(item.parent_id), 'poster', depth + 1);
    case 'series': {
      const child = q("SELECT * FROM items WHERE parent_id = ? AND type = 'season' AND poster IS NOT NULL ORDER BY sort_title LIMIT 1").get(item.id);
      if (child) return resolveImage(child, 'poster', depth + 1);
      const ep = q("SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id WHERE s.parent_id = ? ORDER BY e.sort_title LIMIT 1").get(item.id);
      return ep ? frameThumb(ep) : null;
    }
    case 'artist': {
      const album = q("SELECT * FROM items WHERE parent_id = ? AND type = 'album' AND poster IS NOT NULL ORDER BY year DESC LIMIT 1").get(item.id);
      return album ? resolveImage(album, 'poster', depth + 1) : null;
    }
    default: return null;
  }
}

/** Small frame at time t (rounded to 10 s) for seek bar previews. */
export async function previewFrame(item, t) {
  if (!item.path || !item.video_codec) return null;
  const at = Math.max(0, Math.min(Math.floor((Number(t) || 0) / 10) * 10, Math.max(0, (item.duration || 0) - 1)));
  const out = path.join(cacheDir('preview'), `${item.id}-${item.mtime}-${at}.jpg`);
  if (fs.existsSync(out)) { touch(out); return out; }
  await ensureColor(item);
  try {
    return await once(out, () => imageJob(() => ffmpegToFile(['-ss', String(at), '-i', item.path, '-frames:v', '1', '-vf', ['scale=320:-2', ...toneMap(item)].join(','), '-q:v', '5'], out)));
  } catch { return null; }
}

export async function imageFor(item, type, width) {
  const src = await resolveImage(item, type);
  if (!src) return null;
  return resized(src, width ? Math.min(Math.max(Number(width) || 0, 64), 1920) : 0);
}

/**
 * Makes the pictures for what was added last, right after a scan, so Home and the top of a library appear at once instead
 * of being made while someone waits. One at a time, and not while a video is being converted.
 */
let warming = false;
export async function warmImages(libraryId) {
  if (warming) return;
  warming = true;
  try {
    // The sizes the browser and the TV app ask for.
    for (const [types, widths] of [[['movie', 'series', 'album'], [320, 300]], [['episode'], [480]]]) {
      const rows = q(`SELECT * FROM items WHERE library_id = ? AND type IN (SELECT value FROM json_each(?)) AND dup_of IS NULL ORDER BY added_at DESC LIMIT 60`).all(libraryId, JSON.stringify(types));
      for (const item of rows) for (const w of widths) {
        if (active.size) return;
        await imageFor(item, 'poster', w).catch(() => null);
      }
    }
  } finally { warming = false; }
}
