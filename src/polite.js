// Good manners towards the services Silo asks for information, so they never have a reason to lock it out:
//  - every service has its own unhurried pace, shared by everything in Silo that uses it;
//  - "slow down" (429, or a refusal) stops all requests to that service for as long as it asks, and longer each time
//    it happens again. The pause is remembered across restarts;
//  - there is a daily limit, so a huge first scan is spread over several days.
import { getSetting, setSetting } from './db.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** gap: ms between requests. day: requests a day. Well inside what each service allows. */
const HOSTS = {
  'api.themoviedb.org': { name: 'TMDB', gap: 250, day: 15_000 },
  'image.tmdb.org': { name: 'TMDB', gap: 250, day: 15_000 },
  'api.tvmaze.com': { name: 'TVmaze', gap: 1000, day: 8000 }, // it allows 20 in 10 seconds
  'static.tvmaze.com': { name: 'TVmaze', gap: 500, day: 8000 },
  'en.wikipedia.org': { name: 'Wikipedia', gap: 1000, day: 5000 },
  'upload.wikimedia.org': { name: 'Wikipedia', gap: 1000, day: 5000 },
  'www.youtube.com': { name: 'YouTube', gap: 2000, day: 2000 },
};
const LADDER = [MIN, 10 * MIN, HOUR, 6 * HOUR, 24 * HOUR]; // pauses after the 1st, 2nd… "slow down" in a row
const AGENT = 'Silo media server (https://github.com/zacadieux/silo)';

/** Changed by tests. wait: pauses up to this long are sat out; longer ones are reported, and the work resumes later. */
export const tuning = { gaps: true, ladder: LADDER, wait: 2 * MIN, retry: 2000, cache: 30 * MIN, days: {} };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const next = new Map(); // host -> when the next request may go

// ---------- pauses ----------

let rests = null; // name -> { until, since, strikes }
const load = () => {
  if (!rests) { try { rests = JSON.parse(getSetting('source_rests') || '{}'); } catch { rests = {}; } }
  return rests;
};
const save = () => setSetting('source_rests', JSON.stringify(rests));

/** When a service may be asked again, or 0 when it may be asked now. */
export function restingUntil(name) {
  const r = load()[name];
  return r && r.until > Date.now() ? r.until : 0;
}
export const restingSince = (name) => load()[name]?.since || 0;

/** The service said "slow down": pause for as long as it asked, or longer each time in a row. Returns until when. */
export function rest(name, asked = 0, ladder = tuning.ladder) {
  const r = load()[name] || { strikes: 0, until: 0 };
  if (r.until > Date.now()) { // several requests were on their way: one pause, not several steps up
    r.until = Math.max(r.until, Date.now() + asked);
  } else {
    r.until = Date.now() + Math.max(asked, ladder[Math.min(r.strikes, ladder.length - 1)]);
    r.since = Date.now();
    r.strikes++;
    console.warn(`[polite] ${name} asked for a pause: no requests until ${new Date(r.until).toLocaleString()}`);
  }
  rests[name] = r;
  save();
  return r.until;
}
/** It answers normally again. */
export function answered(name) {
  if (load()[name] && !restingUntil(name)) { delete rests[name]; save(); }
}
export function wake(name) { if (load()[name]) { delete rests[name]; save(); } }

export const clock = (t) => new Date(t).toLocaleString([], { ...(t - Date.now() > 12 * HOUR ? { weekday: 'long' } : {}), hour: 'numeric', minute: '2-digit' });
export function restError(name) {
  const until = restingUntil(name);
  return Object.assign(new Error(`${name} asked Silo to slow down. It goes on by itself at ${clock(until)}.`), { code: 'RESTING', until, source: name });
}

// ---------- the daily limit ----------

let count = null; // { day, n: { host: number } }
let unsaved = 0;
function underLimit(host, limit) {
  const day = new Date().toISOString().slice(0, 10);
  if (!count) { try { count = JSON.parse(getSetting('source_counts') || 'null'); } catch {} }
  if (count?.day !== day) count = { day, n: {} };
  if ((count.n[host] || 0) >= limit) return false;
  count.n[host] = (count.n[host] || 0) + 1;
  if (++unsaved >= 20) { unsaved = 0; setSetting('source_counts', JSON.stringify(count)); }
  return true;
}

// ---------- requests ----------

/** Seconds, or a date, from a Retry-After header, in ms. */
function retryAfter(res) {
  const h = res.headers.get('retry-after');
  if (!h) return 0;
  const ms = /^\d+$/.test(h.trim()) ? Number(h) * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 7 * 24 * HOUR) : 0;
}

/**
 * fetch() at the service's own pace. Throws an error with code "RESTING" while the service wants to be left alone, so
 * callers can stop and go on later. Any other answer, also "not found", is returned.
 */
export async function polite(url, { headers = {}, timeout = 15_000, tries = 3 } = {}) {
  const u = new URL(url);
  const p = HOSTS[u.host] || { name: u.host, gap: 500, day: 2000 };
  for (let left = tries; ; left--) {
    // Wait for a turn. A pause that starts while waiting counts too.
    const at = Math.max(Date.now(), next.get(u.host) || 0);
    if (tuning.gaps) { next.set(u.host, at + p.gap); if (at > Date.now()) await sleep(at - Date.now()); }
    for (let until; (until = restingUntil(p.name));) {
      if (until - Date.now() > tuning.wait) throw restError(p.name);
      await sleep(until - Date.now() + Math.random() * 500 * tuning.gaps);
    }
    if (!underLimit(u.host, tuning.days[u.host] ?? p.day)) {
      const tomorrow = new Date();
      tomorrow.setUTCHours(24, 5, 0, 0);
      load()[p.name] = { until: tomorrow.getTime(), since: Date.now(), strikes: 0 };
      save();
      console.log(`[polite] ${p.name}: enough for today, going on tomorrow`);
      throw Object.assign(restError(p.name), { message: `That's enough requests to ${p.name} for one day. Silo goes on by itself at ${clock(tomorrow.getTime())}.` });
    }
    const res = await fetch(u, { headers: { 'user-agent': AGENT, ...headers }, signal: AbortSignal.timeout(timeout) });
    const asked = retryAfter(res);
    // Picture servers say 403 for a picture that's gone; from the others it means "go away".
    const slow = res.status === 429 || (res.status === 503 && asked) || (res.status === 403 && /^(api|en|www)\./.test(u.host));
    if (slow) {
      await res.body?.cancel?.();
      const until = rest(p.name, asked);
      if (left <= 1 || until - Date.now() > tuning.wait) throw restError(p.name);
      continue; // sits the pause out, together with everyone else who is asking
    }
    if (res.status >= 500 && left > 1) {
      await res.body?.cancel?.();
      await sleep(tuning.retry * 4 ** (tries - left));
      continue;
    }
    if (res.ok) answered(p.name);
    return res;
  }
}

const cache = new Map(); // url -> { at, data }: opening the same dialog twice asks once
/** JSON from a service, remembered for half an hour. */
export async function politeJson(url, { headers = {}, remember = true } = {}) {
  const k = String(url);
  const hit = cache.get(k);
  if (remember && hit && Date.now() - hit.at < tuning.cache) return hit.data;
  const res = await polite(url, { headers: { accept: 'application/json', ...headers } });
  if (!res.ok) {
    await res.body?.cancel?.();
    throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
  }
  const data = await res.json();
  if (remember && tuning.cache) {
    if (cache.size >= 300) cache.delete(cache.keys().next().value);
    cache.set(k, { at: Date.now(), data });
  }
  return data;
}
