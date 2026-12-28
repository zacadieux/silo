// Dashboard › YouTube: the channels Silo follows, finding and adding new ones, and each channel's videos.
import { $, esc, api, toast, modal, fmtTime } from './util.js';
import { ago } from './admin.js';

const QUALITY = [[480, '480p (smallest)'], [720, '720p'], [1080, '1080p (largest)']];
const LAST = 'silo.youtube.options'; // the options used last, for the next channel
let timer = null;

const size = (b) => (b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(b < 10e9 ? 1 : 0)} GB`);
const people = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '')}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '')}K` : String(n));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const face = (name, src, cls = '') => `<span class="yt-face ${cls}">${esc((name || '?').replace(/^[^\p{L}\p{N}]+/u, '').charAt(0).toUpperCase() || '?')}${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;

function summary(c) {
  const bits = [`Newest ${c.keep}`, `${c.maxHeight}p`];
  if (c.small) bits.push('smaller files');
  if (c.streams) bits.push('live streams too');
  if (c.minMinutes) bits.push(`${c.minMinutes} min or longer`);
  if (c.onlyWords) bits.push(`only “${c.onlyWords}”`);
  if (c.skipWords) bits.push(`not “${c.skipWords}”`);
  if (c.sponsors) bits.push('sponsors marked');
  return bits.join(' · ');
}

// ---------- the list ----------

function channelCard(c, st) {
  const busy = c.checking;
  const what = busy ? (st.video ? `Downloading “${esc(st.video)}”` : 'Looking for new videos…') : c.queued ? 'Waiting for its turn' : '';
  return `<div class="panel yt-card" data-id="${c.id}">
    <div class="yt-top">${face(c.name, c.hasArt ? `/api/youtube/${c.id}/image` : null)}
      <div class="yt-id"><b>${c.seriesId ? `<a href="#/item/${c.seriesId}">${esc(c.name)}</a>` : esc(c.name)}</b>
        <span class="small muted">${c.lastChecked || c.videos ? `${plural(c.videos, 'video')}${c.size ? ` · ${size(c.size)}` : ''}` : 'New'}${c.lastChecked ? ` · checked ${ago(c.lastChecked)}` : ''}</span></div>
      <a class="btn sm ghost" href="${esc(c.url)}" target="_blank" rel="noopener" title="Open on YouTube" aria-label="Open ${esc(c.name)} on YouTube">↗</a></div>
    <div class="small muted yt-sum">${esc(summary(c))}</div>
    ${what ? `<div class="small yt-now"><div>${what}${busy && st.progress != null ? ` · ${Math.round(st.progress)}%` : ''}${busy && c.waiting > 1 ? ` · ${c.waiting - 1} more after this` : ''}</div>
      ${busy ? `<div class="meter ${st.progress == null ? 'wait' : ''}"><i style="width:${(st.progress || 0).toFixed(1)}%"></i></div>` : ''}</div>` : ''}
    ${!busy && c.lastError ? `<div class="small yt-err">${esc(c.lastError)}</div>` : ''}
    <div class="row yt-acts"><button class="btn sm" data-a="videos">Videos</button><button class="btn sm" data-a="edit">Settings</button>
      <button class="btn sm" data-a="check" ${busy || c.queued ? 'disabled' : ''}>Check now</button><span class="spacer"></span><button class="btn sm danger ghost" data-a="remove">Remove</button></div></div>`;
}

export async function youtubeTab(el, ctx) {
  const [data, libs] = await Promise.all([api('/api/youtube'), api('/api/libraries')]);
  if (!el.isConnected) return;
  const st = data.state;
  const refresh = () => youtubeTab(el, ctx).catch(() => {});
  const drives = data.channels.length ? (data.disks || []).map((d) => {
    const low = d.free < Math.max(d.minFree, Math.min(10e9, d.total * 0.05));
    return `<div class="yt-drive ${low ? 'low' : ''}" title="${esc(d.path)}"><div class="small">${size(d.free)} free of ${size(d.total)}${d.used ? ` · YouTube uses ${size(d.used)}` : ''}</div>
      <div class="meter"><i style="width:${Math.min(100, ((d.total - d.free) / d.total) * 100).toFixed(1)}%"></i></div>
      ${low ? `<div class="small">Running low. Downloads pause below ${size(d.minFree)} free: keep fewer videos, or watch some so Silo can remove them.</div>` : ''}</div>`;
  }).join('') : '';
  const filter = $('[data-r="filter"]', el)?.value || '';
  const typing = document.activeElement?.dataset?.r === 'filter';
  const pause = st.paused ? `<div class="panel" style="margin-bottom:16px"><b>YouTube downloads are taking a break</b><div class="muted small" style="margin-top:4px">${esc(st.paused)} Waiting it out keeps YouTube from locking this server out for longer.</div></div>` : '';
  el.innerHTML = `${pause}<div class="row yt-bar" ${data.channels.length ? '' : 'hidden'}><button class="btn primary" data-a="add">+ Add channels</button>
      ${data.channels.length ? '<button class="btn" data-a="checkall">Check all now</button>' : ''}
      ${data.channels.length > 8 ? `<input type="search" data-r="filter" placeholder="Filter ${data.channels.length} channels" aria-label="Filter channels" value="${esc(filter)}">` : ''}
      <span class="spacer"></span>${drives}</div>
    ${data.channels.length ? `<div class="yt-grid">${data.channels.map((c) => channelCard(c, st)).join('')}</div>`
      : `<div class="empty"><b>Follow YouTube channels like TV shows</b><br>Silo downloads each channel's newest videos, with no ads, and replaces the ones you've watched with new uploads.<br><button class="btn primary" data-a="add">Find a channel</button></div>`}
    ${data.recent?.length ? `<h3 style="margin:26px 0 8px">New downloads</h3><table class="list"><tbody>${data.recent.map((r) => `<tr>
      <td>${r.itemId ? `<a href="#/item/${r.itemId}"><b>${esc(r.title)}</b></a>` : `<b>${esc(r.title)}</b>`}</td><td class="small muted">${esc(r.channel)}</td><td class="small muted">${ago(r.at)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${data.channels.length ? '<p class="muted small" style="margin-top:14px">Silo looks for new uploads every few hours. When newer videos arrive, the oldest <b>watched</b> ones make room, then ones nobody has watched. How long each is kept is a setting of the channel.</p>' : ''}`;
  const applyFilter = () => {
    const box = $('[data-r="filter"]', el);
    const w = (box?.value || '').trim().toLowerCase();
    const show = new Set(data.channels.filter((c) => !w || c.name.toLowerCase().includes(w)).map((c) => String(c.id)));
    for (const card of el.querySelectorAll('.yt-card')) card.hidden = !show.has(card.dataset.id);
  };
  applyFilter();
  el.oninput = (e) => { if (e.target.dataset.r === 'filter') applyFilter(); };
  if (typing) { const b = $('[data-r="filter"]', el); b?.focus(); b?.setSelectionRange(filter.length, filter.length); }

  el.onchange = null;
  el.onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    const c = data.channels.find((x) => x.id === Number(e.target.closest('.yt-card')?.dataset.id));
    try {
      if (a === 'checkall') { await api('/api/youtube/check', { method: 'POST' }); toast('Checking channels…'); refresh(); }
      if (a === 'check') { await api(`/api/youtube/${c.id}/check`, { method: 'POST' }); refresh(); }
      if (a === 'add') addDialog(data, libs, ctx, refresh);
      if (a === 'edit') editDialog(c, refresh);
      if (a === 'videos') videosDialog(c, refresh);
      if (a === 'remove') removeDialog(c, ctx, refresh);
    } catch (err) { toast(err.message, true); }
  };
  clearTimeout(timer);
  const again = () => {
    if (!el.isConnected) return;
    if ($('.modal')) timer = setTimeout(again, 1500); // not under an open dialog, but carry on after it
    else refresh();
  };
  if (st.running || st.queued) timer = setTimeout(again, st.paused ? 30_000 : 2500);
}

function removeDialog(c, ctx, refresh) {
  const m = modal(`<h3>Remove “${esc(c.name)}”?</h3><p class="muted">Silo stops looking for its new videos${c.checking ? ' and stops the download in progress' : ''}.</p>
    ${c.videos ? `<label class="row small" style="gap:8px;margin:10px 0"><input type="checkbox" data-r="files"> Also delete the ${plural(c.videos, 'video')} it downloaded${c.size ? ` (${size(c.size)})` : ''}</label>` : ''}
    <div class="row"><span class="spacer"></span><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Remove</button></div>`);
  m.el.onclick = async (ev) => {
    const x = ev.target.dataset.x;
    if (x === 'no') m.close();
    if (x !== 'yes') return;
    ev.target.disabled = true;
    try {
      await api(`/api/youtube/${c.id}${$('[data-r="files"]', m.el)?.checked ? '?files=1' : ''}`, { method: 'DELETE' });
      m.close(); ctx.onLibrariesChanged(); refresh();
    } catch (err) { ev.target.disabled = false; toast(err.message, true); }
  };
}

// ---------- options ----------

const DEFAULTS = { keep: 5, maxHeight: 1080, streams: false, sponsors: false, small: false, watchedDays: 2, unwatchedDays: 7, minMinutes: 0, onlyWords: '', skipWords: '' };

const optionFields = (o) => `<div class="yt-opts">
  <label class="field">Keep the newest<span class="row"><input type="number" name="keep" value="${o.keep}" min="1" max="200"> videos</span></label>
  <label class="field">Quality<select name="maxHeight">${QUALITY.map(([v, l]) => `<option value="${v}" ${v === o.maxHeight ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  <label class="field">File size<select name="small"><option value="">Normal (plays on everything)</option><option value="1" ${o.small ? 'selected' : ''}>Smaller files</option></select></label>
  <label class="field">Keep watched videos at least<span class="row"><input type="number" name="watchedDays" value="${o.watchedDays}" min="0" max="365"> days</span></label>
  <label class="field">Keep unwatched videos at least<span class="row"><input type="number" name="unwatchedDays" value="${o.unwatchedDays}" min="0" max="365"> days</span></label>
  <label class="field">Leave out videos under<span class="row"><input type="number" name="minMinutes" value="${o.minMinutes}" min="0" max="600"> minutes</span></label>
  <label class="field">Only titles with<input type="text" name="onlyWords" value="${esc(o.onlyWords)}" placeholder="any title"></label>
  <label class="field">Leave out titles with<input type="text" name="skipWords" value="${esc(o.skipWords)}" placeholder="e.g. trailer, giveaway"></label></div>
  <p class="muted small"><b>Smaller files</b>: YouTube's more compressed copy, at the same resolution. Older TVs, phones and iPads may need the server to convert it while playing.<br>
    <b>Making room</b>: when newer videos arrive, watched ones go first, then unwatched ones, once they've had those days (counted from when they were watched, or downloaded). With 0 unwatched days, unwatched videos are never deleted.</p>
  <label class="yt-check"><input type="checkbox" name="streams" ${o.streams ? 'checked' : ''}><span>Also finished live streams</span></label>
  <label class="yt-check"><input type="checkbox" name="sponsors" ${o.sponsors ? 'checked' : ''}><span>Mark sponsor segments, for a “Skip sponsor” button <span class="muted">(asks SponsorBlock, a free volunteer service, about each video)</span></span></label>`;

const readOptions = (f) => ({
  keep: Number(f.keep.value) || 5, maxHeight: Number(f.maxHeight.value), minMinutes: Number(f.minMinutes.value) || 0,
  onlyWords: f.onlyWords.value, skipWords: f.skipWords.value, streams: f.streams.checked, sponsors: f.sponsors.checked, small: !!f.small.value, watchedDays: f.watchedDays.value === '' ? 2 : Number(f.watchedDays.value), unwatchedDays: f.unwatchedDays.value === '' ? 7 : Number(f.unwatchedDays.value),
});

function editDialog(c, refresh) {
  const m = modal(`<h3>${esc(c.name)}</h3><form>${optionFields(c)}
    <p class="muted small">Quality, file size and the title filters apply to videos found from now on. To fetch others, open <b>Videos</b>.</p>
    <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x="cancel">Cancel</button><button class="btn primary">Save</button></div></form>`);
  $('[data-x="cancel"]', m.el).onclick = () => m.close();
  $('form', m.el).onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/api/youtube/${c.id}`, { method: 'PUT', body: readOptions(e.target) }); m.close(); toast('Saved'); refresh(); } catch (err) { toast(err.message, true); }
  };
}

// ---------- adding ----------

/** Channels in pasted text or a file: links and @handles, or YouTube's own export (subscriptions.csv from Google Takeout). */
function readList(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const l = line.replace(/^\ufeff/, '').trim();
    const csv = l.match(/^"?(UC[\w-]{22})"?,[^,]*,(.*)$/);
    if (csv) { out.set(csv[1], { known: { channelId: csv[1], name: csv[2].replace(/^"|"$/g, '').replace(/""/g, '"').trim() || csv[1] } }); continue; }
    for (const w of l.split(/[\s,;]+/)) {
      if (/^@[^\s@]+$/.test(w) || /^UC[\w-]{22}$/.test(w) || /(youtube\.com|youtu\.be)\//i.test(w)) out.set(w.toLowerCase(), { url: w });
    }
  }
  return [...out.values()];
}

function addDialog(data, libs, ctx, refresh) {
  const tv = libs.filter((l) => l.type === 'tv');
  const mine = tv.find((l) => /youtube/i.test(l.name));
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LAST)) || {}; } catch {}
  // Words in titles belong to one channel; the rest carries over.
  const o = { ...DEFAULTS, ...saved, onlyWords: '', skipWords: '' };
  const m = modal(`<h3>Add YouTube channels</h3>
    <form data-r="find" class="yt-find"><input type="search" name="q" placeholder="Channel name, @handle, or any YouTube link" aria-label="Find a channel" autocomplete="off" autofocus><button class="btn primary">Find</button></form>
    <div data-r="out" aria-live="polite"><p class="muted small">A link to one of the channel's videos works too.</p></div>
    <details class="yt-more" data-r="many"><summary>Add many at once</summary>
      <p class="muted small">Paste links or @handles, or choose the <b>subscriptions.csv</b> file that Google Takeout gives you (takeout.google.com, only “YouTube”, only “subscriptions”).</p>
      <textarea data-r="text" rows="3" aria-label="Links or handles" placeholder="@channel&#10;https://www.youtube.com/@another"></textarea>
      <div class="row"><button type="button" class="btn sm" data-a="file">Choose a file</button><input type="file" accept=".csv,.txt,text/csv,text/plain" hidden data-r="file"><span class="spacer"></span><button type="button" class="btn sm" data-a="read">Show channels</button></div></details>
    <details class="yt-more" data-r="more"><summary>Options <span class="muted small" data-r="sum"></span></summary><form data-r="opts">${optionFields(o)}
      <label class="field">Library<select name="lib">${tv.map((l) => `<option value="${l.id}" ${l === mine ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
        ${mine ? '' : `<option value="" selected>New “YouTube” library (${esc(data.folder)})</option>`}</select></label></form></details>
    <div class="row" style="margin-top:18px"><span class="small muted" data-r="count"></span><span class="spacer"></span><button class="btn" data-a="done">Done</button></div>`);
  m.el.classList.add('wide');
  const r = (n) => $(`[data-r="${n}"]`, m.el);
  const opts = r('opts');
  const out = r('out');
  let added = 0;
  let seq = 0;
  const paintSum = () => { r('sum').textContent = `· ${summary(readOptions(opts))}`; };
  paintSum();
  opts.oninput = paintSum;
  opts.onsubmit = (e) => e.preventDefault();

  async function add(body) {
    const options = readOptions(opts);
    const res = await api('/api/youtube', { method: 'POST', body: { ...body, ...options, libraryId: Number(opts.lib.value) || null } });
    try { localStorage.setItem(LAST, JSON.stringify(options)); } catch {}
    // The first one may have created the library: the next ones go into it.
    if (!opts.lib.value) { opts.lib.add(new Option('YouTube', res.libraryId), 0); opts.lib.value = String(res.libraryId); opts.lib.lastElementChild.remove(); ctx.onLibrariesChanged(); }
    added++;
    r('count').textContent = `${plural(added, 'channel')} added. Downloads have started.`;
    refresh();
    return res;
  }

  const result = (c, i) => `<div class="yt-hit">${face(c.name, c.avatar)}<div class="yt-id"><b>${esc(c.name)}${c.verified ? ' <span class="muted" title="Verified">✓</span>' : ''}</b>
      <span class="small muted">${[c.handle, c.subscribers ? `${people(c.subscribers)} subscribers` : ''].filter(Boolean).map(esc).join(' · ')}</span>
      ${c.description ? `<span class="small yt-desc">${esc(c.description)}</span>` : ''}</div>
      <button class="btn sm ${c.added ? '' : 'primary'}" data-add="${i}" ${c.added ? 'disabled' : ''}>${c.added ? 'Added' : 'Add'}</button></div>`;
  let hits = [];
  r('find').onsubmit = async (e) => {
    e.preventDefault();
    const text = e.target.q.value.trim();
    if (!text) return;
    const mineSeq = ++seq;
    out.innerHTML = '<p class="muted small"><span class="spinner sm"></span>Asking YouTube… this can take a few seconds.</p>';
    try {
      const d = await api(`/api/youtube/lookup?q=${encodeURIComponent(text)}`);
      if (mineSeq !== seq) return;
      hits = d.channel ? [d.channel] : d.channels;
      out.innerHTML = (hits.length ? hits.map(result).join('') : `<p class="muted">No channels found for “${esc(text)}”. Try its exact name, or paste a link to one of its videos.</p>`)
        + (d.channel?.videos?.length ? `<div class="yt-latest"><div class="small muted">Newest ${d.channel.streamsOnly ? 'live streams' : 'videos'}</div>${d.channel.videos.map((v) => `<div class="small"><span>${esc(v.title)}</span><span class="muted">${v.duration ? fmtTime(v.duration) : ''}</span></div>`).join('')}</div>` : '');
    } catch (err) { if (mineSeq === seq) out.innerHTML = `<p class="yt-err">${esc(err.message)}</p>`; }
  };
  out.onclick = async (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    const c = hits[Number(b.dataset.add)];
    b.disabled = true;
    b.textContent = 'Adding…';
    try {
      // From a search: name and id are known, so no second lookup.
      await add(c.videos ? { url: c.url } : { url: c.url, known: { channelId: c.channelId, name: c.name } });
      b.textContent = 'Added ✓';
      b.classList.remove('primary');
      c.added = true;
    } catch (err) { b.disabled = false; b.textContent = 'Add'; toast(err.message, true); }
  };

  const showList = (text) => {
    const list = readList(text);
    seq++;
    if (!list.length) { out.innerHTML = '<p class="yt-err">No YouTube channels in that. Use one link or @handle per line.</p>'; return; }
    const have = new Set(data.channels.map((c) => c.url.toLowerCase()));
    out.innerHTML = `<div class="row small" style="margin-bottom:6px"><b>${plural(list.length, 'channel')}</b><span class="spacer"></span><button type="button" class="btn sm ghost" data-all="1">All</button><button type="button" class="btn sm ghost" data-all="">None</button></div>
      <div class="yt-list">${list.map((c, i) => {
        const dupe = have.has(`https://www.youtube.com/channel/${c.known?.channelId}`.toLowerCase());
        return `<label><input type="checkbox" value="${i}" ${dupe ? 'disabled' : 'checked'}><span>${esc(c.known?.name || c.url)}</span><span class="small muted" data-s="${i}">${dupe ? 'already added' : ''}</span></label>`;
      }).join('')}</div>
      <div class="row" style="margin-top:10px"><span class="small muted" data-r="est"></span><span class="spacer"></span><button type="button" class="btn primary" data-go="1"></button></div>`;
    const boxes = [...out.querySelectorAll('input[type=checkbox]')];
    const go = $('[data-go]', out);
    const paint = () => {
      const n = boxes.filter((b) => b.checked).length;
      go.textContent = `Add ${plural(n, 'channel')}`;
      go.disabled = !n;
      $('[data-r="est"]', out).textContent = n ? `Up to ${plural(n * (Number(opts.keep.value) || 5), 'video')} to download` : '';
    };
    paint();
    $('.yt-list', out).onchange = paint;
    for (const b of out.querySelectorAll('[data-all]')) b.onclick = () => { for (const x of boxes) if (!x.disabled) x.checked = !!b.dataset.all; paint(); };
    go.onclick = async () => {
      go.disabled = true;
      const todo = boxes.filter((b) => b.checked);
      for (const b of boxes) b.disabled = true;
      let done = 0;
      for (const b of todo) {
        if (!m.el.isConnected) break; // closed: stop adding more
        const s = $(`[data-s="${b.value}"]`, out);
        go.textContent = `Adding ${++done} of ${todo.length}…`;
        s.textContent = 'adding…';
        s.scrollIntoView({ block: 'nearest' });
        try { const x = await add(list[Number(b.value)]); s.textContent = `added${list[Number(b.value)].known ? '' : `: ${x.name}`}`; b.checked = false; } catch (err) { s.textContent = err.message; s.classList.add('yt-err'); }
      }
      go.textContent = 'Finished';
    };
  };
  r('text').addEventListener('keydown', (e) => e.stopPropagation());
  r('file').onchange = async (e) => { const f = e.target.files[0]; if (f) { showList(await f.text()); r('many').open = false; } e.target.value = ''; };
  m.el.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'done') m.close();
    if (a === 'file') r('file').click();
    if (a === 'read') showList(r('text').value);
  });
}

// ---------- one channel's videos ----------

const STATUS = { downloading: 'Downloading', waiting: 'Waiting', failed: 'Failed', removed: 'Removed', skipped: '' };

function videosDialog(c, refresh) {
  const m = modal(`<h3>${esc(c.name)}</h3><div data-r="list"><div class="spinner"></div></div>
    <div class="row" style="margin-top:14px"><button class="btn sm" data-a="older" hidden>Show older videos</button><span class="spacer"></span><button class="btn" data-a="done">Done</button></div>`);
  m.el.classList.add('wide');
  const list = $('[data-r="list"]', m.el);
  const more = $('[data-a="older"]', m.el);
  let older = 0;
  let poll = null;
  const load = async (want = 0) => {
    const d = await api(`/api/youtube/${c.id}/videos${want ? `?older=${want}` : ''}`);
    if (!m.el.isConnected) return;
    const top = list.firstElementChild?.scrollTop || 0;
    list.innerHTML = d.videos.length ? `<div class="yt-vids">${d.videos.map((v) => {
      const tag = v.status === 'downloaded' ? (v.watched ? 'Watched' : '') : STATUS[v.status];
      return `<div data-v="${esc(v.id)}" class="${v.status === 'downloaded' ? 'have' : ''}"><div><div>${v.itemId ? `<a href="#/item/${v.itemId}">${esc(v.title)}</a>` : esc(v.title)}</div>
        <div class="small muted">${[v.duration ? fmtTime(v.duration) : '', v.size ? size(v.size) : '', tag, v.note || ''].filter(Boolean).map(esc).join(' · ')}</div></div>
        ${v.status === 'downloaded' ? '<button class="btn sm danger ghost" data-v-a="delete">Delete</button>' : v.status === 'downloading' ? '<span class="spinner sm"></span>'
          : v.status === 'waiting' ? '<button class="btn sm ghost" data-v-a="skip">Don\'t download</button>' : `<button class="btn sm" data-v-a="get">${v.status === 'failed' ? 'Try again' : 'Download'}</button>`}</div>`;
    }).join('')}</div>` : '<p class="muted">Nothing yet. Silo is still looking this channel up.</p>';
    if (list.firstElementChild) list.firstElementChild.scrollTop = top;
    if (want || !older) more.hidden = !d.more;
    clearTimeout(poll);
    if (d.videos.some((v) => ['downloading', 'waiting'].includes(v.status)) || !d.videos.length) poll = setTimeout(() => load().catch(() => {}), 3000);
  };
  load().catch((err) => { list.innerHTML = `<p class="yt-err">${esc(err.message)}</p>`; });
  m.el.onclick = async (e) => {
    if (e.target.closest('a')) { m.close(); return; }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.a === 'done') m.close();
    try {
      if (b.dataset.a === 'older') {
        b.disabled = true;
        b.textContent = 'Asking YouTube…';
        older = older ? older + 50 : 50;
        try { await load(older); } finally { b.disabled = false; b.textContent = 'Show older videos'; }
      }
      const act = b.dataset.vA;
      if (act) {
        if (act === 'delete' && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Really delete?'; return; }
        b.disabled = true;
        await api(`/api/youtube/${c.id}/videos/${encodeURIComponent(b.closest('[data-v]').dataset.v)}`, { method: 'POST', body: { action: act } });
        await load();
        refresh();
      }
    } catch (err) { b.disabled = false; toast(err.message, true); }
  };
}
