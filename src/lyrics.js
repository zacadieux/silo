// Song lyrics: a sidecar .lrc/.txt next to the track, or lyrics embedded in the file's tags.
// LRC lines like "[01:23.45]text" are returned with times so the player can follow along.
import fs from 'node:fs';
import path from 'node:path';
import { ffprobe } from './probe.js';

const cache = new Map(); // `${path}:${mtime}` -> result

/** Parse LRC text. Returns { synced, lines: [{ t, text }] } (t is null for plain lyrics). */
export function parseLyrics(text) {
  const clean = String(text || '').replace(/^﻿/, '').replace(/\r/g, '');
  const offsetTag = clean.match(/^\[offset:\s*([+-]?\d+)\]/im);
  const offset = offsetTag ? Number(offsetTag[1]) / 1000 : 0;
  const timed = [];
  const plain = [];
  for (const raw of clean.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const body = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    if (stamps.length) {
      for (const m of stamps) timed.push({ t: Math.max(0, Number(m[1]) * 60 + Number(m[2].replace(':', '.')) - offset), text: body });
    } else if (!/^\[[a-z]+:.*\]$/i.test(raw.trim())) {
      plain.push(raw.trim());
    }
  }
  if (timed.length) return { synced: true, lines: timed.sort((a, b) => a.t - b.t) };
  while (plain.length && !plain[0]) plain.shift();
  while (plain.length && !plain.at(-1)) plain.pop();
  return { synced: false, lines: plain.map((text) => ({ t: null, text })) };
}

export async function lyricsFor(item) {
  if (!item.path) return null;
  const key = `${item.path}:${item.mtime}`;
  if (cache.has(key)) return cache.get(key);
  let result = null;
  const base = item.path.slice(0, -path.extname(item.path).length);
  for (const ext of ['.lrc', '.LRC', '.txt']) {
    try {
      const text = fs.readFileSync(base + ext, 'utf8');
      if (text.trim()) { result = { source: 'file', ...parseLyrics(text) }; break; }
    } catch { /* no sidecar */ }
  }
  if (!result) {
    try {
      const probe = await ffprobe(item.path);
      const tags = { ...(probe.format?.tags || {}), ...(probe.streams?.find((s) => s.codec_type === 'audio')?.tags || {}) };
      const k = Object.keys(tags).find((t) => /^(lyrics|unsyncedlyrics|unsynced lyrics|lyrics-[a-z]{3}|©lyr)$/i.test(t));
      if (k && String(tags[k]).trim()) result = { source: 'embedded', ...parseLyrics(tags[k]) };
    } catch { /* unreadable */ }
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, result);
  return result;
}
