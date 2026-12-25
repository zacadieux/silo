// Persistent music player bar with a play queue.
import { $, esc, api, fmtTime, img } from './util.js';

function createMusic() {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = Number(localStorage.getItem('silo.volume') ?? 1);
  const st = { queue: [], index: -1, offset: 0, method: 'direct', repeat: 'off', shuffle: false, order: [], seeking: false };
  let bar = null;

  const cur = () => st.queue[st.index];
  const pos = () => st.offset + (audio.currentTime || 0);

  function ensureBar() {
    if (bar) return bar;
    bar = $('#player-bar');
    bar.innerHTML = `
      <div class="now"><img data-r="art" alt=""><div class="tt"><div data-r="title" style="font-weight:600"></div><div class="muted small" data-r="sub"></div></div></div>
      <div class="ctr">
        <div class="row">
          <button class="icon-btn" data-a="shuffle" title="Shuffle">⤮</button>
          <button class="icon-btn" data-a="prev" title="Previous">⏮</button>
          <button class="icon-btn play" data-a="toggle" data-r="play" title="Play/pause">▶</button>
          <button class="icon-btn" data-a="next" title="Next">⏭</button>
          <button class="icon-btn" data-a="repeat" title="Repeat">↻</button>
        </div>
        <div class="seek"><span data-r="pos">0:00</span><input type="range" data-r="seek" min="0" max="1000" value="0"><span data-r="dur">0:00</span></div>
      </div>
      <div class="side"><button class="icon-btn" data-a="lyrics" title="Lyrics">🎤</button><button class="icon-btn hide-sm" data-a="queue" title="Queue">☰</button><input type="range" class="vol" data-r="vol" min="0" max="1" step="0.02"><button class="icon-btn" data-a="close" title="Stop and close">✕</button></div>`;
    const r = (n) => $(`[data-r="${n}"]`, bar);
    r('vol').value = audio.volume;
    r('vol').oninput = (e) => { audio.volume = Number(e.target.value); localStorage.setItem('silo.volume', audio.volume); };
    r('seek').oninput = () => { st.seeking = true; r('pos').textContent = fmtTime((r('seek').value / 1000) * (cur()?.duration || 0)); };
    r('seek').onchange = () => { st.seeking = false; seekTo((r('seek').value / 1000) * (cur()?.duration || 0)); };
    bar.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'toggle') toggle();
      if (a === 'next') next(true);
      if (a === 'prev') prev();
      if (a === 'close') stop();
      if (a === 'queue') toggleQueue();
      if (a === 'lyrics') toggleLyrics();
      if (a === 'shuffle') { st.shuffle = !st.shuffle; paintModes(); }
      if (a === 'repeat') { st.repeat = { off: 'all', all: 'one', one: 'off' }[st.repeat]; paintModes(); }
      if (e.target.closest('.now') && cur()?.albumId) location.hash = `#/item/${cur().albumId}`;
    };
    return bar;
  }

  function paintModes() {
    const r = (n) => $(`[data-a="${n}"]`, bar);
    r('shuffle').classList.toggle('on', st.shuffle);
    r('repeat').classList.toggle('on', st.repeat !== 'off');
    r('repeat').textContent = st.repeat === 'one' ? '↻1' : '↻';
  }

  function show() {
    ensureBar();
    bar.hidden = false;
    document.body.classList.add('has-bar');
  }

  async function loadTrack(i, start = 0) {
    st.index = i;
    let t = cur();
    if (!t) return;
    if (!t.playback) {
      const full = await api(`/api/items/${t.id}`);
      t = st.queue[i] = { ...full, album: t.album || full.ancestors?.at(-1)?.title, albumId: t.albumId || full.parentId };
    }
    const direct = t.playback?.mode === 'direct' && audio.canPlayType(t.playback.mime) !== '';
    st.method = direct ? 'direct' : 'transcode';
    st.offset = direct ? 0 : start;
    audio.src = direct ? `/api/items/${t.id}/stream` : `/api/items/${t.id}/transcode?start=${start}`;
    if (direct && start) audio.addEventListener('loadedmetadata', () => { audio.currentTime = start; }, { once: true });
    audio.play().catch(() => {});
    paintNow();
    highlight();
  }

  function paintNow() {
    show();
    const t = cur();
    const r = (n) => $(`[data-r="${n}"]`, bar);
    r('title').textContent = t.title;
    r('sub').innerHTML = esc([t.artist, t.album].filter(Boolean).join(' · '));
    r('art').src = img(t.id, 120);
    r('art').onerror = () => { r('art').removeAttribute('src'); };
    r('dur').textContent = fmtTime(t.duration);
    paintModes();
    renderQueue();
    loadLyrics();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist || '', album: t.album || '',
        artwork: [{ src: img(t.id, 512), sizes: '512x512', type: 'image/jpeg' }],
      });
    }
  }

  function seekTo(t) {
    if (!cur()) return;
    if (st.method === 'direct') audio.currentTime = t;
    else loadTrack(st.index, t);
  }

  function toggle() {
    if (!cur()) return;
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  function next(manual = false) {
    if (!st.queue.length) return;
    if (st.repeat === 'one' && !manual) return loadTrack(st.index);
    let i;
    if (st.shuffle && st.queue.length > 1) {
      do { i = Math.floor(Math.random() * st.queue.length); } while (i === st.index);
    } else i = st.index + 1;
    if (i >= st.queue.length) {
      if (st.repeat === 'all') i = 0;
      else { audio.pause(); return; }
    }
    loadTrack(i);
  }

  function prev() {
    if (pos() > 3 || st.index === 0) return seekTo(0);
    loadTrack(st.index - 1);
  }

  function stop() {
    report(true, 'stopped');
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    st.queue = [];
    st.index = -1;
    if (bar) bar.hidden = true;
    document.body.classList.remove('has-bar');
    $('.queue')?.remove();
    $('.lyrics')?.remove();
    highlight();
  }

  // --- lyrics: a sidecar .lrc/.txt or embedded tags. Synced lines follow the song and can be clicked to seek.
  const ly = { id: null, data: null, line: -1 };
  async function loadLyrics() {
    const t = cur();
    if (!t || ly.id === t.id) return;
    ly.id = t.id;
    ly.data = null;
    ly.line = -1;
    renderLyrics();
    try {
      const data = await api(`/api/items/${t.id}/lyrics`);
      if (ly.id === t.id) { ly.data = data; renderLyrics(); }
    } catch { if (ly.id === t.id) { ly.data = { lines: [] }; renderLyrics(); } }
  }
  function toggleLyrics() {
    const el = $('.lyrics');
    if (el) return el.remove();
    $('.queue')?.remove();
    const p = document.createElement('div');
    p.className = 'lyrics panel';
    document.body.appendChild(p);
    renderLyrics();
  }
  function renderLyrics() {
    const el = $('.lyrics');
    if (!el) return;
    const t = cur();
    const head = `<div class="row lhead"><b>${esc(t?.title || 'Lyrics')}</b><span class="spacer"></span><button class="icon-btn" data-close title="Close">✕</button></div>`;
    if (!ly.data) { el.innerHTML = head + '<div class="spinner" style="margin:30px auto"></div>'; }
    else if (!ly.data.lines.length) {
      el.innerHTML = head + '<div class="empty" style="padding:30px 10px">No lyrics for this song.<div class="muted small" style="margin-top:8px">Put an .lrc or .txt file with the same name next to the song, or embed lyrics in its tags.</div></div>';
    } else {
      el.innerHTML = head + `<div class="lbody ${ly.data.synced ? 'synced' : ''}">${ly.data.lines.map((l, i) => `<p data-li="${i}">${esc(l.text) || '&nbsp;'}</p>`).join('')}</div>`;
      ly.line = -1;
      syncLyrics();
    }
    el.onclick = (e) => {
      if (e.target.closest('[data-close]')) return el.remove();
      const p = e.target.closest('[data-li]');
      const line = p && ly.data?.synced ? ly.data.lines[Number(p.dataset.li)] : null;
      if (line) seekTo(line.t);
    };
  }
  function syncLyrics() {
    if (!ly.data?.synced) return;
    const el = $('.lyrics .lbody');
    if (!el) return;
    const p = pos() + 0.25;
    let i = -1;
    for (let k = 0; k < ly.data.lines.length && ly.data.lines[k].t <= p; k++) i = k;
    if (i === ly.line) return;
    ly.line = i;
    el.querySelector('.on')?.classList.remove('on');
    const row = i >= 0 ? el.querySelector(`[data-li="${i}"]`) : null;
    if (row) {
      row.classList.add('on');
      el.scrollTo({ top: row.offsetTop - el.clientHeight / 2 + row.clientHeight / 2, behavior: 'smooth' });
    }
  }

  function toggleQueue() {
    const q = $('.queue');
    if (q) return q.remove();
    $('.lyrics')?.remove();
    const el = document.createElement('div');
    el.className = 'queue panel';
    document.body.appendChild(el);
    renderQueue();
  }

  function renderQueue() {
    const el = $('.queue');
    if (!el) return;
    el.innerHTML = `<div class="row" style="padding:4px 8px 8px"><b>Queue</b><span class="spacer"></span><button class="btn sm ghost" data-clear>Clear upcoming</button></div>` +
      st.queue.map((t, i) => `<div class="qi ${i === st.index ? 'cur' : ''}" data-i="${i}"><span class="muted small" style="width:20px">${i + 1}</span><div style="min-width:0;flex:1"><div>${esc(t.title)}</div><div class="muted small">${esc(t.artist || '')}</div></div><span class="muted small">${fmtTime(t.duration)}</span></div>`).join('');
    el.onclick = (e) => {
      if (e.target.closest('[data-clear]')) { st.queue = st.queue.slice(0, st.index + 1); return renderQueue(); }
      const qi = e.target.closest('[data-i]');
      if (qi) loadTrack(Number(qi.dataset.i));
    };
  }

  function highlight() {
    const id = cur()?.id;
    for (const tr of document.querySelectorAll('.tracks tr[data-id]')) tr.classList.toggle('playing', Number(tr.dataset.id) === id);
  }

  // Lets the Dashboard show what's playing. Tracks also get marked played near the end.
  let lastReport = 0;
  const report = (force = false, state) => {
    const t = cur();
    if (!t || (!force && Date.now() - lastReport < 15_000)) return;
    lastReport = Date.now();
    api(`/api/items/${t.id}/progress`, { method: 'POST', body: { position: pos(), state: state || (audio.paused ? 'paused' : 'playing'), method: st.method, client: 'music' } }).catch(() => {});
  };
  audio.addEventListener('timeupdate', () => {
    report();
    if (!bar || st.seeking) return;
    const t = cur();
    const p = pos();
    $('[data-r="pos"]', bar).textContent = fmtTime(p);
    syncLyrics();
    $('[data-r="seek"]', bar).value = t?.duration ? Math.round((p / t.duration) * 1000) : 0;
  });
  audio.addEventListener('play', () => { if (bar) $('[data-r="play"]', bar).textContent = '❚❚'; });
  audio.addEventListener('pause', () => { if (bar) $('[data-r="play"]', bar).textContent = '▶'; if (!audio.ended) report(true); });
  audio.addEventListener('ended', () => {
    const t = cur();
    if (t) api(`/api/items/${t.id}/progress`, { method: 'POST', body: { position: t.duration || 0, played: true } }).catch(() => {});
    next(false);
  });
  audio.addEventListener('error', () => {
    // Direct play failed in this browser: retry through the transcoder.
    const t = cur();
    if (t && st.method === 'direct' && audio.getAttribute('src')) {
      st.method = 'transcode';
      st.offset = 0;
      audio.src = `/api/items/${t.id}/transcode?start=0`;
      audio.play().catch(() => {});
    }
  });
  /** Media keys go to the music player; the video player borrows them while a video is open. */
  function bindMediaKeys() {
    if (!('mediaSession' in navigator)) return;
    const on = (name, fn) => { try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* not supported here */ } };
    on('play', () => { if (cur()) audio.play(); });
    on('pause', () => audio.pause());
    on('nexttrack', () => next(true));
    on('previoustrack', () => prev());
    on('seekbackward', null);
    on('seekforward', null);
    const t = cur();
    navigator.mediaSession.metadata = t ? new MediaMetadata({ title: t.title, artist: t.artist || '', album: t.album || '', artwork: [{ src: img(t.id, 512), sizes: '512x512', type: 'image/jpeg' }] }) : null;
  }
  bindMediaKeys();

  return {
    play(tracks, index = 0) { st.queue = [...tracks]; loadTrack(index); },
    enqueue(tracks) {
      const wasEmpty = !st.queue.length;
      st.queue.push(...tracks);
      if (wasEmpty) loadTrack(0); else renderQueue();
    },
    pause() { audio.pause(); },
    stop,
    highlight,
    bindMediaKeys,
  };
}

export const music = createMusic();
