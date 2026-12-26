import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { fold } from './fold.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS libraries (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('movies','tv','music')),
  paths TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  last_scan INTEGER
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  type TEXT NOT NULL,           -- movie | series | season | episode | artist | album | track
  parent_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  key TEXT NOT NULL,            -- stable identity within a library (file path or grouping key)
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  year INTEGER,
  overview TEXT,
  genres TEXT,
  index_number INTEGER,         -- episode number / track number / season number
  parent_index INTEGER,         -- season number for episodes, disc number for tracks
  artist TEXT,                  -- track artist (display)
  path TEXT,                    -- media file (playable items) or folder (containers)
  size INTEGER,
  mtime INTEGER,
  duration REAL,
  container TEXT,
  video_codec TEXT,
  audio_codec TEXT,
  width INTEGER,
  height INTEGER,
  bitrate INTEGER,
  streams TEXT,                 -- JSON: audio + subtitle tracks
  poster TEXT,                  -- local file path, 'embedded', or cached image path
  backdrop TEXT,
  tmdb_id INTEGER,
  rating REAL,
  added_at INTEGER NOT NULL,
  UNIQUE (library_id, key)
);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent_id);
CREATE INDEX IF NOT EXISTS items_lib_type ON items(library_id, type);
CREATE INDEX IF NOT EXISTS items_added ON items(added_at);
CREATE INDEX IF NOT EXISTS items_lib_type_title ON items(library_id, type, sort_title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS items_lib_type_year ON items(library_id, type, year);
CREATE INDEX IF NOT EXISTS items_lib_type_added ON items(library_id, type, added_at);
CREATE TABLE IF NOT EXISTS progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position REAL NOT NULL DEFAULT 0,
  played INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS progress_recent ON progress(user_id, updated_at);
CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS playlist_items (
  id INTEGER PRIMARY KEY,
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS playlist_items_pl ON playlist_items(playlist_id, position);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'images'), { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'silo.db'));
db.function('fold', { deterministic: true }, fold);
// synchronous NORMAL is safe with WAL (a power cut can't damage the file) and saves a disk flush on every write. The
// bigger cache and memory-mapped reads keep big libraries from being read from disk again and again.
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -32768; PRAGMA mmap_size = 268435456; PRAGMA temp_store = MEMORY;');
db.exec(SCHEMA);

