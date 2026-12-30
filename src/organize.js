// Tidies libraries without touching any file:
//  - Duplicates: when a movie or episode exists as several files, the best one is shown and the others are hidden.
//  - Episode order: a file whose own title, date or running number says it is another episode than its number does is
//    listed where it belongs. Unclear cases are only suggested.
// Both are worked out again after every scan and lookup, can be undone per title, and can be turned off.
import path from 'node:path';
import { q, tx, getSetting, setSetting } from './db.js';
import { fold } from './fold.js';
import { parseEpisode, seasonOfPath, cleanTitle } from './parse.js';
import { alike } from './alike.js';

export const autoDuplicates = () => getSetting('auto_duplicates', '1') !== '0';
export const autoOrder = () => getSetting('auto_order', '1') !== '0';

const isPlaceholder = (title) => /^Episode \d+$/.test(title || '');

// ---------- duplicates ----------

const EDITIONS = [['extended', /\bextended\b/], ['directors', /\bdirector'?s?[ ._-]*cut\b/], ['theatrical', /\btheatrical\b/], ['unrated', /\b(unrated|uncut)\b/], ['final', /\bfinal[ ._-]*cut\b/],
  ['imax', /\bimax\b/], ['3d', /\b(3d|h-?sbs|h-?ou)\b/], ['remaster', /\bremaster(ed)?\b/], ['special', /\bspecial[ ._-]*edition\b/], ['bw', /\b(black[ ._-]*and[ ._-]*(white|chrome)|b&w)\b/], ['redux', /\bredux\b/], ['commentary', /\bcommentary\b/]];
/** Another cut of a film isn't a duplicate: "Extended", "Director's Cut", "{edition-…}". */
export function edition(file) {
  const s = path.basename(file || '').toLowerCase().replace(/_/g, ' ');
  return [...EDITIONS.filter(([, re]) => re.test(s)).map(([n]) => n), /\{edition-([^}]*)\}/.exec(s)?.[1]].filter(Boolean).sort().join('+');
}
/** One half of a film in two files ("CD1", "part 2") isn't a duplicate of the other half. */
const partOf = (file) => /(?:^|[\s._([-])(?:cd|dvd|disc|disk|part|pt)[\s._-]*(\d{1,2}|[a-d]|i{1,3}v?)(?=$|[\s._)\]-])/i.exec(path.basename(file || '', path.extname(file || '')))?.[1]?.toLowerCase() || '';

const EFFICIENT = { hevc: 1.7, av1: 2, vp9: 1.4, h264: 1, mpeg4: 0.6, mpeg2video: 0.45, vc1: 0.8 };
/** Which file is better: the bigger picture first, then the one with more data for its kind of compression. */
function better(a, b) {
  if (!!b.dup_prefer !== !!a.dup_prefer) return (b.dup_prefer || 0) - (a.dup_prefer || 0);
  const lines = (r) => Math.max(r.height || 0, Math.round(((r.width || 0) * 9) / 16)); // a wide film at 1920×800 is still 1080p
  const [x, y] = [lines(a), lines(b)];
  if (Math.abs(x - y) > Math.max(x, y) * 0.12) return y - x;
  const rate = (r) => ((r.bitrate || (r.size && r.duration ? (r.size * 8) / r.duration : 0)) || 0) * (EFFICIENT[r.video_codec] || 1);
  return rate(b) - rate(a) || a.id - b.id;
}
/** The same video twice? Same length (5% covers TV speed-up), same cut, not two halves. null: can't tell. */
function sameVideo(a, b) {
  if (edition(a.path) !== edition(b.path) || partOf(a.path) !== partOf(b.path)) return false;
  if (!a.duration || !b.duration) return null;
  return Math.abs(a.duration - b.duration) <= Math.max(20, Math.max(a.duration, b.duration) * 0.05) ? true : null;
}

