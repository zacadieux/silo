// Online details and artwork for movies and shows: matches each title with an entry at one of the sources (sources.js),
// fills in what the files themselves don't say, and saves posters, backdrops and episode pictures in the data folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q } from './db.js';
import { config } from './config.js';
import { polite } from './polite.js';
import { alike } from './alike.js';
import { orderShow, hideDuplicates, saveList, savedList, breath } from './organize.js';
import { sourcesFor, sourceById, tmdbKey } from './sources.js';

export { tmdbKey };

const RETRY = 14 * 86_400_000; // titles that weren't found are tried again after two weeks
const imagesDir = path.join(config.dataDir, 'images');

/** What the Dashboard shows while titles are looked up. */
export const lookupState = { running: false, library: null, done: 0, total: 0, found: 0, queue: [], lastError: null, paused: null, pausedUntil: 0 };
/** Changed by tests. again: a title someone asks for again isn't looked up more than once an hour. */
export const tuning = { margin: 60_000, again: 3600_000 };

async function download(url, name) {
  if (!url) return null;
  // The name follows the picture's address, so a new picture at the source gets a new file.
  const ext = /\.(png|webp)(?:$|\?)/i.exec(url)?.[0].replace('?', '').toLowerCase() || '.jpg';
  const dest = path.join(imagesDir, `${name}-${crypto.createHash('sha1').update(url).digest('hex').slice(0, 8)}${ext}`);
  if (fs.existsSync(dest)) return dest;
  try {
    const res = await polite(url, { timeout: 30_000 });
    if (!res.ok || !/^image\//.test(res.headers.get('content-type') || 'image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) return null;
    fs.writeFileSync(`${dest}.part`, buf);
    fs.renameSync(`${dest}.part`, dest);
    return dest;
  } catch (e) {
    if (e.code === 'RESTING') throw e; // not "there is no picture": this title is done later
    return null;
  }
}

/** May a lookup replace this picture? Not one from the person's own folders, unless it's gone. */
const replaceable = (p) => !p || p.startsWith(imagesDir) || (!p.startsWith('embedded:') && !fs.existsSync(p));

// ---------- which entry is it? ----------

/** The result that is this title, or null when none convincingly is: no picture is better than a wrong one. */
export function bestMatch(title, year, results) {
  let best = null;
  results.forEach((r, i) => {
    const t = Math.max(alike(title, r.title), r.original ? alike(title, r.original) : 0);
    const off = year && r.year ? Math.abs(year - r.year) : null;
    if (off !== null && off > 2) return;
    // Sources also find a film by its title in other languages; then only the year and being first can tell.
    const good = t === 1 || (t >= 0.6 && off !== null && off <= 1) || (t >= 0.8 && off === null) || (i === 0 && results.length <= 3 && off === 0);
    if (!good) return;
    const score = t + (off === null ? 0 : 0.5 - off * 0.2) - i * 0.03 + (r.thumb ? 0.05 : 0);
    if (!best || score > best.score) best = { score, r };
  });
  return best?.r || null;
}

/** Ids people put in names, as Jellyfin, Plex and Radarr do: "Heat (1995) {tmdb-949}", "[imdbid-tt0113277]". */
export function idsInPath(p) {
  const s = String(p || '').split(/[\\/]/).slice(-2).join('/');
  return { tmdb: /[[{(]tmdb(?:id)?[-=:](\d+)[\]})]/i.exec(s)?.[1] || null, imdb: /[[{(](?:imdb(?:id)?[-=:])?(tt\d{6,})[\]})]/i.exec(s)?.[1] || null };
}

async function findMatch(item) {
  const ids = idsInPath(item.path);
  const known = item.tmdb_id > 0 ? String(item.tmdb_id) : ids.tmdb;
  let error = null;
  for (const src of sourcesFor(item.type)) {
    try {
      if (src.id === 'tmdb' && known) return { src, id: known };
      if (ids.imdb) { const id = await src.byImdb(item.type, ids.imdb); if (id) return { src, id }; }
      let hit = bestMatch(item.title, item.year, await src.search(item.type, item.title, item.year));
      // The year in a file name is sometimes off by one, and sources filter strictly.
      if (!hit && item.year && src.id !== 'tvmaze') hit = bestMatch(item.title, item.year, await src.search(item.type, item.title));
      if (hit) return { src, id: hit.id };
    } catch (e) {
      // Wait for the better source instead of settling for a lesser one while it takes a break.
      if (e.code === 'RESTING') throw e;
      error = e;
    }
  }
  if (error) throw error; // a source was unreachable: not the same as "not found", so it's tried again next time
  return null;
}

// ---------- filling in ----------

/**
 * Applies an entry to a movie or show. `blanks`: only fill what's empty (titles with their own .nfo).
 * `chosen`: someone picked this entry, so it replaces what an earlier, wrong match filled in.
 */
async function apply(item, src, id, { blanks = false, chosen = false } = {}) {
  const d = await src.details(item.type, id);
  const tag = `${src.id}-${item.type[0]}${id}`;
  const poster = replaceable(item.poster) ? await download(d.poster, `${tag}-poster`) : null;
  const backdrop = replaceable(item.backdrop) ? await download(d.backdrop, `${tag}-backdrop`) : null;
  const text = { overview: d.overview || null, year: d.year, genres: d.genres, rating: d.rating, people: d.people, collection: item.type === 'movie' ? d.collection : null };
  // What a wrong match left behind goes, also where the right one has nothing.
  const wipe = (col, now) => (chosen && !now && item[col]?.startsWith(imagesDir) ? null : now || item[col]);
  const pick = (col) => (blanks || col === 'people' || col === 'collection' || (col === 'year' && !chosen)
    ? (chosen ? text[col] ?? null : item[col] || text[col]) : text[col] ?? (chosen ? null : item[col]));
  q('UPDATE items SET tmdb_id = ?, match = ?, lookup_at = ?, overview = ?, year = ?, genres = ?, rating = ?, people = ?, collection = ?, poster = ?, backdrop = ? WHERE id = ?').run(
    src.id === 'tmdb' ? Number(id) : 0, `${src.id}:${id}`, Date.now(), pick('overview'), pick('year') || item.year, pick('genres'), pick('rating'), pick('people'), pick('collection'),
    wipe('poster', poster), wipe('backdrop', backdrop), item.id);
  if (item.type === 'series') await applySeasons(item.id, src, id, chosen);
  return d;
}

/** Has a name of its own? "Episode 5" is what Silo writes when neither the file nor its .nfo has a title. */
const NAMELESS = "title GLOB 'Episode [0-9]*'";

async function applySeasons(seriesId, src, id, chosen = false) {
  const seasons = q("SELECT * FROM items WHERE parent_id = ? AND type = 'season'").all(seriesId);
  const found = await src.seasons(id, seasons.map((s) => s.index_number));
  for (const season of seasons) {
    const d = found.get(season.index_number);
    const poster = d && replaceable(season.poster) ? await download(d.poster, `${src.id}-t${id}-s${season.index_number}`) : null;
    const old = (row) => (chosen && row.poster?.startsWith(imagesDir) ? null : row.poster);
    if (d || chosen) q("UPDATE items SET overview = COALESCE(NULLIF(?, ''), overview), poster = ?, tmdb_id = ? WHERE id = ?").run(d?.overview || '', poster || old(season), d?.id || null, season.id);
    for (const ep of q("SELECT * FROM items WHERE parent_id = ? AND type = 'episode'").all(season.id)) {
      const e = d?.episodes.get(ep.index_number);
      // 0: looked for and not there. A season the source doesn't have yet is asked for again.
      if (!e) { if (d || chosen) q('UPDATE items SET tmdb_id = 0, lookup_at = ?, poster = ? WHERE id = ?').run(Date.now(), old(ep), ep.id); continue; }
      const still = replaceable(ep.poster) ? await download(e.still, `${src.id}-t${id}-e${e.id}`) : null;
      const placeholder = /^Episode \d+$/.test(ep.title);
      q(`UPDATE items SET title = ?, overview = COALESCE(NULLIF(?, ''), overview), year = COALESCE(year, ?), poster = ?, rating = COALESCE(?, rating), tmdb_id = ?, lookup_at = ? WHERE id = ?`)
        .run(placeholder && e.title ? e.title : ep.title, e.overview, e.year, still || old(ep), e.rating, e.id, Date.now(), ep.id);
    }
  }
}

/** Looks one title up by itself. Returns whether it was found. */
export async function lookupItem(item) {
  const m = await findMatch(item);
  if (!m) {
    q('UPDATE items SET tmdb_id = COALESCE(tmdb_id, 0), lookup_at = ? WHERE id = ?').run(Date.now(), item.id);
    return false;
  }
  await apply(item, m.src, m.id, { blanks: item.tmdb_id !== null });
  return true;
}

/** A fresh lookup someone asked for: keeps the entry it's matched with, or tries to find one. */
export async function refreshItem(item) {
  const [source, id] = String(item.match || '').split(':');
  const src = sourceById(source);
  if (src?.ready()) { await apply(item, src, id); return true; }
  return lookupItem({ ...item, tmdb_id: null });
}

/** Someone picked the right entry. */
export async function chooseMatch(item, source, id) {
  const src = sourceById(source);
  if (!src?.kinds.includes(item.type) || !src.ready() || !/^\d+$/.test(String(id))) throw new Error('Unknown entry');
  return apply(item, src, String(id), { chosen: true });
}

/** Entries that might be this title, from every source, for someone to choose from. */
export async function searchMatches(item, title, year) {
  const lists = await Promise.allSettled(sourcesFor(item.type).map(async (src) => {
    let r = await src.search(item.type, title, year);
    if (!r.length && year) r = await src.search(item.type, title);
    return r.map((x) => ({ source: src.id, sourceName: src.name, ...x, overview: x.overview.slice(0, 300), current: item.match === `${src.id}:${x.id}` }));
  }));
  if (lists.length && lists.every((l) => l.status === 'rejected')) throw lists[0].reason;
  return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : [])).slice(0, 24);
}

