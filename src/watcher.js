// Watches library folders and queues a scan shortly after files change, so new media shows up quickly.
// Periodic scans still run as a fallback (network shares and some drives don't report changes).
import fs from 'node:fs';
import path from 'node:path';
import { q } from './db.js';
import { queueScan } from './scanner.js';
import { VIDEO_EXT, AUDIO_EXT, SUB_EXT, IMAGE_EXT } from './parse.js';

const watchers = new Map(); // `${libraryId}:${root}` -> FSWatcher
const timers = new Map();
const DEBOUNCE_MS = Number(process.env.SILO_WATCH_DELAY_SECONDS || 20) * 1000;
export const watchState = { enabled: process.env.SILO_WATCH !== '0', watching: [], errors: [] };

function relevant(file) {
  if (!file) return true;
  const ext = path.extname(String(file)).toLowerCase();
  if (!ext) return true; // folders being added, renamed or removed
  return VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext) || SUB_EXT.has(ext) || IMAGE_EXT.includes(ext) || ext === '.nfo';
}

function schedule(libraryId) {
  clearTimeout(timers.get(libraryId));
  timers.set(libraryId, setTimeout(() => { timers.delete(libraryId); queueScan([libraryId]); }, DEBOUNCE_MS).unref());
}

function note(key, root, e) {
  watchState.errors = watchState.errors.filter((x) => x.key !== key);
  if (e) watchState.errors.push({ key, root, error: e.code || e.message });
}

export function refreshWatchers() {
  if (!watchState.enabled) return;
  const wanted = new Map();
  for (const lib of q('SELECT id, paths FROM libraries').all()) {
    for (const root of JSON.parse(lib.paths)) wanted.set(`${lib.id}:${root}`, { id: lib.id, root });
  }
  for (const [key, w] of watchers) {
    if (!wanted.has(key)) { w.close(); watchers.delete(key); }
  }
  watchState.errors = watchState.errors.filter((e) => wanted.has(e.key));
  for (const [key, { id, root }] of wanted) {
    if (watchers.has(key)) continue;
    try {
      const w = fs.watch(root, { recursive: true, persistent: false }, (_event, file) => {
        if (relevant(file)) schedule(id);
      });
      w.on('error', (e) => {
        // The folder vanished (drive unplugged) or the OS ran out of watches. Retry on the next refresh.
        w.close();
        watchers.delete(key);
        note(key, root, e);
      });
      watchers.set(key, w);
      note(key, root, null); // it is back
    } catch (e) {
      note(key, root, e);
      if (e.code === 'ENOSPC') console.warn(`[watch] ran out of inotify watches for ${root}. Raise fs.inotify.max_user_watches on the host, or rely on periodic scans.`);
    }
  }
  watchState.watching = [...watchers.keys()].map((k) => k.slice(k.indexOf(':') + 1));
}

export function stopWatchers() {
  for (const w of watchers.values()) w.close();
  watchers.clear();
}
