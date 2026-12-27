// Silo web client. Plain ES modules, no build step.
import { openVideo } from './video.js';
import { music } from './music.js';
import { playlistsView, playlistView, addToPlaylistDialog } from './playlists.js';
import { profilesView, avatarHtml } from './profiles.js';

import { artworkDialog } from './artwork.js';
import { seasonMotion } from './season.js';
import { $, esc, api, toast, fmtTime, img, state, LANGUAGES, modal, setTheme } from './util.js';

// ---------- helpers ----------

function fmtRuntime(s) {
  if (!s) return '';
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

function fmtSize(b) {
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i > 1 ? 1 : 0)} ${u[i]}`;
}


function initials(t) {
  return esc(String(t || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
}

/** Image with a text placeholder when the server has no artwork. */
function art(item, w, type = 'poster') {
  return `<img loading="lazy" src="${img(item, w, type)}" alt="" onerror="this.remove()"><div class="ph" style="z-index:-1">${initials(item.title)}</div>`;
}

function shape(item) {
  if (item.type === 'episode') return 'landscape';
  if (item.type === 'album' || item.type === 'track') return 'square';
  if (item.type === 'artist') return 'square round';
  return '';
}

function subtitleFor(item) {
  switch (item.type) {
    case 'episode': return `${item.seriesTitle ? esc(item.seriesTitle) + ' · ' : ''}S${item.parentIndex ?? '?'}E${item.index ?? '?'}`;
    case 'season': return item.childCount ? `${item.childCount} episodes` : '';
    case 'series': return [item.year, item.childCount ? `${item.childCount} episodes` : ''].filter(Boolean).join(' · ');
    case 'album': return esc(item.artist || '') + (item.year ? ` · ${item.year}` : '');
    case 'artist': return item.childCount ? `${item.childCount} tracks` : '';
    case 'track': return esc(item.artist || '');
    default: return item.year || '';
  }
}

const QUICK = new Set(['movie', 'episode', 'series', 'season', 'album', 'track']);

export function card(item, { removable = false, wide = false } = {}) {
  const rm = removable ? `<button class="qremove" data-unresume="${item.id}" title="Remove from Continue watching" aria-label="Remove">✕</button>` : '';
  const qp = QUICK.has(item.type) ? `<button class="qplay" data-qplay="${item.id}" data-qtype="${item.type}" title="Play" aria-label="Play ${esc(item.title)}">${UI.play}</button>` : '';
  const pct = item.duration && item.position ? Math.min(100, (item.position / item.duration) * 100) : 0;
  const badge = item.played ? '<span class="seen">✓</span>'
    : item.unplayed && item.type !== 'artist' && item.type !== 'album' ? `<span class="count">${item.unplayed}</span>` : '';
  const land = wide && item.type === 'movie'; // movies on a landscape row use their backdrop, so they line up with episodes
  return `<a class="card ${land ? 'landscape' : shape(item)}" href="#/item/${item.id}">
    <div class="art">${art(item, land || item.type === 'episode' ? 480 : 320, land && item.hasBackdrop ? 'backdrop' : 'poster')}${badge}${qp}${rm}${pct ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>
    <div class="t" title="${esc(item.title)}">${esc(item.title)}</div>
    <div class="s">${item.note ? esc(item.note) : [subtitleFor(item), removable && pct && item.duration - item.position >= 60 ? `${fmtRuntime(item.duration - item.position)} left` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</div>
  </a>`;
}

// ---------- app state + shell ----------

const view = () => $('#view');

function setShell(show) {
  $('#sidebar').hidden = !show;
  $('#topbar').hidden = !show;
  document.body.classList.toggle('bare', !show);
}

/** Line icons for the menu (24×24, drawn in the text colour). */
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONS = {
  home: icon('<path d="M4 11.2 12 4l8 7.2V20h-5.5v-5.5h-5V20H4z"/>'),
  playlists: icon('<path d="M4 6h16M4 11h16M4 16h8M16 14.5v5l4-2.5z"/>'),
  favorites: icon('<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>'),
  history: icon('<path d="M4.5 8.5A8.3 8.3 0 1 1 3.7 12M4 4.5v4h4M12 7.5V12l3 2"/>'),
  movies: icon('<path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9.7h4M4 14.3h4M16 9.7h4M16 14.3h4"/>'),
  tv: icon('<path d="M3.5 6h17v11h-17zM8.5 20.5h7"/>'),
  music: icon('<path d="M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z"/>'),
  dashboard: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4"/>'),
};

/** Icons on buttons, in the same hand as the menu. */
const ui = (d, cls = '') => icon(d).replace('<svg', `<svg class="ui ${cls}"`);
const UI = {
  play: ui('<path d="M6.5 3.8v16.4L20 12z"/>', 'filled'),
  restart: ui('<path d="M4.5 8.5A8.3 8.3 0 1 1 3.7 12M4 4.5v4h4"/>'),
  heart: ui('<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>'),
  list: ui('<path d="M4 6h16M4 11h10M4 16h7M17.5 12.5v8M13.5 16.5h8"/>'),
  queue: ui('<path d="M4 6h16M4 11h16M4 16h8M16 14.5v5l4-2.5z"/>'),
  shuffle: ui('<path d="M3.5 7H7l9.5 10h4M3.5 17H7l2.8-3M13.6 10l2.9-3h4M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5"/>'),
  check: ui('<path d="m5 12.5 4.7 4.7L19.5 7"/>'),
  more: ui('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>'),
  left: ui('<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>'),
  right: ui('<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>'),
};

function renderNav() {
  const r = location.hash || '#/';
  const link = (href, ico, label, extra = '') => `<a href="${href}" class="${r === href || (href !== '#/' && r.startsWith(href + '/')) || r.startsWith(href + '?') ? 'active' : ''}"><span class="ico">${ico}</span>${esc(label)}${extra}</a>`;
  $('#nav').innerHTML = [
    link('#/', ICONS.home, 'Home'),
    link('#/playlists', ICONS.playlists, 'Playlists'),
    link('#/favorites', ICONS.favorites, 'Favorites'),
    link('#/history', ICONS.history, 'History'),
    state.libraries.length ? '<div class="section">Libraries</div>' : '',
    ...state.libraries.map((l) => link(`#/library/${l.id}`, ICONS[l.type], l.name)),
    state.me?.isAdmin ? '<div class="section">Server</div>' + link('#/admin', ICONS.dashboard, 'Dashboard', state.update?.available ? ' <span class="nav-badge" title="An update is available">Update</span>' : '') : '',
  ].join('');
  // Phones: the places people go most, within reach of a thumb. The rest is behind "More".
  const tab = (href, ico, label) => link(href, ico, label).replace(/<span class="ico">(.*?)<\/span>(.*)<\/a>/, '$1<span>$2</span></a>');
  $('#tabbar').innerHTML = tab('#/', ICONS.home, 'Home') + state.libraries.slice(0, 3).map((l) => tab(`#/library/${l.id}`, ICONS[l.type], l.name)).join('')
    + `<button type="button" id="more-btn" aria-label="More pages">${icon('<path d="M4 7h16M4 12h16M4 17h16"/>')}<span>More</span></button>`;
  const me = state.me;
  document.body.classList.toggle('kid', !!me?.kid);
  $('#side-foot').innerHTML = me
    ? `<a href="#/account" class="me-link" title="Account and playback settings">${avatarHtml({ ...me, name: me.displayName }, 'sm')}<span class="me-name">${esc(me.displayName || me.username)}</span>${me.kid ? '<span class="badge kids">Kids</span>' : ''}</a>
       <div class="foot-row"><a href="#/profiles" title="Switch to another profile">${me.profileCount > 1 ? 'Switch profile' : 'Profiles'}</a><a href="#" id="logout">Sign out</a></div>`
    : '';
  const lo = $('#logout');
  if (lo) lo.onclick = async (e) => {
    e.preventDefault();
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    music.stop();
    state.me = null;
    location.hash = '#/login';
  };
}

async function loadLibraries() {
  state.libraries = await api('/api/libraries');
  // Admins see a notice in the menu when a new version of Silo is out.
  if (state.me?.isAdmin && !state.update) api('/api/update').then((u) => { state.update = u; if (u.available) renderNav(); }).catch(() => {});
}

// ---------- views ----------

/** Placeholder cards shown while a page loads, so the layout doesn't jump. */
function skeleton(kind = 'grid') {
  const cards = (n, cls = '') => Array.from({ length: n }, () => `<div class="card sk ${cls}"><div class="art"></div><div class="t"></div><div class="s"></div></div>`).join('');
  if (kind === 'home') return `<div class="spot sk"></div><h2 class="sk-h"></h2><div class="shelf">${cards(8)}</div><h2 class="sk-h"></h2><div class="shelf">${cards(8)}</div>`;
  if (kind === 'item') return '<section class="hero sk"><div class="poster"><div class="card sk"><div class="art"></div></div></div><div class="info"><div class="sk-line w40"></div><div class="sk-line w70"></div><div class="sk-line w90"></div></div></section>';
  return `<div class="sk-h" style="width:220px;height:34px;margin:6px 0 22px"></div><div class="grid">${cards(18)}</div>`;
}

/** Start playback straight from a card: movies/episodes play, shows resume, albums play in order. */
async function quickPlay(id, type) {
  try {
    if (type === 'album' || type === 'track') {
      const tracks = await api(`/api/items/${id}/tracks`);
      return music.play(tracks, 0);
    }
    if (type === 'series' || type === 'season') {
      const it = await api(`/api/items/${id}`);
      const next = type === 'series' ? it.nextUp : it.children?.find((c) => !c.played) || it.children?.[0];
      if (!next) return toast('Nothing left to play here');
      return playItem(next.id);
    }
    return playItem(id);
  } catch (e) { toast(e.message, true); }
}
document.addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-unresume]');
  if (rm) {
    e.preventDefault();
    e.stopPropagation();
    const c = rm.closest('.card');
    try {
      await api(`/api/items/${rm.dataset.unresume}/progress`, { method: 'DELETE' });
      const shelfEl = c.parentElement;
      c.remove();
      if (!shelfEl.children.length) { shelfEl.previousElementSibling?.remove(); shelfEl.remove(); }
      toast('Removed from Continue watching');
    } catch (err) { toast(err.message, true); }
    return;
  }
  const b = e.target.closest('[data-qplay]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  quickPlay(Number(b.dataset.qplay), b.dataset.qtype);
}, true);