/** Pictures to choose from for a movie, show or season. */
export async function artworkOptions(item) {
  const top = item.type === 'season' ? q('SELECT * FROM items WHERE id = ?').get(item.parent_id) : item;
  const kind = top.type;
  let paused = null;
  const entries = [];
  const [source, id] = String(top.match || (top.tmdb_id > 0 ? `tmdb:${top.tmdb_id}` : '')).split(':');
  if (sourceById(source)?.ready()) entries.push([sourceById(source), id]);
  // Other sources often have more pictures: use them when they clearly have the same title.
  for (const src of sourcesFor(kind)) {
    if (src.id === source) continue;
    try { const hit = bestMatch(top.title, top.year, await src.search(kind, top.title, top.year)); if (hit) entries.push([src, hit.id]); } catch (e) { if (e.code === 'RESTING') paused = e; }
  }
  const out = { poster: [], backdrop: [], match: null };
  for (const [src, entry] of entries) {
    try {
      const r = await src.images(kind, entry, item.type === 'season' ? item.index_number : undefined);
      for (const t of ['poster', 'backdrop']) out[t].push(...r[t].slice(0, 40).map((o) => ({ ...o, source: src.name })));
      if (src.id === source) { const d = await src.details(kind, entry); out.match = { source: src.name, title: d.title, year: d.year }; }
    } catch (e) { if (e.code === 'RESTING') paused = e; console.warn(`[artwork] ${top.title}: ${e.message}`); }
  }
  if (paused && !out.poster.length && !out.backdrop.length) throw paused;
  return out;
}

