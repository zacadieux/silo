import path from 'node:path';

export const VIDEO_EXT = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.wmv', '.ts', '.m2ts', '.mpg', '.mpeg', '.flv', '.ogv', '.3gp']);
export const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.wma', '.alac', '.aiff', '.aif', '.ape', '.wv', '.mka']);
export const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa']);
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
  const m = name.match(/^(.*?)[\s._]*[([](19\d{2}|20\d{2})[)\]]/);
  if (m && m[1].trim()) return { title: cleanTitle(m[1]), year: Number(m[2]) };
  // Bare year: take the last one, so "Blade.Runner.2049.2017.1080p" keeps 2049 in the title.
  const years = [...name.matchAll(/[\s._-]((?:19|20)\d{2})(?=[\s._-]|$)/g)];
  for (let i = years.length - 1; i >= 0; i--) {
    const before = name.slice(0, years[i].index);
    if (before.trim()) return { title: cleanTitle(before), year: Number(years[i][1]) };
  }
  return { title: cleanTitle(name), year: null };
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const SEASON_WORD = '(?:season|series|saison|staffel|temporada|stagione|seizoen)';
const SEASON_DIR = [
  new RegExp(`(?:^|[^\\p{L}\\p{N}])${SEASON_WORD}[\\s._-]*(\\d{1,4})(?!\\d)`, 'iu'), // "Season 5 (1993)", "The Simpsons - Season 05 [1080p]"
  new RegExp(`(?:^|[^\\p{L}\\p{N}])(\\d{1,2})(?:st|nd|rd|th|\\.)[\\s._-]*${SEASON_WORD}(?![\\p{L}])`, 'iu'), // "5th Season", "5. Staffel"
  /(?:^|[^\p{L}\p{N}])s(\d{1,4})(?=$|[^\p{L}\p{N}]|e\d)/iu, // "S05", "The.Simpsons.S05.1080p.WEB"
];
const SEASON_IN_WORDS = new RegExp(`(?:^|[^\\p{L}\\p{N}])season[\\s._-]+(${NUMBER_WORDS.join('|')})(?![\\p{L}])`, 'iu');
/** Several seasons in one folder ("Season 1-5", "S01-S10", "Seasons 1 to 5") say nothing about a single file. */
const SEASON_RANGE = /(?:seasons?[\s._-]*|(?:^|[^\p{L}\p{N}])s)\d{1,2}\s*(?:-|–|&|\+|,|to|thru|through|and)\s*(?:seasons?[\s._-]*|s)?\d{1,2}(?!\d|\s*-?\s*bit|p)/iu;

/** The season a folder's name stands for, or null. `inShow`: it lies within a show's folder, so a bare number counts too. */
export function seasonOfDir(name, inShow = false) {
  if (/^specials?$/i.test(name)) return 0;
  if (inShow && /^\d{1,2}$/.test(name)) return Number(name);
  if (SEASON_RANGE.test(name)) return null;
  for (const re of SEASON_DIR) {
    const m = re.exec(name);
    if (m) return Number(m[1]);
  }
  const w = SEASON_IN_WORDS.exec(name);
  return w ? NUMBER_WORDS.indexOf(w[1].toLowerCase()) + 1 : null;
}

/** The season according to the folders a file is in, the nearest one first ("Season 5/Disc 1/…"). Without a root, only its own folder. */
export function seasonOfPath(filePath, root = null) {
  const dirs = root ? path.relative(root, path.dirname(filePath)).split(path.sep) : [path.basename(path.dirname(filePath))];
  if (dirs[0] === '..') return seasonOfPath(filePath);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const n = dirs[i] ? seasonOfDir(dirs[i], !!root && i > 0) : null;
    if (n !== null) return n;
  }
  return null;
}

/**
 * Season and episode of a file: from its name (S01E02, S01E02E03, 1x02, "Season 1 Episode 2") and its folder.
 * When the two disagree the season folder is right, as that is how someone sorted their files; only specials (S00)
 * may lie in a normal season's folder, and anything may lie in "Specials". In a season's folder looser names are
 * understood too: "03 - Name", "Show - 03 - Name", "Show 503", "5.03", "E03". episode is null when no number is found.
 * Returns null when neither the name nor a folder says anything. `root` is the library folder, when known.
 */
export function parseEpisode(filePath, root = null) {
  const base = path.basename(filePath, path.extname(filePath));
  const folder = seasonOfPath(filePath, root);
  const patterns = [
    // A second number is a double episode only when it says so ("E02E03", "E02-E03", "E02-03"): in "S01E03 1080p" it isn't.
    /^(.*?)[\s._-]*s(\d{1,4})[\s._-]*e(?:p(?:isode)?)?[\s._-]*(\d{1,4})(?:(?:[\s._-]*e|-)(\d{1,4})(?![\dpi]))?(.*)$/i, // 4-digit seasons: years (YouTube)
    /^(.*?)[\s._-]*(?<!\d)(\d{1,2})x(\d{2,3})(?!\d)(?:-(\d{2,3}))?(.*)$/i,
    /^(.*?)[\s._-]*season[\s._-]*(\d{1,3})[\s._-]*episode[\s._-]*(\d{1,4})()(.*)$/i,
  ];
  for (const re of patterns) {
    const m = base.match(re);
    if (m) {
      const own = Number(m[2]);
      return {
        series: m[1] ? cleanTitle(m[1]) : null,
        season: folder && own ? folder : own,
        episode: Number(m[3]),
        episodeEnd: m[4] ? Number(m[4]) : null,
        title: episodeTitle(m[5]),
      };
    }
  }
  if (folder === null) return null;
  const found = looseEpisode(base, folder);
  return { series: null, season: folder, episode: found?.episode ?? null, episodeEnd: null, title: found?.title ?? null };
}

const episodeTitle = (s) => cleanTitle(s || '').replace(/^[-–\s.\])]+/, '') || null;

/** The episode number in a name that relies on its folder for the season. */
function looseEpisode(base, season) {
  const plain = base.replace(/\((?:19|20)\d{2}\)/g, ' '); // a year isn't a number
  // "5x3", "5.03", "[5.03]"
  for (const m of plain.matchAll(/(?<![\d.])(\d{1,2})[x.](\d{1,2})(?![\dx.]*\d|p\b)(.*)$/gi)) {
    if (season && Number(m[1]) === season && Number(m[2])) return { episode: Number(m[2]), title: episodeTitle(m[3]) };
  }
  // "503", "1203": the season and the episode in one number
  for (const m of plain.matchAll(/(?<![\p{L}\d])(\d{3,4})(?![\p{L}\d])(.*)$/giu)) {
    const n = Number(m[1]);
    if (season && Math.floor(n / 100) === season && n % 100 > 0 && n % 100 <= 60) return { episode: n % 100, title: episodeTitle(m[2]) };
  }
  const m = plain.match(/^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?:[\s._-]+(.*))?$/i) // "03 - Name", "Episode 3"
    || plain.match(/[\s._-](?:e|ep|episode)[\s._-]*(\d{1,3})(?:[\s._-]+(.*))?$/i) // "Show E03 Name"
    || plain.match(/\s[-–]\s*(\d{1,3})\s*[-–]\s*(.*)$/) // "Show - 03 - Name"
    || plain.match(/[\s._-](\d{1,3})()$/); // "Show 03"
  return m ? { episode: Number(m[1]), title: episodeTitle(m[2]) } : null;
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