/** Who is signed in, and today's theme. */
async function loadMe() {
  state.me = await api('/api/me');
  state.meAt = Date.now();
  setTheme(state.me.theme);
}

function authView(kind) {
  setShell(false);
  const setup = kind === 'setup';
  view().innerHTML = `<div class="auth"><form class="panel" id="auth-form">
    <div class="brand"><img src="/logo.svg" alt=""><span>Silo</span></div>
    ${setup ? '<p class="muted small" style="margin-top:0">Welcome! Create the administrator account to get started.</p>' : ''}
    <label class="field">Username<input type="text" name="username" autocomplete="username" required autofocus></label>
    <label class="field">Password<input type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required></label>
    ${setup ? '<label class="field">Confirm password<input type="password" name="confirm" autocomplete="new-password" required></label>' : ''}
    <div class="error" id="auth-err"></div>
    <button class="btn primary" type="submit">${setup ? 'Create account' : 'Sign in'}</button>
  </form></div>`;
  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (setup && f.get('password') !== f.get('confirm')) { $('#auth-err').textContent = 'Passwords do not match'; return; }
    try {
      const r = await api(setup ? '/api/setup' : '/api/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
      await loadMe();
      state.status.setupRequired = false;
      await loadLibraries();
      state.justSignedIn = r.profiles > 0;
      location.hash = setup ? '#/admin' : r.profiles > 0 ? '#/profiles' : '#/';
    } catch (err) {
      $('#auth-err').textContent = err.message;
    }
  };
}

function shelf(title, items, href, wide, opts) {
  if (!items?.length) return '';
  return `<h2>${esc(title)} ${href ? `<a class="more" href="${href}">See all</a>` : ''}<span class="nudge"><button data-nudge="-1" aria-label="Scroll back" disabled>${UI.left}</button><button data-nudge="1" aria-label="Scroll on">${UI.right}</button></span></h2>
    <div class="shelf ${wide ? 'wide' : ''}">${items.map((i) => card(i, opts)).join('')}</div>`;
}

/** Arrows beside a row's title, shown when the row is wider than the window. */
function sizeShelf(s) {
  const h = s.previousElementSibling;
  if (!h?.querySelector('[data-nudge]')) return;
  h.classList.toggle('scrolls', s.scrollWidth > s.clientWidth + 8);
  h.querySelector('[data-nudge="-1"]').disabled = s.scrollLeft < 8;
  h.querySelector('[data-nudge="1"]').disabled = s.scrollLeft + s.clientWidth > s.scrollWidth - 8;
}
const sizeShelves = () => document.querySelectorAll('#view .shelf').forEach(sizeShelf);
document.addEventListener('scroll', (e) => {
  if (e.target === document) document.body.classList.toggle('scrolled', window.scrollY > 24);
  else if (e.target.classList?.contains('shelf')) sizeShelf(e.target);
}, { capture: true, passive: true });
window.addEventListener('resize', sizeShelves);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nudge]');
  if (!b) return;
  const s = b.closest('h2').nextElementSibling;
  s.scrollBy({ left: Number(b.dataset.nudge) * s.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

/** "2018 documentary series", "2019 thriller". */
function describe(it) {
  const g = (it.genres || '').split(/[,;/]\s*/)[0].trim();
  const kind = it.type === 'series' ? 'series' : 'movie';
  return [it.year, g ? (/sci-fi|tv|[A-Z]{2}/i.test(g) && !/^[A-Z][a-z]+$/.test(g) ? g : g.toLowerCase()) : '', kind].filter(Boolean).join(' ').replace(/^./, (c) => c.toUpperCase());
}

function spotlight(items) {
  if (!items?.length) return '';
  const slide = (it, i) => `<div class="slide ${i === 0 ? 'on' : ''}" data-i="${i}">
      <div class="bg ${it.hasBackdrop ? '' : 'soft'}" style="background-image:url('${it.hasBackdrop ? img(it, 1600, 'backdrop') : img(it, 400)}')"></div>
      <div class="txt"><h1>${esc(it.title)}</h1><div class="about">${esc(describe(it))}</div><p>${esc(it.overview || '')}</p>
        <div class="row"><button class="btn primary" data-qplay="${it.id}" data-qtype="${it.type}">${UI.play}${it.position > 30 && !it.played ? 'Resume' : 'Play'}</button><a class="btn" href="#/item/${it.id}">More info</a></div></div></div>`;
  return `<section class="spot">${items.map(slide).join('')}${items.length > 1 ? `<div class="reel">${items.map((it, i) => `<button data-dot="${i}" class="${i === 0 ? 'on' : ''}" aria-label="Show ${esc(it.title)}" title="${esc(it.title)}"><img src="${img(it, 160)}" alt="" onerror="this.remove()"></button>`).join('')}</div>` : ''}</section>`;
}

let spotTimer;
function runSpotlight() {
  clearInterval(spotTimer);
  const root = $('.spot');
  if (!root) return;
  const slides = [...root.querySelectorAll('.slide')];
  if (slides.length < 2) return;
  let cur = 0;
  const show = (i) => {
    cur = (i + slides.length) % slides.length;
    slides.forEach((s, k) => s.classList.toggle('on', k === cur));
    root.querySelectorAll('[data-dot]').forEach((d, k) => d.classList.toggle('on', k === cur));
  };
  root.addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) { show(Number(d.dataset.dot)); start(); } });
  const start = () => { clearInterval(spotTimer); spotTimer = setInterval(() => { if (!document.hidden && document.body.contains(root)) show(cur + 1); else if (!document.body.contains(root)) clearInterval(spotTimer); }, 9000); };
  start();
}

