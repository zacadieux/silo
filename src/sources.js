// Where online details and artwork come from. Every source gives answers in the same shape:
//   search(kind, title, year) -> [{ id, title, original, year, overview, thumb }]   kind: 'movie' | 'series'
//   details(kind, id)         -> { title, year, overview, genres, rating, people, collection, poster, backdrop }
//   images(kind, id, season)  -> { poster: [{ url, thumb, width, height, language }], backdrop: [...] }
//   episodes(id)              -> [{ season, number, title, date }]   every episode, for checking the order
//   seasons(id, numbers)      -> Map(number -> { id, overview, poster, episodes: Map(number -> { id, title, overview, year, rating, still }) })
// TMDB needs a free key and knows the most. TVmaze (shows) and Wikipedia (movies) need none.
import { getSetting } from './db.js';
import { config } from './config.js';

export const tmdbKey = () => getSetting('tmdb_key') || config.tmdbKey || '';
/** TVmaze and Wikipedia are used unless an admin turned them off. */
export const freeSources = () => (getSetting('free_sources') ?? process.env.SILO_FREE_SOURCES ?? '1') !== '0';

const AGENT = 'Silo media server (https://github.com/zacadieux/silo)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tuning = { gap: { 'api.tvmaze.com': 550, 'en.wikipedia.org': 250 }, retry: 2000 }; // ms between calls, as each service asks
const next = new Map(); // host -> when it may be called again

/** GET with each service's own pace, and patience when it says "too many requests". */
export async function get(url, { headers = {}, tries = 3 } = {}) {
  const u = new URL(url);
  const gap = tuning.gap[u.host];
  if (gap) {
    const at = Math.max(Date.now(), next.get(u.host) || 0);
    next.set(u.host, at + gap);
    if (at > Date.now()) await sleep(at - Date.now());
  }
  const res = await fetch(u, { headers: { 'user-agent': AGENT, accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15_000) });
  if ((res.status === 429 || res.status >= 500) && tries > 1) {
    await res.body?.cancel?.();
    await sleep(Math.min(30_000, (Number(res.headers.get('retry-after')) || 0) * 1000 || tuning.retry));
    return get(url, { headers, tries: tries - 1 });
  }
  if (!res.ok) throw Object.assign(new Error(`${u.host} answered ${res.status}`), { status: res.status });
  return res.json();
}

const yearOf = (d) => (/^\d{4}/.test(d || '') ? Number(d.slice(0, 4)) : null);
const names = (l) => l.filter(Boolean).slice(0, 15).join(', ') || null;
const plain = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').trim();

// ---------- TMDB ----------

const IMG = 'https://image.tmdb.org/t/p';
const pic = (p, size) => (p ? `${IMG}/${size}${p}` : null);

export async function tmdb(pathname, params = {}, key = tmdbKey()) {
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  // v4 read access tokens are long JWTs; v3 keys are 32 hex chars.
  if (key.length <= 40) url.searchParams.set('api_key', key);
  return get(url, { headers: key.length > 40 ? { authorization: `Bearer ${key}` } : {} });
}

