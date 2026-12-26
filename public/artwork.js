// "Artwork and match": pick a poster or backdrop from what the online sources have, or correct which title this is.
import { $, esc, api, toast, modal, img } from './util.js';

export function artworkDialog(item, onChange) {
  const canMatch = item.type !== 'season';
  const types = item.type === 'season' ? ['poster'] : ['poster', 'backdrop'];
  const m = modal(`<h3>${esc(item.title)}</h3><div data-r="match" class="small muted"></div>
    <div class="tabs" role="tablist">${types.map((t) => `<button type="button" role="tab" data-tab="${t}">${t === 'poster' ? 'Posters' : 'Backdrops'}</button>`).join('')}${canMatch ? '<button type="button" role="tab" data-tab="match">Wrong title?</button>' : ''}</div>
    <div data-r="body"></div>
    <div class="row" style="margin-top:14px"><label class="btn sm ghost" data-r="up">Use my own picture<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label><span class="spacer"></span><button class="btn" data-x="done">Done</button></div>`);
  m.el.classList.add('wide');
  const r = (n) => $(`[data-r="${n}"]`, m.el);
  const body = r('body');
  let tab = 'poster';
  let options = null; // { poster, backdrop, match }
  let changed = false;
  const wait = (t) => { body.innerHTML = `<p class="muted"><span class="spinner sm"></span>${t}</p>`; };
  const fail = (e) => { body.innerHTML = `<p style="color:var(--danger)">${esc(e.message)}</p>`; };

  function paintPictures() {
    const list = options[tab];
    const size = (o) => (o.width ? `${o.width}×${o.height}` : '');
    body.innerHTML = list.length
      ? `<div class="pics ${tab}">${list.map((o, i) => `<button type="button" data-pic="${i}" title="${esc([o.source, size(o)].filter(Boolean).join(' · '))}"><img src="${esc(o.thumb || o.url)}" alt="${tab === 'poster' ? 'Poster' : 'Backdrop'} ${i + 1}" loading="lazy"><span class="small muted">${esc([o.source, size(o)].filter(Boolean).join(' · '))}</span></button>`).join('')}</div>`
      : `<p class="muted">${options.match ? `No ${tab === 'poster' ? 'posters' : 'backdrops'} found for this title.` : 'Silo hasn’t matched this title with anything online yet.'}${canMatch && !options.match ? ' Find it under <b>Wrong title?</b>' : ''}</p>`;
  }
  async function pictures() {
    if (options) return paintPictures();
    wait('Looking for artwork…');
    try {
      options = await api(`/api/items/${item.id}/artwork/options`);
      if (!m.el.isConnected) return;
      const x = options.match;
      r('match').textContent = x ? `Matched with ${x.title}${x.year ? ` (${x.year})` : ''} on ${x.source}` : 'Not matched with anything online';
      if (tab !== 'match') paintPictures();
    } catch (e) { fail(e); }
  }

  let seq = 0;
  async function search(title, year) {
    const mine = ++seq;
    const out = $('[data-r="hits"]', body);
    out.innerHTML = '<p class="muted"><span class="spinner sm"></span>Searching…</p>';
    try {
      const { matches } = await api(`/api/items/${item.id}/matches?${new URLSearchParams({ q: title, ...(year ? { year } : {}) })}`);
      if (mine !== seq || !out.isConnected) return;
      out.innerHTML = matches.length ? matches.map((h) => `<div class="hit"><div class="th">${h.thumb ? `<img src="${esc(h.thumb)}" alt="" loading="lazy">` : ''}</div>
          <div class="tx"><b>${esc(h.title)}</b> <span class="muted">${h.year || ''}</span><div class="small muted">${esc(h.sourceName)}${h.original && h.original !== h.title ? ` · ${esc(h.original)}` : ''}</div><div class="small ov">${esc(h.overview)}</div></div>
          <button type="button" class="btn sm ${h.current ? '' : 'primary'}" data-src="${esc(h.source)}" data-id="${esc(h.id)}" ${h.current ? 'disabled' : ''}>${h.current ? 'Current' : 'This one'}</button></div>`).join('')
        : '<p class="muted">Nothing found. Try fewer words, or leave the year empty.</p>';
    } catch (e) { if (mine === seq) out.innerHTML = `<p style="color:var(--danger)">${esc(e.message)}</p>`; }
  }
  function matching() {
    body.innerHTML = `<form class="row" data-r="find" style="margin-bottom:10px"><input type="search" name="q" value="${esc(item.title)}" aria-label="Title" style="flex:1;min-width:160px"><input type="number" name="year" value="${item.year || ''}" placeholder="Year" aria-label="Year" min="1870" max="2100" style="width:96px"><button class="btn primary">Search</button></form><div data-r="hits" class="hits"></div>`;
    const f = $('[data-r="find"]', body);
    f.onsubmit = (e) => { e.preventDefault(); if (f.q.value.trim()) search(f.q.value.trim(), f.year.value); };
    search(item.title, item.year);
  }

  function show(t) {
    tab = t;
    for (const b of m.el.querySelectorAll('[data-tab]')) { b.classList.toggle('active', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)); }
    r('up').hidden = t === 'match';
    if (t === 'match') matching(); else pictures();
  }
  async function save(payload, btn) {
    for (const b of m.el.querySelectorAll('.pics button')) b.classList.remove('sel');
    btn?.classList.add('busy');
    try {
      await api(`/api/items/${item.id}/artwork`, { method: 'POST', body: { type: tab, ...payload } });
      changed = true;
      btn?.classList.add('sel');
      toast(tab === 'poster' ? 'Poster changed' : 'Backdrop changed');
    } catch (e) { toast(e.message, true); }
    btn?.classList.remove('busy');
  }
  $('input[type=file]', m.el).onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 15e6) { toast('Image is too large (15 MB max)', true); return; }
    const rd = new FileReader();
    rd.onload = () => save({ data: rd.result });
    rd.readAsDataURL(file);
  };
  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) show(b.dataset.tab);
    if (b.dataset.pic) save({ url: options[tab][Number(b.dataset.pic)].url }, b);
    if (b.dataset.src) {
      b.disabled = true;
      b.textContent = 'Applying…';
      try {
        await api(`/api/items/${item.id}/match`, { method: 'POST', body: { source: b.dataset.src, id: b.dataset.id } });
        toast('Matched. Details and artwork updated.');
        m.close();
        onChange();
      } catch (err) { b.disabled = false; b.textContent = 'This one'; toast(err.message, true); }
    }
    if (b.dataset.x === 'done') m.close();
  });
  // However it is closed (Done, Esc, a click outside), show what changed.
  const seen = new MutationObserver(() => { if (!m.el.isConnected) { seen.disconnect(); if (changed) onChange(); } });
  seen.observe($('#modal-root'), { childList: true });
  show('poster');
}
