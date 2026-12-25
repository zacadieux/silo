import crypto from 'node:crypto';
import { q, getSetting, setSetting } from './db.js';
import { config } from './config.js';

const COOKIE = 'silo_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

export function userCount() {
  return q('SELECT COUNT(*) AS n FROM users WHERE parent_id IS NULL').get().n;
}

export function createUser(username, password, isAdmin = false, libraryIds = null) {
  username = String(username || '').trim();
  if (!/^[\w.@-]{1,64}$/.test(username)) throw httpError(400, 'Username may contain letters, numbers and . _ @ - (max 64)');
  if (!password || String(password).length < 4) throw httpError(400, 'Password must be at least 4 characters');
  if (q('SELECT 1 FROM users WHERE username = ?').get(username)) throw httpError(409, 'That username is taken');
  const r = q('INSERT INTO users (username, password_hash, is_admin, created_at, library_ids) VALUES (?, ?, ?, ?, ?)')
    .run(username, hashPassword(String(password)), isAdmin ? 1 : 0, Date.now(), Array.isArray(libraryIds) ? JSON.stringify(libraryIds.map(Number)) : null);
  return Number(r.lastInsertRowid);
}

/**
 * Open a session. `device` names a TV or other app (e.g. "Roku Ultra"): device sessions last
 * SILO_DEVICE_DAYS (default a year) and slide forward while in use, so a TV never asks to sign in again.
 */
export function createSession(userId, device = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const name = device ? String(device).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || 'Device' : null;
  q('INSERT INTO sessions (token, user_id, created_at, expires_at, device, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
    .run(token, userId, now, now + (name ? config.deviceDays : config.sessionDays) * 86400_000, name, now);
  q('DELETE FROM sessions WHERE expires_at < ?').run(now);
  return token;
}

export function destroySession(token) {
  q('DELETE FROM sessions WHERE token = ?').run(token);
}

export function sessionCookie(token, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
  const maxAge = token ? config.sessionDays * 86400 : 0;
  return `${COOKIE}=${token || ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    // Other apps on the same address share their cookies with us; one that isn't URL-encoded must not break sign-in.
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* not ours */ } }
  }
  return out;
}

export function tokenFromRequest(req, url) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7);
  const c = parseCookies(req.headers.cookie)[COOKIE];
  if (c) return c;
  // Allows external players (VLC, etc.) to open stream URLs: ?api_key=<token>
  return url.searchParams.get('api_key') || null;
}

/**
 * The person behind a request. With profiles, a session belongs to a profile (a user row with parent_id)
 * and remembers the account it was opened from, so the profile picker can switch without a password.
 */
export function userFromRequest(req, url) {
  const token = tokenFromRequest(req, url);
  if (!token) return null;
  const now = Date.now();
  const row = q(`SELECT u.*, s.token, s.account_id, s.device, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token = ? AND s.expires_at > ?`).get(token, now);
  if (!row) return null;
  // Note use at most every 10 minutes; device sessions also push their expiry forward.
  if (!row.last_seen || now - row.last_seen > 600_000) {
    if (row.device) q('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token = ?').run(now, now + config.deviceDays * 86400_000, token);
    else q('UPDATE sessions SET last_seen = ? WHERE token = ?').run(now, token);
  }
  const out = describeUser(row, row.token, row.account_id);
  out.device = row.device || null;
  return out;
}

function libsOf(row) {
  if (row.is_admin || !row.library_ids) return null;
  try { return JSON.parse(row.library_ids).map(Number); } catch { return []; }
}

/** Effective permissions: a profile gets its account's library access (narrowed further if set) and never admin. */
export function describeUser(row, token = null, accountId = null) {
  let libraries = libsOf(row);
  let isAdmin = !!row.is_admin;
  let account = row;
  if (row.parent_id) {
    account = q('SELECT * FROM users WHERE id = ?').get(row.parent_id) || row;
    isAdmin = false;
    const own = row.library_ids ? (() => { try { return JSON.parse(row.library_ids).map(Number); } catch { return []; } })() : null;
    const parentLibs = libsOf(account);
    libraries = own && parentLibs ? own.filter((id) => parentLibs.includes(id)) : own || parentLibs;
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    isAdmin,
    libraries, // null = every library; otherwise the ids this person may browse and play
    maxLevel: row.max_level ?? null, // age-rating cap (ratings.js), null = no limit
    allowUnrated: row.allow_unrated !== 0,
    kid: !!row.kid,
    accountId: accountId || row.parent_id || row.id,
    isProfile: !!row.parent_id,
    token,
  };
}

/** Open a session for `userId` (an account or one of its profiles). */
export function createProfileSession(userId, accountId, device = null) {
  const token = createSession(userId, device);
  q('UPDATE sessions SET account_id = ? WHERE token = ?').run(accountId, token);
  return token;
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------- signed stream links ----------
// Cast devices (Chromecast, AirPlay) and external players fetch media themselves without the
// browser's sign-in cookie. /playback hands out URLs signed for one user, one item and a time limit.

function secret() {
  let s = getSetting('url_secret');
  if (!s) { s = crypto.randomBytes(32).toString('base64url'); setSetting('url_secret', s); }
  return s;
}

function signature(userId, itemId, exp) {
  return crypto.createHmac('sha256', secret()).update(`${userId}.${itemId}.${exp}`).digest('base64url').slice(0, 32);
}

/** Query string that lets `itemId` be streamed as `userId` until `hours` from now. */
export function signParams(userId, itemId, hours = 12) {
  const exp = Math.floor(Date.now() / 1000) + Math.round(hours * 3600);
  return `u=${userId}&exp=${exp}&sig=${signature(userId, itemId, exp)}`;
}

/** The user a signed URL was issued to, or null if it's missing, forged or expired. */
export function userFromSignature(url, itemId) {
  const u = Number(url.searchParams.get('u'));
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') || '';
  if (!u || !exp || exp < Date.now() / 1000) return null;
  const want = Buffer.from(signature(u, Number(itemId), exp));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const row = q('SELECT * FROM users WHERE id = ?').get(u);
  if (!row) return null;
  return { ...describeUser(row), isAdmin: false, signed: true };
}