const TMDB = {
  id: 'tmdb', name: 'TMDB', kinds: ['movie', 'series'], ready: () => !!tmdbKey(),
  async search(kind, title, year) {
    const r = await tmdb(kind === 'movie' ? '/search/movie' : '/search/tv', { query: title, [kind === 'movie' ? 'year' : 'first_air_date_year']: year || undefined });
    return (r.results || []).slice(0, 12).map((h) => ({
      id: String(h.id), title: h.title || h.name, original: h.original_title || h.original_name, year: yearOf(h.release_date || h.first_air_date),
      overview: h.overview || '', thumb: pic(h.poster_path, 'w185'),
    }));
  },
  async byImdb(kind, imdb) {
    const r = await tmdb(`/find/${imdb}`, { external_source: 'imdb_id' });
    const hit = (kind === 'movie' ? r.movie_results : r.tv_results)?.[0];
    return hit ? String(hit.id) : null;
  },
  async details(kind, id) {
    const credits = kind === 'movie' ? 'credits' : 'aggregate_credits';
    const d = await tmdb(`/${kind === 'movie' ? 'movie' : 'tv'}/${id}`, { append_to_response: credits });
    return {
      title: d.title || d.name, year: yearOf(d.release_date || d.first_air_date), overview: d.overview || '', genres: names((d.genres || []).map((g) => g.name)),
      rating: d.vote_average || null, people: names((d[credits]?.cast || []).map((c) => c.name)), collection: d.belongs_to_collection?.name || null,
      poster: pic(d.poster_path, 'w500'), backdrop: pic(d.backdrop_path, 'w1280'),
    };
  },
  async images(kind, id, season) {
    const base = kind === 'movie' ? `/movie/${id}` : season === undefined ? `/tv/${id}` : `/tv/${id}/season/${season}`;
    const r = await tmdb(`${base}/images`, { include_image_language: 'en,null' });
    const list = (l, big, small) => (l || []).map((i) => ({ url: pic(i.file_path, big), thumb: pic(i.file_path, small), width: i.width, height: i.height, language: i.iso_639_1 || null, votes: i.vote_average || 0 }));
    return {
      // Posters with the title on them first; backdrops without any words first.
      poster: list(r.posters, 'w780', 'w185').sort((a, b) => !!b.language - !!a.language || b.votes - a.votes),
      backdrop: list(r.backdrops, 'w1280', 'w300').sort((a, b) => !!a.language - !!b.language || b.votes - a.votes),
    };
  },
  async seasons(id, numbers) {
    const out = new Map();
    for (const n of numbers) {
      let d;
      try { d = await tmdb(`/tv/${id}/season/${n}`); } catch (e) { if (e.status === 404) continue; throw e; }
      out.set(n, {
        id: d.id, overview: d.overview || '', poster: pic(d.poster_path, 'w500'),
        episodes: new Map((d.episodes || []).map((e) => [e.episode_number, { id: e.id, title: e.name, overview: e.overview || '', year: yearOf(e.air_date), rating: e.vote_average || null, still: pic(e.still_path, 'w300') }])),
      });
    }
    return out;
  },
  async episodes(id) {
    const numbers = ((await tmdb(`/tv/${id}`)).seasons || []).map((s) => s.season_number);
    const out = [];
    for (let i = 0; i < numbers.length; i += 20) { // at most 20 extras a request
      const part = numbers.slice(i, i + 20);
      const d = await tmdb(`/tv/${id}`, { append_to_response: part.map((n) => `season/${n}`).join(',') });
      for (const n of part) for (const e of d[`season/${n}`]?.episodes || []) out.push({ season: n, number: e.episode_number, title: e.name, date: e.air_date || null });
    }
    return out;
  },
};

// ---------- TVmaze (shows; no key) ----------