// ---------- whole libraries ----------

/** Titles worth looking up: new ones, and ones still without a poster (after a while, or right away when asked). */
function wanted(lib, asked) {
  const type = lib.type === 'movies' ? 'movie' : 'series';
  // Shows with their own .nfo are looked up too when their episodes have no names.
  const nameless = type === 'series' ? ` OR (match IS NULL AND EXISTS (SELECT 1 FROM items se JOIN items e ON e.parent_id = se.id WHERE se.parent_id = items.id AND e.${NAMELESS}))` : '';
  // A YouTube channel isn't a TV show: its name would match something unrelated.
  return q(`SELECT * FROM items WHERE library_id = ? AND type = ? AND COALESCE(genres, '') != 'YouTube'
            AND (tmdb_id IS NULL OR ((poster IS NULL OR (match IS NULL AND overview IS NULL)${nameless}) AND COALESCE(lookup_at, 0) < ?)) ORDER BY added_at DESC`)
    .all(lib.id, type, Date.now() - (asked ? tuning.again : RETRY));
}

async function lookupLibrary(lib, asked) {
  const type = lib.type === 'movies' ? 'movie' : 'series';
  if (lib.type === 'music' || !sourcesFor(type).length) return;
  const items = wanted(lib, asked);
  Object.assign(lookupState, { library: lib.name, done: 0, total: items.length, found: 0 });
  let failures = 0;
  let resting = null; // a service that wants to be left alone for a while: stop, and go on after that
  const work = items.slice();
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (work.length && failures < 6 && !resting) {
      const item = work.shift();
      try {
        if (await lookupItem(item)) lookupState.found++;
        failures = 0;
      } catch (e) {
        if (e.code === 'RESTING') { resting = e; return; }
        failures++; // several in a row: the internet or the service is down. The next scan goes on from here.
        lookupState.lastError = e.status === 401 ? 'TMDB doesn\'t accept the API key. Check it in Settings.' : `${item.title}: ${e.message}`;
        console.warn(`[metadata] ${item.title}: ${e.message}`);
      }
      lookupState.done++;
    }
  }));
  if (type === 'series' && !resting) {
    // What the real order is: a new list for new matches, and for older ones when episodes were added or two weeks passed.
    for (const s of q("SELECT * FROM items WHERE library_id = ? AND type = 'series' AND (match IS NOT NULL OR tmdb_id > 0) AND COALESCE(genres, '') != 'YouTube'").all(lib.id)) {
      const match = s.match || `tmdb:${s.tmdb_id}`;
      if (!s.match) q('UPDATE items SET match = ? WHERE id = ?').run(match, s.id);
      const [source, id] = match.split(':');
      const src = sourceById(source);
      const saved = savedList(match);
      const fresh = q('SELECT 1 FROM items se JOIN items e ON e.parent_id = se.id WHERE se.parent_id = ? AND e.added_at > ? LIMIT 1').get(s.id, saved?.at || 0);
      if (src?.ready() && (!saved || Date.now() - saved.at > RETRY || (fresh && Date.now() - saved.at > 3600_000))) {
        try { saveList(match, await src.episodes(id)); } catch (e) {
          if (e.code === 'RESTING') { resting = e; break; }
          console.warn(`[metadata] ${s.title}: ${e.message}`);
        }
      }
      orderShow({ ...s, match });
      await breath();
    }
    // Names, plots and pictures for new, moved and still nameless episodes of shows that are already matched.
    for (const s of q(`SELECT DISTINCT s.id, s.match, s.tmdb_id FROM items s JOIN items se ON se.parent_id = s.id JOIN items e ON e.parent_id = se.id
                       WHERE s.library_id = ? AND s.type = 'series' AND (s.match IS NOT NULL OR s.tmdb_id > 0) AND (e.tmdb_id IS NULL OR (e.${NAMELESS} AND COALESCE(e.lookup_at, 0) < ?))`).all(lib.id, Date.now() - (asked ? tuning.again : RETRY))) {
      if (resting) break;
      const [source, id] = (s.match || `tmdb:${s.tmdb_id}`).split(':');
      const src = sourceById(source);
      if (src?.ready()) try { await applySeasons(s.id, src, id); } catch (e) { if (e.code === 'RESTING') resting = e; else console.warn(`[metadata] ${e.message}`); }
    }
  }
  hideDuplicates(lib); // the same film under two names is only known after matching
  if (items.length) console.log(`[metadata] ${lib.name}: looked up ${items.length}, found ${lookupState.found}`);
  if (resting) later(lib.id, asked, resting);
}

