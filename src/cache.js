// Generated files (resized artwork, seek previews, converted subtitles) live under /config/cache.
// They're cheap to recreate, so the folder is kept under a size cap: least recently used files go first.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const CACHE_KINDS = { img: 'Artwork thumbnails', preview: 'Seek bar previews', subs: 'Converted subtitles', trickplay: 'TV seek thumbnails' };
export const cacheLimitBytes = () => Math.max(100, Number(process.env.SILO_CACHE_MAX_MB || 4096)) * 1024 * 1024;
const dirOf = (kind) => path.join(config.dataDir, 'cache', kind);

function list(kind) {
  const dir = dirOf(kind);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const n of names) {
    try {
      const st = fs.statSync(path.join(dir, n));
      if (st.isFile()) out.push({ file: path.join(dir, n), size: st.size, used: Math.max(st.mtimeMs, st.atimeMs) });
    } catch { /* removed meanwhile */ }
  }
  return out;
}

export function cacheStats() {
  const kinds = Object.entries(CACHE_KINDS).map(([kind, label]) => {
    const files = list(kind);
    return { kind, label, files: files.length, bytes: files.reduce((a, f) => a + f.size, 0) };
  });
  return { kinds, total: kinds.reduce((a, k) => a + k.bytes, 0), limit: cacheLimitBytes() };
}

export function clearCache(kind) {
  if (!CACHE_KINDS[kind]) return 0;
  let n = 0;
  for (const f of list(kind)) { try { fs.rmSync(f.file); n++; } catch { /* busy */ } }
  return n;
}

/** Delete least recently used files until the cache is back under 90% of the cap. */
export function pruneCache(limit = cacheLimitBytes()) {
  const files = Object.keys(CACHE_KINDS).flatMap(list);
  let total = files.reduce((a, f) => a + f.size, 0);
  if (total <= limit) return { removed: 0, total };
  files.sort((a, b) => a.used - b.used);
  let removed = 0;
  for (const f of files) {
    if (total <= limit * 0.9) break;
    try { fs.rmSync(f.file); total -= f.size; removed++; } catch { /* busy */ }
  }
  if (removed) console.log(`[cache] removed ${removed} old files to stay under ${Math.round(limit / 1048576)} MB`);
  return { removed, total };
}

/** Mark a cache hit as recently used (atime is often disabled on Linux mounts). Throttled per file. */
const touched = new Map();
export function touch(file) {
  const now = Date.now();
  if (now - (touched.get(file) || 0) < 3_600_000) return;
  touched.set(file, now);
  if (touched.size > 50_000) touched.clear();
  const t = new Date(now);
  fs.utimes(file, t, t, () => {});
}
