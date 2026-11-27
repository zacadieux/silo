// Playlists: each user's own lists of songs, episodes and movies.
import { $, esc, api, toast, fmtTime, img, modal } from './util.js';
import { music } from './music.js';
import { playQueue } from './video.js';

const KIND_LABEL = { music: 'Music', video: 'Video', mixed: 'Mixed', empty: 'Empty' };

function totalTime(s) {
  if (!s) return '';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

/** Ask which playlist to add these items to (or make a new one). */
export async function addToPlaylistDialog(itemIds, label = 'this') {
  const lists = await api('/api/playlists');
  const m = modal(`<h3>Add ${esc(label)} to a playlist</h3>
    <div class="fs-list" style="max-height:260px">${lists.map((p) => `<div data-pl="${p.id}">♫ ${esc(p.name)} <span class="muted small">· ${p.count} item${p.count === 1 ? '' : 's'}</span></div>`).join('') || '<div class="muted" style="cursor:default">No playlists yet.</div>'}</div>
    <form class="path-row"><input type="text" name="name" placeholder="New playlist name" required><button class="btn primary">Create and add</button></form>
    <div class="row"><span class="spacer"></span><button class="btn" data-x>Cancel</button></div>`);
  $('[data-x]', m.el).onclick = m.close;
  m.el.addEventListener('click', async (e) => {
    const pl = e.target.closest('[data-pl]');
    if (!pl) return;
    try {
      const r = await api(`/api/playlists/${pl.dataset.pl}/items`, { method: 'POST', body: { itemIds } });
      m.close();
      toast(`Added ${r.added} to ${lists.find((p) => p.id === Number(pl.dataset.pl)).name}`);
    } catch (err) { toast(err.message, true); }
  });
  $('form', m.el).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/playlists', { method: 'POST', body: { name: e.target.name.value, itemIds } });
      m.close();
      toast(`Created ${r.name} with ${r.added} item${r.added === 1 ? '' : 's'}`);
      document.dispatchEvent(new Event('silo:playlists'));
    } catch (err) { toast(err.message, true); }
  };
}

function cover(p) {
  return p.coverId
    ? `<img loading="lazy" src="${img(p.coverId, 320)}" alt="" onerror="this.remove()"><div class="ph" style="z-index:-1">♫</div>`
    : '<div class="ph">♫</div>';
}

export async function playlistsView(view) {
  const lists = await api('/api/playlists');
  view.innerHTML = `<div class="row"><h1>Playlists</h1><span class="spacer"></span><button class="btn primary" data-new>+ New playlist</button></div>
    ${lists.length ? `<div class="grid" style="margin-top:14px">${lists.map((p) => `<a class="card square" href="#/playlist/${p.id}"><div class="art">${cover(p)}</div>
      <div class="t">${esc(p.name)}</div><div class="s">${p.count} item${p.count === 1 ? '' : 's'}${p.duration ? ` · ${totalTime(p.duration)}` : ''}</div></a>`).join('')}</div>`
    : '<div class="empty" style="margin-top:14px">No playlists yet. Use <b>+ Playlist</b> on any album, song, show or movie, or create one here.</div>'}`;
  $('[data-new]', view).onclick = () => {
    const m = modal(`<h3>New playlist</h3><form><label class="field">Name<input type="text" name="name" required autofocus></label>
      <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Create</button></div></form>`);
    $('[data-x]', m.el).onclick = m.close;
    $('form', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const r = await api('/api/playlists', { method: 'POST', body: { name: e.target.name.value } });
      m.close();
      document.dispatchEvent(new Event('silo:playlists'));
      location.hash = `#/playlist/${r.id}`;
    };
  };
}

function rowSub(i) {
  if (i.type === 'track') return esc([i.artist, i.album].filter(Boolean).join(' · '));
  if (i.type === 'episode') return `${esc(i.seriesTitle || '')} · S${i.parentIndex}E${i.index}`;
  return i.year || 'Movie';
}

