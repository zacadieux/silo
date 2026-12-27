// Shared helpers for the Silo web client.

export const state = { me: null, libraries: [], status: null };

export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && !path.startsWith('/api/login')) {
    state.me = null;
    location.hash = '#/login';
    throw new Error('Please sign in');
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, 3200);
}

export function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// Pass the item itself when you have it: its art version busts the browser cache after artwork changes.
export const img = (it, w = 400, type = 'poster') => typeof it === 'object' && it
  ? `/api/items/${it.id}/image?type=${type}&w=${w}${it.artv ? `&v=${it.artv}` : ''}`
  : `/api/items/${it}/image?type=${type}&w=${w}`;

export function modal(html) {
  const root = $('#modal-root');
  const before = document.activeElement;
  root.innerHTML = `<div class="modal-back"><div class="modal panel" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
  const back = $('.modal-back', root);
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    if (!back.isConnected) return;
    root.innerHTML = '';
    before?.focus?.({ preventScroll: true });
  };
  // Esc closes, Tab stays inside.
  function onKey(e) {
    if (!back.isConnected) return document.removeEventListener('keydown', onKey, true);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key !== 'Tab') return;
    const f = [...back.querySelectorAll('a[href], button, input, select, textarea')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && (document.activeElement === f[0] || !back.contains(document.activeElement) || document.activeElement === back.firstChild)) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  }
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  if (!back.contains(document.activeElement)) (back.querySelector('[autofocus]') || back.firstChild).focus({ preventScroll: true });
  return { el: $('.modal', root), close };
}

// Language codes: files use ISO 639-2 ("eng", "fre"/"fra") or 639-1 ("en"). Compare on a common key.
export const LANGUAGES = [
  ['eng', 'English', 'en'], ['spa', 'Spanish', 'es'], ['fre', 'French', 'fr', 'fra'], ['ger', 'German', 'de', 'deu'], ['ita', 'Italian', 'it'],
  ['por', 'Portuguese', 'pt'], ['dut', 'Dutch', 'nl', 'nld'], ['swe', 'Swedish', 'sv'], ['nor', 'Norwegian', 'no', 'nob', 'nno'], ['dan', 'Danish', 'da'],
  ['fin', 'Finnish', 'fi'], ['pol', 'Polish', 'pl'], ['cze', 'Czech', 'cs', 'ces'], ['hun', 'Hungarian', 'hu'], ['gre', 'Greek', 'el', 'ell'],
  ['tur', 'Turkish', 'tr'], ['rus', 'Russian', 'ru'], ['ukr', 'Ukrainian', 'uk'], ['ara', 'Arabic', 'ar'], ['heb', 'Hebrew', 'he'],
  ['hin', 'Hindi', 'hi'], ['jpn', 'Japanese', 'ja'], ['kor', 'Korean', 'ko'], ['chi', 'Chinese', 'zh', 'zho'], ['tha', 'Thai', 'th'], ['vie', 'Vietnamese', 'vi'],
];
const LANG_KEY = new Map();
for (const [code, , ...alts] of LANGUAGES) for (const c of [code, ...alts]) LANG_KEY.set(c, code);
const langKey = (c) => (c ? LANG_KEY.get(String(c).toLowerCase()) || String(c).toLowerCase() : '');
export const sameLang = (a, b) => !!a && !!b && langKey(a) === langKey(b);

/**
 * Pick audio and subtitle tracks from the user's preferences.
 * subtitleMode: auto (only when the audio isn't in your language), always, forced (forced subs only), off.
 */
export function pickTracks(item, prefs = {}) {
  const audios = item.audioTracks || [];
  const subs = item.subtitles || [];
  let audio = 0;
  if (prefs.audioLanguage) {
    const i = audios.findIndex((a) => sameLang(a.language, prefs.audioLanguage));
    if (i >= 0) audio = i;
  } else {
    const i = audios.findIndex((a) => a.default);
    if (i > 0) audio = i;
  }
  const mode = prefs.subtitleMode || 'auto';
  // "Your language": the profile's choice, else the household language set on the Dashboard.
  const subLang = prefs.subtitleLanguage || prefs.audioLanguage || prefs.homeLanguage;
  const audioLang = audios[audio]?.language;
  // Text subtitles first: they cost nothing. Picture subtitles need the video re-encoded.
  const rank = (s) => (s.kind === 'burn' ? 1 : 0);
  const inLang = subs.filter((s) => !subLang || sameLang(s.language, subLang)).sort((a, b) => rank(a) - rank(b));
  const forced = inLang.find((s) => s.forced) || (!subLang ? subs.find((s) => s.forced) : null);
  let sub = null;
  if (mode === 'always') sub = inLang.find((s) => !s.forced) || forced;
  else if (mode === 'auto') sub = audioLang && subLang && !sameLang(audioLang, subLang) ? inLang.find((s) => !s.forced) || forced : forced;
  else if (mode === 'forced') sub = forced;
  return { audio, sub: sub ? `${sub.kind}:${sub.index}` : '' };
}

/** Puts a theme from the server (src/theme.js) on the page, and remembers it for the next visit. */
export function setTheme(t) {
  if (!t?.colors) return;
  const k = t.colors;
  const vars = { '--bg': k.bg, '--bg-2': k.bg2, '--bg-3': k.bg3, '--line': k.line, '--muted': k.muted, '--accent': k.accent, '--accent-2': k.accent2, '--art': t.art ? `url(/themes/${t.name}.svg)` : 'none' };
  const root = document.documentElement;
  for (const [n, v] of Object.entries(vars)) root.style.setProperty(n, v);
  root.toggleAttribute('data-art', !!t.art);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', k.bg);
  try { localStorage.setItem('silo-theme', JSON.stringify({ vars, art: t.art })); } catch { /* private window */ }
}