/** Snow, petals, leaves… over the picture on Home. */
function playSeason() {
  const home = !(location.hash.slice(1).split('?')[0].replace('/', ''));
  seasonMotion(home && state.me.prefs.animations ? $('.spot') || view() : null, state.me.theme?.name);
}

// The season can turn while a page stays open, for days on some screens: look again every hour, and on coming back to it.
const followSeason = () => {
  if (!state.me || document.hidden || Date.now() - state.meAt < 3600_000) return;
  const before = state.me.theme?.name;
  loadMe().then(() => { if (state.me.theme?.name !== before) playSeason(); }).catch(() => {});
};
setInterval(followSeason, 5 * 60_000);
document.addEventListener('visibilitychange', followSeason);

async function homeView(live) {
  const data = await api('/api/home');
  if (!live()) return;
  const parts = [spotlight(data.spotlight)];
  if (!state.libraries.length) {
    parts.push(`<h1>Welcome to Silo</h1><div class="empty">No libraries yet.${state.me.isAdmin
      ? '<br><a class="btn primary" href="#/admin">Add a library</a>' : ' Ask your server admin to add one.'}</div>`);
  }
  parts.push(shelf('Continue watching', data.resume, '#/history', true, { removable: true, wide: true }));
  parts.push(shelf('Next up', data.nextUp, null, true));
  parts.push(shelf('Favorites', data.favorites, '#/favorites', false));
  for (const l of data.latest) {
    parts.push(shelf(`Recently added in ${l.name}`, l.items, `#/library/${l.id}?sort=added`, false));
  }
  view().innerHTML = parts.join('') || '<div class="empty">Nothing here yet. Libraries are still scanning.</div>';
  runSpotlight();
  sizeShelves();
  playSeason();
}

const LIB_TABS = {
  movies: [['movie', 'Movies']],
  tv: [['series', 'Shows']],
  music: [['artist', 'Artists'], ['album', 'Albums']],
};

let libObserver = null;
const remembered = (k) => { try { return localStorage.getItem(`silo.${k}`); } catch { return null; } };
const remember = (k, v) => { try { localStorage.setItem(`silo.${k}`, v); } catch { /* private window */ } };
async function libraryView(id, params, live) {
  const lib = state.libraries.find((l) => l.id === Number(id)) || (await loadLibraries(), state.libraries.find((l) => l.id === Number(id)));
  if (!lib) { view().innerHTML = '<div class="empty">Library not found.</div>'; return; }
  let tabs = LIB_TABS[lib.type];
  const [collections, genres] = await Promise.all([
    lib.type === 'movies' ? api(`/api/libraries/${lib.id}/collections`).catch(() => []) : [],
    api(`/api/libraries/${lib.id}/genres`).catch(() => []),
  ]);
  if (!live()) return;
  if (collections.length) tabs = [...tabs, ['collection', 'Collections']];
  const type = params.get('type') || tabs[0][0];
  const collection = params.get('collection') || '';
  if (type === 'collection') {
    view().innerHTML = `<h1>${esc(lib.name)}</h1><div class="tabs">${tabs.map(([t, l]) => `<a href="#/library/${lib.id}?type=${t}" class="${t === type ? 'active' : ''}">${l}</a>`).join('')}</div>
      <div class="grid">${collections.map((c) => `<a class="card" href="#/library/${lib.id}?type=movie&sort=oldest&collection=${encodeURIComponent(c.name)}">
        <div class="art">${art({ id: c.coverId, title: c.name }, 320)}<span class="count">${c.count}</span></div>
        <div class="t" title="${esc(c.name)}">${esc(c.name)}</div><div class="s">${c.yearFrom && c.yearTo && c.yearFrom !== c.yearTo ? `${c.yearFrom}–${c.yearTo}` : c.yearFrom || '&nbsp;'}</div></a>`).join('')}</div>`;
    return;
  }
  // The last order picked in this library, unless the link asks for one.
  const sort = params.get('sort') || (collection ? 'oldest' : remembered(`sort.${lib.id}`)) || 'title';
  const genre = params.get('genre') || '';
  const watched = params.get('watched') || '';
  const filter = params.get('q') || '';
  const base = () => Object.fromEntries(Object.entries({ type, sort, q: filter, genre, watched, collection }).filter(([, v]) => v));
  const qs = (o) => '?' + new URLSearchParams({ ...base(), ...o });
  const canWatch = lib.type !== 'music';
  view().innerHTML = `<div class="row lib-bar"><h1>${collection ? `<a href="#/library/${lib.id}?type=collection" class="muted" title="All collections">‹</a> ${esc(collection)}` : esc(lib.name)} <span class="lib-count" id="lib-count"></span></h1><span class="spacer"></span>
      ${canWatch ? '<button class="btn" id="lib-surprise" title="Open something you haven’t watched, picked at random (follows the genre filter)">Surprise me</button>' : ''}
      <input type="search" id="lib-filter" placeholder="Filter" value="${esc(filter)}">
      ${genres.length ? `<select id="lib-genre"><option value="">All genres</option>${genres.map((g) => `<option value="${esc(g.name)}" ${g.name === genre ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>` : ''}
      ${`<select id="lib-watched">${[['', 'Any status'], ...(canWatch ? [['unwatched', 'Unwatched'], ['watched', 'Watched']] : []), ['favorites', '♥ Favorites']].map(([v, l]) => `<option value="${v}" ${v === watched ? 'selected' : ''}>${l}</option>`).join('')}</select>`}
      <select id="lib-sort">${[['title', 'A–Z'], ['added', 'Recently added'], ['year', 'Newest'], ['oldest', 'Oldest'], ['rating', 'Rating'], ['random', 'Random']]
        .map(([v, l]) => `<option value="${v}" ${v === sort ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${tabs.length > 1 && !collection ? `<div class="tabs">${tabs.map(([t, l]) => `<a href="#/library/${lib.id}${t === 'collection' ? '?type=collection' : qs({ type: t })}" class="${t === type ? 'active' : ''}">${l}</a>`).join('')}</div>` : '<div style="height:14px"></div>'}
    <div class="grid" id="lib-grid"></div><div id="lib-more" style="text-align:center;margin-top:24px"></div>`;
  if ($('#lib-surprise')) $('#lib-surprise').onclick = async () => {
    const p = new URLSearchParams({ type, sort: 'random', limit: 1, watched: 'unwatched', ...(genre ? { genre } : {}), ...(collection ? { collection } : {}) });
    try {
      const { items } = await api(`/api/libraries/${lib.id}/items?${p}`);
      if (items.length) location.hash = `#/item/${items[0].id}`;
      else toast(genre ? `You’ve watched everything in ${genre}` : 'You’ve watched everything here');
    } catch (e) { toast(e.message, true); }
  };
  $('#lib-sort').onchange = (e) => { remember(`sort.${lib.id}`, e.target.value); location.hash = `#/library/${lib.id}${qs({ sort: e.target.value })}`; };
  if ($('#lib-genre')) $('#lib-genre').onchange = (e) => { const o = base(); delete o.genre; if (e.target.value) o.genre = e.target.value; location.hash = `#/library/${lib.id}?${new URLSearchParams(o)}`; };
  if ($('#lib-watched')) $('#lib-watched').onchange = (e) => { const o = base(); delete o.watched; if (e.target.value) o.watched = e.target.value; location.hash = `#/library/${lib.id}?${new URLSearchParams(o)}`; };
  let ft;
  $('#lib-filter').oninput = (e) => {
    clearTimeout(ft);
    ft = setTimeout(() => {
      const p = new URLSearchParams({ ...base() });
      p.delete('q');
      if (e.target.value) p.set('q', e.target.value);
      history.replaceState(history.state, '', `#/library/${lib.id}?${p}`);
      lastHash = location.hash;
      load(0, true).catch((err) => toast(err.message, true));
    }, 250);
  };
  let offset = 0;
  let seq = 0;
  const load = async (off, reset, limit = 120) => {
    const mine = ++seq;
    const f = $('#lib-filter').value;
    const p = new URLSearchParams({ ...base(), offset: off, limit });
    p.delete('q');
    if (watched === 'favorites') { p.delete('watched'); p.set('favorites', '1'); }
    if (f) p.set('q', f);
    let data;
    try { data = await api(`/api/libraries/${lib.id}/items?${p}`); } finally { if (mine === seq) loading = false; }
    const grid = $('#lib-grid');
    // A newer filter or page was asked for meanwhile, or the person moved on.
    if (!grid || mine !== seq || !live()) return;
    $('#lib-count').textContent = data.total ? data.total.toLocaleString() : '';
    if (reset) grid.innerHTML = '';
    grid.insertAdjacentHTML('beforeend', data.items.map(card).join(''));
    offset = off + data.items.length;
    grid.className = data.total ? 'grid' : 'empty';
    if (!data.total) grid.innerHTML = `${f ? 'No matches.' : watched === 'favorites' ? 'No favorites here yet. Use the ♡ button on anything you love.' : watched || genre ? 'Nothing matches these filters.' : 'This library is empty. If you just added it, the scan may still be running.'}`;
    $('#lib-more').innerHTML = offset < data.total ? '<button class="btn">Load more</button>' : '';
    const b = $('#lib-more button');
    if (b) b.onclick = () => load(offset).catch((err) => toast(err.message, true));
    state.loaded = offset;
  };
  // Endless scrolling: fetch the next page as the bottom of the grid comes into view.
  let loading = false;
  libObserver?.disconnect();
  libObserver = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && !loading && $('#lib-more button')) { loading = true; load(offset).catch(() => {}); }
  }, { rootMargin: '800px' });
  libObserver.observe($('#lib-more'));
  // Coming back to this page: load as many as before, so the scroll position still exists.
  await load(0, true, Math.min(1000, Math.max(120, state.restore?.loaded || 0)));
}