export async function playlistView(view, id) {
  const pl = await api(`/api/playlists/${id}`);
  const items = pl.items;
  view.innerHTML = `<section class="hero" style="min-height:260px"><div class="poster square"><div class="card square"><div class="art">${cover(pl)}</div></div></div>
    <div class="info"><div class="crumbs"><a href="#/playlists">Playlists</a></div><h1>${esc(pl.name)}</h1>
      <div class="meta"><span>${KIND_LABEL[pl.kind]}</span><span class="muted">·</span><span>${pl.count} item${pl.count === 1 ? '' : 's'}</span>${pl.duration ? `<span class="muted">·</span><span>${totalTime(pl.duration)}</span>` : ''}</div>
      <div class="row">${items.length ? '<button class="btn primary" data-a="play">▶ Play</button><button class="btn" data-a="shuffle">⤮ Shuffle</button>' : ''}
        <button class="btn" data-a="rename">Rename</button><button class="btn danger" data-a="delete">Delete</button></div></div></section>
    ${items.length ? `<table class="tracks"><tbody>${items.map((i, n) => `<tr data-n="${n}" data-id="${i.id}">
      <td class="n">${n + 1}</td>
      <td style="width:${i.type === 'track' ? 48 : 88}px"><img src="${img(i.id, 160)}" alt="" style="width:${i.type === 'track' ? 40 : 80}px;aspect-ratio:${i.type === 'track' ? 1 : 16 / 9};object-fit:cover;border-radius:4px;background:var(--bg-3)" onerror="this.style.visibility='hidden'"></td>
      <td>${esc(i.title)}${i.played ? ' <span style="color:var(--ok)">✓</span>' : ''}<div class="muted small">${rowSub(i)}</div></td>
      <td class="d">${fmtTime(i.duration)}</td>
      <td style="width:120px;text-align:right;white-space:nowrap"><button class="icon-btn" data-up="${n}" title="Move up" ${n === 0 ? 'disabled' : ''}>↑</button><button class="icon-btn" data-down="${n}" title="Move down" ${n === items.length - 1 ? 'disabled' : ''}>↓</button><button class="icon-btn" data-rm="${i.entryId}" title="Remove">✕</button></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">This playlist is empty. Use <b>+ Playlist</b> on albums, songs, episodes or movies to add to it.</div>'}`;

  const play = (list, start) => {
    const first = list[start];
    if (first.type === 'track') {
      const tracks = list.filter((x) => x.type === 'track');
      return music.play(tracks, tracks.indexOf(first));
    }
    const videos = list.filter((x) => x.type !== 'track');
    music.pause();
    playQueue(videos.map((v) => v.id), videos.indexOf(first));
  };
  const reorder = async (from, to) => {
    const order = items.map((i) => i.entryId);
    const [x] = order.splice(from, 1);
    order.splice(to, 0, x);
    await api(`/api/playlists/${pl.id}`, { method: 'PUT', body: { order } });
    playlistView(view, id);
  };

  view.onclick = async (e) => {
    const t = e.target.closest('button');
    try {
      if (t?.dataset.up) return reorder(Number(t.dataset.up), Number(t.dataset.up) - 1);
      if (t?.dataset.down) return reorder(Number(t.dataset.down), Number(t.dataset.down) + 1);
      if (t?.dataset.rm) { await api(`/api/playlists/${pl.id}/items/${t.dataset.rm}`, { method: 'DELETE' }); return playlistView(view, id); }
      const a = t?.dataset.a;
      if (a === 'play') return play(items, 0);
      if (a === 'shuffle') { const sh = items.map((i) => [Math.random(), i]).sort((x, y) => x[0] - y[0]).map((x) => x[1]); return play(sh, 0); }
      if (a === 'rename') {
        const m = modal(`<h3>Rename playlist</h3><form><label class="field">Name<input type="text" name="name" value="${esc(pl.name)}" required></label>
          <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Save</button></div></form>`);
        $('[data-x]', m.el).onclick = m.close;
        $('form', m.el).onsubmit = async (ev) => { ev.preventDefault(); await api(`/api/playlists/${pl.id}`, { method: 'PUT', body: { name: ev.target.name.value } }); m.close(); document.dispatchEvent(new Event('silo:playlists')); playlistView(view, id); };
        return;
      }
      if (a === 'delete') {
        const m = modal(`<h3>Delete “${esc(pl.name)}”?</h3><p class="muted">Only the playlist is removed, not the media.</p><div class="row"><span class="spacer"></span><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Delete</button></div>`);
        m.el.onclick = async (ev) => {
          if (ev.target.dataset.x === 'no') m.close();
          if (ev.target.dataset.x === 'yes') { await api(`/api/playlists/${pl.id}`, { method: 'DELETE' }); m.close(); document.dispatchEvent(new Event('silo:playlists')); location.hash = '#/playlists'; }
        };
        return;
      }
      if (t) return;
      const row = e.target.closest('tr[data-n]');
      if (row) play(items, Number(row.dataset.n));
    } catch (err) { toast(err.message, true); }
  };
}
