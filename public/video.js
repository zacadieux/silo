// Full-screen video player with direct play, remux/transcode fallback, subtitles and resume.
import { $, esc, api, toast, fmtTime, modal, state, pickTracks } from './util.js';
import { music } from './music.js';

// hls.js (Apache-2.0) is loaded on first use for adaptive streaming in browsers without native HLS.
let hlsLib = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  hlsLib ??= new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = '/vendor/hls.light.min.js';
    sc.onload = () => resolve(window.Hls);
    sc.onerror = () => { hlsLib = null; reject(new Error('Could not load the streaming library')); };
    document.head.appendChild(sc);
  });
  return hlsLib;
}

function qualityOptions(item) {
  const h = item.height || 720;
  const rungs = [1080, 720, 480, 360].filter((x) => x <= h);
  if (!rungs.length) rungs.push(h - (h % 2));
  const opts = [];
  if (item.playback?.mode !== 'transcode') opts.push(['orig', 'Original']);
  opts.push(['auto', 'Auto (adaptive)']);
  for (const x of rungs) opts.push([String(x), `${x}p`]);
  return opts;
}

function parseVtt(text) {
  const toSec = (t) => {
    const p = t.trim().replace(',', '.').split(':').map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  };
  const cues = [];
  for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const body = lines.slice(i + 1).join('\n').trim();
    if (body) cues.push({ start: toSec(a), end: toSec(b.trim().split(/\s+/)[0]), text: body });
  }
  return cues;
}

let current = null;

/** Play a list of movies/episodes in order (playlists). */
export async function playQueue(ids, index = 0) {
  if (index < 0 || index >= ids.length) return;
  const [item, next] = await Promise.all([api(`/api/items/${ids[index]}`), index + 1 < ids.length ? api(`/api/items/${ids[index + 1]}`) : null]);
  item.next = next;
  openVideo(item, { start: item.played ? 0 : item.position || 0, queue: ids, index });
}