function heroMeta(item) {
  const bits = [];
  if (item.year) bits.push(item.year);
  if (item.duration && item.type !== 'track') bits.push(fmtRuntime(item.duration));
  if (item.contentRating) bits.push(esc(item.contentRating));
  if (item.rating) bits.push(`<span class="star" title="Rating out of 10">★ ${item.rating.toFixed(1)}</span>`);
  if (item.height) bits.push(`<span class="q">${item.height >= 2000 ? '4K' : item.height >= 1000 ? '1080p' : item.height >= 700 ? '720p' : 'SD'}</span>`);
  if (item.played) bits.push('<span style="color:var(--ok)">✓ Watched</span>');
  const genres = (item.genres || '').split(/[,;/]\s*/).filter(Boolean).slice(0, 3).map((g) => (['movie', 'series'].includes(item.type) && item.library
    ? `<a href="#/library/${item.library.id}?genre=${encodeURIComponent(g.trim())}" title="More ${esc(g)}">${esc(g)}</a>` : esc(g))).join(', ');
  if (genres) bits.push(genres);
  return bits.length ? `<div class="meta">${bits.map((b) => `<span>${b}</span>`).join('')}</div>` : '';
}

function crumbs(item) {
  const links = [];
  if (item.library) links.push(`<a href="#/library/${item.library.id}">${esc(item.library.name)}</a>`);
  for (const a of item.ancestors || []) links.push(`<a href="#/item/${a.id}">${esc(a.title)}</a>`);
  return `<div class="crumbs">${links.join('<span>›</span>')}</div>`;
}

const CONTAINERS = [[/mp4|mov/, 'MP4'], [/matroska/, 'MKV'], [/webm/, 'WebM'], [/avi/, 'AVI'], [/mpegts/, 'MPEG-TS'], [/^mp3$/, 'MP3'], [/flac/, 'FLAC'], [/ogg/, 'Ogg'], [/wav/, 'WAV']];
const CODECS = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', mpeg2video: 'MPEG-2', aac: 'AAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', truehd: 'Dolby TrueHD', dts: 'DTS', mp3: 'MP3', flac: 'FLAC', opus: 'Opus', vorbis: 'Vorbis' };
const containerName = (c) => (c ? (CONTAINERS.find(([re]) => re.test(c))?.[1] || c.split(',')[0].toUpperCase()) : null);
const codecName = (c) => (c ? CODECS[c] || c.toUpperCase() : null);

function techInfo(item) {
  if (!state.me.isAdmin || !item.path) return '';
  const how = { direct: 'plays as it is', remux: 'repackaged while playing', transcode: 'converted while playing' }[item.playback?.mode];
  const sum = [fmtSize(item.size), containerName(item.container), how].filter(Boolean).join(', ');
  const bits = [[codecName(item.videoCodec), item.width && `${item.width}×${item.height}`].filter(Boolean).join(' '), codecName(item.audioCodec), item.bitrate && `${(item.bitrate / 1e6).toFixed(1)} Mbps`].filter(Boolean).join(', ');
  return `<details class="tech"><summary>File: ${esc(sum)}</summary><div>${esc(bits)}</div><div>${esc(item.path)}</div></details>`;
}

function episodesHtml(eps) {
  return `<div class="episodes">${eps.map((e) => `
      <div class="ep"><a class="art" href="#/item/${e.id}">${art(e, 400)}${e.played ? '<span class="seen">✓</span>' : ''}<button class="qplay" data-play="${e.id}" aria-label="Play ${esc(e.title)}">${UI.play}</button>
        ${e.position && e.duration && !e.played ? `<div class="bar" style="position:absolute;left:0;right:0;bottom:0;height:4px;background:#0008"><i style="display:block;height:100%;background:var(--accent);width:${Math.min(100, (e.position / e.duration) * 100)}%"></i></div>` : ''}</a>
        <div><a href="#/item/${e.id}" class="t">${e.index != null ? `${e.index}. ` : ''}${esc(e.title)}</a>
          <div class="muted small">${fmtRuntime(e.duration)}</div>${e.overview ? `<p class="ov">${esc(e.overview)}</p>` : ''}</div>
        <div class="act"><button class="btn sm" data-play="${e.id}">${UI.play}Play</button></div></div>`).join('')}</div>`;
}