/** Groups of files that seem to be the same movie or episode. */
function groups(lib) {
  const out = new Map(); // root id -> rows
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const byKey = new Map();
  // The database picks out what is there more than once, so only those rows are looked at. (`names` is the folded title.)
  const rows = lib.type === 'movies'
    ? q(`WITH m AS (SELECT id, names, COALESCE(year, 0) AS y, match FROM items WHERE library_id = ?1 AND type = 'movie')
         SELECT id, title, year, path, size, duration, bitrate, width, height, video_codec, match, dup_keep, dup_prefer FROM items WHERE id IN (
           SELECT m.id FROM m JOIN (SELECT names, y FROM m GROUP BY names, y HAVING COUNT(*) > 1) d ON d.names = m.names AND d.y = m.y
           UNION SELECT m.id FROM m JOIN (SELECT match FROM m WHERE match IS NOT NULL GROUP BY match HAVING COUNT(*) > 1) d ON d.match = m.match)`).all(lib.id)
    : q(`SELECT e.id, e.title, e.parent_id, e.index_number, e.parent_index, e.path, e.size, e.duration, e.bitrate, e.width, e.height, e.video_codec, e.dup_keep, e.dup_prefer, s.title AS show
         FROM (SELECT parent_id AS pid, index_number AS n FROM items WHERE library_id = ? AND type = 'episode' AND index_number IS NOT NULL GROUP BY parent_id, index_number HAVING COUNT(*) > 1) d
         JOIN items e ON e.parent_id = d.pid AND e.index_number = d.n AND e.type = 'episode' JOIN items se ON se.id = e.parent_id JOIN items s ON s.id = se.parent_id
         WHERE COALESCE(s.genres, '') != 'YouTube'`).all(lib.id);
  for (const r of rows) {
    parent.set(r.id, r.id);
    const keys = lib.type === 'movies' ? [`t:${fold(r.title)}|${r.year || ''}`, r.match && `m:${r.match}`] : [`e:${r.parent_id}|${r.index_number}`];
    for (const k of keys.filter(Boolean)) {
      if (byKey.has(k)) parent.set(find(r.id), find(byKey.get(k))); else byKey.set(k, r.id);
    }
  }
  for (const r of rows) { const k = find(r.id); if (!out.has(k)) out.set(k, []); out.get(k).push(r); }
  return [...out.values()].filter((g) => g.length > 1).map((g) => g.sort(better));
}

/** Two different episodes with the same number (one is misnumbered), rather than one episode twice. */
const differentTitles = (a, b) => a.parent_id !== undefined && !isPlaceholder(a.title) && !isPlaceholder(b.title) && alike(a.title, b.title) < 0.5;

/** Works out which files to hide in a library, and moves what people had watched to the file that stays. */
export function hideDuplicates(lib) {
  if (lib.type === 'music') return 0;
  const hide = new Map(); // id -> kept id
  if (autoDuplicates()) for (const g of groups(lib)) {
    const kept = [];
    for (const r of g) {
      if (r.dup_keep) { continue; }
      const twin = kept.find((k) => sameVideo(k, r) === true && !differentTitles(k, r));
      if (twin) hide.set(r.id, twin.id); else kept.push(r);
    }
  }
  tx(() => {
    for (const r of q('SELECT id, dup_of FROM items WHERE library_id = ? AND dup_of IS NOT NULL').all(lib.id)) {
      if (hide.get(r.id) !== r.dup_of) q('UPDATE items SET dup_of = NULL WHERE id = ?').run(r.id);
    }
    for (const [id, keep] of hide) {
      if (q('SELECT dup_of FROM items WHERE id = ?').get(id).dup_of !== keep) q('UPDATE items SET dup_of = ? WHERE id = ?').run(keep, id);
      // Where someone was, their favorites and playlists carry over to the file that stays.
      q(`INSERT INTO progress (user_id, item_id, position, played, updated_at) SELECT user_id, ?, position, played, updated_at FROM progress WHERE item_id = ?
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = excluded.position, played = MAX(played, excluded.played), updated_at = excluded.updated_at WHERE excluded.updated_at > progress.updated_at`).run(keep, id);
      q('INSERT OR IGNORE INTO favorites (user_id, item_id, created_at) SELECT user_id, ?, created_at FROM favorites WHERE item_id = ?').run(keep, id);
      q('UPDATE playlist_items SET item_id = ? WHERE item_id = ?').run(keep, id);
    }
  });
  return hide.size;
}

const fileOut = (r) => ({ id: r.id, path: r.path, size: r.size, height: r.height, duration: r.duration, codec: r.video_codec });

