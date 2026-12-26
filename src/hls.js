// Adaptive streaming (HLS) with on-demand transcoding.
//
// The server publishes a master playlist with one variant per quality (1080p, 720p, ...). Each variant
// playlist lists fixed 3-second segments covering the whole file, so the player can seek anywhere.
// When a segment is requested, a single ffmpeg job per playback session encodes forward from that point
// into a temp folder. Asking for a different quality or jumping far ahead restarts the job there.
// Keyframes are forced every 3 s so segment boundaries always match the playlists, and timestamps are
// offset so restarted jobs line up on the same timeline.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { toneMap } from './hdr.js';
import { active, encoderArgs, HEIGHT_RATE, streamsOf } from './stream.js';

const SEG = 3; // short, because playback and every jump wait for one whole segment to be converted
const AHEAD = 24; // segments ffmpeg may run ahead of the player before it's paused
const IDLE_MS = 90_000;
const LADDER = [2160, 1440, 1080, 720, 480, 360];
const jobs = new Map(); // session key -> job

const hlsRoot = () => {
  const d = path.join(config.dataDir, 'cache', 'hls');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// Leftovers from a previous run.
try { fs.rmSync(path.join(config.dataDir, 'cache', 'hls'), { recursive: true, force: true }); } catch { /* none */ }

const rate = (h) => {
  const r = HEIGHT_RATE[h] || '800k';
  return r.endsWith('M') ? Number(r.slice(0, -1)) * 1_000_000 : Number(r.slice(0, -1)) * 1000;
};

/** Qualities offered for an item: every rung at or below the source, capped by SILO_HLS_MAX_HEIGHT. */
export function variants(item) {
  const src = item.height || 720;
  const cap = Number(process.env.SILO_HLS_MAX_HEIGHT || 1080);
  let list = LADDER.filter((h) => h <= src && h <= cap);
  if (!list.length) list = [src - (src % 2)];
  return list.map((h) => {
    const w = item.width && item.height ? Math.round((h * item.width) / item.height / 2) * 2 : Math.round((h * 16) / 9 / 2) * 2;
    return { height: h, width: w, bandwidth: Math.round(rate(h) * 1.1 + 192_000) };
  });
}

export function masterPlaylist(item, qs) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const v of variants(item)) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth},AVERAGE-BANDWIDTH=${Math.round(v.bandwidth * 0.7)},RESOLUTION=${v.width}x${v.height},CODECS="avc1.640028,mp4a.40.2"`);
    lines.push(`${v.height}/index.m3u8?${qs}`);
  }
  return lines.join('\n') + '\n';
}

export function mediaPlaylist(item, qs) {
  const total = item.duration || 0;
  const count = Math.max(1, Math.ceil(total / SEG - 0.001));
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${SEG}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (let i = 0; i < count; i++) {
    const d = i === count - 1 ? Math.max(0.1, total - i * SEG) : SEG;
    lines.push(`#EXTINF:${d.toFixed(6)},`, `${i}.ts?${qs}`);
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

function killJob(job) {
  if (job.dead) return;
  job.dead = true;
  clearInterval(job.timer);
  if (job.proc.exitCode === null) {
    try { job.proc.kill('SIGCONT'); } catch { /* gone */ }
    job.proc.kill('SIGKILL');
  }
  active.delete(job.proc);
  setTimeout(() => fs.rm(job.dir, { recursive: true, force: true }, () => {}), 1000);
}

/**
 * Video filters for a re-encode: optional picture-subtitle burn-in, scaling and pixel format.
 * Returns ffmpeg args (either -vf or -filter_complex + -map).
 */
export function videoFilterArgs(item, height, burn) {
  const vaapi = config.videoEncoder.endsWith('_vaapi');
  const tone = toneMap(item);
  const post = [];
  if (height && item.height && item.height > height) post.push(`scale=-2:${height}`);
  // Scaled first: tone mapping a smaller picture is much less work.
  post.push(...tone);
  // Every H.264 encoder here needs 8-bit video; 10-bit files would fail otherwise.
  if (!vaapi && !tone.length) post.push('format=yuv420p');
  if (vaapi) post.push('format=nv12', 'hwupload');
  if (burn === null || burn === undefined) {
    return ['-map', '0:v:0', ...(post.length ? ['-vf', post.join(',')] : [])];
  }
  // Blu-ray/DVD subtitles are pictures: scale them to the video and draw them on top.
  // Tone mapping comes before them, or the subtitles would be dimmed with the picture.
  const base = tone.length ? `[0:v:0]${post.filter((f) => f !== 'format=nv12' && f !== 'hwupload').join(',')}[base];` : '';
  const after = tone.length ? (vaapi ? ['format=nv12', 'hwupload'] : ['format=yuv420p']) : post;
  const graph = `${base}[0:s:${burn}]${base ? '[base]' : '[0:v:0]'}scale2ref[sub][vid];[vid][sub]overlay=eof_action=pass${after.length ? `,${after.join(',')}` : ''}[v]`;
  return ['-filter_complex', graph, '-map', '[v]'];
}

