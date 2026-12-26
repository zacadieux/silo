// Chapter markers from the file (read lazily with ffprobe, so existing libraries get them without a rescan).
// Chapters named like an intro or recap give the player a "Skip intro" button.
import { execFile } from 'node:child_process';
import { config } from './config.js';

const cache = new Map(); // `${id}:${mtime}` -> chapters

export const SKIPPABLE = /^(intro|opening|op|opening credits|title sequence|recap|previously(?: on.*)?|cold open|sponsor)$/i; // "Sponsor": marked by Silo's YouTube downloads

const CREDITS = /^(?:(?:end|ending|closing) credits|credits|ending|ed|outro)$/i;

export function chaptersFor(item) {
  if (!item.path || !item.video_codec) return Promise.resolve([]);
  const key = `${item.id}:${item.mtime}`;
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  return new Promise((resolve) => {
    execFile(config.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_chapters', item.path], { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      let list = [];
      try {
        list = (JSON.parse(stdout).chapters || []).map((c, i) => {
          const title = String(c.tags?.title || '').trim();
          return { start: Number(c.start_time), end: Number(c.end_time), title: title || `Chapter ${i + 1}`, skip: SKIPPABLE.test(title) ? (/recap|previously/i.test(title) ? 'recap' : /sponsor/i.test(title) ? 'sponsor' : 'intro') : null, credits: CREDITS.test(title) };
        }).filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start);
      } catch { /* no chapters */ }
      if (err) list = [];
      // A single chapter spanning the file isn't useful.
      if (list.length === 1) list = [];
      if (cache.size > 2000) cache.clear();
      cache.set(key, list);
      resolve(list);
    });
  });
}