/** For the Dashboard: what's hidden, and files with the same title that were left alone. */
export function duplicateReport() {
  const hidden = [];
  const shown = [];
  const of = new Map(q('SELECT id, dup_of FROM items WHERE dup_of IS NOT NULL').all().map((r) => [r.id, r.dup_of]));
  for (const lib of q("SELECT * FROM libraries WHERE type != 'music'").all()) for (const g of groups(lib)) {
    const title = g[0].show ? `${g[0].show} S${g[0].parent_index}E${g[0].index_number}` : `${g[0].title}${g[0].year ? ` (${g[0].year})` : ''}`;
    for (const k of g.filter((r) => g.some((x) => of.get(x.id) === r.id))) hidden.push({ title, kept: fileOut(k), hidden: g.filter((x) => of.get(x.id) === k.id).map(fileOut) });
    const visible = g.filter((r) => !of.has(r.id));
    if (visible.length > 1) {
      const [a, b] = visible;
      const why = visible.some((r) => r.dup_keep) ? 'You chose to show both'
        : edition(a.path) !== edition(b.path) ? 'Different cuts' : partOf(a.path) !== partOf(b.path) ? 'Parts of one film' : differentTitles(a, b) ? 'Different titles with the same number'
          : !autoDuplicates() ? 'Hiding duplicates is off' : 'Different lengths, so they may not be the same video';
      shown.push({ title, why, files: visible.map((r) => ({ ...fileOut(r), keepBoth: !!r.dup_keep })) });
    }
  }
  return { hidden, shown };
}

// ---------- episode order ----------

const GENERIC = /^(episode|ep|part|chapter|pt|teil|folge)?\s*\d*$/;
const same = (a, b) => a.s === b.s && a.e === b.e;

/** What a file's own name says about which episode it is. */
export function readName(file, show, known = null, root = null) {
  const p = parseEpisode(file, root);
  const base = path.basename(file, path.extname(file));
  const d = /(?:^|[^\d])((?:19|20)\d{2})[\s._-](\d{2})[\s._-](\d{2})(?!\d)/.exec(base);
  let title = known || p?.title || null;
  let absolute = null;
  if (!p || p.episode === null) {
    let rest = cleanTitle(base);
    const name = fold(show);
    if (name && fold(rest).startsWith(name)) rest = rest.slice(show.length).replace(/^[\s._-]+/, '');
    const n = /^(?:e|ep|episode)?[\s._-]*(\d{1,4})(?:v\d)?(?:[\s._-]+(.*))?$/i.exec(rest);
    if (n && !d) { absolute = Number(n[1]); title = known || (n[2] ? cleanTitle(n[2]) : null); } else title = known || (d ? null : rest || null);
  }
  if (title && (GENERIC.test(fold(title)) || fold(title).length < 4)) title = null;
  return { from: { s: p?.season ?? 1, e: p?.episode ?? null }, title, absolute, date: d ? `${d[1]}-${d[2]}-${d[3]}` : null };
}

/**
 * Where a show's files belong, given the real episode list. files: [{ id, path, state? }] with state "off" for a fix
 * someone undid; list: [{ season, number, title, date }]. Returns [{ id, from, to, why, sure, title }] for files that should move.
 */