async function itemView(id, live) {
  const item = await api(`/api/items/${id}`);
  if (!live()) return;
  const isVideo = item.type === 'movie' || item.type === 'episode';
  const sq = ['album', 'artist', 'track'].includes(item.type);
  const actions = [];
  if (isVideo) {
    const resume = item.position > 30 && !item.played;
    actions.push(`<button class="btn primary" data-act="play">${UI.play}${resume ? `Resume from ${fmtTime(item.position)}` : 'Play'}</button>`);
    if (resume) actions.push('<button class="btn second" data-act="restart">Play from start</button>');
  }
  if (item.type === 'series' && item.nextUp) {
    actions.push(`<a class="btn primary" href="#/item/${item.nextUp.id}" data-play="${item.nextUp.id}">${UI.play}${item.nextUp.position > 30 ? 'Resume' : 'Play'} S${item.nextUp.parentIndex}E${item.nextUp.index}</a>`);
  }
  if (item.type === 'season' && item.children?.length) {
    const nx = item.children.find((c) => !c.played) || item.children[0];
    actions.push(`<button class="btn primary" data-play="${nx.id}">${UI.play}Play E${nx.index ?? ''}</button>`);
  }
  if (item.type === 'album' || item.type === 'artist') {
    actions.push(`<button class="btn primary" data-act="playall">${UI.play}Play</button><button class="btn act" data-act="shuffle">${UI.shuffle}Shuffle</button><button class="btn act" data-act="queue">${UI.queue}Queue</button>`);
  }
  actions.push(`<button class="btn act fav ${item.favorite ? 'on' : ''}" data-act="favorite" title="${item.favorite ? 'Remove from favorites' : 'Add to favorites'}">${UI.heart}Favorite</button>`);
  actions.push(`<button class="btn act" data-act="playlist" title="Add to a playlist">${UI.list}Playlist</button>`);
  if (item.type !== 'artist' && item.type !== 'album' && item.type !== 'track') {
    const watched = item.played || (item.childCount && !item.unplayed);
    actions.push(`<button class="btn act" data-act="toggle-played" title="${watched ? 'Mark unwatched' : 'Mark watched'}">${UI.check}${watched ? 'Unwatch' : 'Watched'}</button>`);
  }
  const more = [];
  if (isVideo || item.type === 'track') more.push(`<a href="/api/items/${item.id}/stream?download=1" download title="Download the original file">Download</a>`);
  if (state.me.isAdmin && item.type !== 'track') more.push(`<button data-act="edit" title="Edit title, details and artwork">Edit details${item.edited?.length ? ' <span class="badge">edited</span>' : ''}</button>`);
  if (state.me.isAdmin && (item.type === 'movie' || item.type === 'series')) more.push('<button data-act="artwork">Artwork and match</button><button data-act="refresh" title="Look up metadata online">Refresh details</button>');
  if (state.me.isAdmin && item.type === 'season') more.push('<button data-act="artwork">Choose artwork</button>');
  if (item.copies) more.push(...item.copies.filter((c) => c.id !== item.id).map((c) => `<a href="#/item/${c.id}">Other copy: ${c.height ? `${c.height}p` : esc(c.file)}${c.size ? ` · ${(c.size / 1e9).toFixed(1)} GB` : ''}</a>`));
  if (more.length) actions.push(`<details class="more"><summary class="btn act" title="More" aria-label="More">${UI.more}<span>More</span></summary><div class="panel">${more.join('')}</div></details>`);

  let body = '';
  // A show with one season lists its episodes right on the show page.
  if (item.type === 'series' && item.children?.length === 1) {
    const season = await api(`/api/items/${item.children[0].id}`).catch(() => null);
    if (season?.children?.length) body = `<h2>${esc(season.title)}</h2>${episodesHtml(season.children)}`;
  }
  if (body) {
    // already filled
  } else if (item.type === 'series' || item.type === 'artist') {
    body = `<h2>${item.type === 'series' ? 'Seasons' : 'Albums'}</h2><div class="grid">${item.children.map(card).join('')}</div>`;
  } else if (item.type === 'season') {
    body = `<h2>Episodes</h2>${episodesHtml(item.children)}`;
  } else if (item.type === 'album') {
    const discs = new Set(item.children.map((t) => t.parentIndex || 1));
    let lastDisc = null;
    body = `<table class="tracks"><tbody>${item.children.map((t, i) => {
      let head = '';
      if (discs.size > 1 && t.parentIndex !== lastDisc) { lastDisc = t.parentIndex; head = `<tr class="disc"><td colspan="4">Disc ${t.parentIndex || 1}</td></tr>`; }
      return `${head}<tr data-idx="${i}" data-id="${t.id}"><td class="n">${t.index ?? ''}</td><td>${esc(t.title)}${t.artist && t.artist !== item.artist ? `<div class="muted small">${esc(t.artist)}</div>` : ''}</td>
        <td class="d">${fmtTime(t.duration)}</td><td class="a"><div><button class="icon-btn fav ${t.favorite ? 'on' : ''}" data-fav="${t.id}" title="Favorite" aria-label="Favorite">${UI.heart}</button>
          <details class="more"><summary class="icon-btn" title="More" aria-label="More for ${esc(t.title)}">${UI.more}</summary><div class="panel"><button data-playnext="${i}">Play next</button><button data-enqueue="${i}">Add to queue</button><button data-addpl="${t.id}">Add to a playlist</button></div></details></div></td></tr>`;
    }).join('')}</tbody></table>`;
  } else if (item.type === 'episode' && item.next) {
    body = `<h2>Next episode</h2><div class="shelf wide">${card({ ...item.next, seriesTitle: item.seriesTitle })}</div>`;
  }

  if (!live()) return;
  const sub = item.type === 'episode' ? `<div class="muted">S${item.parentIndex}E${item.index}${item.seriesTitle ? ` · <a href="#/item/${item.ancestors[0].id}">${esc(item.seriesTitle)}</a>` : ''}</div>`
    : item.type === 'album' ? `<div class="muted">${item.ancestors[0] ? `<a href="#/item/${item.ancestors[0].id}">${esc(item.artist || item.ancestors[0].title)}</a>` : esc(item.artist || '')}${item.childCount ? `, ${item.childCount} tracks` : ''}</div>` : '';
  const useBackdrop = item.hasBackdrop && !sq;
  const backdropSrc = useBackdrop ? img(item, 1280, 'backdrop') : img(item, 400);
  view().innerHTML = `<section class="hero ${useBackdrop ? '' : 'short'}"><div class="bg ${useBackdrop ? '' : 'soft'}" style="background-image:url('${backdropSrc}')"></div>
      <div class="poster ${item.type === 'episode' ? 'landscape' : ''} ${sq ? 'square' : ''}"><div class="card ${shape(item)}"><div class="art">${art(item, 480)}</div></div></div>
      <div class="info"><div class="head">${crumbs(item)}<h1 class="${item.title.length > 36 ? 'long' : ''}">${esc(item.title)}</h1>${sub}${heroMeta(item)}</div>
        ${item.overview ? `<p class="overview">${esc(item.overview)}</p>` : ''}
        ${item.people?.length ? `<p class="cast muted">With ${item.people.slice(0, 8).map((n) => `<a href="#/search?q=${encodeURIComponent(n)}">${esc(n)}</a>`).join(', ')}</p>` : ''}
        <div class="row acts">${actions.join('')}</div>${techInfo(item)}</div></section>${body}<div id="similar"></div>`;
  if (item.type === 'movie' || item.type === 'series') {
    // Loaded after the page itself, so it never slows it down.
    api(`/api/items/${item.id}/similar`).then(({ items }) => { const box = $('#similar'); if (box && live()) { box.innerHTML = shelf('More like this', items); sizeShelves(); } }).catch(() => {});
  }

  view().onclick = async (e) => {
    const playBtn = e.target.closest('[data-play]');
    if (playBtn) { e.preventDefault(); return playItem(Number(playBtn.dataset.play)); }
    const apl = e.target.closest('[data-addpl]');
    if (apl) { e.stopPropagation(); const t = item.children.find((c) => c.id === Number(apl.dataset.addpl)); return addToPlaylistDialog([t.id], t.title); }
    const fav = e.target.closest('[data-fav]');
    if (fav) {
      e.stopPropagation();
      const t = item.children.find((c) => c.id === Number(fav.dataset.fav));
      t.favorite = await toggleFavorite(t);
      fav.classList.toggle('on', t.favorite);
      return;
    }
    const pn = e.target.closest('[data-playnext]');
    if (pn) { e.stopPropagation(); const t = item.children[Number(pn.dataset.playnext)]; music.playNext([{ ...t, album: item.title, albumId: item.id }]); return toast(`Playing ${t.title} next`); }
    const enq = e.target.closest('[data-enqueue]');
    if (enq) { e.stopPropagation(); const t = item.children[Number(enq.dataset.enqueue)]; music.enqueue([{ ...t, album: item.title, albumId: item.id }]); return toast('Added to queue'); }
    if (e.target.closest('details.more, .acts details')) { if (!e.target.closest('[data-act]')) return; }
    const row = e.target.closest('tr[data-idx]');
    if (row && item.type === 'album') {
      const tracks = await api(`/api/items/${item.id}/tracks`);
      return music.play(tracks, Number(row.dataset.idx));
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    try {
      if (act === 'play') openVideo(item, { start: item.played ? 0 : item.position || 0 });
      if (act === 'restart') openVideo(item, { start: 0 });
      if (act === 'playall' || act === 'shuffle' || act === 'queue') {
        let tracks = await api(`/api/items/${item.id}/tracks`);
        if (act === 'shuffle') tracks = tracks.map((t) => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
        if (act === 'queue') { music.enqueue(tracks); toast(`Queued ${tracks.length} tracks`); } else music.play(tracks, 0);
      }
      if (act === 'toggle-played') {
        const watched = item.played || (item.childCount && !item.unplayed);
        await api(`/api/items/${item.id}/played`, { method: 'POST', body: { played: !watched } });
        router();
      }
      if (act === 'playlist') return addToPlaylistDialog([item.id], item.title);
      if (act === 'edit') return editDialog(item);
      if (act === 'artwork') return artworkDialog(item, router);
      if (act === 'favorite') {
        item.favorite = await toggleFavorite(item);
        const b = e.target.closest('[data-act]');
        b.classList.toggle('on', item.favorite);
        b.title = item.favorite ? 'Remove from favorites' : 'Add to favorites';
      }
      if (act === 'refresh') {
        toast('Looking up metadata…');
        const res = await api(`/api/items/${item.id}/refresh`, { method: 'POST' });
        if (!res.found) { toast('Not found online. Pick it by hand under “Artwork and match”.', true); return; }
        router();
      }
    } catch (err) { toast(err.message, true); }
  };
  if (item.type === 'album') music.highlight();
}

/** Admin: fix a title, year, plot, genres or rating, and set your own poster or backdrop. Edits survive rescans. */
function editDialog(item) {
  const hasYear = !['season', 'episode'].includes(item.type);
  const box = (type, label) => `<div class="art-pick" data-type="${type}">
      <div class="thumb ${type}"><img src="${img(item, type === 'poster' ? 240 : 480, type)}" alt="" onerror="this.style.visibility='hidden'"></div>
      <div><div class="small" style="font-weight:600;margin-bottom:6px">${label}</div>
        <label class="btn sm">Upload…<input type="file" accept="image/jpeg,image/png,image/webp" hidden data-file="${type}"></label>
        <div class="row" style="margin-top:8px;gap:6px"><input type="url" placeholder="or paste an image link" data-url="${type}" style="flex:1;min-width:0"><button type="button" class="btn sm" data-fetch="${type}">Use</button></div></div></div>`;
  const m = modal(`<h3 style="margin-top:0">Edit ${esc(item.title)}</h3>
    <form id="edit-form">
      <label class="field">Title<input name="title" value="${esc(item.title)}" required maxlength="300"></label>
      ${hasYear ? `<div class="row" style="gap:12px"><label class="field" style="flex:1">Year<input name="year" type="number" min="1870" max="2100" value="${item.year ?? ''}"></label>
        <label class="field" style="flex:1">Rating (0–10)<input name="rating" type="number" min="0" max="10" step="0.1" value="${item.rating ?? ''}"></label></div>` : ''}
      ${item.type !== 'season' ? `<label class="field">Genres<input name="genres" value="${esc(item.genres || '')}" placeholder="Drama, Sci-Fi"></label>` : ''}
      ${['movie', 'series'].includes(item.type) ? `<label class="field">Age rating <span class="muted small">(used by kids profiles)</span><input name="contentRating" value="${esc(item.contentRating || '')}" placeholder="e.g. PG-13, TV-Y7, 12" maxlength="20"></label>` : ''}
      ${item.type === 'movie' ? `<label class="field">Collection<input name="collection" value="${esc(item.collection || '')}" placeholder="e.g. The Matrix Collection"></label>` : ''}
      <label class="field">Plot<textarea name="overview" rows="4">${esc(item.overview || '')}</textarea></label>
      <div class="art-row">${box('poster', item.type === 'episode' ? 'Thumbnail' : 'Poster')}${['movie', 'series'].includes(item.type) ? box('backdrop', 'Backdrop') : ''}</div>
      <p class="muted small">Your changes are kept when libraries are rescanned or looked up online.</p>
      <div class="row" style="margin-top:6px">${item.edited?.length ? '<button type="button" class="btn ghost danger" data-reset>Undo all edits</button>' : ''}<span class="spacer"></span>
        <button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
  const f = $('#edit-form', m.el);
  let changedArt = false;
  const sendArt = async (type, body) => {
    try {
      toast('Saving artwork…');
      await api(`/api/items/${item.id}/artwork`, { method: 'POST', body: { type, ...body } });
      changedArt = true;
      $(`.art-pick[data-type="${type}"] img`, m.el).src = `${img(item.id, type === 'poster' ? 240 : 480, type)}&t=${Date.now()}`;
      $(`.art-pick[data-type="${type}"] img`, m.el).style.visibility = '';
      toast('Artwork updated');
    } catch (e) { toast(e.message, true); }
  };
  m.el.addEventListener('change', (e) => {
    const t = e.target.dataset.file;
    const file = e.target.files?.[0];
    if (!t || !file) return;
    if (file.size > 15e6) return toast('Image is too large (15 MB max)', true);
    const rd = new FileReader();
    rd.onload = () => sendArt(t, { data: rd.result });
    rd.readAsDataURL(file);
  });
  m.el.addEventListener('click', async (e) => {
    const fetchT = e.target.closest('[data-fetch]')?.dataset.fetch;
    if (fetchT) { const u = $(`[data-url="${fetchT}"]`, m.el).value.trim(); if (u) sendArt(fetchT, { url: u }); }
    if (e.target.closest('[data-cancel]')) { m.close(); if (changedArt) router(); }
    if (e.target.closest('[data-reset]')) {
      await api(`/api/items/${item.id}/metadata`, { method: 'DELETE' });
      m.close();
      toast('Edits undone. Re-reading the files…');
      setTimeout(router, 1500);
    }
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const body = {};
    for (const [k, v] of Object.entries(d)) {
      const before = k === 'year' || k === 'rating' ? String(item[k] ?? '') : String(item[k] ?? '');
      if (String(v) !== before) body[k] = v;
    }
    try {
      if (Object.keys(body).length) await api(`/api/items/${item.id}/metadata`, { method: 'PUT', body });
      m.close();
      toast('Saved');
      router();
    } catch (err) { toast(err.message, true); }
  };
}

async function toggleFavorite(item) {
  const r = await api(`/api/items/${item.id}/favorite`, { method: 'PUT', body: { favorite: !item.favorite } });
  toast(r.favorite ? `Added “${item.title}” to favorites` : 'Removed from favorites');
  return r.favorite;
}

async function historyView() {
  const dayLabel = (t) => {
    const d = new Date(t);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : diff < 7 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };
  view().innerHTML = '<h1>History</h1><div id="hist"></div><div id="hist-more" style="text-align:center;margin-top:24px"></div>';
  let offset = 0;
  let lastDay = null;
  const load = async () => {
    const { items, more } = await api(`/api/history?offset=${offset}&limit=60`);
    offset += items.length;
    const host = $('#hist');
    if (!host) return;
    if (!offset) host.innerHTML = '<div class="empty">Nothing watched yet. Movies and episodes you play show up here.</div>';
    let html = '';
    let open = false;
    for (const it of items) {
      const day = dayLabel(it.watchedAt);
      if (day !== lastDay) { if (open) html += '</div>'; html += `<h2>${esc(day)}</h2><div class="grid wide">`; open = true; lastDay = day; }
      else if (!open) { html += '<div class="grid wide">'; open = true; }
      html += card(it, { wide: true });
    }
    if (open) html += '</div>';
    host.insertAdjacentHTML('beforeend', html);
    $('#hist-more').innerHTML = more ? '<button class="btn">Show more</button>' : '';
    const b = $('#hist-more button');
    if (b) b.onclick = load;
  };
  await load();
}

async function favoritesView() {
  const { items } = await api('/api/favorites');
  const groups = [['Movies', 'movie'], ['Shows', 'series'], ['Seasons', 'season'], ['Episodes', 'episode'], ['Artists', 'artist'], ['Albums', 'album'], ['Songs', 'track']];
  const html = groups.map(([label, t]) => {
    const list = items.filter((r) => r.type === t);
    if (!list.length) return '';
    if (t === 'track') {
      return `<h2>${label} <button class="btn sm" data-act="play-songs" style="margin-left:8px">▶ Play all</button></h2><table class="tracks"><tbody>${list.map((r) => `<tr data-track="${r.id}"><td>${esc(r.title)}<div class="muted small">${esc(r.artist || '')}</div></td><td class="d">${fmtTime(r.duration)}</td></tr>`).join('')}</tbody></table>`;
    }
    return `<h2>${label}</h2><div class="grid ${t === 'episode' ? 'wide' : ''}">${list.map(card).join('')}</div>`;
  }).join('');
  view().innerHTML = `<h1>Favorites</h1>${html || '<div class="empty">Nothing here yet. Press ♡ on a movie, show, album or song to keep it here.</div>'}`;
  view().onclick = async (e) => {
    if (e.target.closest('[data-act="play-songs"]')) {
      return music.play(items.filter((r) => r.type === 'track'), 0);
    }
    const tr = e.target.closest('[data-track]');
    if (tr) playItem(Number(tr.dataset.track));
  };
}

async function playItem(id) {
  const item = await api(`/api/items/${id}`);
  if (item.type === 'track') return music.play([item], 0);
  openVideo(item, { start: item.played ? 0 : item.position || 0 });
}

async function searchView(params, live) {
  const term = params.get('q') || '';
  if (document.activeElement !== $('#search-input')) $('#search-input').value = term;
  if (!term) { view().innerHTML = '<div class="empty">Type to search.</div>'; return; }
  const { results } = await api(`/api/search?q=${encodeURIComponent(term)}`);
  if (!live()) return; // a newer search is on its way
  const groups = [['Movies', 'movie'], ['Shows', 'series'], ['Episodes', 'episode'], ['Artists', 'artist'], ['Albums', 'album'], ['Songs', 'track']];
  const byTitle = results.filter((r) => !r.matched || r.matched === 'title');
  const other = results.filter((r) => r.matched && r.matched !== 'title');
  const why = { cast: 'cast', genre: 'genre', plot: 'description' };
  const html = groups.map(([label, t]) => {
    const items = byTitle.filter((r) => r.type === t);
    if (!items.length) return '';
    if (t === 'track') {
      return `<h2>${label}</h2><table class="tracks"><tbody>${items.map((r) => `<tr data-track="${r.id}"><td>${esc(r.title)}<div class="muted small">${esc(r.artist || '')}</div></td><td class="d">${fmtTime(r.duration)}</td></tr>`).join('')}</tbody></table>`;
    }
    return `<h2>${label}</h2><div class="grid ${t === 'episode' ? 'wide' : ''}">${items.map(card).join('')}</div>`;
  }).join('') + (other.length ? `<h2>In the cast, genre or description</h2><div class="grid">${other.map((r) => card({ ...r, note: `Matched ${why[r.matched]}` })).join('')}</div>` : '');
  view().innerHTML = `<h1>Results for “${esc(term)}”</h1>${html || '<div class="empty">No results.</div>'}`;
  view().onclick = (e) => {
    const tr = e.target.closest('[data-track]');
    if (tr) playItem(Number(tr.dataset.track));
  };
}

async function accountView() {
  const prefs = state.me.prefs || {};
  const langOpts = (sel, none) => `<option value="">${none}</option>` + LANGUAGES.map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${n}</option>`).join('');
  const modes = [['auto', 'Only when the audio is in another language'], ['always', 'Always'], ['forced', 'Only forced subtitles (signs, foreign dialogue)'], ['off', 'Never']];
  const me = state.me;
  view().innerHTML = `<h1>Account</h1><div class="panels">
  <div class="panel me-panel">${avatarHtml({ ...me, name: me.displayName }, 'lg')}
    <div style="flex:1"><div style="font-weight:600">${esc(me.displayName)}${me.kid ? ' <span class="badge kids">Kids</span>' : ''}</div>
      <div class="muted small">${me.isProfile ? 'Profile' : `Signed in as ${esc(me.username)}`}. History, favorites, playlists and these settings are your own.</div></div>
    <a class="btn sm" href="#/profiles">Profiles</a></div>
  <div class="panel" id="theme-panel"></div>
  <div class="panel"><form id="prefs-form">
    <h3 style="margin-top:0">Playback</h3>
    <label class="field">Preferred audio language<select name="audioLanguage">${langOpts(prefs.audioLanguage, 'The file’s default track')}</select></label>
    <label class="field">Subtitle language<select name="subtitleLanguage">${langOpts(prefs.subtitleLanguage, `Same as audio language${prefs.homeLanguage ? ` (or ${esc(LANGUAGES.find(([c]) => c === prefs.homeLanguage)?.[1] || prefs.homeLanguage)})` : ''}`)}</select></label>
    <label class="field">Show subtitles<select name="subtitleMode">${modes.map(([v, l]) => `<option value="${v}" ${v === (prefs.subtitleMode || 'auto') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="check" style="margin-bottom:12px"><input type="checkbox" name="autoplayNext" ${prefs.autoplayNext === false ? '' : 'checked'}> Play the next episode automatically</label>
    <p class="muted small" style="margin-top:0">The player picks these tracks when a video starts. You can still change them while watching.</p>
    <button class="btn primary">Save</button></form></div>
  <div class="panel">
    <h3 style="margin-top:0">TVs and devices</h3>
    <p class="muted small" style="margin-top:0">Using the Silo app on a Roku? Open it on the TV, and type the code it shows here.</p>
    <a class="btn sm" href="#/link">Enter a TV code</a>
    <div id="device-list" class="device-list" style="margin-top:12px"></div></div>
  ${me.isProfile ? '' : `<div class="panel"><form id="pw-form">
    <h3 style="margin-top:0">Change password</h3>
    <label class="field">Current password<input type="password" name="current" required autocomplete="current-password"></label>
    <label class="field">New password<input type="password" name="password" required autocomplete="new-password"></label>
    <button class="btn primary">Save</button></form></div>`}</div>`;
  const ago = (t) => {
    const m = Math.round((Date.now() - t) / 60_000);
    return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
  };
  const loadDevices = async () => {
    const list = await api('/api/devices');
    $('#device-list').innerHTML = list.length ? list.map((d) => `<div class="row device"><div style="flex:1"><div>${esc(d.name)}</div>
      <div class="muted small">${esc(d.profile)} · used ${ago(d.lastSeen || d.signedInAt)}</div></div>
      <button class="btn sm ghost" data-signout="${d.id}">Sign out</button></div>`).join('') : '<div class="muted small">No TVs are signed in.</div>';
  };
  loadDevices().catch(() => {});
  $('#device-list').onclick = async (e) => {
    const b = e.target.closest('[data-signout]');
    if (!b) return;
    try { await api(`/api/devices/${b.dataset.signout}`, { method: 'DELETE' }); toast('Signed out of that device'); loadDevices(); } catch (err) { toast(err.message, true); }
  };
  const drawThemes = () => {
    const { choice, choices } = state.me.theme;
    $('#theme-panel').innerHTML = `<h3 style="margin-top:0">Theme</h3><div class="themes">${choices.map((t) => `<button type="button" data-theme="${t.id}" aria-pressed="${t.id === choice}" ${t.id === 'auto' ? 'class="auto"' : ''}>${t.id === 'auto' ? '' : `<i style="background-color:${t.bg};${t.id === 'classic' ? 'background-image:url(/logo.svg);background-size:auto 72%;background-position:center' : `background-image:url(/themes/${t.id}.svg)`}"></i>`}${esc(t.label)}</button>`).join('')}</div>
      <label class="check" style="margin-top:14px"><input type="checkbox" id="motion" ${state.me.prefs.animations ? 'checked' : ''}> Animate the season on Home (snow, petals, leaves…)</label>
      <p class="muted small" style="margin-bottom:0">For this profile, on the web and on TVs.</p>`;
  };
  drawThemes();
  $('#theme-panel').onchange = async (e) => {
    try { state.me.prefs = await api('/api/me/prefs', { method: 'PUT', body: { animations: e.target.checked } }); } catch (err) { toast(err.message, true); }
  };
  $('#theme-panel').onclick = async (e) => {
    const b = e.target.closest('[data-theme]');
    if (!b) return;
    try {
      await api('/api/me/prefs', { method: 'PUT', body: { theme: b.dataset.theme } });
      await loadMe();
      drawThemes();
      $(`#theme-panel [data-theme="${b.dataset.theme}"]`).focus();
    } catch (err) { toast(err.message, true); }
  };
  $('#prefs-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      state.me.prefs = await api('/api/me/prefs', { method: 'PUT', body: { ...Object.fromEntries(new FormData(e.target)), autoplayNext: e.target.autoplayNext.checked } });
      toast('Playback preferences saved');
    } catch (err) { toast(err.message, true); }
  };
  if ($('#pw-form')) $('#pw-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/me/password', { method: 'PUT', body: { current: f.get('current'), password: f.get('password') } });
      toast('Password changed');
      e.target.reset();
    } catch (err) { toast(err.message, true); }
  };
}

