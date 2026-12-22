// Reads Kodi-style .nfo metadata files (also written by Jellyfin, Emby, tinyMediaManager, Sonarr/Radarr).
import fs from 'node:fs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .trim();
}

function all(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => decode(m[1])).filter(Boolean);
}
const first = (xml, tag) => all(xml, tag)[0] || null;

/** Parse NFO XML text into the fields Silo stores. Returns null for non-XML (URL-only) NFOs. */
export function parseNfo(text) {
  const xml = String(text || '');
  const root = xml.match(/<(movie|tvshow|episodedetails|musicvideo)[\s>]/i);
  if (!root) return null;
  // Episode NFOs can hold several <episodedetails>; use the first.
  const body = root[1].toLowerCase() === 'episodedetails' ? (xml.match(/<episodedetails[\s\S]*?<\/episodedetails>/i)?.[0] || xml) : xml;
  const num = (v) => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  let rating = num(first(body, 'rating'));
  if (rating === null) {
    const r = body.match(/<ratings>[\s\S]*?<value>([\d.]+)<\/value>/i);
    if (r) rating = Number(r[1]);
  }
  let tmdb = null;
  const uid = body.match(/<uniqueid[^>]*type="tmdb"[^>]*>(\d+)<\/uniqueid>/i);
  if (uid) tmdb = Number(uid[1]);
  else if (num(first(body, 'tmdbid'))) tmdb = num(first(body, 'tmdbid'));
  // <set><name>X</name></set> (current Kodi) or <set>X</set> (older)
  const setBlock = body.match(/<set(?:\s[^>]*)?>([\s\S]*?)<\/set>/i);
  const collection = setBlock ? (first(setBlock[1], 'name') || (/</.test(setBlock[1]) ? null : decode(setBlock[1])) || null) : null;
  const date = first(body, 'premiered') || first(body, 'aired') || first(body, 'releasedate');
  return {
    kind: root[1].toLowerCase(),
    title: first(body, 'title'),
    year: num(first(body, 'year')) || (date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null),
    overview: first(body, 'plot') || first(body, 'outline'),
    genres: all(body, 'genre').join(', ') || null,
    rating: rating && rating > 0 ? rating : null,
    tmdbId: tmdb,
    collection,
    contentRating: first(body, 'mpaa') || first(body, 'certification') || null,
    people: [...body.matchAll(/<actor(?:\s[^>]*)?>([\s\S]*?)<\/actor>/gi)].map((m) => first(m[1], 'name')).filter(Boolean).slice(0, 15).join(', ') || null,
    season: num(first(body, 'season')),
    episode: num(first(body, 'episode')),
  };
}

const cache = new Map();
export function clearNfoCache() { cache.clear(); }

/** First readable NFO among candidate paths, parsed. */
export function readNfo(paths) {
  for (const p of paths) {
    if (!p) continue;
    if (!cache.has(p)) {
      let parsed = null;
      try { parsed = parseNfo(fs.readFileSync(p, 'utf8')); } catch { /* missing */ }
      cache.set(p, parsed);
    }
    if (cache.get(p)) return cache.get(p);
  }
  return null;
}

/** Item fields from an NFO, only those it actually sets (so scans don't wipe online metadata). */
export function nfoFields(nfo, { title = true } = {}) {
  if (!nfo) return {};
  const out = {};
  if (title && nfo.title) out.title = nfo.title;
  if (nfo.year) out.year = nfo.year;
  if (nfo.overview) out.overview = nfo.overview;
  if (nfo.genres) out.genres = nfo.genres;
  if (nfo.rating) out.rating = nfo.rating;
  if (nfo.collection && nfo.kind === 'movie') out.collection = nfo.collection;
  if (nfo.people) out.people = nfo.people;
  // An NFO with a plot is treated as complete, so the online lookup is skipped.
  if (nfo.tmdbId || nfo.overview) out.tmdb_id = nfo.tmdbId || 0;
  return out;
}