export function planOrder(show, files, list) {
  const regular = list.filter((x) => x.season > 0 && x.number > 0).sort((a, b) => a.season - b.season || a.number - b.number);
  const at = new Map(list.map((x) => [`${x.season}x${x.number}`, x]));
  const named = new Map();
  const dated = new Map();
  for (const x of list) {
    for (const [m, k] of [[named, fold(x.title)], [dated, x.date]]) if (k) m.set(k, m.has(k) ? null : x); // null: not unique
  }
  const firstSeason = regular.filter((x) => x.season === 1).length;
  const read = files.map((f) => ({ f, ...readName(f.path, show, f.title, f.root), folder: seasonOfPath(f.path, f.root) }));
  // Running numbers written as season 1: only when nothing here has another season.
  const running = read.length > 0 && firstSeason > 0 && regular.length > firstSeason && read.every((r) => r.from.s <= 1);
  const plan = [];
  for (const r of read) {
    const own = r.from.e === null ? null : at.get(`${r.from.s}x${r.from.e}`);
    let to = null;
    let why = null;
    if (r.date && r.from.e === null) { to = dated.get(r.date) || null; why = 'date'; }
    if (!to && r.title) {
      const agrees = own && alike(r.title, own.title) >= 0.6;
      if (agrees) { plan.push({ ...r, to: null, confirmed: true }); continue; }
      const hit = named.get(fold(r.title)) || (() => {
        const near = list.filter((x) => alike(r.title, x.title) >= 0.92);
        return near.length === 1 ? near[0] : null;
      })();
      if (hit) { to = hit; why = 'title'; }
    }
    if (!to && r.absolute !== null) { to = regular[r.absolute - 1] || null; why = 'running number'; }
    if (!to && running && r.from.s === 1 && r.from.e > firstSeason && !own) { to = regular[r.from.e - 1] || null; why = 'running number'; }
    const t = to && { s: to.season, e: to.number };
    // Someone sorted it into this season's folder: another season is only suggested. (Not for a show that is numbered
    // straight through in one "Season 1" folder.)
    const sure = !t || r.folder === null || t.s === r.folder || (why === 'running number' && r.folder === 1);
    plan.push({ ...r, to: t && !same(t, r.from) ? t : null, why, title: to?.title || r.title, sure });
  }
  const moves = (p) => !!p.to && p.sure && p.f.state !== 'off';
  // A move may not land on another file's place, unless that file moves away too. Otherwise it's only a suggestion.
  for (let changed = true; changed;) {
    changed = false;
    const final = new Map();
    for (const p of plan) {
      const k = moves(p) ? p.to : p.from;
      if (k.e === null) continue;
      const key = `${k.s}x${k.e}`;
      if (!final.has(key)) final.set(key, []);
      final.get(key).push(p);
    }
    for (const here of final.values()) {
      if (here.length < 2) continue;
      // Two copies of one episode, both numbered wrongly in the same way, may go together.
      if (here.every((p) => moves(p) && same(p.from, here[0].from))) continue;
      // A copy that was already right, by its own title, is fine to join: duplicates are handled after this.
      if (here.every((p) => p.confirmed || (p.why === 'title' && moves(p)))) continue;
      for (const p of here) if (moves(p)) { p.sure = false; changed = true; }
    }
  }
  return plan.filter((p) => p.to).map((p) => ({ id: p.f.id, from: p.from, to: p.to, why: p.why, sure: p.sure, title: p.title }));
}

const episodesOf = (id) => q("SELECT e.* FROM items s JOIN items e ON e.parent_id = s.id WHERE s.parent_id = ? AND e.type = 'episode' AND e.path IS NOT NULL").all(id);
const imagesFrom = (p) => /[\\/]images[\\/](tmdb|tvmaze)-/.test(p || '');

/** The title the file or its .nfo gives, or null. (Files scanned before this was kept: anything that didn't come from a lookup.) */
const titleOf = (e) => e.file_title || (e.tmdb_id === 0 && !isPlaceholder(e.title) && parseEpisode(e.path)?.episode != null ? e.title : null);

/** The library folder a file is in. */
const rootOf = (lib, file) => JSON.parse(lib?.paths || '[]').filter((r) => file.startsWith(r.endsWith(path.sep) ? r : r + path.sep)).sort((a, b) => b.length - a.length)[0] || null;
const libOf = (show) => q('SELECT paths FROM libraries WHERE id = ?').get(show.library_id);

/** Lists an episode under another number: moves it to that season (made when needed). The file isn't touched. */
function place(show, ep, to, title) {
  if (ep.parent_index === to.s && ep.index_number === to.e) return false;
  const key = `season:${show.key}:${to.s}`;
  let season = q('SELECT id FROM items WHERE library_id = ? AND key = ?').get(show.library_id, key)?.id;
  if (!season) {
    season = Number(q(`INSERT INTO items (library_id, key, added_at, type, parent_id, title, sort_title, index_number, content_rating, rating_level) VALUES (?, ?, ?, 'season', ?, ?, ?, ?, ?, ?)`)
      .run(show.library_id, key, Date.now(), show.id, to.s === 0 ? 'Specials' : `Season ${to.s}`, String(to.s).padStart(4, '0'), to.s, show.content_rating, show.rating_level).lastInsertRowid);
  }
  // Its online details belonged to the old number: they are looked up again. A title from the file itself stays.
  const own = titleOf(ep) || readName(ep.path, show.title, null, rootOf(libOf(show), ep.path)).title;
  q(`UPDATE items SET parent_id = ?, parent_index = ?, index_number = ?, sort_title = ?, title = ?, tmdb_id = NULL, lookup_at = NULL, poster = ?, overview = CASE WHEN ? THEN NULL ELSE overview END WHERE id = ?`).run(
    season, to.s, to.e, `${String(to.s).padStart(4, '0')}-${String(to.e ?? 9999).padStart(5, '0')}`,
    own || title || (to.e === null ? cleanTitle(path.basename(ep.path, path.extname(ep.path))) : `Episode ${to.e}`),
    imagesFrom(ep.poster) ? null : ep.poster, imagesFrom(ep.poster) || !ep.poster ? 1 : 0, ep.id);
  return true;
}

