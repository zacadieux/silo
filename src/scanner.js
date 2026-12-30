import fs from 'node:fs';
import path from 'node:path';
import { q, tx } from './db.js';
import { ffprobe, summarize, mapLimit } from './probe.js';
import {
  VIDEO_EXT, AUDIO_EXT, SUB_EXT, IMAGE_EXT,
  parseMovie, parseEpisode, parseTitleYear, parseTrackFile, parseIndex, sortTitle, yearFrom, cleanTitle,
} from './parse.js';
import { queueLookup } from './metadata.js';
import { tidyLibrary, breath } from './organize.js';
import { warmImages } from './stream.js';
import { readNfo, nfoFields, clearNfoCache } from './nfo.js';
import { cleanRating, ratingLevel } from './ratings.js';

/** Library id -> folders that were unreachable at the last scan. */
export const offlineRoots = new Map();

export const scanState = { running: false, libraryId: null, libraryName: null, done: 0, total: 0, startedAt: null, lastError: null, queue: [] };

/** Library id -> files the last scan couldn't read: [{ file, error }]. Shown to admins on the Dashboard. */
export const scanProblems = new Map();

const within = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

async function walk(dir, exts, out = [], unreadable = []) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (e) {
    console.warn(`[scan] cannot read ${dir}: ${e.message}`);
    if (e.code !== 'ENOENT') unreadable.push({ file: dir, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'No permission to read this folder' : e.message });
    return out;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name === '@eaDir' || ent.name === '#recycle') continue;
    const full = path.join(dir, ent.name);
    let isDir = ent.isDirectory();
    let isFile = ent.isFile();
    if (ent.isSymbolicLink()) {
      try { const st = await fs.promises.stat(full); isDir = st.isDirectory(); isFile = st.isFile(); } catch { continue; }
    }
    if (isDir) {
      if (/^(extras|featurettes|behind the scenes|deleted scenes|trailers|samples?)$/i.test(ent.name)) continue;
      await walk(full, exts, out, unreadable);
    } else if (isFile && exts.has(path.extname(ent.name).toLowerCase())) {
      if (/(^|[\s._-])sample([\s._-]|$)/i.test(path.basename(ent.name, path.extname(ent.name)))) continue;
      out.push(full);
    }
  }
  return out;
}

const dirCache = new Map();
function listDir(dir) {
  if (!dirCache.has(dir)) {
    try { dirCache.set(dir, fs.readdirSync(dir)); } catch { dirCache.set(dir, []); }
  }
  return dirCache.get(dir);
}

/** First existing image in dir whose base name (case-insensitive) is in names. */
function findImage(dir, names) {
  const files = listDir(dir);
  for (const n of names) {
    for (const f of files) {
      const ext = path.extname(f).toLowerCase();
      if (IMAGE_EXT.includes(ext) && path.basename(f, path.extname(f)).toLowerCase() === n.toLowerCase()) return path.join(dir, f);
    }
  }
  return null;
}

function externalSubs(file) {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file)).toLowerCase();
  const out = [];
  for (const f of listDir(dir)) {
    const ext = path.extname(f).toLowerCase();
    if (!SUB_EXT.has(ext)) continue;
    const b = f.slice(0, -ext.length); // also when it is written .SRT
    if (b.toLowerCase() === base || b.toLowerCase().startsWith(base + '.')) {
      const tag = b.slice(base.length + 1) || null;
      out.push({ file: path.join(dir, f), language: tag ? tag.split('.')[0] : null, forced: /forced/i.test(tag || ''), codec: ext.slice(1) });
    }
  }
  return out;
}

