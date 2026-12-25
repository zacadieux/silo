import { execFile } from 'node:child_process';
import { config } from './config.js';

export function ffprobe(file) {
  return new Promise((resolve, reject) => {
    execFile(config.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { maxBuffer: 16 * 1024 * 1024, timeout: 60_000 },
      (err, stdout, stderr) => {
        // The reason ffprobe gives ("Invalid data found", "Input/output error"), not the whole command line.
        if (err) return reject(Object.assign(new Error(err.killed ? 'Took too long to read' : String(stderr).trim().split('\n').at(-1)?.replace(`${file}: `, '') || err.message), { code: err.code }));
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
      });
  });
}

function lowerKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k.toLowerCase()] = v;
  return out;
}

const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'srt']);

/** Normalise ffprobe output into the fields we store. */
export function summarize(probe) {
  const fmt = probe.format || {};
  const streams = probe.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle');
  const hasCover = streams.some((s) => s.codec_type === 'video' && s.disposition && s.disposition.attached_pic);
  const tags = lowerKeys(fmt.tags);
  // Some containers (ogg/opus) carry tags on the audio stream instead of the format.
  if (audios[0] && Object.keys(tags).length === 0) Object.assign(tags, lowerKeys(audios[0].tags));
  return {
    duration: fmt.duration ? Number(fmt.duration) : null,
    container: (fmt.format_name || '').split(',')[0],
    formatNames: fmt.format_name || '',
    bitrate: fmt.bit_rate ? Number(fmt.bit_rate) : null,
    videoCodec: video ? video.codec_name : null,
    width: video ? video.width : null,
    height: video ? video.height : null,
    pixFmt: video ? video.pix_fmt : null,
    audioCodec: audios[0] ? audios[0].codec_name : null,
    hasCover,
    tags,
    tracks: {
      video: video ? { codec: video.codec_name, pixFmt: video.pix_fmt || null, profile: video.profile || null, transfer: video.color_transfer || null, width: video.width, height: video.height } : null,
      audio: audios.map((s, i) => ({
        index: i,
        codec: s.codec_name,
        channels: s.channels,
        language: s.tags?.language || null,
        title: s.tags?.title || null,
        default: !!s.disposition?.default,
      })),
      subtitles: subs.map((s, i) => ({
        index: i,
        codec: s.codec_name,
        language: s.tags?.language || null,
        title: s.tags?.title || null,
        forced: !!s.disposition?.forced,
        text: TEXT_SUBS.has(s.codec_name),
      })),
    },
  };
}

/** Run async fn over items with at most `limit` in flight. */
export async function mapLimit(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}