/** Goes on with a library when the service may be asked again (a few minutes extra, so nobody rushes back in). */
const waiting = new Map(); // library id -> { asked, timer }
function later(id, asked, e) {
  clearTimeout(waiting.get(id)?.timer);
  asked ||= waiting.get(id)?.asked || false;
  const at = e.until + tuning.margin;
  const timer = setTimeout(() => { waiting.delete(id); queueLookup([id], asked); }, Math.min(at - Date.now(), 2 ** 31 - 1));
  timer.unref();
  waiting.set(id, { asked, timer });
  Object.assign(lookupState, { paused: e.message, pausedUntil: at });
}

/** Looks libraries up in the background, one at a time. `asked`: someone pressed the button, so don't wait for the retry date. */
export function queueLookup(ids, asked = false) {
  for (const id of ids) {
    const e = lookupState.queue.find((x) => x.id === id);
    if (e) e.asked ||= asked; else lookupState.queue.push({ id, asked });
  }
  if (!lookupState.running) run();
}

async function run() {
  lookupState.running = true;
  Object.assign(lookupState, { lastError: null, paused: null, pausedUntil: 0 });
  while (lookupState.queue.length) {
    const { id, asked } = lookupState.queue.shift();
    const lib = q('SELECT * FROM libraries WHERE id = ?').get(id);
    if (lib) await lookupLibrary(lib, asked).catch((e) => { lookupState.lastError = e.message; console.warn(`[metadata] ${lib.name}: ${e.message}`); });
  }
  Object.assign(lookupState, { running: false, library: null });
}

/** A TMDB key was added: titles matched without one, or not found, are looked up again. */
export function relookup() {
  q("UPDATE items SET tmdb_id = NULL WHERE type IN ('movie','series') AND tmdb_id = 0 AND (match IS NOT NULL OR overview IS NULL)").run();
  queueLookup(q('SELECT id FROM libraries').all().map((l) => l.id), true);
}
