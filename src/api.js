import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { themeFor, themeSettings, THEME_CHOICES } from './theme.js';
import { q, tx, getSetting, setSetting, OVERRIDABLE } from './db.js';
import { sortTitle } from './parse.js';
import {
  createUser, createProfileSession, describeUser, destroySession, sessionCookie, verifyPassword, userCount, hashPassword, httpError, signParams,
} from './auth.js';
import { scanState, queueScan, offlineRoots, scanProblems } from './scanner.js';
import { refreshWatchers, watchState } from './watcher.js';
import { lyricsFor } from './lyrics.js';
import { chaptersFor } from './chapters.js';
import { cacheStats, clearCache, CACHE_KINDS } from './cache.js';
import { masterPlaylist, mediaPlaylist, getSegment, stopSession, hlsStats, burnIndex } from './hls.js';
import { tmdbKey, refreshItem, chooseMatch, searchMatches, artworkOptions, lookupState, queueLookup, relookup } from './metadata.js';
import { sourcesFor, freeSources, tmdb } from './sources.js';
import {
  sendFile, playbackInfo, keyframeBefore, canCopy, previewFrame, transcodeVideo, transcodeAudio, subtitleFile, imageFor, streamsOf, transcodeStats,
} from './stream.js';
import { config } from './config.js';
import { trickplayFor } from './trickplay.js';
import { youtubeState, youtubeDir, channelsOut, addChannel, removeChannel, updateChannel, queueYouTube, recentDownloads, youtubeDisks, lookup, channelVideos, videoAction, youtubePaused } from './youtube.js';
import { diskSpace, isLow } from './disk.js';
import { listBackups, backupFile, makeBackup, backupState, backupsEnabled, backupKeep, writeCopy } from './backup.js';
import { currentVersion, updateStatus, checkForUpdate, startInstall } from './updater.js';
import { ensureColor } from './hdr.js';
import { fold } from './fold.js';
import { duplicateReport, orderReport, autoDuplicates, autoOrder, tidyLibrary, decide } from './organize.js';
import { cleanRating, ratingLevel, LEVELS } from './ratings.js';

const PLAYABLE = new Set(['movie', 'episode', 'track']);

// ---------- serialisation ----------

function progressFor(userId, itemId) {
  return q('SELECT position, played, updated_at FROM progress WHERE user_id = ? AND item_id = ?').get(userId, itemId);
}

/**
 * Per-user facts for many items in three queries instead of three per item (library grids show 100+ cards).
 * serialize() falls back to single lookups when no context is passed.
 */
function prefetch(rows, user) {
  const ids = JSON.stringify(rows.map((r) => r.id));
  const progress = new Map(q('SELECT item_id, position, played FROM progress WHERE user_id = ? AND item_id IN (SELECT value FROM json_each(?))').all(user.id, ids).map((r) => [r.item_id, r]));
  const favorites = new Set(q('SELECT item_id FROM favorites WHERE user_id = ? AND item_id IN (SELECT value FROM json_each(?))').all(user.id, ids).map((r) => r.item_id));
  const counts = new Map();
  const ofType = (types) => JSON.stringify(rows.filter((r) => types.includes(r.type)).map((r) => r.id));
  const add = (list) => { for (const r of list) counts.set(r.pid, { total: r.total, played: r.played }); };
  const grand = ofType(['series', 'artist']);
  if (grand !== '[]') {
    add(q(`SELECT m.parent_id AS pid, COUNT(*) AS total, COALESCE(SUM(p.played), 0) AS played FROM items m JOIN items l ON l.parent_id = m.id
           LEFT JOIN progress p ON p.item_id = l.id AND p.user_id = ?
           WHERE m.parent_id IN (SELECT value FROM json_each(?)) AND l.type IN ('episode', 'track') AND l.dup_of IS NULL GROUP BY m.parent_id`).all(user.id, grand));
  }
  const direct = ofType(['season', 'album']);
  if (direct !== '[]') {
    add(q(`SELECT l.parent_id AS pid, COUNT(*) AS total, COALESCE(SUM(p.played), 0) AS played FROM items l
           LEFT JOIN progress p ON p.item_id = l.id AND p.user_id = ?
           WHERE l.parent_id IN (SELECT value FROM json_each(?)) AND l.dup_of IS NULL GROUP BY l.parent_id`).all(user.id, direct));
  }
  return { progress, favorites, counts };
}

function serializeMany(rows, user) {
  const ctx = prefetch(rows, user);
  return rows.map((r) => serialize(r, user, { ctx }));
}

function artVersion(item) {
  const s = `${item.poster || ''}|${item.backdrop || ''}`;
  if (s === '|') return undefined;
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function serialize(item, user, { detail = false, ctx = null } = {}) {
  if (!item) return null;
  const out = {
    id: item.id,
    libraryId: item.library_id,
    parentId: item.parent_id,
    type: item.type,
    title: item.title,
    year: item.year,
    index: item.index_number,
    parentIndex: item.parent_index,
    artist: item.artist,
    duration: item.duration,
    rating: item.rating,
    genres: item.genres,
    collection: item.collection || null,
    contentRating: item.content_rating || null,
    addedAt: item.added_at,
    hasBackdrop: !!item.backdrop,
    artv: artVersion(item),
    favorite: ctx ? ctx.favorites.has(item.id) : !!q('SELECT 1 AS f FROM favorites WHERE user_id = ? AND item_id = ?').get(user.id, item.id),
  };
  if (PLAYABLE.has(item.type)) {
    const p = ctx ? ctx.progress.get(item.id) : progressFor(user.id, item.id);
    out.position = p?.position || 0;
    out.played = !!p?.played;
  } else {
    const leafType = { series: 'episode', season: 'episode', artist: 'track', album: 'track' }[item.type];
    if (leafType) {
      const c = ctx ? ctx.counts.get(item.id) || { total: 0, played: 0 } : leafCounts(item, user.id);
      out.childCount = c.total;
      out.unplayed = c.total - c.played;
    }
  }
  if (detail) {
    out.overview = item.overview;
    out.people = item.people ? item.people.split(/\s*,\s*/).filter(Boolean) : [];
    out.width = item.width;
    out.height = item.height;
    out.videoCodec = item.video_codec;
    out.audioCodec = item.audio_codec;
    out.container = item.container;
    out.size = item.size;
    out.bitrate = item.bitrate;
    if (PLAYABLE.has(item.type)) {
      const s = streamsOf(item);
      out.playback = playbackInfo(item);
      out.audioTracks = s.audio || [];
      out.subtitles = [
        ...(s.subtitles || []).filter((t) => t.text).map((t) => ({ kind: 'embedded', index: t.index, language: t.language, title: t.title, forced: t.forced })),
        ...(s.external || []).map((t, i) => ({ kind: 'external', index: i, language: t.language, title: null, forced: t.forced })),
        // Picture subtitles (Blu-ray PGS, DVD VobSub, DVB) can't become text; they're drawn into the video.
        ...(s.subtitles || []).filter((t) => !t.text).map((t) => ({ kind: 'burn', index: t.index, language: t.language, title: t.title, forced: t.forced, codec: t.codec })),
      ];
    }
    if (user.isAdmin) {
      out.path = item.path;
      // The other files of the same movie or episode, best first.
      if (item.type === 'movie' || item.type === 'episode') {
        const main = item.dup_of || item.id;
        const copies = q('SELECT id, path, size, height, video_codec, dup_of FROM items WHERE id = ? OR (dup_of IS NOT NULL AND dup_of = ?) ORDER BY dup_of IS NOT NULL, height DESC, size DESC').all(main, main);
        if (copies.length > 1) out.copies = copies.map((c) => ({ id: c.id, file: path.basename(c.path), size: c.size, height: c.height, codec: c.video_codec, hidden: c.dup_of !== null }));
        if (item.renumber) out.renumber = JSON.parse(item.renumber);
      }
      out.edited = Object.keys(parseOverrides(item));
    }
  }
  return out;
}

function leafCounts(item, userId) {
  const depthSql = item.type === 'series'
    ? `SELECT e.id FROM items s JOIN items e ON e.parent_id = s.id WHERE s.parent_id = ? AND e.type = 'episode' AND e.dup_of IS NULL`
    : item.type === 'artist'
      ? `SELECT t.id FROM items a JOIN items t ON t.parent_id = a.id WHERE a.parent_id = ? AND t.type = 'track'`
      : `SELECT id FROM items WHERE parent_id = ? AND dup_of IS NULL`;
  return q(`SELECT COUNT(*) AS total, COALESCE(SUM(p.played), 0) AS played FROM (${depthSql}) x
            LEFT JOIN progress p ON p.item_id = x.id AND p.user_id = ?`).get(item.id, userId);
}

function canSee(user, libraryId) {
  return !user || !user.libraries || user.libraries.includes(Number(libraryId));
}

/**
 * SQL fragment limiting rows to what this person may see: their libraries and, for kids profiles,
 * the age-rating cap. `col` names the library column, e.g. 'i.library_id'. Values are integers, so inlining is safe.
 */
function libSql(user, col = 'library_id') {
  let sql = '';
  if (user?.libraries) sql += user.libraries.length ? ` AND ${col} IN (${user.libraries.map(Number).join(',')})` : ' AND 0';
  return sql + ratingSql(user, col.slice(0, -'library_id'.length));
}
const RATED_TYPES = "('movie','series','season','episode')";
/** Also leaves out files hidden behind a better copy (organize.js). */
function ratingSql(user, prefix = '') {
  const shown = ` AND ${prefix}dup_of IS NULL`;
  if (user?.maxLevel === null || user?.maxLevel === undefined) return shown;
  const lvl = Number(user.maxLevel);
  return `${shown} AND (${prefix}type NOT IN ${RATED_TYPES} OR ${prefix}rating_level <= ${lvl}${user.allowUnrated ? ` OR ${prefix}rating_level IS NULL` : ''})`;
}
function ratingOk(user, item) {
  if (user?.maxLevel === null || user?.maxLevel === undefined) return true;
  if (!['movie', 'series', 'season', 'episode'].includes(item.type)) return true;
  return item.rating_level === null || item.rating_level === undefined ? user.allowUnrated : item.rating_level <= user.maxLevel;
}

function getItem(id, user) {
  const item = q('SELECT * FROM items WHERE id = ?').get(Number(id));
  if (!item || !canSee(user, item.library_id) || !ratingOk(user, item)) throw httpError(404, 'Item not found');
  return item;
}

function ancestors(item) {
  const out = [];
  let cur = item;
  while (cur.parent_id) {
    cur = q('SELECT * FROM items WHERE id = ?').get(cur.parent_id);
    if (!cur) break;
    out.unshift(cur);
  }
  return out;
}

function childOrder(type) {
  if (type === 'artist') return 'year DESC, sort_title';
  if (type === 'series') return 'COALESCE(index_number, 1) = 0, sort_title'; // specials after the regular seasons
  return 'sort_title';
}

/** All playable leaves under an item, in play order. */
function leaves(item) {
  if (PLAYABLE.has(item.type)) return [item];
  if (item.type === 'series') return q(`SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id WHERE s.parent_id = ? AND e.dup_of IS NULL ORDER BY COALESCE(e.parent_index, 1) = 0, e.sort_title`).all(item.id);
  if (item.type === 'artist') return q(`SELECT t.* FROM items a JOIN items t ON t.parent_id = a.id WHERE a.parent_id = ? ORDER BY a.year, a.sort_title, t.sort_title`).all(item.id);
  return q('SELECT * FROM items WHERE parent_id = ? AND dup_of IS NULL ORDER BY sort_title').all(item.id);
}

function nextEpisode(item, user) {
  if (item.type !== 'episode' || (user && !ratingOk(user, item))) return null;
  const show = q('SELECT parent_id AS id FROM items WHERE id = ?').get(item.parent_id).id;
  if (user && q('SELECT genres FROM items WHERE id = ?').get(show)?.genres === 'YouTube') {
    const seen = !!progressFor(user.id, item.id)?.played; // watching it again: simply on to the one after it
    if (!seen) return nextUnwatched(show, item, user);
  }
  return q(`SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id
            WHERE s.parent_id = ? AND e.dup_of IS NULL AND e.sort_title > ?${item.parent_index === 0 ? ' AND e.parent_index = 0' : ''} ORDER BY e.sort_title LIMIT 1`).get(show, item.sort_title) || null;
}

/**
 * YouTube channels are listed newest first, so many people start at the top, where nothing newer follows. Go on with the
 * next newer video they haven't watched, and after the last one with the newest of the older ones.
 */
function nextUnwatched(show, item, user) {
  const find = (rest) => q(`SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id LEFT JOIN progress p ON p.item_id = e.id AND p.user_id = ?
    WHERE s.parent_id = ? AND e.dup_of IS NULL AND COALESCE(p.played, 0) = 0 AND e.sort_title ${rest} LIMIT 1`).get(user.id, show, item.sort_title);
  return find('> ? ORDER BY e.sort_title') || find('< ? ORDER BY e.sort_title DESC') || null;
}

// ---------- routes ----------

const routes = [];
function route(method, pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, admin: !!opts.admin, signable: !!opts.signable, bodyLimit: opts.bodyLimit });
}