export const saveList = (match, list) => q('INSERT INTO online_episodes (match, at, data) VALUES (?, ?, ?) ON CONFLICT(match) DO UPDATE SET at = excluded.at, data = excluded.data').run(match, Date.now(), JSON.stringify(list));
export const savedList = (match) => { const r = q('SELECT at, data FROM online_episodes WHERE match = ?').get(match || ''); return r ? { at: r.at, list: JSON.parse(r.data) } : null; };

/** Puts one show's episodes where they belong, using the episode list saved for it. Returns how many moved. */
export function orderShow(show) {
  const eps = episodesOf(show.id);
  const lib = libOf(show);
  const list = savedList(show.match)?.list || [];
  const state = new Map(eps.map((e) => { try { return [e.id, JSON.parse(e.renumber || 'null')]; } catch { return [e.id, null]; } }));
  const plan = new Map(planOrder(show.title, eps.map((e) => ({ id: e.id, path: e.path, root: rootOf(lib, e.path), title: titleOf(e), state: state.get(e.id)?.state })), list).map((p) => [p.id, p]));
  let moved = 0;
  tx(() => {
    for (const e of eps) {
      const p = plan.get(e.id);
      const old = state.get(e.id);
      const from = readName(e.path, show.title, null, rootOf(lib, e.path)).from;
      let now = null;
      if (p) {
        // Someone's own choice holds as long as the suggestion is the same.
        const chosen = old && same(old.to, p.to) && ['off', 'manual'].includes(old.state) ? old.state : null;
        now = { from, to: p.to, why: p.why, title: p.title, state: chosen || (p.sure && autoOrder() ? 'auto' : 'suggested') };
      }
      const text = now ? JSON.stringify(now) : null;
      if (text !== e.renumber) q('UPDATE items SET renumber = ? WHERE id = ?').run(text, e.id);
      if (now && (now.state === 'auto' || now.state === 'manual')) moved += place(show, e, now.to, now.title);
      else if (old && ['auto', 'manual'].includes(old.state)) moved += place(show, e, from, null); // no longer moved: back to its own number
      else if (now?.state === 'off') moved += place(show, e, from, null);
    }
    if (moved) q("DELETE FROM items WHERE parent_id = ? AND type = 'season' AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)").run(show.id);
  });
  return moved;
}

/**
 * Once: Silo used to read "Show S01E03 1080p.mkv" as a double episode called "p". Gives such episodes their number as a
 * name again, so the lookup finds the real one.
 */
export function repairTitles() {
  if (getSetting('titles_repaired')) return 0;
  const before = (file) => {
    const m = path.basename(file, path.extname(file)).match(/^(.*?)[\s._-]*s(\d{1,4})[\s._-]*e(\d{1,4})(?:[\s._-]*-?e?(\d{1,4}))?(.*)$/i);
    return m ? cleanTitle(m[5] || '').replace(/^[-–\s]+/, '') || null : null;
  };
  let n = 0;
  tx(() => {
    for (const e of q("SELECT id, path, title, index_number FROM items WHERE type = 'episode' AND path IS NOT NULL").all()) {
      const now = parseEpisode(e.path);
      const wrong = before(e.path);
      if (!now || !wrong || wrong === now.title || e.title !== wrong) continue;
      q('UPDATE items SET title = ?, file_title = ?, tmdb_id = NULL, lookup_at = NULL WHERE id = ?').run(now.title || `Episode ${e.index_number}`, now.title, e.id);
      n++;
    }
    setSetting('titles_repaired', '1');
  });
  if (n) console.log(`[tidy] ${n} episode names repaired`);
  return n;
}

/**
 * Once per library: season folders like "Season 5 (1993)" or "Show S05 1080p" weren't understood before, and such episodes
 * all went into Season 1. Unchanged files aren't read again by a scan, so they are put in their own season here.
 */
