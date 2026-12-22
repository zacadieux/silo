// Optional online metadata from TMDB (themoviedb.org). Only runs when an API key is configured.
import fs from 'node:fs';
import path from 'node:path';
import { q, getSetting } from './db.js';
import { config } from './config.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

export function tmdbKey() {
  return getSetting('tmdb_key') || config.tmdbKey || '';
}

async function tmdb(pathname, params = {}) {
  const key = tmdbKey();
  const url = new URL(API + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  // v4 read access tokens are long JWTs; v3 keys are 32 hex chars.
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 2000));
    return tmdb(pathname, params);
  }
  if (!res.ok) throw new Error(`TMDB ${res.status} for ${pathname}`);
  return res.json();
}

async function download(imgPath, name, size = 'w500') {
  if (!imgPath) return null;
  const dest = path.join(config.dataDir, 'images', `${name}${path.extname(imgPath) || '.jpg'}`);
  if (fs.existsSync(dest)) return dest;
  const res = await fetch(`${IMG}/${size}${imgPath}`, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) return null;
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

let genreCache = null;
async function genres() {
  if (genreCache) return genreCache;
  const [m, t] = await Promise.all([tmdb('/genre/movie/list'), tmdb('/genre/tv/list')]);
  genreCache = new Map([...m.genres, ...t.genres].map((g) => [g.id, g.name]));
  return genreCache;
}

function isCached(p) {
  return !p || p.startsWith(path.join(config.dataDir, 'images'));
}

async function enrichMovie(item) {
  const res = await tmdb('/search/movie', { query: item.title, year: item.year || undefined });
  const hit = res.results?.[0];
  if (!hit) return q('UPDATE items SET tmdb_id = 0 WHERE id = ?').run(item.id);
  const g = await genres();
  const poster = isCached(item.poster) ? await download(hit.poster_path, `tmdb-m${hit.id}-poster`) : null;
  const backdrop = isCached(item.backdrop) ? await download(hit.backdrop_path, `tmdb-m${hit.id}-backdrop`, 'w1280') : null;
  q(`UPDATE items SET tmdb_id = ?, overview = COALESCE(NULLIF(?, ''), overview), year = COALESCE(year, ?), genres = ?, rating = ?,
     poster = COALESCE(?, poster), backdrop = COALESCE(?, backdrop) WHERE id = ?`).run(
    hit.id, hit.overview || '', hit.release_date ? Number(hit.release_date.slice(0, 4)) : null,
    (hit.genre_ids || []).map((id) => g.get(id)).filter(Boolean).join(', ') || null,
    hit.vote_average || null, poster, backdrop, item.id);
  await saveCast(item.id, `/movie/${hit.id}/credits`);
}

/** Top-billed cast from TMDB, unless the item already has a cast (from an .nfo). */
async function saveCast(itemId, pathname) {
  try {
    const credits = await tmdb(pathname);
    const names = (credits.cast || []).slice(0, 15).map((c) => c.name).filter(Boolean).join(', ');
    if (names) q("UPDATE items SET people = ? WHERE id = ? AND (people IS NULL OR people = '')").run(names, itemId);
  } catch { /* cast is optional */ }
}

async function enrichSeries(item) {
  const res = await tmdb('/search/tv', { query: item.title, first_air_date_year: item.year || undefined });
  const hit = res.results?.[0];
  if (!hit) return q('UPDATE items SET tmdb_id = 0 WHERE id = ?').run(item.id);
  const g = await genres();
  const poster = isCached(item.poster) ? await download(hit.poster_path, `tmdb-t${hit.id}-poster`) : null;
  const backdrop = isCached(item.backdrop) ? await download(hit.backdrop_path, `tmdb-t${hit.id}-backdrop`, 'w1280') : null;
  q(`UPDATE items SET tmdb_id = ?, overview = COALESCE(NULLIF(?, ''), overview), year = COALESCE(year, ?), genres = ?, rating = ?,
     poster = COALESCE(?, poster), backdrop = COALESCE(?, backdrop) WHERE id = ?`).run(
    hit.id, hit.overview || '', hit.first_air_date ? Number(hit.first_air_date.slice(0, 4)) : null,
    (hit.genre_ids || []).map((id) => g.get(id)).filter(Boolean).join(', ') || null,
    hit.vote_average || null, poster, backdrop, item.id);
  await saveCast(item.id, `/tv/${hit.id}/aggregate_credits`);
  await enrichSeasons(item.id, hit.id);
}

async function enrichSeasons(seriesItemId, tvId) {
  for (const season of q("SELECT * FROM items WHERE parent_id = ? AND type = 'season'").all(seriesItemId)) {
    let data;
    try { data = await tmdb(`/tv/${tvId}/season/${season.index_number}`); } catch { continue; }
    const sp = isCached(season.poster) ? await download(data.poster_path, `tmdb-t${tvId}-s${season.index_number}`) : null;
    q("UPDATE items SET overview = COALESCE(NULLIF(?, ''), overview), poster = COALESCE(?, poster), tmdb_id = ? WHERE id = ?")
      .run(data.overview || '', sp, data.id || null, season.id);
    const byNum = new Map((data.episodes || []).map((e) => [e.episode_number, e]));
    for (const ep of q("SELECT * FROM items WHERE parent_id = ? AND type = 'episode'").all(season.id)) {
      const e = byNum.get(ep.index_number);
      if (!e) { q('UPDATE items SET tmdb_id = 0 WHERE id = ?').run(ep.id); continue; }
      const still = isCached(ep.poster) ? await download(e.still_path, `tmdb-t${tvId}-e${e.id}`, 'w300') : null;
      const placeholder = /^Episode \d+$/.test(ep.title);
      q(`UPDATE items SET title = ?, overview = COALESCE(NULLIF(?, ''), overview), year = COALESCE(year, ?), poster = COALESCE(?, poster),
         rating = ?, tmdb_id = ? WHERE id = ?`).run(
        placeholder && e.name ? e.name : ep.title, e.overview || '', e.air_date ? Number(e.air_date.slice(0, 4)) : null,
        still, e.vote_average || null, e.id, ep.id);
    }
  }
}

export async function enrichLibrary(lib) {
  if (!tmdbKey() || lib.type === 'music') return;
  const type = lib.type === 'movies' ? 'movie' : 'series';
  const items = q('SELECT * FROM items WHERE library_id = ? AND type = ? AND tmdb_id IS NULL').all(lib.id, type);
  for (const item of items) {
    try {
      if (type === 'movie') await enrichMovie(item);
      else await enrichSeries(item);
    } catch (e) {
      console.warn(`[metadata] ${item.title}: ${e.message}`);
    }
  }
  // New episodes for series that were already matched.
  if (type === 'series') {
    const stale = q(`SELECT DISTINCT s.id, s.tmdb_id FROM items s JOIN items se ON se.parent_id = s.id JOIN items e ON e.parent_id = se.id
                     WHERE s.library_id = ? AND s.type = 'series' AND s.tmdb_id > 0 AND e.tmdb_id IS NULL`).all(lib.id);
    for (const s of stale) {
      try { await enrichSeasons(s.id, s.tmdb_id); } catch (e) { console.warn(`[metadata] ${e.message}`); }
    }
  }
  if (items.length) console.log(`[metadata] ${lib.name}: looked up ${items.length} ${type === 'movie' ? 'movies' : 'series'}`);
}

/** Force a fresh lookup for one item. */
export async function refreshItem(item) {
  q('UPDATE items SET tmdb_id = NULL WHERE id = ?').run(item.id);
  const fresh = q('SELECT * FROM items WHERE id = ?').get(item.id);
  if (item.type === 'movie') await enrichMovie(fresh);
  else if (item.type === 'series') await enrichSeries(fresh);
}