/** Index of a picture subtitle track to burn in, or null. */
export function burnIndex(item, value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  const sub = streamsOf(item).subtitles?.[n];
  return Number.isInteger(n) && sub && !sub.text ? n : null;
}

function startJob(key, item, height, audio, burn, startSeg) {
  const old = jobs.get(key);
  if (old) killJob(old);
  const dir = fs.mkdtempSync(path.join(hlsRoot(), `${item.id}-`));
  const s = streamsOf(item);
  const startT = startSeg * SEG;
  const vaapi = config.videoEncoder.endsWith('_vaapi');
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (vaapi) args.push('-vaapi_device', config.vaapiDevice);
  if (startT > 0) args.push('-ss', String(startT));
  args.push('-i', item.path, ...videoFilterArgs(item, height, burn));
  if (s.audio?.length) args.push('-map', `0:a:${Math.min(audio, s.audio.length - 1)}`);
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', ...encoderArgs(height));
  args.push('-force_key_frames', `expr:gte(t,n_forced*${SEG})`, '-sc_threshold', '0');
  if (s.audio?.length) args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
  args.push(
    '-output_ts_offset', String(startT),
    '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_segment_type', 'mpegts',
    '-start_number', String(startSeg), '-hls_flags', 'temp_file+independent_segments',
    '-hls_segment_filename', path.join(dir, '%d.ts'), path.join(dir, 'ffmpeg.m3u8'),
  );
  const proc = spawn(config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  active.add(proc);
  const job = { key, itemId: item.id, height, audio, burn, start: startSeg, dir, proc, produced: startSeg - 1, wanted: startSeg, lastHit: Date.now(), paused: false, exited: false, error: '' };
  proc.stderr.on('data', (d) => { job.error = (job.error + d).slice(-2000); });
  proc.on('error', (e) => { job.exited = true; active.delete(proc); console.error(`[hls] ${e.message}`); });
  proc.on('close', (code) => {
    job.exited = true;
    active.delete(proc);
    if (code && !job.dead) console.warn(`[hls] ffmpeg exited ${code} for ${item.title}: ${job.error.trim()}`);
  });
  // Watchdog: track progress, pause ffmpeg when far ahead, prune old segments, stop when idle.
  job.timer = setInterval(() => {
    if (job.dead) return;
    let files = [];
    try { files = fs.readdirSync(dir); } catch { return; }
    for (const f of files) {
      const m = f.match(/^(\d+)\.ts$/);
      if (!m) continue;
      const n = Number(m[1]);
      if (n > job.produced) job.produced = n;
      if (n < job.wanted - 20) fs.rm(path.join(dir, f), { force: true }, () => {});
    }
    if (!job.exited) {
      if (!job.paused && job.produced - job.wanted > AHEAD) { job.proc.kill('SIGSTOP'); job.paused = true; }
      else if (job.paused && job.produced - job.wanted < AHEAD / 2) { job.proc.kill('SIGCONT'); job.paused = false; }
    }
    if (Date.now() - job.lastHit > IDLE_MS) { killJob(job); jobs.delete(key); }
  }, 1000);
  job.timer.unref();
  jobs.set(key, job);
  return job;
}

function segmentReady(job, n) {
  return fs.existsSync(path.join(job.dir, `${n}.ts`));
}

/** Resolve the file for segment n, starting or restarting the session's encoder as needed. */
export async function getSegment(sessionKey, item, height, audio, burn, n, maxTranscodes) {
  const allowed = new Set(variants(item).map((v) => v.height));
  if (!allowed.has(height)) throw Object.assign(new Error('Unknown quality'), { status: 404 });
  let job = jobs.get(sessionKey);
  const reusable = job && !job.dead && job.itemId === item.id && job.height === height && job.audio === audio && job.burn === burn && n >= job.start
    && (segmentReady(job, n) || (!job.exited && n > job.produced && n <= Math.max(job.produced, job.wanted) + 8));
  if (!reusable) {
    if (!job && active.size >= maxTranscodes) throw Object.assign(new Error('Too many transcodes running'), { status: 503 });
    job = startJob(sessionKey, item, height, audio, burn, n);
  }
  job.lastHit = Date.now();
  job.wanted = n;
  if (job.paused && job.produced - n < AHEAD / 2) { job.proc.kill('SIGCONT'); job.paused = false; }
  const deadline = Date.now() + 60_000;
  while (!segmentReady(job, n)) {
    if (job.dead) throw Object.assign(new Error('Stream was replaced'), { status: 410 });
    if (job.exited) throw Object.assign(new Error('Transcoder stopped'), { status: 500 });
    if (Date.now() > deadline) throw Object.assign(new Error('Timed out waiting for video'), { status: 504 });
    await new Promise((r) => setTimeout(r, 40));
  }
  job.wanted = n;
  return path.join(job.dir, `${n}.ts`);
}

export function stopSession(sessionKey) {
  const job = jobs.get(sessionKey);
  if (job) { killJob(job); jobs.delete(sessionKey); }
}

export function hlsStats() {
  return [...jobs.values()].filter((j) => !j.dead).map((j) => ({ itemId: j.itemId, height: j.height, produced: j.produced, paused: j.paused }));
}