export function repairSeasons(lib) {
  const done = `seasons_repaired:${lib.id}`;
  if (lib.type !== 'tv' || getSetting(done)) return 0;
  let n = 0;
  tx(() => {
    const full = q('SELECT * FROM libraries WHERE id = ?').get(lib.id);
    for (const show of q("SELECT * FROM items WHERE library_id = ? AND type = 'series' AND COALESCE(genres, '') != 'YouTube'").all(lib.id)) {
      let moved = 0;
      for (const e of episodesOf(show.id)) {
        if (['auto', 'manual'].includes(JSON.parse(e.renumber || 'null')?.state)) continue; // orderShow puts these right
        const p = parseEpisode(e.path, rootOf(full, e.path));
        if (!p || (p.season === e.parent_index && p.episode === e.index_number)) continue;
        if (p.title && !e.file_title) q('UPDATE items SET file_title = ? WHERE id = ?').run(p.title, e.id);
        moved += place(show, { ...e, file_title: e.file_title || p.title }, { s: p.season, e: p.episode }, null);
      }
      if (moved) q("DELETE FROM items WHERE parent_id = ? AND type = 'season' AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)").run(show.id);
      n += moved;
    }
    setSetting(done, '1');
  });
  if (n) console.log(`[tidy] ${lib.name}: ${n} episodes put in the season of their folder`);
  return n;
}

/** After a scan: orders the shows whose episode lists are known, then hides duplicates. */
export async function tidyLibrary(lib) {
  if (lib.type === 'music') return;
  repairTitles();
  let moved = repairSeasons(lib);
  if (lib.type === 'tv') {
    // Without a saved episode list there is nothing to compare with, and nothing to undo without earlier fixes.
    const shows = q(`SELECT * FROM items s WHERE library_id = ? AND type = 'series' AND COALESCE(genres, '') != 'YouTube'
                     AND (match IN (SELECT match FROM online_episodes) OR EXISTS (SELECT 1 FROM items se JOIN items e ON e.parent_id = se.id AND e.renumber IS NOT NULL WHERE se.parent_id = s.id))`).all(lib.id);
    for (const show of shows) {
      moved += orderShow(show);
      await breath(); // let playback and pages in between shows
    }
  }
  const hidden = hideDuplicates(lib);
  if (moved) console.log(`[tidy] ${lib.name}: ${moved} episodes put in order`);
  return { moved, hidden };
}

/** Lets waiting requests go first. */
export const breath = () => new Promise((r) => setImmediate(r));

export function orderReport() {
  return q(`SELECT e.id, e.path, e.renumber, s.title AS show FROM items e JOIN items se ON se.id = e.parent_id JOIN items s ON s.id = se.parent_id
            WHERE e.renumber IS NOT NULL ORDER BY s.sort_title, e.sort_title LIMIT 1000`).all().map((r) => ({ id: r.id, path: r.path, show: r.show, ...JSON.parse(r.renumber) }));
}

/** Someone's decision about one file. Returns false when it doesn't apply. */
export function decide(item, action) {
  const lib = q('SELECT * FROM libraries WHERE id = ?').get(item.library_id);
  if (action === 'show-both') q('UPDATE items SET dup_keep = 1, dup_prefer = 0 WHERE id = ?').run(item.id);
  else if (action === 'hide-again') q('UPDATE items SET dup_keep = 0 WHERE id = ?').run(item.id);
  else if (action === 'prefer') {
    const group = groups(lib).find((g) => g.some((r) => r.id === item.id)) || [];
    for (const r of group) q('UPDATE items SET dup_prefer = ?, dup_keep = 0 WHERE id = ?').run(r.id === item.id ? 1 : 0, r.id);
  } else if (['apply', 'undo'].includes(action)) {
    const r = JSON.parse(item.renumber || 'null');
    if (!r) return false;
    r.state = action === 'apply' ? 'manual' : 'off';
    const show = q('SELECT s.* FROM items se JOIN items s ON s.id = se.parent_id WHERE se.id = ?').get(item.parent_id);
    q('UPDATE items SET renumber = ? WHERE id = ?').run(JSON.stringify(r), item.id);
    orderShow(show);
  } else return false;
  hideDuplicates(lib);
  return true;
}