function upsert(libraryId, key, fields) {
  const existing = q('SELECT id FROM items WHERE library_id = ? AND key = ?').get(libraryId, key);
  if (existing) {
    const cols = Object.keys(fields);
    const set = cols.map((c) => (c === 'poster' || c === 'backdrop' ? `${c} = COALESCE(?, ${c})` : `${c} = ?`)).join(', ');
    q(`UPDATE items SET ${set} WHERE id = ?`).run(...cols.map((c) => fields[c] ?? null), existing.id);
    return existing.id;
  }
  const cols = ['library_id', 'key', 'added_at', ...Object.keys(fields)];
  const vals = [libraryId, key, Date.now(), ...Object.values(fields).map((v) => v ?? null)];
  const r = q(`INSERT INTO items (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
  return Number(r.lastInsertRowid);
}

function fileFields(file, st, info) {
  return {
    path: file,
    size: st.size,
    mtime: Math.floor(st.mtimeMs),
    duration: info.duration,
    container: info.formatNames,
    video_codec: info.videoCodec,
    audio_codec: info.audioCodec,
    width: info.width,
    height: info.height,
    bitrate: info.bitrate,
    streams: JSON.stringify({ ...info.tracks, external: info.external || [] }),
  };
}

// ---------- per-type handlers ----------

function addMovie(lib, root, file, st, info) {
  const { title, year } = parseMovie(file);
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  const ownFolder = dir !== root;
  const poster = findImage(dir, [`${base}-poster`, base, ...(ownFolder ? ['poster', 'folder', 'cover', 'movie'] : [])]);
  const backdrop = findImage(dir, [`${base}-fanart`, `${base}-backdrop`, ...(ownFolder ? ['fanart', 'backdrop', 'background'] : [])]);
  const t = info.tags.title && !info.tags.title.match(/\.(mkv|mp4|avi)$/i) && !title ? info.tags.title : title;
  const nfo = nfoFields(readNfo([path.join(dir, `${base}.nfo`), ownFolder ? path.join(dir, 'movie.nfo') : null]));
  const finalTitle = nfo.title || t;
  return upsert(lib.id, `file:${file}`, {
    type: 'movie', parent_id: null, title: finalTitle, sort_title: sortTitle(finalTitle), year: year || yearFrom(info.tags.date),
    poster, backdrop, ...fileFields(file, st, info), ...nfo,
  });
}

function addEpisode(lib, root, file, st, info) {
  const rel = path.relative(root, file).split(path.sep);
  const ep = parseEpisode(file, root) || { series: null, season: 1, episode: null, title: null };
  let seriesDir = null;
  let seriesName;
  let seriesYear = null;
  if (rel.length > 1) {
    seriesDir = path.join(root, rel[0]);
    ({ title: seriesName, year: seriesYear } = parseTitleYear(rel[0]));
  } else {
    seriesName = ep.series || cleanTitle(path.basename(file, path.extname(file)));
  }
  const seriesKey = `series:${(seriesDir || seriesName).toLowerCase()}`;
  const showNfo = nfoFields(seriesDir ? readNfo([path.join(seriesDir, 'tvshow.nfo')]) : null);
  if (showNfo.title) seriesName = showNfo.title;
  const seriesId = upsert(lib.id, seriesKey, {
    ...showNfo,
    type: 'series', parent_id: null, title: seriesName, sort_title: sortTitle(seriesName), year: showNfo.year || seriesYear,
    path: seriesDir,
    poster: seriesDir ? findImage(seriesDir, ['poster', 'folder', 'cover', 'show']) : null,
    backdrop: seriesDir ? findImage(seriesDir, ['fanart', 'backdrop', 'background']) : null,
  });
  const sn = ep.season ?? 1;
  const seasonDir = path.dirname(file);
  const pad = String(sn).padStart(2, '0');
  const seasonTitle = sn === 0 ? 'Specials' : `Season ${sn}`;
  const seasonId = upsert(lib.id, `season:${seriesKey}:${sn}`, {
    type: 'season', parent_id: seriesId, title: seasonTitle, sort_title: String(sn).padStart(4, '0'), index_number: sn,
    path: seasonDir !== seriesDir ? seasonDir : null,
    poster: (seriesDir && findImage(seriesDir, [`season${pad}-poster`, `season${sn}-poster`, sn === 0 ? 'season-specials-poster' : '_none_']))
      || (seasonDir !== seriesDir && seasonDir !== root ? findImage(seasonDir, ['poster', 'folder', 'cover']) : null),
  });
  const base = path.basename(file, path.extname(file));
  const epNfo = nfoFields(readNfo([path.join(path.dirname(file), `${base}.nfo`)]));
  const epTitle = epNfo.title || ep.title || (ep.episode != null ? `Episode ${ep.episode}` : cleanTitle(base));
  return upsert(lib.id, `file:${file}`, {
    type: 'episode', parent_id: seasonId,
    sort_title: `${String(sn).padStart(4, '0')}-${String(ep.episode ?? 9999).padStart(5, '0')}`,
    index_number: ep.episode, parent_index: sn, year: yearFrom(info.tags.date),
    poster: findImage(path.dirname(file), [`${base}-thumb`, base]),
    ...fileFields(file, st, info),
    ...epNfo, title: epTitle, file_title: epNfo.title || ep.title || null,
  });
}

function addTrack(lib, root, file, st, info) {
  const t = info.tags;
  const fromName = parseTrackFile(file);
  const rel = path.relative(root, file).split(path.sep);
  const albumDir = path.dirname(file);
  // Folder fallbacks: Artist/Album/track or Album/track
  const folderAlbum = rel.length >= 2 ? rel[rel.length - 2] : null;
  const folderArtist = rel.length >= 3 ? rel[rel.length - 3] : null;
  const discFolder = folderAlbum && /^(cd|disc|disk)\s*\d+$/i.test(folderAlbum);
  const albumName = t.album || (discFolder ? folderArtist : folderAlbum) || 'Unknown Album';
  const artistName = t.album_artist || t.albumartist || t['album artist'] || t.artist || (discFolder ? rel[rel.length - 4] : folderArtist) || fromName.artist || 'Unknown Artist';
  const trackArtist = t.artist || artistName;
  const artistId = upsert(lib.id, `artist:${artistName.toLowerCase()}`, {
    type: 'artist', parent_id: null, title: artistName, sort_title: sortTitle(artistName),
    poster: rel.length >= 3 ? findImage(path.dirname(discFolder ? path.dirname(albumDir) : albumDir), ['artist']) : null,
  });
  const coverDir = discFolder ? path.dirname(albumDir) : albumDir;
  const cover = findImage(albumDir, ['cover', 'folder', 'front', 'album', 'albumart']) || findImage(coverDir, ['cover', 'folder', 'front', 'album']);
  const albumId = upsert(lib.id, `album:${artistName.toLowerCase()}:${albumName.toLowerCase()}`, {
    type: 'album', parent_id: artistId, title: albumName, sort_title: sortTitle(albumName),
    year: yearFrom(t.date || t.year || t.originaldate), genres: t.genre || null, artist: artistName,
    path: coverDir,
    poster: cover || (info.hasCover ? `embedded:${file}` : null),
  });
  const title = t.title || fromName.title;
  const disc = parseIndex(t.disc || t.discnumber) ?? fromName.disc ?? (discFolder ? parseIndex(folderAlbum.replace(/\D+/g, '')) : null) ?? 1;
  const track = parseIndex(t.track || t.tracknumber) ?? fromName.track;
  return upsert(lib.id, `file:${file}`, {
    type: 'track', parent_id: albumId, title, artist: trackArtist,
    sort_title: `${String(disc).padStart(3, '0')}-${String(track ?? 999).padStart(4, '0')}-${sortTitle(title)}`,
    index_number: track, parent_index: disc, year: yearFrom(t.date), genres: t.genre || null,
    ...fileFields(file, st, info),
  });
}

const HANDLERS = { movies: [VIDEO_EXT, addMovie], tv: [VIDEO_EXT, addEpisode], music: [AUDIO_EXT, addTrack] };
const FILE_TYPES = { movies: ['movie'], tv: ['episode'], music: ['track'] };
const CONTAINER_TYPES = { movies: [], tv: ['season', 'series'], music: ['album', 'artist'] };

const SIDECAR = /\.(nfo|jpe?g|png|webp|tbn|srt|ass|ssa|vtt|sup|lrc)$/i;

/**
 * Newest change time of the .nfo, artwork and subtitle files that describe a media file: those in its folder
 * and the folder above (show folder, artist folder), within the library. One directory read per folder per scan.
 */
function sidecarMtime(cache, root, file) {
  let newest = 0;
  for (const dir of [path.dirname(file), path.dirname(path.dirname(file))]) {
    if (dir !== root && !dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) continue;
    if (!cache.has(dir)) {
      let m = 0;
      try {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isFile() && SIDECAR.test(e.name)) m = Math.max(m, fs.statSync(path.join(dir, e.name)).mtimeMs);
        }
      } catch { /* unreadable: treat as unchanged */ }
      cache.set(dir, Math.floor(m));
    }
    newest = Math.max(newest, cache.get(dir));
  }
  return newest;
}

export async function scanLibrary(libraryId) {
  const lib = q('SELECT * FROM libraries WHERE id = ?').get(libraryId);
  if (!lib) throw new Error('Library not found');
  const [exts, handler] = HANDLERS[lib.type];
  const roots = JSON.parse(lib.paths);
  dirCache.clear();
  clearNfoCache();
  const files = [];
  // An unplugged external drive usually leaves an empty or missing folder behind. Treat that as
  // offline and keep its items (and everyone's watch history) instead of deleting them.
  const offline = [];
  const problems = []; // folders and files that couldn't be read this time
  for (const root of roots) {
    let entries = null;
    try { entries = await fs.promises.readdir(root); } catch { /* missing */ }
    if (!entries || entries.length === 0) { offline.push(root); continue; }
    for (const f of await walk(root, exts, [], problems)) files.push([root, f]);
  }
  if (offline.length) console.warn(`[scan] ${lib.name}: folder offline or empty, keeping its items: ${offline.join(', ')}`);
  const unreadable = problems.map((p) => p.file);
  const isOffline = (p) => !!p && [...offline, ...unreadable].some((r) => within(p, r));
  scanState.total = files.length;
  scanState.done = 0;
  const seen = new Set();
  const existing = new Map(q('SELECT id, path, size, mtime, side_mtime, poster FROM items WHERE library_id = ? AND path IS NOT NULL AND size IS NOT NULL').all(lib.id).map((r) => [r.path, r]));
  // Renamed or moved files: same size and change time as an item whose own file is gone. They keep their
  // item, and with it watch history, favorites, playlists and hand edits.
  const present = new Set(files.map((f) => f[1]));
  const gone = new Map();
  for (const r of existing.values()) {
    if (present.has(r.path) || !r.size || isOffline(r.path)) continue;
    const k = `${r.size}:${r.mtime}`;
    if (!gone.has(k)) gone.set(k, []);
    gone.get(k).push(r);
  }
  const claimMoved = (file, st) => {
    const list = gone.get(`${st.size}:${Math.floor(st.mtimeMs)}`);
    if (!list?.length) return null;
    const same = list.findIndex((r) => path.basename(r.path) === path.basename(file));
    return list.splice(Math.max(0, same), 1)[0];
  };
  const sideCache = new Map();
  let moved = 0;
  let added = 0;
  let updated = 0;
  let failed = 0;

  await mapLimit(files, 4, async ([root, file]) => {
    const prev = existing.get(file);
    try {
      const st = await fs.promises.stat(file);
      const side = sidecarMtime(sideCache, root, file);
      if (prev && prev.size === st.size && prev.mtime === Math.floor(st.mtimeMs)) {
        // Unchanged file; reread it only if an .nfo, picture or subtitle next to it changed.
        // (Items from before this was tracked just record the current value.)
        if (prev.side_mtime === null || prev.side_mtime === undefined || prev.side_mtime === side) {
          if (prev.side_mtime !== side) q('UPDATE items SET side_mtime = ? WHERE id = ?').run(side, prev.id);
          seen.add(prev.id);
          return;
        }
      }
      const info = summarize(await ffprobe(file));
      if (lib.type !== 'music' && !info.videoCodec) return; // not actually a video
      if (lib.type === 'music' && !info.audioCodec) return;
      if (lib.type !== 'music') info.external = externalSubs(file);
      const old = prev ? null : claimMoved(file, st);
      const id = tx(() => {
        if (old) {
          // Artwork that lived next to the old file is gone; a new name may also mean another title, so look it up again.
          const lost = (p) => (p && !p.startsWith('embedded:') && !fs.existsSync(p) ? null : p);
          const row = q('SELECT poster, backdrop FROM items WHERE id = ?').get(old.id);
          q('UPDATE items SET key = ?, path = ?, poster = ?, backdrop = ? WHERE id = ?').run(`file:${file}`, file, lost(row.poster), lost(row.backdrop), old.id);
          if (path.basename(old.path) !== path.basename(file)) q('UPDATE items SET tmdb_id = NULL WHERE id = ?').run(old.id);
        }
        return handler(lib, root, file, st, info);
      });
      q('UPDATE items SET side_mtime = ? WHERE id = ?').run(side, id);
      seen.add(id);
      if (old) moved++; else if (prev) updated++; else added++;
    } catch (e) {
      if (e.code === 'ENOENT') return; // deleted while the scan was running
      failed++;
      // A drive hiccup must not delete the item and everyone's watch history with it.
      if (prev) seen.add(prev.id);
      problems.push({ file, error: e.message });
      console.warn(`[scan] failed ${file}: ${e.message}`);
    } finally {
      scanState.done++;
    }
  });

  // Remove files that disappeared, then containers left empty.
  let removed = 0;
  tx(() => {
    for (const type of FILE_TYPES[lib.type]) {
      for (const row of q('SELECT id, path FROM items WHERE library_id = ? AND type = ?').all(lib.id, type)) {
        if (!seen.has(row.id) && !isOffline(row.path)) { q('DELETE FROM items WHERE id = ?').run(row.id); removed++; }
      }
    }
    for (const type of CONTAINER_TYPES[lib.type]) {
      q(`DELETE FROM items WHERE library_id = ? AND type = ? AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)`).run(lib.id, type);
    }
    q('UPDATE libraries SET last_scan = ? WHERE id = ?').run(Date.now(), lib.id);
    offlineRoots.set(lib.id, offline);
    scanProblems.set(lib.id, problems.slice(0, 200));
  });
  dirCache.clear();
  await refreshRatings(lib);
  console.log(`[scan] ${lib.name}: ${files.length} files, ${added} added, ${updated} updated, ${moved} moved, ${removed} removed, ${failed} failed`);

  await tidyLibrary(lib);
  hooks.lookup(lib.id);
  hooks.warm(lib.id);
  return { files: files.length, added, updated, moved, removed, failed, offline };
}

/**
 * Age ratings for kids profiles: read from NFOs on every scan (cheap, NFOs are cached), so existing
 * libraries get them without re-probing media. Seasons and episodes take their show's rating.
 */
async function refreshRatings(lib) {
  if (lib.type === 'music') return;
  const top = lib.type === 'movies' ? 'movie' : 'series';
  // Only what changed is written: rewriting every title on every scan kept the disk and everyone's pages waiting.
  const save = q('UPDATE items SET content_rating = ? WHERE id = ?');
  let n = 0;
  for (const it of q('SELECT id, path, content_rating, overrides FROM items WHERE library_id = ? AND type = ?').all(lib.id, top)) {
    if (!it.path) continue;
    if (++n % 25 === 0) await breath(); // reading .nfo files from a network drive takes a while
    const base = path.basename(it.path, path.extname(it.path));
    const candidates = top === 'movie' ? [path.join(path.dirname(it.path), `${base}.nfo`), path.join(path.dirname(it.path), 'movie.nfo')] : [path.join(it.path, 'tvshow.nfo')];
    const rating = cleanRating(readNfo(candidates)?.contentRating);
    if ((rating ?? null) !== it.content_rating && !it.overrides?.includes('"content_rating"')) save.run(rating, it.id);
  }
  tx(() => {
    for (const it of q('SELECT id, content_rating, rating_level FROM items WHERE library_id = ? AND type = ?').all(lib.id, top)) {
      const level = ratingLevel(it.content_rating) ?? null;
      if (level !== it.rating_level) q('UPDATE items SET rating_level = ? WHERE id = ?').run(level, it.id);
    }
    if (top === 'series') for (const t of ['season', 'episode']) {
      q(`UPDATE items SET content_rating = p.content_rating, rating_level = p.rating_level FROM items p
         WHERE p.id = items.parent_id AND items.library_id = ? AND items.type = ? AND (items.content_rating IS NOT p.content_rating OR items.rating_level IS NOT p.rating_level)`).run(lib.id, t);
    }
  });
}

/** Online lookups run beside scans, so a slow service never holds up new files (replaceable in tests). */
export const hooks = { lookup: (id) => queueLookup([id]), warm: (id) => { warmImages(id).catch(() => {}); } };

/** Queue scans so only one runs at a time. */
export function queueScan(libraryIds) {
  // Also when that library is being scanned right now: something changed after the scan listed its folders.
  for (const id of libraryIds) if (!scanState.queue.includes(id)) scanState.queue.push(id);
  if (!scanState.running) runQueue();
}

async function runQueue() {
  scanState.running = true;
  while (scanState.queue.length) {
    const id = scanState.queue.shift();
    const lib = q('SELECT name FROM libraries WHERE id = ?').get(id);
    if (!lib) continue;
    scanState.libraryId = id;
    scanState.libraryName = lib.name;
    scanState.startedAt = Date.now();
    try {
      await scanLibrary(id);
      scanState.lastError = null;
    } catch (e) {
      scanState.lastError = `${lib.name}: ${e.message}`;
      console.error('[scan]', e);
    }
  }
  scanState.running = false;
  scanState.libraryId = null;
  scanState.libraryName = null;
}

export function scanAll() {
  queueScan(q('SELECT id FROM libraries').all().map((r) => r.id));
}