export function openVideo(item, { start = 0, queue = null, index = 0 } = {}) {
  if (current) current.close(false);
  music.pause();
  const layer = $('#video-layer');
  layer.hidden = false;
  document.body.style.overflow = 'hidden';
  const showSeries = item.seriesTitle ? `${esc(item.seriesTitle)} · S${item.parentIndex}E${item.index} · ` : '';
  layer.innerHTML = `
    <video playsinline preload="auto"></video>
    <button class="btn skip-btn" data-r="skip" hidden>Skip intro ⏭</button>
    <div class="vctl">
      <div class="top"><button class="icon-btn big" data-a="close" title="Back (Esc)">←</button>
        <div><div class="title">${showSeries}${esc(item.title)}</div><div class="muted small" data-r="mode"></div></div></div>
      <div class="center" data-r="center"></div>
      <div class="bottom">
        <div class="seekbar" data-r="seek"><div class="track"><div class="buf" data-r="buf"></div><div class="fill" data-r="fill"></div><div class="marks" data-r="marks"></div></div><div class="knob" data-r="knob"></div><div class="hover-t" data-r="hover"><img data-r="pv" alt="" hidden><span data-r="hoverc" class="hc"></span><span data-r="hovert"></span></div></div>
        <div class="row">
          <button class="icon-btn big" data-a="toggle" data-r="playbtn" title="Play/pause (Space)">▶</button>
          <button class="icon-btn" data-a="back" title="Back 10s (←)">⟲ 10</button>
          <button class="icon-btn" data-a="fwd" title="Forward 30s (→)">30 ⟳</button>
          <button class="icon-btn" data-a="mute" data-r="mutebtn" title="Mute (M)">🔊</button>
          <input type="range" class="vol" data-r="vol" min="0" max="1" step="0.05" value="1" style="width:90px">
          <span class="time" data-r="time">0:00 / ${fmtTime(item.duration)}</span>
          <span class="spacer"></span>
          <select data-r="audio" title="Audio track" hidden></select>
          <select data-r="subs" title="Subtitles" hidden></select>
          <select data-r="speed" title="Playback speed">${[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => `<option value="${v}" ${v === 1 ? 'selected' : ''}>${v === 1 ? 'Speed 1×' : `${v}×`}</option>`).join('')}</select>
          <select data-r="quality" title="Quality">${qualityOptions(item).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
          ${item.next ? '<button class="icon-btn" data-a="next" title="Next episode">⏭</button>' : ''}
          <button class="icon-btn" data-a="link" title="Copy a stream link for VLC or another player">🔗</button>
          <button class="icon-btn" data-a="cast" data-r="cast" title="Cast to a TV or speaker" hidden>📺</button>
          ${document.pictureInPictureEnabled ? '<button class="icon-btn" data-a="pip" title="Picture in picture (P)">⧉</button>' : ''}
          <button class="icon-btn" data-a="help" title="Keyboard shortcuts (?)">?</button>
          <button class="icon-btn" data-a="fs" title="Fullscreen (F)">⛶</button>
        </div>
      </div>
    </div>`;
  const video = $('video', layer);
  const ctl = $('.vctl', layer);
  const r = (n) => $(`[data-r="${n}"]`, layer);
  const duration = item.duration || 0;
  const st = { offset: 0, method: null, mode: 'auto', maxHeight: '', audio: 0, burn: null, cues: [], track: null, lastReport: 0, closed: false, loadSeq: 0 };
  const picked = pickTracks(item, state.me?.prefs);

  // Prefer direct play only when this browser says it can handle the file.
  if (item.playback?.mode === 'direct' && !video.canPlayType(item.playback.mime)) st.mode = 'nodirect';
  if (item.playback?.mode !== 'direct') st.mode = 'nodirect';
  // Files that need full transcoding stream adaptively by default: real seeking, quality follows the connection.
  st.session = Math.random().toString(36).slice(2, 12);
  st.quality = item.playback?.mode === 'transcode' ? 'auto' : 'orig';
  if (st.quality === 'auto') st.mode = 'hls';
  // Preferred audio language: browsers can't switch tracks in a direct-played file, so remux instead.
  st.audio = picked.audio;
  if (st.audio && st.mode !== 'hls') st.mode = 'nodirect';
  // Picture subtitles are drawn into the picture, which needs the adaptive (re-encoded) stream.
  if (picked.sub.startsWith('burn:')) { st.burn = Number(picked.sub.split(':')[1]); st.quality = 'auto'; st.mode = 'hls'; }
  r('quality').value = st.quality;

  const pos = () => st.offset + (video.currentTime || 0);

  // --- chapters: ticks on the seek bar, names in the hover tooltip, and Skip intro / Skip recap
  st.chapters = [];
  api(`/api/items/${item.id}/chapters`).then(({ chapters }) => {
    if (st.closed || !duration) return;
    st.chapters = chapters;
    r('marks').innerHTML = chapters.filter((c) => c.start > 1).map((c) => `<i style="left:${(c.start / duration) * 100}%"></i>`).join('');
  }).catch(() => {});
  const chapterAt = (t) => st.chapters.find((c) => t >= c.start && t < c.end);
  function paintSkip(p) {
    const c = chapterAt(p);
    const btn = r('skip');
    const show = c?.skip && c.end - p > 2;
    if (show) btn.textContent = c.skip === 'recap' ? 'Skip recap ⏭' : 'Skip intro ⏭';
    btn.hidden = !show;
    btn.dataset.to = show ? String(c.end) : '';
  }

  async function load(t) {
    const seq = ++st.loadSeq;
    const qs = new URLSearchParams({ start: String(Math.max(0, t)), mode: st.mode, s: st.session });
    if (st.maxHeight) qs.set('maxHeight', st.maxHeight);
    if (st.audio) qs.set('audio', String(st.audio));
    if (st.burn !== null) qs.set('burn', String(st.burn));
    r('center').innerHTML = '<div class="spinner" style="margin:0"></div>';
    let info;
    try { info = await api(`/api/items/${item.id}/playback?${qs}`); } catch (e) { return fail(e.message); }
    if (seq !== st.loadSeq || st.closed) return;
    st.method = info.method;
    st.shareUrl = info.shareUrl;
    st.offset = info.offset;
    destroyHls();
    r('mode').textContent = { direct: 'Direct play', remux: 'Direct stream (remux)', transcode: `Transcoding${st.maxHeight ? ` to ${st.maxHeight}p` : ''}`, hls: 'Adaptive stream' }[info.method];
    if (info.method === 'hls') return startHls(info.url, t);
    video.src = info.url;
    if (info.method === 'direct' && t > 0) {
      video.addEventListener('loadedmetadata', () => { video.currentTime = t; }, { once: true });
    }
    applyCues();
    video.play().catch(() => { r('center').innerHTML = ''; });
  }

  // --- adaptive streaming
  function destroyHls() {
    if (st.hls) { st.hls.destroy(); st.hls = null; }
  }
  function levelLabel() {
    const lv = st.hls?.levels?.[st.hls.currentLevel];
    const h = lv?.height || st.hlsHeight;
    r('mode').textContent = `Adaptive stream${h ? ` · ${h}p` : ''}${st.quality === 'auto' ? ' (auto)' : ''}`;
    st.hlsHeight = h;
  }
  async function startHls(url, t) {
    const pickLevel = () => {
      if (!st.hls) return;
      const want = st.quality === 'auto' ? -1 : st.hls.levels.findIndex((l) => l.height === Number(st.quality));
      st.hls.currentLevel = want;
      st.hls.loadLevel = want;
    };
    const native = video.canPlayType('application/vnd.apple.mpegurl');
    let Hls = null;
    try { Hls = await loadHls(); } catch { /* fall through to native */ }
    if (st.closed) return;
    if (Hls?.isSupported()) {
      const hls = new Hls({ startPosition: t, maxBufferLength: 30, maxMaxBufferLength: 60, capLevelToPlayerSize: true, fragLoadingTimeOut: 70000, manifestLoadingTimeOut: 20000 });
      st.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => { pickLevel(); levelLabel(); video.play().catch(() => { r('center').innerHTML = ''; }); });
      hls.on(Hls.Events.LEVEL_SWITCHED, levelLabel);
      let recovered = 0;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && recovered++ < 3) return hls.startLoad();
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recovered++ < 3) return hls.recoverMediaError();
        fallback();
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (native) {
      // Safari / iOS play HLS themselves (they choose the quality).
      video.src = url;
      video.addEventListener('loadedmetadata', () => { if (t > 0) video.currentTime = t; }, { once: true });
      video.play().catch(() => { r('center').innerHTML = ''; });
    } else {
      st.mode = 'transcode';
      return load(t);
    }
    applyCues();
  }

  function fail(msg) {
    r('center').innerHTML = `<div class="vmsg">${esc(msg)}</div>`;
  }

  function fallback() {
    if (st.closed) return;
    const t = pos();
    if (st.method === 'direct') { st.mode = 'nodirect'; return load(t); }
    if (st.method === 'remux') { st.mode = 'transcode'; return load(t); }
    if (st.method === 'hls') { st.mode = 'transcode'; st.quality = 'orig'; return load(t); }
    fail('This file could not be played. Check the server log for ffmpeg errors.');
  }

  function seekTo(t) {
    t = Math.max(0, Math.min(duration || Infinity, t));
    if (st.method === 'direct' || st.method === 'hls') video.currentTime = t;
    else load(t);
    report(true);
  }

  // --- subtitles
  function applyCues() {
    if (!st.track) return;
    // A fresh track per load: browsers can keep showing removed cues after the source changes.
    const showing = st.track.mode === 'showing';
    st.track.mode = 'disabled';
    st.track = video.addTextTrack('subtitles', 'Subtitles');
    st.track.mode = showing ? 'showing' : 'hidden';
    for (const c of st.cues) {
      const s = c.start - st.offset;
      const e = c.end - st.offset;
      if (e > 0) st.track.addCue(new VTTCue(Math.max(0, s), e, c.text));
    }
  }
  async function setSubs(value, initial = false) {
    if (!st.track) { st.track = video.addTextTrack('subtitles', 'Subtitles'); }
    // Turning picture subtitles on or off changes the video itself, so reload at the same spot.
    const burn = value.startsWith('burn:') ? Number(value.split(':')[1]) : null;
    if (burn !== st.burn) {
      st.burn = burn;
      if (burn !== null && st.method !== 'hls' && st.method !== 'transcode') { st.quality = 'auto'; st.mode = 'hls'; r('quality').value = 'auto'; }
      if (!initial) load(pos());
    }
    st.cues = [];
    if (burn !== null) { st.track.mode = 'hidden'; return applyCues(); }
    st.track.mode = value ? 'showing' : 'hidden';
    if (value) {
      const [kind, index] = value.split(':');
      try {
        const res = await fetch(`/api/items/${item.id}/subtitles/${kind}/${index}`);
        if (!res.ok) throw new Error('Subtitle could not be loaded');
        st.cues = parseVtt(await res.text());
      } catch (e) { toast(e.message, true); }
    }
    applyCues();
  }

  const subs = item.subtitles || [];
  if (subs.length) {
    const s = r('subs');
    s.hidden = false;
    s.innerHTML = '<option value="">Subtitles off</option>' + subs.map((x) => `<option value="${x.kind}:${x.index}">${esc([x.language?.toUpperCase(), x.title, x.forced && 'forced', x.kind === 'external' && 'external', x.kind === 'burn' && 'image'].filter(Boolean).join(' · ') || `Track ${x.index + 1}`)}</option>`).join('');
    s.onchange = () => setSubs(s.value);
    if (picked.sub) { s.value = picked.sub; setSubs(picked.sub, true); }
  }
  const audios = item.audioTracks || [];
  if (audios.length > 1) {
    const a = r('audio');
    a.hidden = false;
    a.innerHTML = audios.map((x, i) => `<option value="${i}">${esc([x.language?.toUpperCase(), x.title, x.codec, x.channels && `${x.channels}ch`].filter(Boolean).join(' · '))}</option>`).join('');
    a.value = String(st.audio);
    a.onchange = () => { st.audio = Number(a.value); if (st.method === 'direct') st.mode = 'nodirect'; load(pos()); };
  }
  r('quality').onchange = (e) => {
    const prev = st.quality;
    st.quality = e.target.value;
    st.maxHeight = '';
    if (st.quality === 'orig' && st.burn !== null) {
      toast('Picture subtitles need a converted stream. Turn them off to play the original.');
      st.quality = prev;
      e.target.value = prev;
      return;
    }
    if (st.quality === 'orig') {
      st.mode = item.playback?.mode === 'direct' && video.canPlayType(item.playback.mime) ? 'auto' : 'nodirect';
      return load(pos());
    }
    // Already streaming adaptively: just switch level, no reload.
    if (st.method === 'hls' && st.hls && prev !== 'orig') {
      const want = st.quality === 'auto' ? -1 : st.hls.levels.findIndex((l) => l.height === Number(st.quality));
      st.hls.currentLevel = want;
      st.hls.loadLevel = want;
      return levelLabel();
    }
    st.mode = 'hls';
    load(pos());
  };

  // --- progress reporting
  async function report(force = false, played) {
    const now = Date.now();
    if (!force && now - st.lastReport < 10_000) return;
    st.lastReport = now;
    const body = { position: pos(), state: st.closed ? 'stopped' : video.paused ? 'paused' : 'playing', method: st.method, quality: st.method === 'hls' ? (st.hlsHeight ? `${st.hlsHeight}p${st.quality === 'auto' ? ' auto' : ''}` : 'auto') : st.maxHeight ? `${st.maxHeight}p` : null };
    if (played !== undefined) body.played = played;
    try { await api(`/api/items/${item.id}/progress`, { method: 'POST', body }); } catch { /* ignore */ }
  }

  // --- UI updates
  function paint() {
    if (st.closed) return;
    const p = pos();
    const pct = duration ? Math.min(100, (p / duration) * 100) : 0;
    r('fill').style.width = `${pct}%`;
    r('knob').style.left = `${pct}%`;
    r('time').textContent = `${fmtTime(p)} / ${fmtTime(duration)}`;
    if (video.buffered.length && duration) {
      const end = st.offset + video.buffered.end(video.buffered.length - 1);
      r('buf').style.left = `${(st.offset / duration) * 100}%`;
      r('buf').style.width = `${Math.max(0, ((end - st.offset) / duration) * 100)}%`;
    }
    if (st.chapters.length) paintSkip(p);
    if (item.next && duration && duration - p < 40 && duration > 120 && !$('.next-up', layer)) showNextUp(false);
  }

  function showNextUp(auto) {
    const n = item.next;
    if (!n) return;
    const el = document.createElement('div');
    el.className = 'next-up panel';
    el.innerHTML = `<img src="/api/items/${n.id}/image?w=240" alt="" style="width:120px;border-radius:6px" onerror="this.remove()">
      <div><div class="muted small">Up next${auto ? ' in <b data-r="cd">8</b>s' : ''}</div><div style="font-weight:600">${n.type === 'episode' ? `S${n.parentIndex}E${n.index} · ` : ''}${esc(n.title)}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm primary" data-a="next">▶ Play now</button><button class="btn sm" data-a="dismiss">Dismiss</button></div></div>`;
    $('.vctl', layer).appendChild(el);
    if (auto) {
      let n2 = 8;
      st.countdown = setInterval(() => {
        n2--;
        const cd = $('[data-r="cd"]', el);
        if (cd) cd.textContent = n2;
        if (n2 <= 0) { clearInterval(st.countdown); playNext(); }
      }, 1000);
    }
  }

  async function playNext() {
    if (!item.next) return;
    await report(true, true);
    if (queue) return playQueue(queue, index + 1);
    const next = await api(`/api/items/${item.next.id}`);
    openVideo(next, { start: next.played ? 0 : next.position || 0 });
  }

  video.addEventListener('timeupdate', () => { paint(); report(); });
  video.addEventListener('playing', () => { r('center').innerHTML = ''; r('playbtn').textContent = '❚❚'; });
  video.addEventListener('waiting', () => { r('center').innerHTML = '<div class="spinner" style="margin:0"></div>'; });
  video.addEventListener('pause', () => { r('playbtn').textContent = '▶'; report(true); });
  video.addEventListener('loadedmetadata', () => {
    // Some browsers "play" unsupported video as audio-only. Treat a missing picture as a failure.
    if (item.videoCodec && video.videoWidth === 0 && st.method === 'direct') fallback();
  });
  video.addEventListener('error', () => { if (!st.hls && video.getAttribute('src')) fallback(); });
  video.addEventListener('ended', async () => {
    // A transcode ending well before the real end means ffmpeg stopped early; resume from there.
    if (st.method !== 'direct' && st.method !== 'hls' && duration && duration - pos() > 15) return load(pos());
    await report(true, true);
    if (item.next) { $('.next-up', layer)?.remove(); showNextUp(true); } else close();
  });

  // --- controls
  const seek = r('seek');
  const tAt = (e) => { const b = seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * duration; };
  seek.onclick = (e) => seekTo(tAt(e));
  // Hover previews: a frame every 10 s, generated on demand and cached by the server.
  let pvTimer;
  let pvBucket = -1;
  seek.onmousemove = (e) => {
    const t = tAt(e);
    r('hovert').textContent = fmtTime(t);
    r('hoverc').textContent = st.chapters.length ? chapterAt(t)?.title || '' : '';
    r('hover').style.left = `${(t / duration) * 100}%`;
    const bucket = Math.floor(t / 10) * 10;
    if (bucket === pvBucket) return;
    clearTimeout(pvTimer);
    pvTimer = setTimeout(() => {
      pvBucket = bucket;
      const im = r('pv');
      im.onload = () => { im.hidden = false; };
      im.onerror = () => { im.hidden = true; };
      im.src = `/api/items/${item.id}/preview?t=${bucket}`;
    }, 120);
  };
  r('vol').oninput = (e) => { video.volume = Number(e.target.value); video.muted = false; r('mutebtn').textContent = '🔊'; };

  const setSpeed = (v) => {
    v = Math.min(2, Math.max(0.5, Math.round(v * 100) / 100));
    video.playbackRate = v;
    st.rate = v;
    const sel = r('speed');
    if (![...sel.options].some((o) => Number(o.value) === v)) sel.insertAdjacentHTML('beforeend', `<option value="${v}">${v}×</option>`);
    sel.value = String(v);
  };
  r('skip').onclick = () => { if (r('skip').dataset.to) { seekTo(Number(r('skip').dataset.to)); r('skip').hidden = true; } };
  r('speed').onchange = (e) => setSpeed(Number(e.target.value));
  // Sources reload on quality/audio changes; keep the chosen speed.
  video.addEventListener('loadedmetadata', () => { if (st.rate && st.rate !== 1) video.playbackRate = st.rate; });
  const pip = () => {
    if (document.pictureInPictureElement) return document.exitPictureInPicture().catch(() => {});
    video.requestPictureInPicture?.().catch((err) => toast(err.message, true));
  };
  const help = () => {
    const old = $('.vhelp', layer);
    if (old) return old.remove();
    const keys = [['Space / K', 'Play or pause'], ['← / →', 'Back 10 s / forward 30 s'], ['J / L', 'Back / forward 10 s'], ['↑ / ↓', 'Volume'], ['M', 'Mute'], ['F', 'Fullscreen'],
      ['P', 'Picture in picture'], ['C', 'Subtitles on / off'], ['< / >', 'Slower / faster'], ['0–9', 'Jump to 0%–90%'], ['S', 'Skip intro'], ['N', 'Next episode'], ['Esc', 'Close the player']];
    const el = document.createElement('div');
    el.className = 'vhelp panel';
    el.innerHTML = `<div class="row" style="margin-bottom:10px"><b>Keyboard shortcuts</b><span class="spacer"></span><button class="icon-btn" data-a="help">✕</button></div>
      <table>${keys.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table>`;
    ctl.appendChild(el);
  };
  let lastSub = '';
  const toggleSubs = () => {
    const sel = r('subs');
    if (sel.hidden) return toast('No subtitles for this video');
    if (sel.value) { lastSub = sel.value; sel.value = ''; } else sel.value = lastSub || sel.options[1]?.value || '';
    sel.onchange();
    toast(sel.value ? `Subtitles: ${sel.selectedOptions[0].textContent}` : 'Subtitles off');
  };
  const toggle = () => (video.paused ? video.play().catch(() => {}) : video.pause());
  const fs = () => (document.fullscreenElement ? document.exitFullscreen() : layer.requestFullscreen?.().catch(() => {}));
  ctl.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) { if ((e.target === ctl || e.target.classList.contains('center')) && !touchTap) toggle(); return; }
    if (a === 'close') close();
    if (a === 'toggle') toggle();
    if (a === 'back') seekTo(pos() - 10);
    if (a === 'fwd') seekTo(pos() + 30);
    if (a === 'mute') { video.muted = !video.muted; r('mutebtn').textContent = video.muted ? '🔇' : '🔊'; }
    if (a === 'fs') fs();
    if (a === 'pip') pip();
    if (a === 'help') help();
    if (a === 'cast') {
      if (video.webkitShowPlaybackTargetPicker) video.webkitShowPlaybackTargetPicker();
      else video.remote?.prompt().catch((err) => { if (err.name !== 'AbortError') toast(err.message, true); });
    }
    if (a === 'link') {
      const link = new URL(st.shareUrl, location.href).href;
      navigator.clipboard?.writeText(link).then(() => toast('Stream link copied. It works for 12 hours.'), () => showLink(link)) ?? showLink(link);
      video.pause();
    }
    if (a === 'next') { clearInterval(st.countdown); playNext(); }
    if (a === 'dismiss') { clearInterval(st.countdown); e.target.closest('.next-up').remove(); }
  });
  ctl.addEventListener('dblclick', (e) => { if (e.target === ctl) fs(); });

  let idle;
  const wake = () => { ctl.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => { if (!video.paused) ctl.classList.add('idle'); }, 3000); };
  layer.onmousemove = wake;
  // Touch: tap shows or hides the controls; double-tap the left or right side to jump 10 s.
  let touchTap = false;
  let lastTap = { t: 0, side: null };
  let tapTimer;
  const blank = (el) => el === ctl || el.classList?.contains('center') || el.tagName === 'VIDEO';
  layer.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !blank(e.target)) wake(); });
  layer.addEventListener('pointerup', (e) => {
    touchTap = e.pointerType === 'touch';
    if (!touchTap || !blank(e.target)) return;
    const w = layer.clientWidth;
    const side = e.clientX < w / 3 ? 'left' : e.clientX > (w * 2) / 3 ? 'right' : 'mid';
    const now = Date.now();
    if (now - lastTap.t < 300 && side === lastTap.side && side !== 'mid') {
      clearTimeout(tapTimer);
      seekTo(pos() + (side === 'left' ? -10 : 10));
      ripple(side);
      lastTap = { t: now, side };
      return;
    }
    lastTap = { t: now, side };
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      if (ctl.classList.contains('idle')) wake();
      else if (!video.paused) { clearTimeout(idle); ctl.classList.add('idle'); }
    }, 260);
  });
  function ripple(side) {
    const el = document.createElement('div');
    el.className = `tap-ripple ${side}`;
    el.textContent = side === 'left' ? '⟲ 10' : '10 ⟳';
    layer.appendChild(el);
    setTimeout(() => el.remove(), 650);
  }
  const onKey = (e) => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') { e.preventDefault(); toggle(); }
    else if (k === 'arrowleft') seekTo(pos() - 10);
    else if (k === 'arrowright') seekTo(pos() + 30);
    else if (k === 'j') seekTo(pos() - 10);
    else if (k === 'l') seekTo(pos() + 10);
    else if (k === 'arrowup') { e.preventDefault(); video.volume = Math.min(1, video.volume + 0.1); r('vol').value = video.volume; }
    else if (k === 'arrowdown') { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.1); r('vol').value = video.volume; }
    else if (k === 'p') pip();
    else if (k === 'c') toggleSubs();
    else if (e.key === '<' || e.key === ',') { setSpeed((st.rate || 1) - 0.25); toast(`Speed ${st.rate}×`); }
    else if (e.key === '>' || e.key === '.') { setSpeed((st.rate || 1) + 0.25); toast(`Speed ${st.rate}×`); }
    else if (/^[0-9]$/.test(k) && duration) seekTo((Number(k) / 10) * duration);
    else if (k === 's' && !r('skip').hidden) { seekTo(Number(r('skip').dataset.to)); r('skip').hidden = true; }
    else if (k === 'n' && item.next) { clearInterval(st.countdown); playNext(); }
    else if (e.key === '?') help();
    else if (k === 'f') fs();
    else if (k === 'm') { video.muted = !video.muted; }
    else if (k === 'escape' && $('.vhelp', layer)) $('.vhelp', layer).remove();
    else if (k === 'escape' && !document.fullscreenElement) close();
    else return;
    wake();
  };
  document.addEventListener('keydown', onKey);

  function close(refresh = true) {
    if (st.closed) return;
    st.closed = true;
    clearInterval(st.countdown);
    const saved = report(true);
    document.removeEventListener('keydown', onKey);
    video.pause();
    destroyHls();
    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
    if (st.method === 'hls') api('/api/hls/stop', { method: 'POST', body: { s: st.session } }).catch(() => {});
    video.removeAttribute('src');
    video.load(); // aborts the request so the server stops ffmpeg
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    layer.hidden = true;
    layer.innerHTML = '';
    document.body.style.overflow = '';
    current = null;
    if (refresh) saved.finally(() => document.dispatchEvent(new Event('silo:refresh')));
  }

  function showLink(link) {
    const m = modal(`<h3>Stream link</h3><p class="muted small">Open this in VLC (Media > Open Network Stream) or any player. It works for 12 hours, for this title only.</p>
      <input type="text" readonly value="${esc(link)}" style="width:100%"><div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn" data-x>Close</button></div>`);
    const input = $('input', m.el);
    input.focus();
    input.select();
    $('[data-x]', m.el).onclick = m.close;
  }

  // Casting: the Remote Playback API (Chromecast in Chrome/Android) or AirPlay in Safari.
  // The cast device fetches the signed URL itself, so it doesn't need the sign-in cookie.
  const castBtn = r('cast');
  if (window.WebKitPlaybackTargetAvailabilityEvent) {
    video.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => { castBtn.hidden = e.availability !== 'available'; });
  } else if (video.remote?.watchAvailability) {
    video.remote.watchAvailability((available) => { if (!st.closed) castBtn.hidden = !available; }).catch(() => {});
  }

  current = { close };
  wake();
  load(start || 0);
  return current;
}
