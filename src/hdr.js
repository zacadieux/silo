// HDR video (HDR10, HLG) shown on ordinary screens. Without tone mapping it comes out grey and washed out.
import { execFile, execFileSync } from 'node:child_process';
import { config } from './config.js';
import { q } from './db.js';

const HDR = new Set(['smpte2084', 'arib-std-b67']);
const parse = (item) => { try { return JSON.parse(item.streams || '{}'); } catch { return {}; } };

/**
 * Items scanned before Silo stored colour information get it here, once, the first time they're converted.
 * Only 10-bit video can be HDR, so everything else returns straight away.
 */
export async function ensureColor(item) {
  const s = parse(item);
  if (!s.video || s.video.transfer !== undefined || !/1[02]/.test(s.video.pixFmt || '')) return item;
  const transfer = await new Promise((resolve) => {
    execFile(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer', '-of', 'csv=p=0', item.path],
      { timeout: 15_000 }, (err, out) => resolve(err ? undefined : String(out).trim().split(/[\n,]/)[0] || null));
  });
  if (transfer === undefined) return item; // couldn't read it now; try again next time
  s.video.transfer = transfer;
  item.streams = JSON.stringify(s);
  q('UPDATE items SET streams = ? WHERE id = ?').run(item.streams, item.id);
  return item;
}

export const isHdr = (item) => HDR.has(parse(item).video?.transfer);

let available = null;
function canToneMap() {
  if (process.env.SILO_TONEMAP === '0') return false;
  if (available === null) {
    try {
      const list = execFileSync(config.ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 10_000 });
      available = / zscale /.test(list) && / tonemap /.test(list);
    } catch { available = false; }
    if (!available) console.warn('[hdr] this ffmpeg has no zscale/tonemap filters; HDR video will look pale when converted');
  }
  return available;
}

/** ffmpeg filters that turn this item's HDR picture into a normal one; empty for everything else. */
export function toneMap(item) {
  const transfer = parse(item).video?.transfer;
  if (!HDR.has(transfer) || !canToneMap()) return [];
  return [
    `zscale=tin=${transfer}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100`, 'format=gbrpf32le', 'zscale=p=bt709',
    'tonemap=tonemap=mobius:desat=0', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p',
  ];
}
