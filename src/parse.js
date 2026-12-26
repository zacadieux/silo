import path from 'node:path';

export const VIDEO_EXT = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.wmv', '.ts', '.m2ts', '.mpg', '.mpeg', '.flv', '.ogv', '.3gp']);
export const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.wma', '.alac', '.aiff', '.aif', '.ape', '.wv', '.mka']);
export const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa']);
export const IMAGE_NAMES = ['poster', 'folder', 'cover', 'front', 'default', 'movie', 'show', 'album'];
export const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

// Words that mark the end of a human title in scene-style filenames.
const JUNK = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?|dv|bluray|blu-ray|bdrip|brrip|webrip|web-dl|webdl|web|hdtv|dvdrip|dvd|remux|x264|x265|h\.?264|h\.?265|hevc|avc|xvid|divx|aac|ac3|eac3|dts|truehd|atmos|ddp?5\.1|5\.1|7\.1|10bit|proper|repack|extended|unrated|remastered|imax|internal|limited|multi|subbed|dubbed)\b/i;

export function cleanTitle(raw) {
  let s = String(raw);
  // Dots/underscores as separators (keep dots inside things like "Mr. Robot" when spaces are present)
  if (!/\s/.test(s) || /[._]\w+[._]\w+[._]/.test(s)) s = s.replace(/[._]+/g, ' ');
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ');
  const junk = s.search(JUNK);
  if (junk > 0) s = s.slice(0, junk);
  s = s.replace(/[-–\s]+$/, '').replace(/^\s*[-–]\s*/, '').replace(/\s+/g, ' ').trim();
  return s;
}

export function sortTitle(title) {
  return String(title).toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^\p{L}\p{N} ]/gu, '').trim();
}

/** "The Matrix (1999) [1080p].mkv" -> { title: 'The Matrix', year: 1999 } */
export function parseMovie(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  let parsed = parseTitleYear(base);
  // Generic file names inside a movie folder ("movie.mkv", "video.mp4") -> use folder name.
  if (!parsed.year || /^(movie|video|film|main|feature)$/i.test(parsed.title)) {
    const dir = path.basename(path.dirname(filePath));
    const fromDir = parseTitleYear(dir);
    if (fromDir.year && (!parsed.year || /^(movie|video|film|main|feature)$/i.test(parsed.title))) parsed = fromDir;
  }
  return parsed;
}

export function parseTitleYear(name) {
  // Year in parentheses/brackets is the most reliable.
  let m = name.match(/^(.*?)[\s._]*[([](19\d{2}|20\d{2})[)\]]/);
  if (m && m[1].trim()) return { title: cleanTitle(m[1]), year: Number(m[2]) };
  // Bare year: take the last one, so "Blade.Runner.2049.2017.1080p" keeps 2049 in the title.
  const years = [...name.matchAll(/[\s._-]((?:19|20)\d{2})(?=[\s._-]|$)/g)];
  for (let i = years.length - 1; i >= 0; i--) {
    const before = name.slice(0, years[i].index);
    if (before.trim()) return { title: cleanTitle(before), year: Number(years[i][1]) };
  }
  return { title: cleanTitle(name), year: null };
}

/**
 * Episode numbering from a file name.
 * Supports S01E02, S01E02E03, 1x02, "Season 1/Episode 2", "S01 E02", and absolute "Show - 012".
 */
export function parseEpisode(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const patterns = [
    // A second number is a double episode only when it says so ("E02E03", "E02-E03", "E02-03"): in "S01E03 1080p" it isn't.
    /^(.*?)[\s._-]*s(\d{1,4})[\s._-]*e(\d{1,4})(?:(?:[\s._-]*e|-)(\d{1,4})(?![\dpi]))?(.*)$/i, // 4-digit seasons: years (YouTube)
    /^(.*?)[\s._-]*(\d{1,2})x(\d{2,3})(?:-(\d{2,3}))?(.*)$/i,
    /^(.*?)[\s._-]*season[\s._-]*(\d{1,3})[\s._-]*episode[\s._-]*(\d{1,4})()(.*)$/i,
  ];
  for (const re of patterns) {
    const m = base.match(re);
    if (m) {
      const rest = cleanTitle(m[5] || '').replace(/^[-–\s]+/, '');
      return {
        series: m[1] ? cleanTitle(m[1]) : null,
        season: Number(m[2]),
        episode: Number(m[3]),
        episodeEnd: m[4] ? Number(m[4]) : null,
        title: rest || null,
      };
    }
  }
  // Season from folder ("Season 2" / "S02"), episode from leading number ("05 - Name.mkv" / "Episode 5")
  const dir = path.basename(path.dirname(filePath));
  const sm = dir.match(/^(?:season|series|s)[\s._-]*(\d{1,4})$/i) || (/^specials?$/i.test(dir) ? [null, '0'] : null);
  const em = base.match(/^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?:[\s._-]+(.*))?$/i) || base.match(/^(.*?)[\s._-]+(?:e|ep|episode)?[\s._-]*(\d{1,3})$/i);
  if (sm && em) {
    const leading = /^\d|^(e|ep|episode)/i.test(base);
    const num = leading ? Number(em[1]) : Number(em[2]);
    const title = leading ? em[2] : null;
    return { series: null, season: Number(sm[1]), episode: num, episodeEnd: null, title: title ? cleanTitle(title) : null };
  }
  return null;
}

/** Number from a track string like "3/12" or "03". */
export function parseIndex(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = parseInt(String(v).split('/')[0], 10);
  return Number.isFinite(n) ? n : null;
}

/** Track number + title from a file name when tags are missing: "03 - Song Name.flac". */
export function parseTrackFile(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const m = base.match(/^(?:(\d)[-.])?(\d{1,3})[\s._-]+(?:(.+?)\s+-\s+)?(.+)$/);
  if (m) return { disc: m[1] ? Number(m[1]) : null, track: Number(m[2]), artist: m[3] || null, title: m[4].trim() };
  return { disc: null, track: null, artist: null, title: base.replace(/_/g, ' ').trim() };
}

export function yearFrom(v) {
  const m = String(v || '').match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : null;
}