// Migrations for databases created by older versions.
const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
const itemCols = db.prepare('PRAGMA table_info(items)').all().map((c) => c.name);
if (!itemCols.includes('collection')) db.exec('ALTER TABLE items ADD COLUMN collection TEXT'); // movie set, e.g. "The Matrix Collection"
if (!itemCols.includes('overrides')) db.exec('ALTER TABLE items ADD COLUMN overrides TEXT'); // JSON: fields an admin edited by hand
if (!itemCols.includes('content_rating')) db.exec('ALTER TABLE items ADD COLUMN content_rating TEXT'); // "PG-13", "TV-MA", "FSK 12"
if (!itemCols.includes('rating_level')) db.exec('ALTER TABLE items ADD COLUMN rating_level INTEGER'); // 0-4, see ratings.js
if (!itemCols.includes('side_mtime')) db.exec('ALTER TABLE items ADD COLUMN side_mtime INTEGER'); // newest .nfo/artwork/subtitle next to the file
if (!itemCols.includes('match')) db.exec('ALTER TABLE items ADD COLUMN match TEXT'); // online entry: "tmdb:603", "tvmaze:82", "wikipedia:12345"
if (!itemCols.includes('lookup_at')) db.exec('ALTER TABLE items ADD COLUMN lookup_at INTEGER'); // when it was last looked up online
// See organize.js: the better copy this file is hidden behind; someone's choices about copies; the place of a misnumbered episode.
for (const [col, def] of [['dup_of', 'INTEGER'], ['dup_keep', 'INTEGER NOT NULL DEFAULT 0'], ['dup_prefer', 'INTEGER NOT NULL DEFAULT 0'], ['renumber', 'TEXT'], ['file_title', 'TEXT']]) {
  if (!itemCols.includes(col)) db.exec(`ALTER TABLE items ADD COLUMN ${col} ${def}`);
}
db.exec(`CREATE INDEX IF NOT EXISTS items_dup ON items(dup_of) WHERE dup_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS items_shown ON items(library_id, type) WHERE dup_of IS NULL;
CREATE INDEX IF NOT EXISTS items_renumber ON items(parent_id) WHERE renumber IS NOT NULL;`);
db.exec('CREATE TABLE IF NOT EXISTS online_episodes (match TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL)');
if (!itemCols.includes('people')) db.exec('ALTER TABLE items ADD COLUMN people TEXT'); // cast, "Name, Name, …" (top billed first)
// Profiles are users that belong to an account (parent_id). They have no password of their own.
for (const [col, def] of [['parent_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE'], ['display_name', 'TEXT'], ['avatar', 'TEXT'], ['color', 'TEXT'],
  ['pin_hash', 'TEXT'], ['kid', 'INTEGER NOT NULL DEFAULT 0'], ['max_level', 'INTEGER'], ['allow_unrated', 'INTEGER NOT NULL DEFAULT 1']]) {
  if (!userCols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
}
const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
if (!sessionCols.includes('account_id')) db.exec('ALTER TABLE sessions ADD COLUMN account_id INTEGER'); // account a profile session was opened from
if (!sessionCols.includes('device')) db.exec('ALTER TABLE sessions ADD COLUMN device TEXT'); // TV / app name; NULL = browser
if (!sessionCols.includes('last_seen')) db.exec('ALTER TABLE sessions ADD COLUMN last_seen INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS users_parent ON users(parent_id)');
db.exec('CREATE INDEX IF NOT EXISTS items_rating ON items(library_id, type, rating_level)');
if (!userCols.includes('prefs')) db.exec('ALTER TABLE users ADD COLUMN prefs TEXT'); // JSON: playback language preferences
if (!userCols.includes('library_ids')) db.exec('ALTER TABLE users ADD COLUMN library_ids TEXT'); // JSON array, NULL = all libraries

// Hand-edited metadata wins over scans and online lookups: after any update, re-apply the item's overrides.
// (SQLite doesn't re-fire a trigger from its own UPDATE, so this can't loop.)
export const OVERRIDABLE = ['title', 'sort_title', 'year', 'overview', 'genres', 'rating', 'collection', 'poster', 'backdrop', 'content_rating'];
db.exec('DROP TRIGGER IF EXISTS items_overrides');
db.exec(`CREATE TRIGGER items_overrides AFTER UPDATE ON items WHEN NEW.overrides IS NOT NULL BEGIN
  UPDATE items SET ${OVERRIDABLE.map((c) => `${c} = CASE WHEN json_type(NEW.overrides, '$.${c}') IS NULL THEN ${c} ELSE json_extract(NEW.overrides, '$.${c}') END`).join(', ')}
  WHERE id = NEW.id;
END`);

// Search key: title and artist as fold() leaves them. Kept up to date by triggers, with an index small enough to read
// from start to end on every keystroke, so searching 100,000 songs takes milliseconds.
if (!itemCols.includes('names')) db.exec('ALTER TABLE items ADD COLUMN names TEXT');
db.exec(`DROP TRIGGER IF EXISTS items_names_insert; DROP TRIGGER IF EXISTS items_names_update;
CREATE TRIGGER items_names_insert AFTER INSERT ON items BEGIN UPDATE items SET names = fold(title || ' ' || COALESCE(artist, '')) WHERE id = NEW.id; END;
CREATE TRIGGER items_names_update AFTER UPDATE OF title, artist ON items BEGIN UPDATE items SET names = fold(title || ' ' || COALESCE(artist, '')) WHERE id = NEW.id; END;
CREATE INDEX IF NOT EXISTS items_names ON items(type, library_id, names);`);
db.exec("UPDATE items SET names = fold(title || ' ' || COALESCE(artist, '')) WHERE names IS NULL");

// Refresh the query planner's statistics when they're stale: after the migrations, because a new index without statistics
// can make it choose a plan that takes seconds in a big library.
if (!itemCols.includes('names') || !itemCols.includes('dup_of')) db.exec('ANALYZE items');
db.exec('PRAGMA optimize=0x10002;');

const stmtCache = new Map();
/** Cached prepared statement. */
export function q(sql) {
  let s = stmtCache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    stmtCache.set(sql, s);
  }
  return s;
}

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getSetting(key, fallback = null) {
  const row = q('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  if (value === null || value === undefined || value === '') {
    q('DELETE FROM settings WHERE key = ?').run(key);
  } else {
    q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  }
}
