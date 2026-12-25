// Seek-bar thumbnails for TV apps, as a Roku BIF file: one small JPEG every 10 seconds.
// Made once per file in a single ffmpeg pass that only decodes keyframes, then cached in /config/cache/trickplay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from './config.js';
import { touch } from './cache.js';
import { ensureColor, toneMap } from './hdr.js';

export const BIF_INTERVAL = 10; // seconds between thumbnails
const jobs = new Map(); // out file -> promise
let running = 0;
const queue = [];

const dir = () => {
  const d = path.join(config.dataDir, 'cache', 'trickplay');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/** Pack JPEG frames into the BIF container (https://developer.roku.com/docs/developer-program/media-playback/trick-mode/bif-file-creation.md). */
export function packBif(frames, intervalSeconds = BIF_INTERVAL) {
  const header = Buffer.alloc(64);
  Buffer.from([0x89, 0x42, 0x49, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32LE(0, 8); // version
  header.writeUInt32LE(frames.length, 12);
  header.writeUInt32LE(intervalSeconds * 1000, 16); // timestamp multiplier in ms
  const index = Buffer.alloc((frames.length + 1) * 8);
  let offset = 64 + index.length;
  frames.forEach((f, i) => {
    index.writeUInt32LE(i, i * 8);
    index.writeUInt32LE(offset, i * 8 + 4);
    offset += f.length;
  });
  index.writeUInt32LE(0xffffffff, frames.length * 8);
  index.writeUInt32LE(offset, frames.length * 8 + 4);
  return Buffer.concat([header, index, ...frames]);
}

function extract(item, tmp) {
  return new Promise((resolve, reject) => {
    // -skip_frame nokey: decode keyframes only (fast); fps picks one per interval from them.
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-skip_frame', 'nokey', '-i', item.path, '-map', '0:v:0', '-an', '-sn',
      '-vf', `fps=1/${BIF_INTERVAL}:eof_action=pass,scale=320:-2${toneMap(item).map((f) => `,${f}`).join('')}`, '-q:v', '6', path.join(tmp, '%06d.jpg')];
    execFile(config.ffmpeg, args, { timeout: 15 * 60_000 }, (err, _o, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()));
  });
}

async function build(item, out) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-bif-'));
  try {
    await extract(await ensureColor(item), tmp);
    const names = fs.readdirSync(tmp).filter((n) => n.endsWith('.jpg')).sort();
    if (!names.length) throw new Error('no frames');
    const bif = packBif(names.map((n) => fs.readFileSync(path.join(tmp, n))));
    fs.writeFileSync(out + '.part', bif);
    fs.renameSync(out + '.part', out);
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The BIF for a video, making it if needed (at most two at a time). Resolves null when it can't be made. */
export function trickplayFor(item) {
  if (!item.path || !item.video_codec || !(item.duration > 0)) return Promise.resolve(null);
  const out = path.join(dir(), `${item.id}-${item.mtime}.bif`);
  if (fs.existsSync(out)) { touch(out); return Promise.resolve(out); }
  if (!jobs.has(out)) {
    const p = new Promise((resolve) => {
      queue.push(async () => {
        try { resolve(await build(item, out)); } catch (e) {
          console.error(`[trickplay] ${item.title}: ${String(e.message).split('\n')[0]}`);
          resolve(null);
        } finally {
          running--;
          jobs.delete(out);
          next();
        }
      });
    });
    jobs.set(out, p);
    next();
  }
  return jobs.get(out);
}

function next() {
  while (queue.length && running < 2) {
    running++;
    queue.shift()();
  }
}

/** Already made? (Used to tell players whether thumbnails are ready.) */
export function hasTrickplay(item) {
  return fs.existsSync(path.join(dir(), `${item.id}-${item.mtime}.bif`));
}