// Link a TV: the TV shows a 6-letter code, the person types it here while signed in.
function linkView(params) {
  view().innerHTML = `<h1>Link a TV</h1>
  <div class="panel" style="max-width:420px"><form id="link-form">
    <p class="muted" style="margin-top:0">Open Silo on your TV. Type the 6-letter code it shows. The TV will be signed in as <b>${esc(state.me.displayName)}</b>.</p>
    <label class="field">Code<input name="code" required maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false"
      style="font-size:28px;letter-spacing:6px;text-transform:uppercase;text-align:center" value="${esc(params.get('code') || '')}"></label>
    <button class="btn primary">Link TV</button></form></div>`;
  const input = $('#link-form [name=code]');
  input.focus();
  $('#link-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/devices/link', { method: 'POST', body: { code: input.value } });
      view().innerHTML = `<h1>Link a TV</h1><div class="panel" style="max-width:420px"><p style="margin-top:0"><b>${esc(r.device)}</b> is signed in. You can put your phone down and pick up the remote.</p><a class="btn" href="#/account">Done</a></div>`;
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- router ----------

let routeToken = 0;
let lastHash = null;

// Where each page in the back/forward history was scrolled to. Going back returns there; a new page starts at the top.
history.scrollRestoration = 'manual';
const places = new Map(); // history entry number -> { y, loaded }
let entry = null;
let entries = Date.now(); // numbers from before a reload never match
function trackPlace() {
  if (entry !== null) places.set(entry, { y: window.scrollY, loaded: state.loaded });
  const known = history.state?.n;
  if (known === undefined) { entry = ++entries; history.replaceState({ n: entry }, ''); } else entry = known;
  state.loaded = 0;
  state.restore = known === undefined ? null : places.get(known) || null;
}

async function router() {
  const token = ++routeToken;
  const live = () => token === routeToken;
  const again = lastHash === location.hash; // refreshing the page we're on (after playing, editing, marking watched)
  lastHash = location.hash;
  trackPlace();
  document.body.classList.remove('nav-open');
  const hash = location.hash.slice(1) || '/';
  const [pathPart, queryPart] = hash.split('?');
  const params = new URLSearchParams(queryPart || '');
  const seg = pathPart.split('/').filter(Boolean);

  if (!state.status) { state.status = await api('/api/status'); if (!state.me) setTheme(state.status.theme); }
  if (state.status.setupRequired && seg[0] !== 'setup') { location.hash = '#/setup'; return; }
  if (seg[0] === 'setup') {
    if (state.status.setupRequired) state.status = await api('/api/status');
    if (state.status.setupRequired) return authView('setup');
    location.hash = '#/';
    return;
  }
  if (seg[0] === 'login') return authView('login');
  if (!state.me) {
    try { await loadMe(); await loadLibraries(); } catch { return; }
    music.restore(state.me.id);
  }
  if (seg[0] === 'profiles') {
    setShell(false);
    view().onclick = null;
    return profilesView(view(), {
      manage: params.get('manage') === '1',
      onSelected: async (switched) => {
        state.justSignedIn = false;
        if (switched) {
          music.stop();
          await loadMe();
          await loadLibraries();
          music.restore(state.me.id);
        }
        location.hash = '#/';
      },
    }).catch((err) => { view().innerHTML = `<div class="empty">${esc(err.message)}</div>`; });
  }
  setShell(true);
  renderNav();
  view().onclick = null;
  if (!again) {
    view().innerHTML = skeleton(!seg.length ? 'home' : seg[0] === 'item' ? 'item' : 'grid');
    window.scrollTo(0, 0);
  }
  const restore = state.restore;
  if (seg[0] !== 'search') $('#search-input').value = '';
  try {
    if (!seg.length) await homeView(live);
    else if (seg[0] === 'library') await libraryView(seg[1], params, live);
    else if (seg[0] === 'item') await itemView(seg[1], live);
    else if (seg[0] === 'search') await searchView(params, live);
    else if (seg[0] === 'account') await accountView();
    else if (seg[0] === 'link') linkView(params);
    else if (seg[0] === 'playlists') await playlistsView(view());
    else if (seg[0] === 'favorites') await favoritesView();
    else if (seg[0] === 'history') await historyView();
    else if (seg[0] === 'playlist') await playlistView(view(), seg[1]);
    else if (seg[0] === 'admin' && state.me.isAdmin) {
      const { adminView } = await import('./admin.js');
      await adminView(params, { onLibrariesChanged: async () => { await loadLibraries(); renderNav(); } });
    } else view().innerHTML = '<div class="empty">Page not found.</div>';
  } catch (err) {
    if (live()) view().innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
  if (!live()) return;
  sizeShelves();
  if (restore) window.scrollTo(0, restore.y);
  const name = seg.length ? $('#view h1')?.firstChild?.textContent?.trim() : '';
  const label = seg[0] === 'library' ? params.get('collection') || state.libraries.find((l) => l.id === Number(seg[1]))?.name : name;
  document.title = label ? `${label} · Silo` : 'Silo';
}

window.addEventListener('hashchange', router);
if (matchMedia('(hover: hover)').matches) $('#search-input').placeholder += '  ( / )';
// "/" jumps to search from anywhere, like on most sites.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || $('#topbar').hidden || !$('#video-layer').hidden) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || $('.modal-back')) return;
  e.preventDefault();
  $('#search-input').focus();
  $('#search-input').select();
});
// Space plays and pauses music when nothing else on the page uses it.
document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !music.active || !$('#video-layer').hidden || $('.modal-back')) return;
  if (e.target.closest?.('input, textarea, select, button, a, summary, audio, [contenteditable]')) return;
  e.preventDefault();
  music.toggle();
});
document.addEventListener('click', (e) => {
  if (e.target.closest('#more-btn')) document.body.classList.toggle('nav-open');
  else if (document.body.classList.contains('nav-open') && !e.target.closest('#sidebar')) document.body.classList.remove('nav-open');
});
let st;
$('#search-input').oninput = (e) => {
  clearTimeout(st);
  st = setTimeout(() => {
    const v = e.target.value.trim();
    if (v) location.hash = `#/search?q=${encodeURIComponent(v)}`;
  }, 300);
};
$('#search-form').onsubmit = (e) => { e.preventDefault(); const v = $('#search-input').value.trim(); if (v) location.hash = `#/search?q=${encodeURIComponent(v)}`; };
document.addEventListener('silo:playlists', () => renderNav());
document.addEventListener('silo:refresh', () => { if (!location.hash.startsWith('#/admin')) router(); });
router();

// Installable app (Add to Home Screen / Install). Service workers need HTTPS or localhost.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// "More" menus close on a click anywhere else, after choosing something, and with Esc.
document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('details.more[open]')) if (!d.contains(e.target) || e.target.closest('.panel > *')) d.open = false; });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  for (const d of document.querySelectorAll('details.more[open]')) { d.open = false; d.querySelector('summary').focus(); }
});