export function matchRoute(method, pathname) {
  for (const r of routes) {
    if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
    const m = pathname.match(r.re);
    if (m) return { ...r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

// --- auth / setup

route('GET', '/api/status', () => ({ name: 'Silo', version: currentVersion(), setupRequired: userCount() === 0, pairing: true, theme: themeFor() }), { auth: false });

route('POST', '/api/setup', ({ body, req, res }) => {
  if (userCount() > 0) throw httpError(403, 'Setup is already complete');
  const id = createUser(body.username, body.password, true);
  const token = createProfileSession(id, id);
  res.setHeader('Set-Cookie', sessionCookie(token, req));
  return { ok: true, token };
}, { auth: false });

// Failed sign-ins per client address. 10 failures lock that address out for 15 minutes.
const loginFailures = new Map();
const LOGIN_WINDOW = 15 * 60_000;
function clientIp(req) {
  if (config.trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkLockout(key, what) {
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (rec && now - rec.first > LOGIN_WINDOW) loginFailures.delete(key);
  const fails = loginFailures.get(key);
  if (fails && fails.count >= 10) {
    const mins = Math.ceil((LOGIN_WINDOW - (now - fails.first)) / 60_000);
    throw httpError(429, `Too many wrong ${what}. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }
}
async function noteFailure(key) {
  const f = loginFailures.get(key) || { count: 0, first: Date.now() };
  f.count++;
  loginFailures.set(key, f);
  if (loginFailures.size > 10_000) loginFailures.clear();
  await new Promise((r) => setTimeout(r, 400));
}

route('POST', '/api/login', async ({ body, req, res }) => {
  const ip = clientIp(req);
  checkLockout(ip, 'sign-ins');
  // Profiles have no password; only accounts sign in.
  const u = q('SELECT * FROM users WHERE username = ? AND parent_id IS NULL').get(String(body.username || '').trim());
  if (!u || !verifyPassword(String(body.password || ''), u.password_hash)) {
    await noteFailure(ip);
    throw httpError(401, 'Wrong username or password');
  }
  loginFailures.delete(ip);
  // TV apps send a device name and keep the token; browsers get the cookie.
  const token = createProfileSession(u.id, u.id, body.device || null);
  if (!body.device) res.setHeader('Set-Cookie', sessionCookie(token, req));
  const profiles = q('SELECT COUNT(*) AS n FROM users WHERE parent_id = ?').get(u.id).n;
  return { ok: true, token, profiles };
}, { auth: false });

route('POST', '/api/logout', ({ user, req, res }) => {
  destroySession(user.token);
  res.setHeader('Set-Cookie', sessionCookie(null, req));
  return { ok: true };
});

const SUB_MODES = ['auto', 'always', 'forced', 'off'];
/** The household's language (Dashboard › Settings): what "another language" means when a profile hasn't picked one. */
const homeLanguage = () => getSetting('language') || 'eng';
function prefsOf(userId) {
  let p = {};
  try { p = JSON.parse(q('SELECT prefs FROM users WHERE id = ?').get(userId)?.prefs || '{}') || {}; } catch { /* default */ }
  return {
    audioLanguage: typeof p.audioLanguage === 'string' ? p.audioLanguage : '',
    subtitleLanguage: typeof p.subtitleLanguage === 'string' ? p.subtitleLanguage : '',
    // Default: subtitles when the audio isn't in your language, forced ones (signs, foreign lines) otherwise.
    subtitleMode: SUB_MODES.includes(p.subtitleMode) ? p.subtitleMode : 'auto',
    autoplayNext: p.autoplayNext !== false,
    theme: THEME_CHOICES.includes(p.theme) ? p.theme : 'auto',
    animations: p.animations !== false,
    homeLanguage: homeLanguage(),
  };
}

route('GET', '/api/me', ({ user }) => {
  const row = q('SELECT avatar, color, pin_hash FROM users WHERE id = ?').get(user.id);
  const prefs = prefsOf(user.id);
  return {
    id: user.id, username: user.username, displayName: user.displayName, isAdmin: user.isAdmin, prefs, theme: themeFor(prefs.theme),
    accountId: user.accountId, isProfile: user.isProfile, kid: user.kid, maxLevel: user.maxLevel,
    avatar: row?.avatar || null, color: row?.color || null, hasPin: !!row?.pin_hash,
    profileCount: q('SELECT COUNT(*) AS n FROM users WHERE parent_id = ?').get(user.accountId).n + 1,
  };
});

route('PUT', '/api/me/prefs', ({ user, body }) => {
  const lang = (v) => String(v || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 3);
  // Only what was sent changes: the TV apps don't know every setting.
  const now = prefsOf(user.id);
  const prefs = {
    audioLanguage: body.audioLanguage === undefined ? now.audioLanguage : lang(body.audioLanguage),
    subtitleLanguage: body.subtitleLanguage === undefined ? now.subtitleLanguage : lang(body.subtitleLanguage),
    subtitleMode: SUB_MODES.includes(body.subtitleMode) ? body.subtitleMode : now.subtitleMode,
    autoplayNext: typeof body.autoplayNext === 'boolean' ? body.autoplayNext : now.autoplayNext,
    theme: THEME_CHOICES.includes(body.theme) ? body.theme : now.theme,
    animations: typeof body.animations === 'boolean' ? body.animations : now.animations,
  };
  q('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(prefs), user.id);
  return prefsOf(user.id);
});

// --- profiles: several people sharing one account, each with their own history, favorites, playlists and prefs

const MAX_PROFILES = 8; // per account, including the main one
const COLOR_RE = /^#[0-9a-f]{6}$/i;
function profileOut(r, user) {
  return {
    id: r.id, name: r.display_name || r.username, avatar: r.avatar || null, color: r.color || null,
    kid: !!r.kid, maxLevel: r.max_level ?? null, allowUnrated: r.allow_unrated !== 0, hasPin: !!r.pin_hash,
    isAccount: !r.parent_id, current: r.id === user.id, libraryIds: r.parent_id ? parseLibIds(r.library_ids) : null,
  };
}
function accountProfiles(accountId) {
  return q('SELECT * FROM users WHERE id = ? OR parent_id = ? ORDER BY parent_id IS NOT NULL, id').all(accountId, accountId);
}
function ownProfile(id, user) {
  const r = q('SELECT * FROM users WHERE id = ? AND (id = ? OR parent_id = ?)').get(Number(id), user.accountId, user.accountId);
  if (!r) throw httpError(404, 'Profile not found');
  return r;
}
/** Only the account's own (main) profile may add, change or remove profiles. */
function requireMain(user) {
  if (user.id !== user.accountId) throw httpError(403, 'Switch to the main profile to manage profiles');
}
function profileFields(body, row, user) {
  const set = {};
  if ('name' in body) {
    const n = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!n || n.length > 30) throw httpError(400, 'Name must be 1 to 30 characters');
    set.display_name = n;
  }
  if ('avatar' in body) {
    const a = String(body.avatar || '').trim();
    if (a && ([...a].length > 8 || /[<>&"'\w]/.test(a))) throw httpError(400, 'Avatar must be an emoji');
    set.avatar = a || null;
  }
  if ('color' in body) {
    if (body.color && !COLOR_RE.test(body.color)) throw httpError(400, 'Color must look like #3366ff');
    set.color = body.color || null;
  }
  if ('pin' in body) {
    const pin = String(body.pin ?? '');
    if (pin && !/^\d{4}$/.test(pin)) throw httpError(400, 'PIN must be 4 digits');
    set.pin_hash = pin ? hashPassword(pin) : null;
  }
  const isAccount = row ? !row.parent_id : false;
  if (!isAccount) {
    if ('kid' in body) {
      set.kid = body.kid ? 1 : 0;
      if (body.kid && !('maxLevel' in body)) { set.max_level = 1; set.allow_unrated = 0; }
    }
    if ('maxLevel' in body) {
      const l = body.maxLevel === null || body.maxLevel === '' ? null : Number(body.maxLevel);
      if (l !== null && !(Number.isInteger(l) && l >= 0 && l <= 4)) throw httpError(400, 'Rating limit must be 0 to 4');
      set.max_level = l;
    }
    if ('allowUnrated' in body) set.allow_unrated = body.allowUnrated ? 1 : 0;
    if ('libraryIds' in body) {
      let ids = normLibIds(body.libraryIds);
      const acc = describeUser(q('SELECT * FROM users WHERE id = ?').get(user.accountId));
      if (ids && acc.libraries) ids = ids.filter((id) => acc.libraries.includes(id));
      set.library_ids = ids ? JSON.stringify(ids) : null;
    }
  } else if ('kid' in body || 'maxLevel' in body) {
    throw httpError(400, 'The main profile can’t be limited');
  }
  return set;
}
function applyFields(id, set) {
  const keys = Object.keys(set);
  if (!keys.length) return;
  q(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), id);
}

route('GET', '/api/profiles', ({ user }) => ({
  canManage: user.id === user.accountId,
  max: MAX_PROFILES,
  levels: LEVELS,
  profiles: accountProfiles(user.accountId).map((r) => profileOut(r, user)),
}));

route('POST', '/api/profiles', ({ body, user }) => {
  requireMain(user);
  if (accountProfiles(user.accountId).length >= MAX_PROFILES) throw httpError(400, `An account can have up to ${MAX_PROFILES} profiles`);
  if (!('name' in body)) throw httpError(400, 'Name must be 1 to 30 characters');
  const set = profileFields({ ...body, kid: !!body.kid }, null, user);
  const username = `profile:${user.accountId}:${crypto.randomBytes(6).toString('hex')}`;
  const r = q('INSERT INTO users (username, password_hash, is_admin, created_at, parent_id) VALUES (?, ?, 0, ?, ?)')
    .run(username, '', Date.now(), user.accountId);
  const id = Number(r.lastInsertRowid);
  applyFields(id, set);
  return profileOut(q('SELECT * FROM users WHERE id = ?').get(id), user);
});

route('PUT', '/api/profiles/:id', ({ params, body, user }) => {
  const row = ownProfile(params.id, user);
  // Anyone may rename or re-avatar themselves; everything else needs the main profile.
  const self = row.id === user.id;
  const limited = Object.keys(body).some((k) => !['name', 'avatar', 'color'].includes(k));
  if (!self || limited) requireMain(user);
  applyFields(row.id, profileFields(body, row, user));
  return profileOut(q('SELECT * FROM users WHERE id = ?').get(row.id), user);
});

route('DELETE', '/api/profiles/:id', ({ params, user }) => {
  requireMain(user);
  const row = ownProfile(params.id, user);
  if (!row.parent_id) throw httpError(400, 'The main profile can’t be removed');
  q('DELETE FROM users WHERE id = ?').run(row.id);
  return { ok: true };
});

/** Switch to a profile of the same account. Its PIN is asked for if it has one. */
route('POST', '/api/profiles/:id/select', async ({ params, body, user, req, res }) => {
  const row = ownProfile(params.id, user);
  if (row.pin_hash && row.id !== user.id) {
    const key = `pin:${user.accountId}:${row.id}`;
    checkLockout(key, 'PINs');
    if (!verifyPassword(String(body.pin || ''), row.pin_hash)) {
      await noteFailure(key);
      throw httpError(401, 'Wrong PIN');
    }
    loginFailures.delete(key);
  }
  const token = createProfileSession(row.id, user.accountId, user.device);
  destroySession(user.token);
  if (!user.device) res.setHeader('Set-Cookie', sessionCookie(token, req));
  return { ok: true, token, profile: profileOut(row, { id: row.id }) };
});

// --- devices: TVs sign in with a short code typed into the web app, and show up in Account > Devices

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const PAIR_TTL = 10 * 60_000;
const pairings = new Map(); // code -> { secret, device, created, token, profiles }
function prunePairings() {
  const now = Date.now();
  for (const [k, v] of pairings) if (now - v.created > PAIR_TTL) pairings.delete(k);
}

// The TV asks for a code and shows it; it then polls with the secret until someone links it.
route('POST', '/api/devices/pair', ({ body }) => {
  prunePairings();
  if (pairings.size > 500) throw httpError(429, 'Too many devices are waiting to be linked. Try again in a few minutes.');
  let code;
  do code = Array.from(crypto.randomBytes(6), (b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join('');
  while (pairings.has(code));
  const secret = crypto.randomBytes(24).toString('base64url');
  const device = String(body.device || 'TV').slice(0, 60);
  pairings.set(code, { secret, device, created: Date.now(), token: null });
  return { code, secret, expiresIn: PAIR_TTL / 1000, interval: 3 };
}, { auth: false });

route('POST', '/api/devices/pair/poll', ({ body }) => {
  prunePairings();
  const p = pairings.get(String(body.code || '').toUpperCase());
  const ok = p && Buffer.from(String(body.secret || '')).length === Buffer.from(p.secret).length
    && crypto.timingSafeEqual(Buffer.from(String(body.secret || '')), Buffer.from(p.secret));
  if (!ok) throw httpError(404, 'This code has expired. Get a new one.');
  if (!p.token) return { status: 'pending' };
  pairings.delete(String(body.code).toUpperCase());
  return { status: 'linked', token: p.token, profiles: p.profiles };
}, { auth: false });

// Someone signed in on the web types the TV's code. The TV gets a session for that same person.
route('POST', '/api/devices/link', async ({ body, user, req }) => {
  prunePairings();
  const key = `link:${clientIp(req)}`;
  checkLockout(key, 'codes');
  const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const p = pairings.get(code);
  if (!p || p.token) {
    await noteFailure(key);
    throw httpError(404, 'That code isn’t right or has expired. Check the TV and try again.');
  }
  loginFailures.delete(key);
  p.token = createProfileSession(user.id, user.accountId, p.device);
  p.profiles = q('SELECT COUNT(*) AS n FROM users WHERE parent_id = ?').get(user.accountId).n;
  return { ok: true, device: p.device };
});

route('GET', '/api/devices', ({ user }) => q(`SELECT s.rowid AS id, s.device, s.created_at, s.last_seen, s.token, u.display_name, u.username
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.device IS NOT NULL AND s.expires_at > ? AND (s.account_id = ? OR s.user_id = ?) ORDER BY s.last_seen DESC`)
  .all(Date.now(), user.accountId, user.accountId).map((r) => ({
    id: r.id, name: r.device, profile: r.display_name || r.username, signedInAt: r.created_at, lastSeen: r.last_seen, current: r.token === user.token,
  })));

route('DELETE', '/api/devices/:id', ({ params, user }) => {
  const r = q('DELETE FROM sessions WHERE rowid = ? AND device IS NOT NULL AND (account_id = ? OR user_id = ?)').run(Number(params.id), user.accountId, user.accountId);
  if (!r.changes) throw httpError(404, 'Device not found');
  return { ok: true };
});

// --- favorites

route('PUT', '/api/items/:id/favorite', ({ params, body, user }) => {
  const item = getItem(params.id, user);
  if (body.favorite === false) q('DELETE FROM favorites WHERE user_id = ? AND item_id = ?').run(user.id, item.id);
  else q('INSERT OR IGNORE INTO favorites (user_id, item_id, created_at) VALUES (?, ?, ?)').run(user.id, item.id, Date.now());
  return { favorite: body.favorite !== false };
});

route('GET', '/api/favorites', ({ user }) => {
  const rows = q(`SELECT i.* FROM favorites f JOIN items i ON i.id = f.item_id WHERE f.user_id = ?${libSql(user, 'i.library_id')}
                  ORDER BY f.created_at DESC LIMIT 500`).all(user.id);
  return { items: decorateMany(rows, user) };
});

route('PUT', '/api/me/password', ({ user, body }) => {
  if (user.isProfile) throw httpError(403, 'Profiles don’t have a password. The account owner can change it.');
  const u = q('SELECT * FROM users WHERE id = ?').get(user.id);
  if (!verifyPassword(String(body.current || ''), u.password_hash)) throw httpError(400, 'Current password is wrong');
  if (!body.password || String(body.password).length < 4) throw httpError(400, 'Password must be at least 4 characters');
  q('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(body.password)), user.id);
  q('DELETE FROM sessions WHERE (user_id = ? OR account_id = ?) AND token != ?').run(user.id, user.id, user.token); // its profiles too
  return { ok: true };
});

// --- libraries

function libOut(l) {
  const topType = { movies: 'movie', tv: 'series', music: 'artist' }[l.type];
  const counts = {};
  for (const r of q('SELECT type, COUNT(*) AS n FROM items WHERE library_id = ? AND dup_of IS NULL GROUP BY type').all(l.id)) counts[r.type] = r.n;
  return { id: l.id, name: l.name, type: l.type, paths: JSON.parse(l.paths), offline: offlineRoots.get(l.id) || [], lastScan: l.last_scan, topType, counts };
}

route('GET', '/api/libraries', ({ user }) => q('SELECT * FROM libraries ORDER BY name').all().filter((l) => canSee(user, l.id)).map((l) => {
  const o = libOut(l);
  if (!user.isAdmin) delete o.paths;
  // Admins see drives that are running out of space.
  else o.lowSpace = o.paths.map((p) => ({ path: p, ...diskSpace(p) })).filter((d) => d.total && isLow(d));
  return o;
}));

function validateLibrary(body) {
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  if (!['movies', 'tv', 'music'].includes(body.type)) throw httpError(400, 'Type must be movies, tv or music');
  const paths = (Array.isArray(body.paths) ? body.paths : [body.paths]).map((p) => String(p || '').trim()).filter(Boolean).map((p) => path.resolve(p));
  if (!paths.length) throw httpError(400, 'Add at least one folder');
  for (const p of paths) {
    let st;
    try { st = fs.statSync(p); } catch { throw httpError(400, `Folder not found: ${p}`); }
    if (!st.isDirectory()) throw httpError(400, `Not a folder: ${p}`);
  }
  return { name, type: body.type, paths };
}

route('POST', '/api/libraries', ({ body }) => {
  const l = validateLibrary(body);
  const r = q('INSERT INTO libraries (name, type, paths, created_at) VALUES (?, ?, ?, ?)').run(l.name, l.type, JSON.stringify(l.paths), Date.now());
  const id = Number(r.lastInsertRowid);
  queueScan([id]);
  refreshWatchers();
  return libOut(q('SELECT * FROM libraries WHERE id = ?').get(id));
}, { admin: true });

route('PUT', '/api/libraries/:id', ({ params, body }) => {
  const existing = q('SELECT * FROM libraries WHERE id = ?').get(Number(params.id));
  if (!existing) throw httpError(404, 'Library not found');
  const l = validateLibrary({ ...body, type: existing.type });
  q('UPDATE libraries SET name = ?, paths = ? WHERE id = ?').run(l.name, JSON.stringify(l.paths), existing.id);
  queueScan([existing.id]);
  refreshWatchers();
  return libOut(q('SELECT * FROM libraries WHERE id = ?').get(existing.id));
}, { admin: true });

route('DELETE', '/api/libraries/:id', ({ params }) => {
  tx(() => {
    // Delete leaves first so the self-referencing cascade stays shallow.
    q("DELETE FROM items WHERE library_id = ? AND type IN ('movie','episode','track')").run(Number(params.id));
    q("DELETE FROM items WHERE library_id = ? AND type IN ('season','album')").run(Number(params.id));
    q('DELETE FROM items WHERE library_id = ?').run(Number(params.id));
    q('DELETE FROM libraries WHERE id = ?').run(Number(params.id));
  });
  refreshWatchers();
  return { ok: true };
}, { admin: true });

// YouTube channels: new uploads are downloaded into a TV library (see youtube.js).
route('GET', '/api/youtube', () => ({
  channels: channelsOut(),
  recent: recentDownloads(12),
  disks: youtubeDisks(),
  state: { running: youtubeState.running, channelId: youtubeState.channelId, channel: youtubeState.channel, video: youtubeState.video, progress: youtubeState.progress, queued: youtubeState.queue.length, paused: youtubePaused() },
  folder: youtubeDir,
}), { admin: true });
// For the Add dialog: words → matching channels; any YouTube link → that channel with its newest videos.
route('GET', '/api/youtube/lookup', async ({ url }) => {
  try { return await lookup(url.searchParams.get('q')); } catch (e) { throw httpError(400, e.message); }
}, { admin: true });
const channelOptions = (b) => ({ keep: b.keep, maxHeight: b.maxHeight, streams: b.streams, sponsors: b.sponsors, small: b.small, watchedDays: b.watchedDays, unwatchedDays: b.unwatchedDays, minMinutes: b.minMinutes, onlyWords: b.onlyWords, skipWords: b.skipWords });
route('POST', '/api/youtube', async ({ body }) => {
  try {
    const ch = await addChannel({ url: body.url, known: body.known, libraryId: body.libraryId || null, ...channelOptions(body) });
    refreshWatchers();
    return { ok: true, id: ch.id, name: ch.name, libraryId: ch.library_id };
  } catch (e) {
    throw httpError(400, e.message);
  }
}, { admin: true });
route('PUT', '/api/youtube/:id', ({ params, body }) => {
  if (!updateChannel(Number(params.id), channelOptions(body))) throw httpError(404, 'Channel not found');
  return { ok: true };
}, { admin: true });
route('GET', '/api/youtube/:id/image', ({ params, req, res }) => {
  const ch = q('SELECT folder FROM youtube_channels WHERE id = ?').get(Number(params.id));
  if (!ch) throw httpError(404, 'Channel not found');
  sendFile(req, res, path.join(ch.folder, 'poster.jpg'), { cache: 'private, max-age=86400' });
}, { admin: true });
route('GET', '/api/youtube/:id/videos', async ({ params, url }) => {
  let r;
  try { r = await channelVideos(Number(params.id), Number(url.searchParams.get('older')) || 0); } catch (e) { throw httpError(400, e.message); }
  if (!r) throw httpError(404, 'Channel not found');
  return r;
}, { admin: true });
route('POST', '/api/youtube/:id/videos/:video', ({ params, body }) => {
  if (!videoAction(Number(params.id), params.video, body.action)) throw httpError(404, 'Video not found');
  return { ok: true };
}, { admin: true });
route('POST', '/api/youtube/check', () => { queueYouTube(q('SELECT id FROM youtube_channels').all().map((r) => r.id)); return { ok: true }; }, { admin: true });
route('POST', '/api/youtube/:id/check', ({ params }) => { queueYouTube([Number(params.id)]); return { ok: true }; }, { admin: true });
route('DELETE', '/api/youtube/:id', ({ params, url }) => {
  if (!removeChannel(Number(params.id), url.searchParams.get('files') === '1')) throw httpError(404, 'Channel not found');
  return { ok: true };
}, { admin: true });

route('POST', '/api/libraries/:id/scan', ({ params }) => { queueScan([Number(params.id)]); return { ok: true }; }, { admin: true });
route('POST', '/api/scan', () => { queueScan(q('SELECT id FROM libraries').all().map((r) => r.id)); return { ok: true }; }, { admin: true });
route('POST', '/api/items/:id/tidy', ({ user, params, body }) => {
  if (!decide(getItem(params.id, user), String(body.action))) throw httpError(400, 'Nothing to change');
  queueLookup([getItem(params.id, user).library_id]); // details for an episode that moved
  return { ok: true };
}, { admin: true });
/** Things an admin may want to fix: files the last scans couldn't read, and titles that exist more than once. */
route('GET', '/api/health', () => {
  const libs = new Map(q('SELECT id, name FROM libraries').all().map((l) => [l.id, l.name]));
  const problems = [...scanProblems].filter(([id]) => libs.has(id)).flatMap(([id, list]) => list.map((p) => ({ library: libs.get(id), ...p })));
  const copies = duplicateReport();
  // No poster of their own, not even from a season: these show a frame of the video.
  const noArt = q(`SELECT id, title, year, type FROM items i WHERE type IN ('movie','series') AND dup_of IS NULL AND poster IS NULL AND COALESCE(genres, '') != 'YouTube'
                   AND NOT EXISTS (SELECT 1 FROM items s WHERE s.parent_id = i.id AND s.type = 'season' AND s.poster IS NOT NULL) ORDER BY sort_title LIMIT 500`).all().map((r) => ({ ...r }));
  const { running, library, done, total, found, lastError, paused, pausedUntil } = lookupState;
  return { noArt, lookup: { running, library, done, total, found, lastError, paused: pausedUntil > Date.now() ? paused : null, ready: !!(sourcesFor('movie').length || sourcesFor('series').length) }, problems, duplicates: copies.shown, hidden: copies.hidden, order: orderReport(), auto: { duplicates: autoDuplicates(), order: autoOrder() } };
}, { admin: true });
route('GET', '/api/scan/status', () => ({ ...scanState, queue: [...scanState.queue] }), { admin: true });

const SORTS = {
  title: 'sort_title COLLATE NOCASE ASC',
  added: 'added_at DESC, id DESC',
  year: 'year DESC, sort_title',
  oldest: 'year ASC NULLS LAST, sort_title',
  rating: 'rating DESC NULLS LAST, sort_title',
  random: 'RANDOM()',
};

/** % and _ are literal characters in what people type, not wildcards. */
const likeText = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);

route('GET', '/api/libraries/:id/items', ({ params, url, user }) => {
  const lib = q('SELECT * FROM libraries WHERE id = ?').get(Number(params.id));
  if (!lib || !canSee(user, lib.id)) throw httpError(404, 'Library not found');
  const defType = { movies: 'movie', tv: 'series', music: 'artist' }[lib.type];
  const allowed = { movies: ['movie'], tv: ['series', 'episode'], music: ['artist', 'album', 'track'] }[lib.type];
  const type = allowed.includes(url.searchParams.get('type')) ? url.searchParams.get('type') : defType;
  const sort = SORTS[url.searchParams.get('sort')] || SORTS.title;
  const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 200), 1000);
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const filter = url.searchParams.get('q');
  const genre = url.searchParams.get('genre');
  const where = ['library_id = ?', 'type = ?'];
  const args = [lib.id, type];
  if (filter) { where.push("title LIKE ? ESCAPE '\\'"); args.push(`%${likeText(filter)}%`); }
  // Whole genres only: "Drama" shouldn't list "Melodrama".
  if (genre) { where.push(`(',' || REPLACE(REPLACE(REPLACE(genres, ';', ','), '/', ','), ', ', ',') || ',') LIKE ? ESCAPE '\\'`); args.push(`%,${likeText(genre)},%`); }
  const collection = url.searchParams.get('collection');
  if (collection) { where.push('collection = ?'); args.push(collection); }
  if (url.searchParams.get('favorites')) { where.push('EXISTS (SELECT 1 FROM favorites f WHERE f.item_id = items.id AND f.user_id = ?)'); args.push(user.id); }
  const watched = url.searchParams.get('watched');
  if (watched === 'unwatched' || watched === 'watched') {
    const playedLeaf = type === 'series'
      ? `NOT EXISTS (SELECT 1 FROM items se JOIN items e ON e.parent_id = se.id LEFT JOIN progress p ON p.item_id = e.id AND p.user_id = ?
           WHERE se.parent_id = items.id AND e.dup_of IS NULL AND COALESCE(p.played, 0) = 0)`
      : type === 'artist' || type === 'album' ? null
        : 'EXISTS (SELECT 1 FROM progress p WHERE p.item_id = items.id AND p.user_id = ? AND p.played = 1)';
    if (playedLeaf) { where.push(watched === 'watched' ? playedLeaf : `NOT ${playedLeaf}`); args.push(user.id); }
  }
  const rs = ratingSql(user);
  if (rs) where.push(rs.slice(5));
  const total = q(`SELECT COUNT(*) AS n FROM items WHERE ${where.join(' AND ')}`).get(...args).n;
  const rows = q(`SELECT * FROM items WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return { total, items: serializeMany(rows, user) };
});

route('GET', '/api/libraries/:id/genres', ({ params, user }) => {
  if (!canSee(user, params.id)) throw httpError(404, 'Library not found');
  const counts = new Map();
  for (const r of q(`SELECT genres FROM items WHERE library_id = ? AND genres IS NOT NULL AND type IN ('movie','series','album')${ratingSql(user)}`).all(Number(params.id))) {
    for (const g of r.genres.split(/[,;/]\s*/)) {
      const t = g.trim();
      if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, count]) => ({ name, count }));
});

route('GET', '/api/libraries/:id/collections', ({ params, user }) => {
  if (!canSee(user, params.id)) throw httpError(404, 'Library not found');
  return q(`SELECT collection AS name, COUNT(*) AS count, MIN(year) AS yearFrom, MAX(year) AS yearTo,
              (SELECT i2.id FROM items i2 WHERE i2.library_id = items.library_id AND i2.collection = items.collection${ratingSql(user, 'i2.')} ORDER BY i2.year, i2.sort_title LIMIT 1) AS coverId
            FROM items WHERE library_id = ? AND type = 'movie' AND collection IS NOT NULL${ratingSql(user)}
            GROUP BY collection HAVING COUNT(*) > 1 ORDER BY collection COLLATE NOCASE`).all(Number(params.id)).map((r) => ({ ...r }));
});

// --- items

route('GET', '/api/items/:id', ({ params, user }) => {
  const item = getItem(params.id, user);
  const out = serialize(item, user, { detail: true });
  out.ancestors = ancestors(item).map((a) => ({ id: a.id, type: a.type, title: a.title }));
  out.library = (() => { const l = q('SELECT id, name, type FROM libraries WHERE id = ?').get(item.library_id); return l && { ...l }; })();
  if (!PLAYABLE.has(item.type)) {
    const rows = q(`SELECT * FROM items WHERE parent_id = ?${ratingSql(user)} ORDER BY ${childOrder(item.type)}`).all(item.id);
    // YouTube channels read like a feed: newest first.
    if (item.type === 'series' || item.type === 'season') {
      const show = item.type === 'series' ? item : q('SELECT genres FROM items WHERE id = ?').get(item.parent_id);
      if (show?.genres === 'YouTube') rows.reverse();
    }
    out.children = serializeMany(rows, user);
    // Episode lists on TVs show each plot.
    if (item.type === 'season') rows.forEach((r, i) => { out.children[i].overview = r.overview || null; });
  }
  if (item.type === 'episode') {
    const n = nextEpisode(item, user);
    out.next = n ? serialize(n, user) : null;
    const series = ancestors(item)[0];
    out.seriesTitle = series?.title;
  }
  if (item.type === 'series') {
    // Resume point: first unplayed episode.
    const up = leaves(item).find((e) => !progressFor(user.id, e.id)?.played);
    out.nextUp = up ? serialize(up, user) : null;
  }
  return out;
});

// More like this: titles sharing genres (rare ones count more), cast or a collection. Unwatched ones first among equals.
const words = (s) => String(s || '').split(/[,;/]\s*/).map((w) => w.trim().toLowerCase()).filter(Boolean);
route('GET', '/api/items/:id/similar', ({ params, url, user }) => {
  const item = getItem(params.id, user);
  if (item.type !== 'movie' && item.type !== 'series') return { items: [] };
  const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 16), 40);
  const { rows, uses } = tastes(item.type);
  const played = new Set(q('SELECT item_id FROM progress WHERE user_id = ? AND played = 1').all(user.id).map((r) => r.item_id));
  const genres = new Set(words(item.genres));
  const cast = new Set(words(item.people));
  const scored = [];
  for (const r of rows) {
    if (r.id === item.id) continue;
    let score = 0;
    for (const g of genres) if (r.g.has(g)) score += 1 + Math.log(rows.length / uses.get(g));
    if (cast.size) for (const p of r.p) if (cast.has(p)) score += 1.5;
    if (item.collection && r.collection === item.collection) score += 6;
    if (!score) continue;
    if (item.year && r.year) score += Math.max(0, 1 - Math.abs(item.year - r.year) / 20);
    score += (r.rating || 0) / 20 - (played.has(r.id) ? 0.75 : 0);
    scored.push([score, r.id]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  // The list above knows every title; what this person may see is checked here, best first.
  const out = [];
  for (let i = 0; i < scored.length && out.length < limit; i += 100) {
    const part = scored.slice(i, i + 100).map((s) => s[1]);
    const ok = new Map(q(`SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))${libSql(user)}`).all(JSON.stringify(part)).map((r) => [r.id, r]));
    for (const id of part) if (ok.has(id) && out.length < limit) out.push(ok.get(id));
  }
  return { items: serializeMany(out, user) };
});

/** Genres and cast of every movie or show, split into words once and kept for a few minutes ("More like this" compares with all). */
const tasteCache = new Map();
function tastes(type) {
  const hit = tasteCache.get(type);
  if (hit && Date.now() - hit.at < 300_000) return hit;
  const rows = q('SELECT id, genres, people, year, rating, collection FROM items WHERE type = ? AND dup_of IS NULL').all(type)
    .map((r) => ({ id: r.id, year: r.year, rating: r.rating, collection: r.collection, g: new Set(words(r.genres)), p: words(r.people) }));
  const uses = new Map();
  for (const r of rows) for (const g of r.g) uses.set(g, (uses.get(g) || 0) + 1);
  const made = { at: Date.now(), rows, uses };
  tasteCache.set(type, made);
  return made;
}

/** Album id -> title for a list of songs. */
const albumsOf = (rows) => new Map(q('SELECT id, title FROM items WHERE id IN (SELECT value FROM json_each(?))')
  .all(JSON.stringify([...new Set(rows.filter((r) => r.type === 'track').map((r) => r.parent_id))])).map((r) => [r.id, r.title]));
route('GET', '/api/items/:id/tracks', ({ params, user }) => {
  const item = getItem(params.id, user);
  const tracks = leaves(item).filter((l) => l.type === 'track');
  const ctx = prefetch(tracks, user);
  const albums = albumsOf(tracks);
  return tracks.map((t) => ({ ...serialize(t, user, { detail: true, ctx }), album: albums.get(t.parent_id), albumId: t.parent_id }));
});

route('POST', '/api/items/:id/progress', ({ params, body, user, req }) => {
  const item = getItem(params.id, user);
  if (!PLAYABLE.has(item.type)) throw httpError(400, 'Not playable');
  const pos = Math.max(0, Number(body.position) || 0);
  // Mark watched when past 90% (or within 2 minutes of the end for long video).
  let played = body.played === undefined ? null : body.played ? 1 : 0;
  if (played === null && item.duration) {
    if (pos >= item.duration * 0.9 || (item.type !== 'track' && item.duration - pos < 120 && item.duration > 600)) played = 1;
  }
  if (body.state) noteActivity(user, item, pos, body, req);
  const prev = progressFor(user.id, item.id);
  const finalPlayed = played ?? prev?.played ?? 0;
  const finalPos = finalPlayed && played ? 0 : pos;
  q(`INSERT INTO progress (user_id, item_id, position, played, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, item_id) DO UPDATE SET position = excluded.position, played = excluded.played, updated_at = excluded.updated_at`)
    .run(user.id, item.id, finalPos, finalPlayed, Date.now());
  return { ok: true, played: !!finalPlayed, position: finalPos };
});

// ---------- now playing ----------
const activity = new Map(); // `${userId}:${client}` -> entry
function clientName(ua = '') {
  if (/roku/i.test(ua)) return 'Roku';
  const os = /iphone|ipad/i.test(ua) ? 'iOS' : /android/i.test(ua) ? 'Android' : /mac os/i.test(ua) ? 'macOS' : /windows/i.test(ua) ? 'Windows' : /linux|cros/i.test(ua) ? 'Linux' : '';
  const br = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  return os ? `${br} on ${os}` : br;
}
function noteActivity(user, item, pos, body, req) {
  const client = user.device || clientName(req.headers['user-agent']);
  const key = `${user.id}:${String(body.client || client)}`;
  if (body.state === 'stopped') { activity.delete(key); return; }
  activity.set(key, {
    user: user.username, itemId: item.id, title: item.title, type: item.type, position: pos, duration: item.duration,
    state: body.state === 'paused' ? 'paused' : 'playing', method: String(body.method || ''), quality: body.quality ? String(body.quality) : null,
    client, at: Date.now(),
    series: item.type === 'episode' ? ancestors(item)[0]?.title : null, artist: item.type === 'track' ? item.artist : null,
    episode: item.type === 'episode' ? `S${item.parent_index}E${item.index_number}` : null,
  });
}

route('GET', '/api/activity', () => {
  const cutoff = Date.now() - 45_000;
  for (const [k, v] of activity) if (v.at < cutoff) activity.delete(k);
  return { sessions: [...activity.values()].sort((a, b) => b.at - a.at), transcodes: transcodeStats(), hls: hlsStats() };
}, { admin: true });

// Take something off Continue watching without marking it watched.
route('DELETE', '/api/items/:id/progress', ({ params, user }) => {
  const item = getItem(params.id, user);
  q('UPDATE progress SET position = 0 WHERE user_id = ? AND item_id = ?').run(user.id, item.id);
  return { ok: true };
});

route('GET', '/api/history', ({ url, user }) => {
  const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 60), 200);
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const rows = q(`SELECT i.*, p.updated_at AS watched_at FROM progress p JOIN items i ON i.id = p.item_id
                  WHERE p.user_id = ? AND (p.played = 1 OR p.position > 0) AND i.type IN ('movie','episode')${libSql(user, 'i.library_id')}
                  ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`).all(user.id, limit + 1, offset);
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const out = decorateMany(page, user);
  page.forEach((r, i) => { out[i].watchedAt = r.watched_at; });
  return { items: out, more };
});

route('POST', '/api/items/:id/played', ({ params, body, user }) => {
  const item = getItem(params.id, user);
  const played = body.played === false ? 0 : 1;
  tx(() => {
    for (const leaf of leaves(item)) {
      q(`INSERT INTO progress (user_id, item_id, position, played, updated_at) VALUES (?, ?, 0, ?, ?)
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = 0, played = excluded.played, updated_at = excluded.updated_at`)
        .run(user.id, leaf.id, played, Date.now());
    }
  });
  return { ok: true };
});

route('POST', '/api/items/:id/refresh', async ({ user, params }) => {
  const item = getItem(params.id, user);
  if (!sourcesFor(item.type).length) throw httpError(400, 'Online lookup is off. Turn it on in Dashboard › Settings.');
  try { return { ok: true, found: await refreshItem(item) }; } catch (e) { throw httpError(502, e.message); }
}, { admin: true });

// Choosing artwork, and correcting which movie or show a title is.
const lookupable = (item, types) => {
  if (!types.includes(item.type)) throw httpError(400, 'Only movies and shows can be looked up');
  if (!sourcesFor(item.type === 'season' ? 'series' : item.type).length) throw httpError(400, 'Online lookup is off. Turn it on in Dashboard › Settings.');
  return item;
};
route('GET', '/api/items/:id/artwork/options', async ({ user, params }) => {
  const item = lookupable(getItem(params.id, user), ['movie', 'series', 'season']);
  try { return await artworkOptions(item); } catch (e) { throw httpError(502, e.message); }
}, { admin: true });
route('GET', '/api/items/:id/matches', async ({ user, params, url }) => {
  const item = lookupable(getItem(params.id, user), ['movie', 'series']);
  const title = String(url.searchParams.get('q') || item.title).trim().slice(0, 200);
  try { return { matches: await searchMatches(item, title, Number(url.searchParams.get('year')) || null) }; } catch (e) { throw httpError(502, e.message); }
}, { admin: true });
route('POST', '/api/items/:id/match', async ({ user, params, body }) => {
  const item = lookupable(getItem(params.id, user), ['movie', 'series']);
  let d;
  try { d = await chooseMatch(item, String(body.source), String(body.id)); } catch (e) { throw httpError(502, e.message); }
  // The file's name led to the wrong entry, so its title is probably off too. Kept as an edit, so rescans don't undo it.
  if (d.title && fold(d.title) !== fold(item.title)) {
    const o = parseOverrides(item);
    o.title = d.title;
    o.sort_title = sortTitle(d.title);
    saveOverrides(item.id, o);
  }
  return { ok: true };
}, { admin: true });
route('POST', '/api/lookup', () => {
  if (!sourcesFor('movie').length && !sourcesFor('series').length) throw httpError(400, 'Online lookup is off. Turn it on in Dashboard › Settings.');
  queueLookup(q("SELECT id FROM libraries WHERE type != 'music'").all().map((l) => l.id), true);
  return { ok: true };
}, { admin: true });

route('GET', '/api/items/:id/image', async ({ user, params, url, req, res }) => {
  const item = getItem(params.id, user);
  const file = await imageFor(item, url.searchParams.get('type') === 'backdrop' ? 'backdrop' : 'poster', url.searchParams.get('w'));
  if (!file) { res.writeHead(404, { 'Cache-Control': 'private, max-age=600' }); res.end(); return; }
  // Shown at once from the browser's own copy, and refreshed behind the scenes once that is a day old.
  sendFile(req, res, file, { cache: 'private, max-age=86400, stale-while-revalidate=2592000' });
});

route('GET', '/api/items/:id/preview', async ({ user, params, url, req, res }) => {
  const item = getItem(params.id, user);
  const file = await previewFrame(item, url.searchParams.get('t'));
  if (!file) { res.writeHead(404); res.end(); return; }
  sendFile(req, res, file, { cache: 'private, max-age=604800' });
});

// --- hand-edited metadata (admins). Edits are stored as overrides that survive rescans and online lookups.

function parseOverrides(item) {
  try { return JSON.parse(item.overrides || '{}') || {}; } catch { return {}; }
}
function saveOverrides(id, o) {
  const keys = Object.keys(o).filter((k) => OVERRIDABLE.includes(k));
  const clean = Object.fromEntries(keys.map((k) => [k, o[k]]));
  q('UPDATE items SET overrides = ? WHERE id = ?').run(keys.length ? JSON.stringify(clean) : null, id);
}

route('PUT', '/api/items/:id/metadata', ({ params, body, user }) => {
  const item = getItem(params.id, user);
  const o = parseOverrides(item);
  const str = (v, max) => { const t = String(v ?? '').trim().slice(0, max); return t || null; };
  if ('title' in body) {
    const t = str(body.title, 300);
    if (!t) throw httpError(400, 'Title can’t be empty');
    o.title = t;
    o.sort_title = item.type === 'episode' ? item.sort_title : sortTitle(t);
  }
  if ('sortTitle' in body && item.type !== 'episode') o.sort_title = str(body.sortTitle, 300) || sortTitle(o.title || item.title);
  if ('year' in body) {
    const y = body.year === '' || body.year === null ? null : Number(body.year);
    if (y !== null && !(Number.isInteger(y) && y >= 1870 && y <= 2100)) throw httpError(400, 'Year looks wrong');
    o.year = y;
  }
  if ('overview' in body) o.overview = str(body.overview, 5000);
  if ('genres' in body) o.genres = (Array.isArray(body.genres) ? body.genres : String(body.genres || '').split(',')).map((g) => String(g).trim()).filter(Boolean).slice(0, 12).join(', ') || null;
  if ('rating' in body) {
    const r = body.rating === '' || body.rating === null ? null : Number(body.rating);
    if (r !== null && !(r >= 0 && r <= 10)) throw httpError(400, 'Rating is 0 to 10');
    o.rating = r;
  }
  if ('collection' in body && item.type === 'movie') o.collection = str(body.collection, 200);
  const rated = item.type === 'movie' || item.type === 'series';
  if ('contentRating' in body && rated) o.content_rating = cleanRating(str(body.contentRating, 20));
  saveOverrides(item.id, o);
  if ('contentRating' in body && rated) {
    tx(() => {
      const cr = q('SELECT content_rating FROM items WHERE id = ?').get(item.id).content_rating;
      const lvl = ratingLevel(cr);
      q('UPDATE items SET rating_level = ? WHERE id = ?').run(lvl, item.id);
      if (item.type === 'series') {
        q("UPDATE items SET content_rating = ?, rating_level = ? WHERE parent_id = ? AND type = 'season'").run(cr, lvl, item.id);
        q(`UPDATE items SET content_rating = ?, rating_level = ? WHERE type = 'episode'
           AND parent_id IN (SELECT id FROM items WHERE parent_id = ? AND type = 'season')`).run(cr, lvl, item.id);
      }
    });
  }
  return serialize(q('SELECT * FROM items WHERE id = ?').get(item.id), user, { detail: true });
}, { admin: true });

/** Forget hand edits: the next scan (started now) restores what the files and NFOs say. */
route('DELETE', '/api/items/:id/metadata', ({ params, user }) => {
  const item = getItem(params.id, user);
  const o = parseOverrides(item);
  for (const k of ['poster', 'backdrop']) if (o[k]?.startsWith(artworkDir())) fs.rm(o[k], { force: true }, () => {});
  // Texts that were edited are emptied: they come from the .nfo or the online entry again (lookup_at: asked now, not in two weeks).
  const texts = ['overview', 'genres', 'rating', 'collection'].filter((k) => k in o).map((k) => `, ${k} = NULL`).join('');
  q(`UPDATE items SET overrides = NULL, poster = NULL, backdrop = NULL, lookup_at = NULL${texts} WHERE id = ?`).run(item.id);
  // The next scan reads this file again. A show, season, artist or album is described while reading one of its files.
  const file = leaves(item)[0];
  if (file) q('UPDATE items SET mtime = NULL WHERE id = ?').run(file.id);
  queueScan([item.library_id]);
  return { ok: true };
}, { admin: true });

const artworkDir = () => { const d = path.join(config.dataDir, 'artwork'); fs.mkdirSync(d, { recursive: true }); return d; };
function imageKind(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

// Upload a poster or backdrop (base64 in JSON), or give an image URL for the server to fetch.
route('POST', '/api/items/:id/artwork', async ({ params, body, user }) => {
  const item = getItem(params.id, user);
  const type = body.type === 'backdrop' ? 'backdrop' : 'poster';
  let buf;
  if (body.url) {
    let u;
    try { u = new URL(String(body.url)); } catch { throw httpError(400, 'That link isn’t a web address'); }
    if (!/^https?:$/.test(u.protocol)) throw httpError(400, 'Use an http or https link');
    const res = await fetch(u, { signal: AbortSignal.timeout(15_000), redirect: 'follow' }).catch(() => null);
    if (!res?.ok) throw httpError(400, 'Couldn’t download that image');
    if (Number(res.headers.get('content-length')) > 15e6) throw httpError(400, 'Image is too large (15 MB max)');
    buf = Buffer.from(await res.arrayBuffer());
  } else {
    buf = Buffer.from(String(body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  }
  if (buf.length > 15e6) throw httpError(400, 'Image is too large (15 MB max)');
  const ext = imageKind(buf);
  if (!ext) throw httpError(400, 'Use a JPEG, PNG or WebP image');
  const o = parseOverrides(item);
  if (o[type]?.startsWith(artworkDir())) fs.rmSync(o[type], { force: true });
  const file = path.join(artworkDir(), `${item.id}-${type}-${Date.now().toString(36)}.${ext}`);
  fs.writeFileSync(file, buf);
  o[type] = file;
  saveOverrides(item.id, o);
  return { ok: true };
}, { admin: true, bodyLimit: 22 * 1024 * 1024 });

route('GET', '/api/items/:id/chapters', async ({ params, user }) => {
  const item = getItem(params.id, user);
  return { chapters: await chaptersFor(item) };
});

route('GET', '/api/items/:id/lyrics', async ({ params, user }) => {
  const item = getItem(params.id, user);
  if (item.type !== 'track') throw httpError(400, 'Only songs have lyrics');
  return (await lyricsFor(item)) || { synced: false, lines: [] };
});

route('GET', '/api/items/:id/stream', ({ user, params, url, req, res }) => {
  const item = getItem(params.id, user);
  if (!PLAYABLE.has(item.type)) throw httpError(400, 'Not playable');
  if (url.searchParams.get('download')) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(item.path))}`);
  sendFile(req, res, item.path, { cache: 'private, no-transform' });
}, { signable: true });

route('GET', '/api/items/:id/transcode', async ({ user, params, url, req, res }) => {
  const item = await ensureColor(getItem(params.id, user));
  if (item.type === 'track') return transcodeAudio(req, res, item, { start: url.searchParams.get('start'), bitrate: url.searchParams.get('bitrate') });
  if (!PLAYABLE.has(item.type)) throw httpError(400, 'Not playable');
  transcodeVideo(req, res, item, {
    start: url.searchParams.get('start'),
    audio: url.searchParams.get('audio'),
    maxHeight: url.searchParams.get('maxHeight'),
    mode: url.searchParams.get('mode'),
    burn: url.searchParams.get('burn'),
  });
}, { signable: true });

// --- adaptive streaming (HLS)

function hlsQuery(url) {
  const qs = new URLSearchParams();
  for (const k of ['s', 'audio', 'burn', 'u', 'exp', 'sig']) if (url.searchParams.get(k)) qs.set(k, url.searchParams.get(k));
  return qs.toString();
}
const M3U8 = { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' };

route('GET', '/api/items/:id/hls/master.m3u8', ({ user, params, url, res }) => {
  const item = getItem(params.id, user);
  if (!item.video_codec) throw httpError(400, 'Not a video');
  res.writeHead(200, M3U8);
  res.end(masterPlaylist(item, hlsQuery(url)));
}, { signable: true });

route('GET', '/api/items/:id/hls/:height/index.m3u8', ({ user, params, url, res }) => {
  const item = getItem(params.id, user);
  res.writeHead(200, M3U8);
  res.end(mediaPlaylist(item, hlsQuery(url)));
}, { signable: true });

route('GET', '/api/items/:id/hls/:height/:seg', async ({ user, params, url, req, res }) => {
  const item = await ensureColor(getItem(params.id, user));
  const m = params.seg.match(/^(\d+)\.ts$/);
  if (!m) throw httpError(404, 'Not found');
  const session = `${user.id}:${String(url.searchParams.get('s') || 'default').slice(0, 64)}`;
  const audio = Math.max(0, Number(url.searchParams.get('audio')) || 0);
  const file = await getSegment(session, item, Number(params.height), audio, burnIndex(item, url.searchParams.get('burn')), Number(m[1]), config.maxTranscodes);
  sendFile(req, res, file, { type: 'video/mp2t', cache: 'no-store' });
}, { signable: true });

route('POST', '/api/hls/stop', ({ user, body }) => {
  stopSession(`${user.id}:${String(body.s || 'default').slice(0, 64)}`);
  return { ok: true };
});

const list = (v) => String(v || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
/** Short container name of a file: mkv, mp4, webm, avi, mp3, flac ... */
function containerOf(item) {
  const fmt = String(item.container || '');
  if (/matroska/.test(fmt)) return /webm/.test(fmt) && path.extname(item.path).toLowerCase() === '.webm' ? 'webm' : 'mkv';
  if (/mov|mp4/.test(fmt)) return 'mp4';
  return path.extname(item.path || '').slice(1).toLowerCase() || fmt.split(',')[0];
}
/** Whether a device that decodes the listed containers and codecs can play the file as it is. */
function deviceCanPlay(item, sp, audioIndex = 0) {
  const s = streamsOf(item);
  if (!list(sp.get('containers')).includes(containerOf(item))) return false;
  if (item.type === 'track') return list(sp.get('audioCodecs')).includes(String(item.audio_codec || '').toLowerCase());
  if (!list(sp.get('video')).includes(String(item.video_codec || '').toLowerCase())) return false;
  const tenBit = s.video?.pixFmt && /10|12/.test(s.video.pixFmt);
  if (tenBit && !list(sp.get('video')).includes(`${item.video_codec}-10bit`)) return false;
  if (item.height && Number(sp.get('maxHeight')) && item.height > Number(sp.get('maxHeight')) * 1.05) return false;
  const a = (s.audio || [])[audioIndex];
  return !a || list(sp.get('audioCodecs')).includes(String(a.codec || '').toLowerCase());
}

// Tells the player which URL to load for a given start time and how far into the file it begins.
route('GET', '/api/items/:id/playback', async ({ user, params, url }) => {
  const item = getItem(params.id, user);
  if (!PLAYABLE.has(item.type)) throw httpError(400, 'Not playable');
  const start = Math.max(0, Number(url.searchParams.get('start')) || 0);
  const mode = url.searchParams.get('mode') || 'auto';
  const info = playbackInfo(item);
  const base = `/api/items/${item.id}`;
  const sig = signParams(user.id, item.id);
  // A link anyone holding it can open for the next 12 hours (VLC, cast devices).
  const shareUrl = `${base}/stream?${sig}`;
  // TV apps show seek thumbnails; start making them so they're ready (they usually are within a minute).
  if (url.searchParams.has('containers') && item.video_codec && item.duration > 900) trickplayFor(item);
  const burn = burnIndex(item, url.searchParams.get('burn'));
  // Device apps say what they can decode (?containers=mkv,mp4&video=h264,hevc&audioCodecs=aac,ac3), which is often more than a browser.
  const deviceDirect = url.searchParams.has('containers') && deviceCanPlay(item, url.searchParams, Number(url.searchParams.get('audio')) || 0);
  if (burn === null && (mode === 'direct' || (mode === 'auto' && (url.searchParams.has('containers') ? deviceDirect : info.mode === 'direct')))) {
    return { method: 'direct', url: `${base}/stream?${sig}`, offset: 0, seekable: true, mime: info.mime, container: containerOf(item), shareUrl, sig };
  }
  // Device apps get adaptive streaming whenever the file can't be played as it is.
  if ((mode === 'hls' || (mode === 'auto' && url.searchParams.has('containers'))) && item.video_codec) {
    const qs = new URLSearchParams({ s: String(url.searchParams.get('s') || 'default') });
    for (const k of ['audio', 'burn']) if (url.searchParams.get(k)) qs.set(k, url.searchParams.get(k));
    return { method: 'hls', url: `${base}/hls/master.m3u8?${qs}&${sig}`, offset: 0, seekable: true, mime: 'application/vnd.apple.mpegurl', shareUrl, sig };
  }
  if (item.type === 'track') {
    return { method: 'transcode', url: `${base}/transcode?start=${start}&${sig}`, offset: start, seekable: false, mime: 'audio/mpeg', shareUrl };
  }
  const opts = { maxHeight: url.searchParams.get('maxHeight'), mode: mode === 'transcode' ? 'transcode' : undefined, burn };
  const copy = canCopy(item, opts);
  const offset = copy ? await keyframeBefore(item, start) : start;
  const qs = new URLSearchParams({ start: String(offset) });
  for (const k of ['maxHeight', 'audio']) if (url.searchParams.get(k)) qs.set(k, url.searchParams.get(k));
  if (burn !== null) qs.set('burn', String(burn));
  if (opts.mode) qs.set('mode', opts.mode);
  return { method: copy ? 'remux' : 'transcode', url: `${base}/transcode?${qs}&${sig}`, offset, seekable: false, mime: 'video/mp4', shareUrl };
});

// Seek-bar thumbnails for TVs (Roku BIF). The first request makes them; players fetch this when playback starts.
route('GET', '/api/items/:id/trickplay.bif', async ({ user, params, req, res }) => {
  const item = getItem(params.id, user);
  if (!item.video_codec) throw httpError(400, 'Not a video');
  const file = await trickplayFor(item);
  if (!file) throw httpError(404, 'No thumbnails for this video');
  sendFile(req, res, file, { type: 'application/octet-stream', cache: 'private, max-age=86400' });
}, { signable: true });

/** Moves every cue by `by` seconds (for players that can't shift subtitles themselves). Cues pushed before 0:00 are dropped. */
export function shiftVtt(text, by) {
  const sec = (t) => t.split(':').reduce((a, x) => a * 60 + Number(x), 0);
  const fmt = (s) => {
    const ms = Math.round(Math.max(0, s) * 1000);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return `${pad(Math.floor(ms / 3600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
  };
  const cue = /^((?:\d+:)?\d+:\d+\.\d+)[ \t]+-->[ \t]+((?:\d+:)?\d+:\d+\.\d+)/m;
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/).flatMap((block) => {
    const m = block.match(cue);
    if (!m) return [block];
    const end = sec(m[2]) + by;
    return end <= 0 ? [] : [block.replace(cue, `${fmt(sec(m[1]) + by)} --> ${fmt(end)}`)];
  }).join('\n\n');
}

route('GET', '/api/items/:id/subtitles/:kind/:index', async ({ user, params, url, req, res }) => {
  const item = getItem(params.id, user);
  const file = await subtitleFile(item, params.kind === 'external' ? 'external' : 'embedded', parseInt(params.index, 10));
  if (!file) throw httpError(404, 'Subtitle not found');
  const by = Number(url.searchParams.get('shift')) || 0;
  if (by) {
    res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(shiftVtt(fs.readFileSync(file, 'utf8'), Math.max(-600, Math.min(600, by))));
    return undefined;
  }
  sendFile(req, res, file, { type: 'text/vtt; charset=utf-8' });
}, { signable: true });

// --- home + search

function decorateMany(rows, user) {
  const out = serializeMany(rows, user);
  // Series titles for every episode in one query (season id -> show title), not one query per episode.
  const seasons = [...new Set(rows.filter((r) => r.type === 'episode' && r.parent_id).map((r) => r.parent_id))];
  if (seasons.length) {
    const titles = new Map(q(`SELECT se.id AS sid, s.title FROM items se JOIN items s ON s.id = se.parent_id
                              WHERE se.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(seasons)).map((r) => [r.sid, r.title]));
    rows.forEach((r, i) => { if (r.type === 'episode') out[i].seriesTitle = titles.get(r.parent_id); });
  }
  return out;
}

/** Shows with the newest episodes first. Walks recent episodes by index instead of grouping the whole library. */
function latestShows(libraryId) {
  const seen = new Set();
  const out = [];
  for (let offset = 0; out.length < 20; offset += 400) {
    const batch = q(`SELECT se.parent_id AS sid FROM items e JOIN items se ON se.id = e.parent_id
                     WHERE e.library_id = ? AND e.type = 'episode' AND e.dup_of IS NULL ORDER BY e.added_at DESC LIMIT 400 OFFSET ?`).all(libraryId, offset);
    for (const r of batch) if (!seen.has(r.sid)) { seen.add(r.sid); out.push(r.sid); if (out.length === 20) break; }
    if (batch.length < 400) break;
  }
  const byId = new Map(q('SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(out)).map((r) => [r.id, r]));
  return out.map((id) => byId.get(id)).filter(Boolean);
}

route('GET', '/api/home', ({ user }) => {
  const resume = q(`SELECT i.* FROM progress p JOIN items i ON i.id = p.item_id
                    WHERE p.user_id = ? AND p.played = 0 AND p.position > 30 AND i.type IN ('movie','episode')${libSql(user, 'i.library_id')}
                    ORDER BY p.updated_at DESC LIMIT 20`).all(user.id);
  // Next up: for series watched recently, the episode after the last one finished.
  const recentSeries = q(`SELECT s.parent_id AS series_id, MAX(p.updated_at) AS t, MAX(e.sort_title) AS last
                          FROM progress p JOIN items e ON e.id = p.item_id JOIN items s ON s.id = e.parent_id
                          WHERE p.user_id = ? AND p.played = 1 AND e.type = 'episode'${libSql(user, 'e.library_id')}
                          GROUP BY s.parent_id ORDER BY t DESC LIMIT 20`).all(user.id);
  const resumeIds = new Set(resume.map((r) => r.id));
  const nextUp = [];
  for (const r of recentSeries) {
    const n = q(`SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id LEFT JOIN progress p ON p.item_id = e.id AND p.user_id = ?
                 WHERE s.parent_id = ? AND e.dup_of IS NULL AND e.sort_title > ? AND COALESCE(p.played, 0) = 0 ORDER BY e.sort_title LIMIT 1`).get(user.id, r.series_id, r.last);
    if (n && !resumeIds.has(n.id) && ratingOk(user, n)) nextUp.push(n);
  }
  const libs = q('SELECT * FROM libraries ORDER BY name').all().filter((l) => canSee(user, l.id)).map((l) => {
    const type = { movies: 'movie', tv: 'episode', music: 'album' }[l.type];
    const rows = l.type === 'tv'
      // One entry per series, newest episode first.
      ? latestShows(l.id).filter((r) => ratingOk(user, r))
      : q(`SELECT * FROM items WHERE library_id = ? AND type = ?${ratingSql(user)} ORDER BY added_at DESC, id DESC LIMIT 20`).all(l.id, type);
    return { id: l.id, name: l.name, type: l.type, items: serializeMany(rows, user) };
  });
  const favorites = q(`SELECT i.* FROM favorites f JOIN items i ON i.id = f.item_id WHERE f.user_id = ?${libSql(user, 'i.library_id')}
                       ORDER BY f.created_at DESC LIMIT 20`).all(user.id);
  // Spotlight: a few recent movies and shows with artwork and a plot, for the banner at the top of Home.
  const spot = q(`SELECT * FROM items WHERE type IN ('movie','series') AND overview IS NOT NULL AND overview != ''${libSql(user)}
                  ORDER BY (backdrop IS NOT NULL) DESC, added_at DESC LIMIT 30`).all();
  // Titles with a backdrop make a better banner: use only those when there are a few.
  const withArt = spot.filter((r) => r.backdrop);
  const pool = withArt.length >= 3 ? withArt : spot;
  const picks = pool.map((r) => [Math.random(), r]).sort((a, b) => a[0] - b[0]).slice(0, 6).map((x) => x[1]);
  const spotlight = serializeMany(picks, user).map((o, i) => ({ ...o, overview: picks[i].overview }));
  return { spotlight, resume: decorateMany(resume, user), nextUp: decorateMany(nextUp, user), favorites: decorateMany(favorites, user), latest: libs };
});

route('GET', '/api/search', ({ url, user }) => {
  const term = String(url.searchParams.get('q') || '').trim();
  if (term.length < 1) return { results: [] };
  const lit = likeText(term);
  const like = `%${lit}%`;
  const L = (col) => `${col} LIKE ? ESCAPE '\\'`;
  // Titles are compared without accents and punctuation, and every word has to appear, in any order:
  // "amelie" finds Amélie, "lord rings" The Lord of the Rings, "beatles yesterday" the song.
  const plain = likeText(fold(term) || term.toLowerCase());
  const terms = plain.split(' ').filter(Boolean).slice(0, 8);
  const inTitle = terms.map(() => L('names')).join(' AND ');
  const wordArgs = terms.map((w) => `%${w}%`);
  // Then movies and shows by cast, genre or description (2+ letters), and albums by genre.
  const deep = term.length >= 2;
  const inCast = L("fold(COALESCE(people, ''))");
  // Only ids and what they are ranked by are sorted; the full rows are fetched for the ones that are shown. `names` starts
  // with the title, so it also tells which titles begin with the words.
  const shown = libSql(user);
  const ranked = q(`WITH hit AS (SELECT id, 0 AS m, names, type FROM items WHERE type IN ('movie','series','episode','artist','album','track')${shown} AND ${inTitle}
                      ${deep ? `UNION ALL SELECT id, CASE WHEN ${inCast} THEN 1 WHEN ${L('genres')} THEN 2 ELSE 3 END, names, type FROM items
                        WHERE type IN ('movie','series')${shown} AND NOT (${inTitle}) AND (${inCast} OR ${L('genres')} OR ${L('overview')})
                      UNION ALL SELECT id, 2, names, type FROM items WHERE type = 'album'${shown} AND ${L('genres')} AND NOT (${inTitle})` : ''}),
                    best AS (SELECT id, m, CASE WHEN ${L('names')} THEN 0 WHEN ${L('names')} THEN 1 ELSE 2 END AS s,
                      CASE type WHEN 'movie' THEN 0 WHEN 'series' THEN 0 WHEN 'artist' THEN 1 WHEN 'album' THEN 2 ELSE 3 END AS k, names FROM hit)
                    SELECT id, m FROM best ORDER BY m, s, k, names LIMIT 120`)
    .all(...wordArgs, ...(deep ? [`%${plain}%`, like, ...wordArgs, `%${plain}%`, like, like, like, ...wordArgs] : []), `${plain}%`, `%${plain}%`);
  const full = new Map(q('SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ranked.map((r) => r.id))).map((r) => [r.id, r]));
  const rows = ranked.map((r) => ({ ...full.get(r.id), matched: ['title', 'cast', 'genre', 'plot'][r.m] }));
  const out = decorateMany(rows, user);
  rows.forEach((r, i) => { out[i].matched = r.matched; });
  return { results: out };
});

// --- playlists (each user's own)

function ownPlaylist(id, user) {
  const pl = q('SELECT * FROM playlists WHERE id = ? AND user_id = ?').get(Number(id), user.id);
  if (!pl) throw httpError(404, 'Playlist not found');
  return pl;
}

function playlistOut(pl, user, withItems = false) {
  // The list of playlists only needs totals, not everything about every song.
  const rows = q(`SELECT ${withItems ? 'pi.id AS entry_id, i.*' : 'i.id, i.type, i.duration'} FROM playlist_items pi JOIN items i ON i.id = pi.item_id
                  WHERE pi.playlist_id = ?${libSql(user, 'i.library_id')} ORDER BY pi.position, pi.id`).all(pl.id);
  const out = {
    id: pl.id, name: pl.name, updatedAt: pl.updated_at, count: rows.length,
    duration: rows.reduce((a, r) => a + (r.duration || 0), 0),
    coverId: rows[0]?.id || null,
    kind: rows.length && rows.every((r) => r.type === 'track') ? 'music' : rows.some((r) => r.type === 'track') ? 'mixed' : rows.length ? 'video' : 'empty',
  };
  if (withItems) {
    const ser = decorateMany(rows, user);
    const albums = albumsOf(rows);
    out.items = rows.map((r, i) => {
      const o = ser[i];
      o.entryId = r.entry_id;
      if (r.type === 'track') { o.album = albums.get(r.parent_id); o.albumId = r.parent_id; }
      return o;
    });
  }
  return out;
}

function addToPlaylist(pl, user, itemIds) {
  let pos = q('SELECT COALESCE(MAX(position), 0) AS p FROM playlist_items WHERE playlist_id = ?').get(pl.id).p;
  let added = 0;
  tx(() => {
    for (const id of itemIds || []) {
      const item = getItem(id, user);
      for (const leaf of leaves(item)) {
        q('INSERT INTO playlist_items (playlist_id, item_id, position) VALUES (?, ?, ?)').run(pl.id, leaf.id, ++pos);
        added++;
      }
    }
    q('UPDATE playlists SET updated_at = ? WHERE id = ?').run(Date.now(), pl.id);
  });
  return added;
}

route('GET', '/api/playlists', ({ user }) => q('SELECT * FROM playlists WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(user.id).map((p) => playlistOut(p, user)));

route('POST', '/api/playlists', ({ body, user }) => {
  const name = String(body.name || '').trim().slice(0, 120);
  if (!name) throw httpError(400, 'Give the playlist a name');
  const now = Date.now();
  const id = Number(q('INSERT INTO playlists (user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(user.id, name, now, now).lastInsertRowid);
  const pl = ownPlaylist(id, user);
  const added = addToPlaylist(pl, user, body.itemIds);
  return { ...playlistOut(pl, user), added };
});

route('GET', '/api/playlists/:id', ({ params, user }) => playlistOut(ownPlaylist(params.id, user), user, true));

route('PUT', '/api/playlists/:id', ({ params, body, user }) => {
  const pl = ownPlaylist(params.id, user);
  const name = String(body.name || '').trim().slice(0, 120);
  if (name) q('UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?').run(name, Date.now(), pl.id);
  if (Array.isArray(body.order)) {
    tx(() => body.order.forEach((entryId, i) => q('UPDATE playlist_items SET position = ? WHERE id = ? AND playlist_id = ?').run(i + 1, Number(entryId), pl.id)));
  }
  return { ok: true };
});

route('DELETE', '/api/playlists/:id', ({ params, user }) => {
  q('DELETE FROM playlists WHERE id = ?').run(ownPlaylist(params.id, user).id);
  return { ok: true };
});

route('POST', '/api/playlists/:id/items', ({ params, body, user }) => {
  const pl = ownPlaylist(params.id, user);
  return { ok: true, added: addToPlaylist(pl, user, (body.itemIds || []).map(Number)) };
});

route('DELETE', '/api/playlists/:id/items/:entry', ({ params, user }) => {
  const pl = ownPlaylist(params.id, user);
  q('DELETE FROM playlist_items WHERE id = ? AND playlist_id = ?').run(Number(params.entry), pl.id);
  return { ok: true };
});

// --- users (admin)

const parseLibIds = (v) => { try { return v ? JSON.parse(v) : null; } catch { return []; } };
function normLibIds(v) {
  if (v === null || v === undefined || v === 'all') return null;
  if (!Array.isArray(v)) throw httpError(400, 'libraryIds must be a list or null');
  return v.map(Number).filter(Number.isInteger);
}

route('GET', '/api/users', () => q(`SELECT id, username, is_admin, created_at, library_ids,
    (SELECT COUNT(*) FROM users p WHERE p.parent_id = users.id) AS profiles,
    (SELECT MAX(s.last_seen) FROM sessions s WHERE s.user_id = users.id OR s.account_id = users.id) AS last_seen FROM users WHERE parent_id IS NULL ORDER BY username`).all()
  .map((u) => ({ id: u.id, username: u.username, isAdmin: !!u.is_admin, createdAt: u.created_at, libraryIds: parseLibIds(u.library_ids), profiles: u.profiles, lastSeen: u.last_seen })), { admin: true });

route('POST', '/api/users', ({ body }) => ({ id: createUser(body.username, body.password, !!body.isAdmin, normLibIds(body.libraryIds)) }), { admin: true });

route('PUT', '/api/users/:id', ({ params, body, user }) => {
  const id = Number(params.id);
  const target = q('SELECT * FROM users WHERE id = ? AND parent_id IS NULL').get(id);
  if (!target) throw httpError(404, 'User not found');
  if (body.password) {
    if (String(body.password).length < 4) throw httpError(400, 'Password must be at least 4 characters');
    q('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(body.password)), id);
    // Signs the account out everywhere, including devices using one of its profiles.
    if (id !== user.id) q('DELETE FROM sessions WHERE user_id = ? OR account_id = ?').run(id, id);
  }
  if (body.libraryIds !== undefined) {
    const ids = normLibIds(body.libraryIds);
    q('UPDATE users SET library_ids = ? WHERE id = ?').run(ids ? JSON.stringify(ids) : null, id);
  }
  if (body.isAdmin !== undefined) {
    if (id === user.id && !body.isAdmin) throw httpError(400, "You can't remove your own admin rights");
    q('UPDATE users SET is_admin = ? WHERE id = ?').run(body.isAdmin ? 1 : 0, id);
  }
  return { ok: true };
}, { admin: true });

route('DELETE', '/api/users/:id', ({ params, user }) => {
  if (Number(params.id) === user.accountId) throw httpError(400, "You can't delete yourself");
  q('DELETE FROM users WHERE id = ? AND parent_id IS NULL').run(Number(params.id)); // its profiles go with it
  return { ok: true };
}, { admin: true });

// --- settings + system (admin)

route('GET', '/api/settings', () => ({
  tmdbKeySet: !!tmdbKey(),
  freeSources: freeSources(),
  tmdbFromEnv: !!config.tmdbKey && !getSetting('tmdb_key'),
  scanIntervalMinutes: config.scanIntervalMinutes,
  watch: { enabled: watchState.enabled, watching: watchState.watching, errors: watchState.errors.map((e) => ({ root: e.root, error: e.error })) },
  videoEncoder: config.videoEncoder,
  maxTranscodes: config.maxTranscodes,
  dataDir: config.dataDir,
  mediaRoot: config.mediaRoot,
  language: homeLanguage(),
  theme: themeSettings(),
}), { admin: true });

route('PUT', '/api/settings', async ({ body }) => {
  if (body.tmdbKey !== undefined) {
    const key = String(body.tmdbKey).trim();
    // Ask TMDB right away whether it works, instead of failing quietly later. Unreachable isn't wrong: keep it.
    if (key) await tmdb('/configuration', {}, key).catch((e) => { if (e.status === 401 || e.status === 403 || e.status === 404) throw httpError(400, 'TMDB doesn’t accept that key. Copy it again from themoviedb.org › Settings › API.'); });
    setSetting('tmdb_key', key);
    if (key) relookup();
  }
  for (const [k, setting] of [['autoDuplicates', 'auto_duplicates'], ['autoOrder', 'auto_order']]) {
    if (body[k] === undefined) continue;
    setSetting(setting, body[k] ? '1' : '0');
    for (const lib of q('SELECT * FROM libraries').all()) await tidyLibrary(lib);
  }
  if (body.themeSouth !== undefined) setSetting('theme_south', body.themeSouth ? '1' : '0');
  if (body.themeHolidays !== undefined) setSetting('theme_holidays', body.themeHolidays ? '1' : '0');
  if (body.freeSources !== undefined) {
    setSetting('free_sources', body.freeSources ? '1' : '0');
    if (body.freeSources) queueLookup(q("SELECT id FROM libraries WHERE type != 'music'").all().map((l) => l.id), true);
  }
  if (body.language !== undefined) {
    const l = String(body.language).toLowerCase();
    if (!/^[a-z]{2,3}$/.test(l)) throw httpError(400, 'Pick a language');
    setSetting('language', l);
  }
  return { ok: true };
}, { admin: true });

// Updates: see updater.js.
route('GET', '/api/update', () => updateStatus(), { admin: true });
route('POST', '/api/update/check', async () => { await checkForUpdate(); return updateStatus(); }, { admin: true });
route('POST', '/api/update/install', () => {
  try { return startInstall(); } catch (e) { throw httpError(409, e.message); }
}, { admin: true });

route('GET', '/api/system', () => ({
  transcodes: transcodeStats(),
  users: userCount(),
  items: Object.fromEntries(q('SELECT type, COUNT(*) AS n FROM items GROUP BY type').all().map((r) => [r.type, r.n])),
  scan: { running: scanState.running, library: scanState.libraryName, done: scanState.done, total: scanState.total },
}), { admin: true });

route('GET', '/api/cache', () => cacheStats(), { admin: true });
route('DELETE', '/api/cache/:kind', ({ params }) => {
  if (!CACHE_KINDS[params.kind]) throw httpError(404, 'Unknown cache');
  return { removed: clearCache(params.kind) };
}, { admin: true });

// Consistent copy of the database (users, libraries, watch history, playlists) while Silo keeps running.
route('GET', '/api/backup', ({ req, res }) => {
  const dir = path.join(config.dataDir, 'cache');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = path.join(dir, `silo-backup-${stamp}.db`);
  fs.rmSync(file, { force: true });
  writeCopy(file);
  res.setHeader('Content-Disposition', `attachment; filename="silo-backup-${stamp}.db"`);
  res.on('close', () => fs.rm(file, { force: true }, () => {}));
  sendFile(req, res, file, { type: 'application/x-sqlite3', cache: 'no-store' });
}, { admin: true });

// Backups kept on the server: daily, before updates, and on demand. See backup.js.
const backupsOut = () => ({ enabled: backupsEnabled(), keep: backupKeep(), error: backupState.error, backups: listBackups() });
route('GET', '/api/backups', backupsOut, { admin: true });
route('POST', '/api/backups', () => {
  try { makeBackup('manual'); } catch (e) { throw httpError(507, e.message); }
  return backupsOut();
}, { admin: true });
route('GET', '/api/backups/:name', ({ params, req, res }) => {
  const file = backupFile(params.name);
  if (!file) throw httpError(404, 'Backup not found');
  res.setHeader('Content-Disposition', `attachment; filename="${params.name}"`);
  sendFile(req, res, file, { type: 'application/x-sqlite3', cache: 'no-store' });
}, { admin: true });
route('DELETE', '/api/backups/:name', ({ params }) => {
  const file = backupFile(params.name);
  if (!file) throw httpError(404, 'Backup not found');
  fs.rmSync(file, { force: true });
  return backupsOut();
}, { admin: true });

// Likely places for media drives: the configured media root and common mount points.
route('GET', '/api/fs/roots', () => {
  const seen = new Set();
  const out = [];
  const add = (p, label) => {
    try { if (!seen.has(p) && fs.statSync(p).isDirectory()) { seen.add(p); out.push({ path: p, label }); } } catch { /* missing */ }
  };
  const children = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isSymbolicLink())).map((e) => path.join(dir, e.name)); } catch { return []; } };
  add(config.mediaRoot, path.basename(config.mediaRoot) || config.mediaRoot);
  for (const base of [config.mediaRoot, '/media', '/mnt', '/Volumes', '/srv', '/data']) {
    for (const c of children(base)) add(c, path.basename(c));
  }
  // Linux desktop automounts: /run/media/<user>/<drive> and /media/<user>/<drive>
  for (const u of children('/run/media')) for (const c of children(u)) add(c, path.basename(c));
  return out.slice(0, 40);
}, { admin: true });

route('GET', '/api/fs', ({ url }) => {
  const p = path.resolve(url.searchParams.get('path') || '/');
  let entries;
  try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { throw httpError(400, `Cannot open ${p}: ${e.code || e.message}`); }
  const dirs = entries.filter((e) => {
    if (e.name.startsWith('.')) return false;
    if (e.isDirectory()) return true;
    if (e.isSymbolicLink()) { try { return fs.statSync(path.join(p, e.name)).isDirectory(); } catch { return false; } }
    return false;
  }).map((e) => e.name).sort((a, b) => a.localeCompare(b));
  return { path: p, parent: path.dirname(p) !== p ? path.dirname(p) : null, dirs };
}, { admin: true });
