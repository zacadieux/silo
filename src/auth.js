import crypto from 'node:crypto';
import { q } from './db.js';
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
  return q('SELECT COUNT(*) AS n FROM users').get().n;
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

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, userId, now, now + config.sessionDays * 86400_000);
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
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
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

export function userFromRequest(req, url) {
  const token = tokenFromRequest(req, url);
  if (!token) return null;
  const row = q(`SELECT u.id, u.username, u.is_admin, u.library_ids, s.token FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
  if (!row) return null;
  let libraries = null;
  if (!row.is_admin && row.library_ids) { try { libraries = JSON.parse(row.library_ids).map(Number); } catch { libraries = []; } }
  // libraries: null = can see every library; otherwise the ids this user may browse and play.
  return { id: row.id, username: row.username, isAdmin: !!row.is_admin, libraries, token: row.token };
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