const maze = (p) => get(`https://api.tvmaze.com${p}`);
const TVMAZE = {
  id: 'tvmaze', name: 'TVmaze', kinds: ['series'], ready: freeSources,
  async search(kind, title) {
    return (await maze(`/search/shows?q=${encodeURIComponent(title)}`)).map(({ show: s }) => ({
      id: String(s.id), title: s.name, original: null, year: yearOf(s.premiered), overview: plain(s.summary), thumb: s.image?.medium || null,
    }));
  },
  async byImdb(kind, imdb) {
    try { return String((await maze(`/lookup/shows?imdb=${imdb}`)).id); } catch (e) { if (e.status === 404) return null; throw e; }
  },
  async details(kind, id) {
    const s = await maze(`/shows/${id}?embed[]=cast&embed[]=images`);
    return {
      title: s.name, year: yearOf(s.premiered), overview: plain(s.summary), genres: names(s.genres || []) || s.type || null, rating: s.rating?.average || null,
      people: names([...new Set((s._embedded?.cast || []).map((c) => c.person?.name))]), collection: null,
      poster: s.image?.original || null, backdrop: (s._embedded?.images || []).filter((i) => i.type === 'background').sort((a, b) => b.main - a.main)[0]?.resolutions?.original?.url || null,
    };
  },
  async images(kind, id, season) {
    if (season !== undefined) {
      const s = (await maze(`/shows/${id}/seasons`)).find((x) => x.number === season);
      return { poster: s?.image?.original ? [{ url: s.image.original, thumb: s.image.medium }] : [], backdrop: [] };
    }
    const all = await maze(`/shows/${id}/images`);
    const of = (type) => all.filter((i) => i.type === type && i.resolutions?.original).map(({ resolutions: r }) => ({ url: r.original.url, thumb: (r.medium || r.original).url, width: r.original.width, height: r.original.height, language: null }));
    return { poster: of('poster'), backdrop: of('background') };
  },
  async seasons(id, numbers) {
    const [seasons, episodes] = [await maze(`/shows/${id}/seasons`), await maze(`/shows/${id}/episodes`)];
    return new Map(seasons.filter((s) => numbers.includes(s.number)).map((s) => [s.number, {
      id: s.id, overview: plain(s.summary), poster: s.image?.original || null,
      episodes: new Map(episodes.filter((e) => e.season === s.number && e.number).map((e) => [e.number, { id: e.id, title: e.name, overview: plain(e.summary), year: yearOf(e.airdate), rating: e.rating?.average || null, still: e.image?.original || null }])),
    }]));
  },
};

TVMAZE.episodes = async (id) => (await maze(`/shows/${id}/episodes`)).filter((e) => e.number).map((e) => ({ season: e.season, number: e.number, title: e.name, date: e.airdate || null }));

// ---------- Wikipedia (movies; no key) ----------
// A film's article shows its poster. They are small, but better than a random frame of the film.

const wiki = async (params) => (await get(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'pageimages|description|extracts', piprop: 'original', pilicense: 'any', exintro: '1', explaintext: '1', exsentences: '3', exlimit: 'max', ...params })}`)).query?.pages || [];
const isFilm = (p) => /\b(film|movie)\b/i.test(`${p.description || ''} ${/\(([^)]*)\)$/.exec(p.title)?.[1] || ''}`) && !/\b(films|series|franchise|soundtrack|list|character|director|actor|actress|festival|disambiguation|company|studio)\b/i.test(p.description || '');
const filmOf = (p) => ({
  id: String(p.pageid), title: p.title.replace(/\s*\([^)]*\b(film|movie)\)$/i, ''), original: null,
  year: Number(/\b(?:19|20)\d{2}\b/.exec(p.description || '')?.[0] || /\((\d{4})\b/.exec(p.title)?.[1]) || null, overview: p.extract || '', thumb: p.original?.source || null,
});
const WIKIPEDIA = {
  id: 'wikipedia', name: 'Wikipedia', kinds: ['movie'], ready: freeSources,
  async search(kind, title, year) {
    const pages = await wiki({ generator: 'search', gsrsearch: `${title} ${year || ''} film`, gsrlimit: '8', gsrnamespace: '0' });
    return pages.sort((a, b) => a.index - b.index).filter(isFilm).map(filmOf);
  },
  async byImdb() { return null; },
  async details(kind, id) {
    const p = (await wiki({ pageids: id }))[0];
    if (!p || p.missing) throw new Error('That Wikipedia page is gone');
    const f = filmOf(p);
    return { title: f.title, year: f.year, overview: f.overview, genres: null, rating: null, people: null, collection: null, poster: f.thumb, backdrop: null };
  },
  async images(kind, id) {
    const p = (await wiki({ pageids: id }))[0];
    return { poster: p?.original ? [{ url: p.original.source, thumb: p.original.source, width: p.original.width, height: p.original.height, language: 'en' }] : [], backdrop: [] };
  },
  async seasons() { return new Map(); },
};

const ALL = [TMDB, TVMAZE, WIKIPEDIA];
export const sourceById = (id) => ALL.find((s) => s.id === id) || null;
/** The sources to ask for a kind of title, best first. */
export const sourcesFor = (kind) => ALL.filter((s) => s.kinds.includes(kind) && s.ready());
