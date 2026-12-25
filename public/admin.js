// Admin dashboard: libraries, users, settings.
import { $, esc, api, toast, modal, LANGUAGES } from './util.js';

const TYPES = { movies: 'Movies', tv: 'TV shows', music: 'Music' };
let pollTimer = null;

function ago(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
}

/** Folder picker that browses the server's filesystem (inside Docker: the container's view, e.g. /media). */
function pickFolder(start) {
  return new Promise((resolve) => {
    const m = modal(`<h3>Choose a folder</h3>
      <div class="muted small" style="margin-bottom:8px">Drives and folders you mounted into Silo:</div>
      <div class="row" data-r="roots" style="margin-bottom:10px"></div>
      <div class="path-row"><input type="text" data-r="path"><button class="btn sm" data-a="go">Go</button></div>
      <div class="fs-list" data-r="list"></div>
      <div class="row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="pick">Use this folder</button></div>`);
    const r = (n) => $(`[data-r="${n}"]`, m.el);
    let cur = start;
    const go = async (p) => {
      try {
        const d = await api(`/api/fs?path=${encodeURIComponent(p)}`);
        cur = d.path;
        r('path').value = d.path;
        r('list').innerHTML = (d.parent ? `<div data-p="${esc(d.parent)}">⬑ ..</div>` : '') +
          (d.dirs.map((n) => `<div data-p="${esc(d.path.replace(/\/$/, '') + '/' + n)}">📁 ${esc(n)}</div>`).join('') || '<div class="muted" style="cursor:default">No sub-folders</div>');
      } catch (e) { toast(e.message, true); }
    };
    api('/api/fs/roots').then((roots) => {
      r('roots').innerHTML = roots.map((x) => `<button class="btn sm" data-p="${esc(x.path)}" title="${esc(x.path)}">💽 ${esc(x.label)}</button>`).join('') || '<span class="muted small">None found. See the README for mounting drives.</span>';
    }).catch(() => {});
    m.el.addEventListener('click', (e) => {
      const p = e.target.closest('[data-p]')?.dataset.p;
      if (p) return go(p);
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'go') go(r('path').value);
      if (a === 'cancel') { m.close(); resolve(null); }
      if (a === 'pick') { m.close(); resolve(cur); }
    });
    r('path').onkeydown = (e) => { if (e.key === 'Enter') go(r('path').value); };
    go(start);
  });
}

function libraryForm(lib, settings, done) {
  const m = modal(`<h3>${lib?.id ? 'Edit library' : 'Add library'}</h3><form>
    <label class="field">Type<select name="type" ${lib?.id ? 'disabled' : ''}>${Object.entries(TYPES).map(([v, l]) => `<option value="${v}" ${lib?.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field">Name<input type="text" name="name" value="${esc(lib?.name || '')}" placeholder="Movies" required></label>
    <div class="field">Folders <span class="small">(you can add several, e.g. one per external drive)</span></div>
    <div data-r="paths"></div>
    <button type="button" class="btn sm" data-a="add">+ Add folder</button>
    <p class="muted small" data-r="hint"></p>
    <div class="row" style="margin-top:16px"><span class="spacer"></span><button type="button" class="btn" data-a="cancel">Cancel</button><button class="btn primary">${lib?.id ? 'Save and rescan' : 'Add and scan'}</button></div></form>`);
  const paths = [...(lib?.paths || [])];
  const form = $('form', m.el);
  const hint = () => {
    const t = form.type.value;
    $('[data-r="hint"]', m.el).textContent = {
      movies: 'Movies: one file per movie, ideally "Title (Year).ext", optionally in its own folder with poster.jpg.',
      tv: 'TV: Show Name/Season 1/Show Name S01E01.ext. Put poster.jpg in the show folder for artwork.',
      music: 'Music: tags are read from the files. Artist/Album/01 - Track.ext folders are used when tags are missing.',
    }[t];
    if (!lib && !form.name.value) form.name.placeholder = TYPES[t];
  };
  const paint = () => {
    $('[data-r="paths"]', m.el).innerHTML = paths.map((p, i) => `<div class="path-row"><input type="text" value="${esc(p)}" data-i="${i}"><button type="button" class="btn sm" data-browse="${i}">Browse</button><button type="button" class="btn sm danger" data-rm="${i}">✕</button></div>`).join('')
      || '<div class="muted small" style="margin-bottom:8px">No folders yet.</div>';
  };
  paint();
  hint();
  form.type.onchange = hint;
  m.el.addEventListener('input', (e) => { if (e.target.dataset.i !== undefined) paths[Number(e.target.dataset.i)] = e.target.value; });
  m.el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'cancel') return m.close();
    if (a === 'add' || e.target.dataset.browse !== undefined) {
      const i = a === 'add' ? paths.length : Number(e.target.dataset.browse);
      const picked = await pickFolder(paths[i] || settings.mediaRoot || '/');
      if (picked) { paths[i] = picked; paint(); }
      // pickFolder replaced the modal content; reopen this form with state preserved.
      return libraryForm({ ...(lib || {}), _draft: true, type: form.type.value, name: form.name.value, paths: paths.filter(Boolean) }, settings, done);
    }
    if (e.target.dataset.rm !== undefined) { paths.splice(Number(e.target.dataset.rm), 1); paint(); }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: form.name.value.trim() || TYPES[form.type.value], type: form.type.value, paths: paths.filter((p) => p.trim()) };
    try {
      if (lib?.id) await api(`/api/libraries/${lib.id}`, { method: 'PUT', body });
      else await api('/api/libraries', { method: 'POST', body });
      m.close();
      toast(lib?.id ? 'Saved. Rescanning…' : 'Library added. Scanning…');
      done();
    } catch (err) { toast(err.message, true); }
  };
}

/** Files the scan couldn't read and titles that exist more than once. Silo never deletes media, so it only points them out. */
function healthPanel({ problems, duplicates }) {
  const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round((b || 0) / 1e6))} MB`);
  const path = (p) => `<code style="word-break:break-all">${esc(p)}</code>`;
  let out = '';
  if (problems.length) {
    out += `<details class="panel" style="margin-top:18px" ${problems.length <= 5 ? 'open' : ''}><summary style="cursor:pointer"><b>${problems.length} file${problems.length === 1 ? '' : 's'} or folder${problems.length === 1 ? '' : 's'} couldn't be read</b></summary>
      <p class="muted small">Anything already in Silo is kept, and every scan tries again. A file that stays here is probably damaged or only partly copied; a lot at once usually means a problem with the drive.</p>
      <table class="list"><tbody>${problems.map((p) => `<tr><td class="small">${esc(p.library)}</td><td class="small">${path(p.file)}<div class="muted">${esc(p.error)}</div></td></tr>`).join('')}</tbody></table></details>`;
  }
  if (duplicates.length) {
    const extra = duplicates.reduce((a, d) => a + d.files.slice(1).reduce((x, f) => x + (f.size || 0), 0), 0);
    out += `<details class="panel" style="margin-top:18px"><summary style="cursor:pointer"><b>${duplicates.length} title${duplicates.length === 1 ? '' : 's'} with more than one file</b> <span class="muted small">· about ${gb(extra)} in the smaller copies</span></summary>
      <p class="muted small">These may be real duplicates, or different cuts. Silo doesn't delete media files; remove the ones you don't want yourself and it notices.</p>
      ${duplicates.map((d) => `<div style="margin-top:12px"><b class="small">${esc(d.title)}</b>${d.files.map((f) => `<div class="small" style="margin-top:3px"><a href="#/item/${f.id}">${path(f.path)}</a> <span class="muted">${f.height ? `${f.height}p · ` : ''}${gb(f.size)}</span></div>`).join('')}</div>`).join('')}</details>`;
  }
  return out;
}

async function librariesTab(el, ctx) {
  const [libs, settings, scan, health] = await Promise.all([api('/api/libraries'), api('/api/settings'), api('/api/scan/status'), api('/api/health').catch(() => ({ problems: [], duplicates: [] }))]);
  const scanLine = scan.running
    ? `<div class="panel" style="margin-bottom:16px">Scanning <b>${esc(scan.libraryName)}</b>… ${scan.done} / ${scan.total} files${scan.queue.length ? ` · ${scan.queue.length} more queued` : ''}</div>`
    : scan.lastError ? `<div class="panel" style="margin-bottom:16px;color:var(--danger)">Last scan error: ${esc(scan.lastError)}</div>` : '';
  const low = libs.flatMap((l) => l.lowSpace || []).filter((d, i, a) => a.findIndex((x) => x.total === d.total && x.free === d.free) === i);
  const lowLine = low.map((d) => `<div class="panel" style="margin-bottom:16px;border-color:var(--danger);color:var(--danger)">Low disk space: ${(d.free / 1e9).toFixed(1)} GB free of ${(d.total / 1e9).toFixed(0)} GB on the drive with ${esc(d.path)}</div>`).join('');
  el.innerHTML = `${scanLine}${lowLine}<div class="row" style="margin-bottom:14px"><button class="btn primary" data-a="add">+ Add library</button><button class="btn" data-a="scanall" ${libs.length ? '' : 'disabled'}>↻ Scan all</button></div>
    ${libs.length ? `<table class="list"><thead><tr><th>Name</th><th>Type</th><th>Folders</th><th>Items</th><th>Last scan</th><th></th></tr></thead><tbody>
      ${libs.map((l) => `<tr><td><a href="#/library/${l.id}"><b>${esc(l.name)}</b></a></td><td>${TYPES[l.type]}</td>
        <td class="small">${l.paths.map((p) => esc(p) + (l.offline.includes(p) ? ' <span class="badge" style="color:var(--danger)" title="Folder missing or empty at last scan. Items kept.">offline</span>' : '')).join('<br>')}</td>
        <td class="small">${esc(Object.entries(l.counts).map(([k, v]) => `${v} ${k}${v === 1 ? '' : k === 'series' ? '' : 's'}`).join(', ') || '—')}</td>
        <td class="small">${ago(l.lastScan)}</td>
        <td style="white-space:nowrap"><button class="btn sm" data-scan="${l.id}">Scan</button> <button class="btn sm" data-edit="${l.id}">Edit</button> <button class="btn sm danger" data-del="${l.id}">Delete</button></td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">Add a library and point it at a folder of movies, TV shows or music.</div>'}${scan.running ? '' : healthPanel(health)}`;
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.a === 'add') libraryForm(null, settings, () => { ctx.onLibrariesChanged(); librariesTab(el, ctx); });
      if (t.dataset.a === 'scanall') { await api('/api/scan', { method: 'POST' }); toast('Scan started'); librariesTab(el, ctx); }
      if (t.dataset.scan) { await api(`/api/libraries/${t.dataset.scan}/scan`, { method: 'POST' }); toast('Scan started'); librariesTab(el, ctx); }
      if (t.dataset.edit) libraryForm(libs.find((l) => l.id === Number(t.dataset.edit)), settings, () => { ctx.onLibrariesChanged(); librariesTab(el, ctx); });
      if (t.dataset.del) {
        const l = libs.find((x) => x.id === Number(t.dataset.del));
        const m = modal(`<h3>Delete “${esc(l.name)}”?</h3><p class="muted">This removes the library and watch history for it from Silo. Your media files are not touched.</p>
          <div class="row"><span class="spacer"></span><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Delete</button></div>`);
        m.el.onclick = async (ev) => {
          const x = ev.target.dataset.x;
          if (x === 'no') m.close();
          if (x === 'yes') { await api(`/api/libraries/${l.id}`, { method: 'DELETE' }); m.close(); ctx.onLibrariesChanged(); librariesTab(el, ctx); }
        };
      }
    } catch (err) { toast(err.message, true); }
  };
  clearTimeout(pollTimer);
  if (scan.running || scan.queue.length) {
    pollTimer = setTimeout(() => { if (location.hash.startsWith('#/admin') && !$('.modal')) librariesTab(el, ctx).then(ctx.onLibrariesChanged); }, 2000);
  }
}

function accessPicker(libs, ids) {
  const all = ids === null || ids === undefined;
  return `<div class="field">Libraries this user can see</div>
    <label class="check" style="margin-bottom:8px"><input type="checkbox" name="all" ${all ? 'checked' : ''}> All libraries, including ones added later</label>
    <div data-r="libs" style="display:grid;gap:6px;margin:0 0 16px 26px;${all ? 'opacity:.45;pointer-events:none' : ''}">
      ${libs.map((l) => `<label class="check"><input type="checkbox" name="lib" value="${l.id}" ${all || ids.includes(l.id) ? 'checked' : ''}> ${esc(l.name)}</label>`).join('')}</div>`;
}
function wireAccess(form) {
  const box = $('[data-r="libs"]', form);
  form.all.onchange = () => { box.style.opacity = form.all.checked ? '.45' : ''; box.style.pointerEvents = form.all.checked ? 'none' : ''; };
  return () => (form.all.checked ? null : [...form.querySelectorAll('input[name=lib]:checked')].map((i) => Number(i.value)));
}

async function usersTab(el) {
  const [users, me, libs] = await Promise.all([api('/api/users'), api('/api/me'), api('/api/libraries')]);
  const libNames = (ids) => (ids === null ? 'All' : ids.map((id) => libs.find((l) => l.id === id)?.name).filter(Boolean).join(', ') || 'None');
  el.innerHTML = `<div class="row" style="margin-bottom:14px"><button class="btn primary" data-a="add">+ Add user</button></div>
    <table class="list"><thead><tr><th>User</th><th>Role</th><th>Libraries</th><th>Last active</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td><b>${esc(u.username)}</b>${u.id === me.id ? ' <span class="badge">you</span>' : ''}</td><td>${u.isAdmin ? 'Admin' : 'User'}</td><td class="small">${u.isAdmin ? 'All' : esc(libNames(u.libraryIds))}</td><td class="small" title="Added ${new Date(u.createdAt).toLocaleDateString()}">${ago(u.lastSeen)}</td>
      <td style="white-space:nowrap;text-align:right">${u.isAdmin ? '' : `<button class="btn sm" data-access="${u.id}">Access</button> `}<button class="btn sm" data-pw="${u.id}">Reset password</button>
      ${u.id !== me.id ? `<button class="btn sm" data-role="${u.id}">${u.isAdmin ? 'Make user' : 'Make admin'}</button> <button class="btn sm danger" data-del="${u.id}">Delete</button>` : ''}</td></tr>`).join('')}
    </tbody></table>`;
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const u = users.find((x) => x.id === Number(t.dataset.pw || t.dataset.role || t.dataset.del || t.dataset.access));
    try {
      if (t.dataset.a === 'add') {
        const m = modal(`<h3>Add user</h3><form><label class="field">Username<input type="text" name="username" required></label>
          <label class="field">Password<input type="password" name="password" required autocomplete="new-password"></label>
          <label class="check" style="margin-bottom:16px"><input type="checkbox" name="admin"> Administrator (can manage libraries and users)</label>
          ${accessPicker(libs, null)}
          <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Add</button></div></form>`);
        $('[data-x]', m.el).onclick = m.close;
        const getIds = wireAccess($('form', m.el));
        $('form', m.el).onsubmit = async (ev) => {
          ev.preventDefault();
          const f = ev.target;
          try { await api('/api/users', { method: 'POST', body: { username: f.username.value, password: f.password.value, isAdmin: f.admin.checked, libraryIds: getIds() } }); m.close(); usersTab(el); } catch (err) { toast(err.message, true); }
        };
      }
      if (t.dataset.pw) {
        const m = modal(`<h3>New password for ${esc(u.username)}</h3><form><label class="field">Password<input type="password" name="password" required autocomplete="new-password"></label>
          <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Save</button></div></form>`);
        $('[data-x]', m.el).onclick = m.close;
        $('form', m.el).onsubmit = async (ev) => {
          ev.preventDefault();
          try { await api(`/api/users/${u.id}`, { method: 'PUT', body: { password: ev.target.password.value } }); m.close(); toast('Password updated'); } catch (err) { toast(err.message, true); }
        };
      }
      if (t.dataset.access) {
        const m = modal(`<h3>Library access for ${esc(u.username)}</h3><form>${accessPicker(libs, u.libraryIds)}
          <div class="row"><span class="spacer"></span><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Save</button></div></form>`);
        $('[data-x]', m.el).onclick = m.close;
        const getIds = wireAccess($('form', m.el));
        $('form', m.el).onsubmit = async (ev) => {
          ev.preventDefault();
          try { await api(`/api/users/${u.id}`, { method: 'PUT', body: { libraryIds: getIds() } }); m.close(); toast('Access updated'); usersTab(el); } catch (err) { toast(err.message, true); }
        };
      }
      if (t.dataset.role) { await api(`/api/users/${u.id}`, { method: 'PUT', body: { isAdmin: !u.isAdmin } }); usersTab(el); }
      if (t.dataset.del) {
        const m = modal(`<h3>Delete ${esc(u.username)}?</h3><p class="muted">Their account and watch history will be removed.</p><div class="row"><span class="spacer"></span><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Delete</button></div>`);
        m.el.onclick = async (ev) => {
          if (ev.target.dataset.x === 'no') m.close();
          if (ev.target.dataset.x === 'yes') { await api(`/api/users/${u.id}`, { method: 'DELETE' }); m.close(); usersTab(el); }
        };
      }
    } catch (err) { toast(err.message, true); }
  };
}


// ---------- updates ----------

const UPDATE_STEPS_DOCKER = `<ul class="small" style="margin:8px 0 0;padding-left:18px;line-height:1.7">
  <li><b>Portainer:</b> Stacks › your Silo stack › <i>Update the stack</i> with <i>Re-pull image</i> on (or <i>Pull and redeploy</i> for a Git stack).</li>
  <li><b>Docker Compose:</b> <code>docker compose pull &amp;&amp; docker compose up -d</code> (built from the repo: <code>git pull &amp;&amp; docker compose up -d --build</code>).</li>
  <li><b>One click from here:</b> turn on the <a href="https://github.com/zacadieux/silo#updates" target="_blank" rel="noopener" style="color:var(--accent)">Watchtower part</a> of the stack file and set <code>WATCHTOWER_TOKEN</code>.</li></ul>`;

/** Release notes are Markdown; show headings, bullets and links readably without a Markdown library. */
function notesHtml(md) {
  return md.split(/\r?\n/).map((line) => {
    let h = esc(line).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:var(--accent)">$1</a>');
    if (/^#{1,6}\s/.test(line)) return `<div style="font-weight:600;color:var(--text);margin-top:6px">${h.replace(/^#+\s*/, '')}</div>`;
    if (/^\s*[-*]\s/.test(line)) return `<div style="padding-left:14px;text-indent:-10px">• ${h.replace(/^\s*[-*]\s/, '')}</div>`;
    return h ? `<div>${h}</div>` : '';
  }).join('');
}

function updatesPanel(u) {
  const when = u.checkedAt ? `Checked ${ago(u.checkedAt)}` : 'Not checked yet';
  let body;
  if (!u.enabled) body = '<p class="muted small">Automatic checks are off (<code>SILO_UPDATE_CHECK=0</code>). You can still check now.</p>';
  if (u.installing || u.step) {
    body = `<p data-r="upd-step"><span class="spinner sm"></span> ${esc(u.step || 'Working')}…</p>`;
  } else if (u.available) {
    body = `<p style="margin:0 0 8px"><b>Silo ${esc(u.latest.version)}</b> is available. You have ${esc(u.current)}.</p>
      ${u.latest.notes ? `<details><summary class="small" style="cursor:pointer">What's new</summary><div class="small muted" style="max-height:240px;overflow:auto;margin-top:8px;line-height:1.6">${notesHtml(u.latest.notes)}</div></details>` : ''}
      <div class="row" style="margin-top:12px">${u.canInstall ? '<button class="btn primary" data-upd="install">Update now</button>' : ''}<a class="btn" href="${esc(u.latest.url)}" target="_blank" rel="noopener">Release page</a></div>
      ${u.method === 'docker' && !u.watchtower ? `<p class="small" style="margin:12px 0 0">Silo runs in Docker, so it updates by pulling the new image:</p>${UPDATE_STEPS_DOCKER}` : ''}
      ${u.canInstall ? `<p class="muted small" style="margin:10px 0 0">${u.method === 'docker' ? 'Watchtower pulls the new image and restarts Silo.' : u.method === 'git' ? 'Silo checks out the new version with git and restarts.' : 'Silo downloads the release, checks it, replaces its program files (the old ones are kept in .update-backup) and restarts.'} Your libraries, users and watch history aren't touched. Anyone watching will be interrupted for a few seconds.</p>` : ''}`;
  } else {
    body = `<p style="margin:0">Silo ${esc(u.current)} is up to date.</p>`;
  }
  return `<div class="panel" style="max-width:640px;margin-bottom:18px" id="updates"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Updates</h3>
      <button class="btn sm" data-upd="check" ${u.checking || u.installing ? 'disabled' : ''}>Check now</button></div>
    <div style="margin-top:10px">${body}</div>
    <div class="muted small" style="margin-top:10px">${when}${u.checkError ? ` · <span style="color:var(--danger)">Couldn't check: ${esc(u.checkError)}</span>` : ''}${u.error ? ` · <span style="color:var(--danger)">${esc(u.error)}</span>` : ''}</div></div>`;
}

/** Wires the Updates panel: check, install, then follow the restart and reload into the new version. */
function wireUpdates(el, refresh) {
  if (el.dataset.updWired) return; // the Settings tab re-renders into the same element
  el.dataset.updWired = '1';
  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-upd]')?.dataset.upd;
    if (!a) return;
    e.preventDefault();
    try {
      if (a === 'check') {
        e.target.disabled = true;
        await api('/api/update/check', { method: 'POST' });
        return refresh();
      }
      if (a === 'install') {
        const u = await api('/api/update');
        await api('/api/update/install', { method: 'POST' });
        followInstall(u.latest.version, refresh);
      }
    } catch (err) { toast(err.message, true); refresh(); }
  });
}

async function followInstall(target, refresh) {
  const box = $('#updates');
  const say = (t) => { if (box) $('div', box).nextElementSibling.innerHTML = `<p><span class="spinner sm"></span> ${esc(t)}</p>`; };
  say('Installing…');
  const until = Date.now() + 10 * 60_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const st = await fetch('/api/status', { cache: 'no-store' }).then((r) => r.json());
      if (st.version === target) { toast(`Updated to Silo ${target}`); setTimeout(() => location.reload(), 800); return; }
      const u = await api('/api/update').catch(() => null);
      if (u && !u.installing && u.error) { toast(u.error, true); return refresh(); }
      if (u?.step) say(`${u.step}…`);
    } catch { say('Restarting…'); }
  }
  toast('Silo is taking a while to come back. Reload the page in a minute.', true);
}

const BACKUP_KIND = { daily: 'Daily', update: 'Before an update', manual: 'Made by hand' };
function backupsPanel(b, size) {
  const last = b.backups[0];
  return `<div class="row" style="justify-content:space-between"><h3 style="margin:0">Backups</h3><button class="btn sm" data-bk="now">Back up now</button></div>
    <p class="muted small">Users, libraries, watch history and playlists. Your media files aren't included. ${b.enabled ? `Silo makes one every day and keeps the last ${b.keep}, plus one before each update.` : 'Daily backups are off (<code>SILO_BACKUP=0</code>).'}
      They're on the same drive as Silo, so download one now and then to keep somewhere else.</p>
    ${b.error ? `<p class="small" style="color:var(--danger)">The last daily backup failed: ${esc(b.error)}</p>` : ''}
    ${last ? `<table class="list"><tbody>${b.backups.map((x) => `<tr><td>${esc(new Date(x.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</td><td class="muted">${BACKUP_KIND[x.kind]}</td><td class="muted">${size(x.size)}</td>
      <td style="text-align:right;white-space:nowrap"><a class="btn sm" href="/api/backups/${encodeURIComponent(x.name)}" download title="Download">⤓</a> <button class="btn sm ghost danger" data-bk="delete" data-name="${esc(x.name)}" title="Delete this backup" aria-label="Delete">✕</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="small">No backups yet. The first daily one is made a few minutes after Silo starts.</p>'}
    <details style="margin-top:12px"><summary class="small" style="cursor:pointer">How to restore</summary><p class="muted small" style="margin-bottom:0">Stop Silo. In its config folder, delete <code>silo.db</code>, <code>silo.db-wal</code> and <code>silo.db-shm</code>, put the backup there renamed to <code>silo.db</code>, and start Silo again. Backups are in the <code>backups</code> folder next to it.</p></details>`;
}
function wireBackups(size) {
  const box = $('#backups');
  box.onclick = async (e) => {
    const btn = e.target.closest('[data-bk]');
    if (!btn) return;
    const { bk, name } = btn.dataset;
    if (bk === 'delete' && !confirm('Delete this backup?')) return;
    btn.disabled = true;
    try {
      const out = bk === 'now' ? await api('/api/backups', { method: 'POST' }) : await api(`/api/backups/${encodeURIComponent(name)}`, { method: 'DELETE' });
      box.innerHTML = backupsPanel(out, size);
      toast(bk === 'now' ? 'Backup made' : 'Backup deleted');
    } catch (err) { btn.disabled = false; toast(err.message, true); }
  };
}

async function settingsTab(el) {
  const [s, sys, cache, upd, bk] = await Promise.all([api('/api/settings'), api('/api/system'), api('/api/cache'), api('/api/update'), api('/api/backups')]);
  const mb = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.max(0, Math.round(b / 1024))} KB`);
  el.innerHTML = `${updatesPanel(upd)}<div class="panel" style="max-width:640px;margin-bottom:18px"><form id="tmdb">
      <h3 style="margin-top:0">Online metadata (optional)</h3>
      <p class="muted small">Silo works fully offline using file names, folder artwork and embedded tags. Add a free <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener" style="color:var(--accent)">TMDB API key</a> to also fetch posters, backdrops, plots, genres and episode titles for movies and TV.</p>
      <label class="field">TMDB API key or read access token<input type="password" name="key" placeholder="${s.tmdbKeySet ? '•••••••• (saved)' : 'Paste key'}" autocomplete="off"></label>
      ${s.tmdbFromEnv ? '<p class="muted small">A key is set through the TMDB_API_KEY environment variable.</p>' : ''}
      <div class="row"><button class="btn primary">Save</button>${s.tmdbKeySet ? '<button type="button" class="btn danger" data-clear>Remove key</button>' : ''}</div></form></div>
    <div class="panel" style="max-width:640px;margin-bottom:18px"><form id="lang">
      <h3 style="margin-top:0">Household language</h3>
      <p class="muted small">The language everyone here speaks. When a video's audio is in another language, Silo turns on subtitles in this one (unless a profile chose otherwise under Account › Playback).</p>
      <div class="row"><select name="language">${LANGUAGES.map(([c, n]) => `<option value="${c}" ${c === s.language ? 'selected' : ''}>${n}</option>`).join('')}</select><button class="btn primary">Save</button></div></form></div>
    <div class="panel" style="max-width:640px;margin-bottom:18px" id="backups">${backupsPanel(bk, mb)}</div>
    <div class="panel" style="max-width:640px;margin-bottom:18px"><h3 style="margin-top:0">Storage</h3>
      <p class="muted small">Thumbnails, seek previews and converted subtitles are made on demand and kept in the config folder. When they pass ${mb(cache.limit)} (<code>SILO_CACHE_MAX_MB</code>), the least recently used are removed. Clearing is always safe; they're rebuilt when needed.</p>
      <div class="meter"><i style="width:${Math.min(100, (cache.total / cache.limit) * 100).toFixed(1)}%"></i></div>
      <div class="muted small" style="margin:6px 0 12px">${mb(cache.total)} of ${mb(cache.limit)} used</div>
      <table class="list"><tbody>${cache.kinds.map((k) => `<tr><td>${esc(k.label)}</td><td class="muted">${k.files.toLocaleString()} files</td><td>${mb(k.bytes)}</td>
        <td style="text-align:right"><button class="btn sm" data-clearcache="${k.kind}" ${k.files ? '' : 'disabled'}>Clear</button></td></tr>`).join('')}</tbody></table></div>
    <div class="panel" style="max-width:640px"><h3 style="margin-top:0">Server</h3>
      <table class="list"><tbody>
        <tr><td class="muted">Active transcodes</td><td>${sys.transcodes.active} of ${sys.transcodes.max} max</td></tr>
        <tr><td class="muted">Video encoder</td><td>${esc(s.videoEncoder)}</td></tr>
        <tr><td class="muted">Watching folders</td><td>${!s.watch.enabled ? 'off (SILO_WATCH=0)' : `${s.watch.watching.length} folder${s.watch.watching.length === 1 ? '' : 's'}, new files appear about 20 s after they land`}${s.watch.errors.map((e) => `<div class="small" style="color:var(--danger)">${esc(e.root)}: ${esc(e.error)}</div>`).join('')}</td></tr>
        <tr><td class="muted">Automatic rescan</td><td>${s.scanIntervalMinutes ? `every ${s.scanIntervalMinutes} minutes` : 'off'}</td></tr>
        <tr><td class="muted">Media root</td><td>${esc(s.mediaRoot)}</td></tr>
        <tr><td class="muted">Data folder</td><td>${esc(s.dataDir)}</td></tr>
        <tr><td class="muted">Items</td><td>${esc(Object.entries(sys.items).map(([k, v]) => `${v} ${k}`).join(', ') || 'none')}</td></tr>
      </tbody></table></div>`;
  wireUpdates(el, () => settingsTab(el));
  wireBackups(mb);
  $('#lang').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/settings', { method: 'PUT', body: { language: e.target.language.value } }); toast('Saved'); } catch (err) { toast(err.message, true); }
  };
  $('#tmdb').onsubmit = async (e) => {
    e.preventDefault();
    const key = e.target.key.value.trim();
    if (!key) return;
    await api('/api/settings', { method: 'PUT', body: { tmdbKey: key } });
    toast('Saved. Run a scan to fetch metadata.');
    settingsTab(el);
  };
  el.querySelectorAll('[data-clearcache]').forEach((b) => {
    b.onclick = async () => {
      const r = await api(`/api/cache/${b.dataset.clearcache}`, { method: 'DELETE' });
      toast(`Cleared ${r.removed} files`);
      settingsTab(el);
    };
  });
  const c = $('[data-clear]', el);
  if (c) c.onclick = async () => { await api('/api/settings', { method: 'PUT', body: { tmdbKey: '' } }); settingsTab(el); };
}

const METHOD = { direct: 'Direct play', remux: 'Direct stream', transcode: 'Transcoding' };
let activityTimer = null;
async function activityTab(el) {
  const a = await api('/api/activity');
  const fmt = (x) => { x = Math.floor(x || 0); const h = Math.floor(x / 3600); const m = Math.floor((x % 3600) / 60); const sec = String(x % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
  el.innerHTML = `<p class="muted small" style="margin-top:0">${a.sessions.length ? `${a.sessions.length} playing now` : 'Nobody is playing anything right now.'} · ${a.transcodes.active} of ${a.transcodes.max} transcode slots in use · updates every 5 seconds</p>
    <div class="grid wide">${a.sessions.map((x) => {
      const pct = x.duration ? Math.min(100, (x.position / x.duration) * 100) : 0;
      return `<div class="panel" style="padding:0;overflow:hidden">
        <a href="#/item/${x.itemId}" style="display:block;position:relative;aspect-ratio:16/9;background:var(--bg-3)"><img src="/api/items/${x.itemId}/image?w=480${x.type === 'track' ? '' : '&type=backdrop'}" alt="" style="width:100%;height:100%;object-fit:cover" onerror="this.src='/api/items/${x.itemId}/image?w=480';this.onerror=null">
          <span class="badge" style="position:absolute;top:8px;left:8px;background:#000b;color:${x.state === 'paused' ? 'var(--muted)' : 'var(--ok)'}">${x.state === 'paused' ? '❚❚ Paused' : '▶ Playing'}</span></a>
        <div style="height:4px;background:var(--bg-3)"><div style="height:100%;width:${pct}%;background:var(--accent)"></div></div>
        <div style="padding:12px 14px"><div style="font-weight:600">${esc(x.series ? `${x.series} · ${x.episode}` : x.title)}</div>
          <div class="muted small">${esc(x.series ? x.title : x.artist || '')}</div>
          <div class="small" style="margin-top:8px">👤 ${esc(x.user)} · ${esc(x.client)}</div>
          <div class="small muted">${esc(METHOD[x.method] || 'Playing')}${x.quality ? ` to ${esc(x.quality)}` : ''} · ${fmt(x.position)} / ${fmt(x.duration)}</div></div></div>`;
    }).join('')}</div>`;
  clearTimeout(activityTimer);
  activityTimer = setTimeout(() => { if (location.hash.includes('tab=activity')) activityTab(el).catch(() => {}); }, 5000);
}

async function youtubeTab(el, ctx) {
  const [data, libs] = await Promise.all([api('/api/youtube'), api('/api/libraries')]);
  const tvLibs = libs.filter((l) => l.type === 'tv');
  const st = data.state;
  const status = st.running
    ? `<div class="panel" style="margin-bottom:16px">Checking <b>${esc(st.channel || '…')}</b>${st.video ? ` · downloading “${esc(st.video)}”${st.progress != null ? ` ${Math.round(st.progress)}%` : ''}` : ''}${st.queued ? ` · ${st.queued} more queued` : ''}</div>` : '';
  const gb = (b) => (b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(b < 10e9 ? 1 : 0)} GB`);
  const disks = data.channels.length ? (data.disks || []).map((d) => {
    const low = d.free < Math.max(d.minFree, Math.min(10e9, d.total * 0.05));
    const usedPct = Math.min(100, ((d.total - d.free) / d.total) * 100);
    return `<div class="panel" style="margin-bottom:16px${low ? ';border-color:var(--danger)' : ''}">
      <div class="row" style="justify-content:space-between"><b>Drive space</b><span class="muted small">${esc(d.path)}</span></div>
      <div class="meter" style="margin:8px 0 6px"><i style="width:${usedPct.toFixed(1)}%${low ? ';background:var(--danger)' : ''}"></i></div>
      <div class="small ${low ? '' : 'muted'}" ${low ? 'style="color:var(--danger)"' : ''}>${gb(d.free)} free of ${gb(d.total)} · YouTube videos use ${gb(d.used)}${low ? ` · Running low: downloads pause below ${gb(d.minFree)} free. Lower “keep”, or watch some videos so they can be removed.` : ''}</div></div>`;
  }).join('') : '';
  const recent = data.recent?.length ? `<h3 style="margin:22px 0 8px">New downloads</h3><table class="list"><tbody>${data.recent.map((r) => `<tr>
      <td>${r.itemId ? `<a href="#/item/${r.itemId}"><b>${esc(r.title)}</b></a>` : `<b>${esc(r.title)}</b>`}</td><td class="small muted">${esc(r.channel)}</td><td class="small muted">${ago(r.at)}</td></tr>`).join('')}</tbody></table>` : '';
  el.innerHTML = `${status}${disks}<div class="row" style="margin-bottom:14px"><button class="btn primary" data-a="add">+ Add channel</button><button class="btn" data-a="checkall" ${data.channels.length ? '' : 'disabled'}>↻ Check all now</button></div>
    ${data.channels.length ? `<table class="list"><thead><tr><th>Channel</th><th>Library</th><th>Keep</th><th>Videos</th><th>Last check</th><th></th></tr></thead><tbody>
      ${data.channels.map((c) => `<tr><td><a href="${esc(c.url)}" target="_blank" rel="noopener"><b>${esc(c.name)}</b></a>${c.lastError ? `<div class="small" style="color:var(--danger)">${esc(c.lastError)}</div>` : ''}</td>
        <td class="small">${esc(c.libraryName || '')}</td>
        <td><input type="number" min="1" max="200" value="${c.keep}" data-keep="${c.id}" style="width:64px" title="Newest videos to keep. Older ones are deleted once watched."></td>
        <td class="small">${c.videos}${c.removed ? ` <span class="muted">(${c.removed} watched &amp; removed)</span>` : ''}</td>
        <td class="small">${c.checking ? 'checking…' : c.queued ? 'queued' : ago(c.lastChecked)}</td>
        <td style="white-space:nowrap"><button class="btn sm" data-check="${c.id}">Check now</button> <button class="btn sm danger" data-del="${c.id}">Remove</button></td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">Add a YouTube channel and Silo downloads its newest videos as a show, then keeps it up to date.</div>'}
    ${recent}
    <p class="muted small" style="margin-top:14px">Silo checks every channel every few hours and downloads new uploads (up to 1080p) with yt-dlp. Each channel keeps its newest videos; when newer ones arrive, the oldest ones that have been watched are deleted. Unwatched videos are never deleted.</p>`;
  const refresh = () => youtubeTab(el, ctx);
  el.onchange = async (e) => {
    const id = e.target.dataset.keep;
    if (!id) return;
    try { await api(`/api/youtube/${id}`, { method: 'PUT', body: { keep: Number(e.target.value) } }); toast('Saved'); } catch (err) { toast(err.message, true); }
  };
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.a === 'checkall') { await api('/api/youtube/check', { method: 'POST' }); toast('Checking channels…'); refresh(); }
      if (t.dataset.check) { await api(`/api/youtube/${t.dataset.check}/check`, { method: 'POST' }); toast('Checking…'); refresh(); }
      if (t.dataset.del) {
        const c = data.channels.find((x) => x.id === Number(t.dataset.del));
        const m = modal(`<h3>Remove “${esc(c.name)}”?</h3><p class="muted">Silo stops checking this channel.</p>
          <label class="row small" style="gap:8px;margin:10px 0"><input type="checkbox" data-r="files"> Also delete the ${c.videos} video${c.videos === 1 ? '' : 's'} Silo downloaded</label>
          <div class="row"><span class="spacer"></span><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Remove</button></div>`);
        m.el.onclick = async (ev) => {
          const x = ev.target.dataset.x;
          if (x === 'no') m.close();
          if (x === 'yes') {
            await api(`/api/youtube/${c.id}${$('[data-r="files"]', m.el).checked ? '?files=1' : ''}`, { method: 'DELETE' });
            m.close(); ctx.onLibrariesChanged(); refresh();
          }
        };
      }
      if (t.dataset.a === 'add') {
        const m = modal(`<h3>Add a YouTube channel</h3><form>
          <label class="field">Channel<input type="text" name="url" placeholder="@channel or https://www.youtube.com/@channel" required></label>
          <label class="field">Keep the newest<input type="number" name="keep" value="5" min="1" max="200" style="width:90px"> <span class="small muted">videos (watched ones are replaced by new uploads)</span></label>
          <label class="field">Library<select name="lib">
            ${tvLibs.map((l) => `<option value="${l.id}" ${/youtube/i.test(l.name) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
            <option value="" ${tvLibs.some((l) => /youtube/i.test(l.name)) ? '' : 'selected'}>New “YouTube” library (${esc(data.folder)})</option></select></label>
          <p class="muted small" data-r="msg"></p>
          <div class="row" style="margin-top:16px"><span class="spacer"></span><button type="button" class="btn" data-x="cancel">Cancel</button><button class="btn primary">Add</button></div></form>`);
        const form = $('form', m.el);
        $('[data-x="cancel"]', m.el).onclick = () => m.close();
        form.onsubmit = async (ev) => {
          ev.preventDefault();
          const btn = $('button.primary', form);
          btn.disabled = true;
          $('[data-r="msg"]', m.el).textContent = 'Looking up the channel…';
          try {
            const r = await api('/api/youtube', { method: 'POST', body: { url: form.url.value.trim(), keep: Number(form.keep.value) || 5, libraryId: Number(form.lib.value) || null } });
            m.close();
            toast(`${r.name} added. Downloading its newest videos…`);
            ctx.onLibrariesChanged();
            refresh();
          } catch (err) {
            btn.disabled = false;
            $('[data-r="msg"]', m.el).textContent = err.message;
          }
        };
        form.url.focus();
      }
    } catch (err) { toast(err.message, true); }
  };
  clearTimeout(pollTimer);
  if (st.running || st.queued) {
    pollTimer = setTimeout(() => { if (location.hash.includes('tab=youtube') && !$('.modal') && document.activeElement?.type !== 'number') refresh(); }, 3000);
  }
}

export async function adminView(params, ctx) {
  const tab = params.get('tab') || 'libraries';
  const view = $('#view');
  view.innerHTML = `<h1>Dashboard</h1><div class="tabs">
    ${[['libraries', 'Libraries'], ['youtube', 'YouTube'], ['activity', 'Now playing'], ['users', 'Users'], ['settings', 'Settings']].map(([t, l]) => `<a href="#/admin?tab=${t}" class="${t === tab ? 'active' : ''}">${l}</a>`).join('')}
    </div><div id="admin-body"><div class="spinner"></div></div>`;
  const el = $('#admin-body');
  api('/api/update').then((u) => {
    if (!u.available || tab === 'settings') return;
    el.insertAdjacentHTML('beforebegin', `<div class="panel" style="margin-bottom:16px;border-color:var(--accent)">Silo ${esc(u.latest.version)} is available (you have ${esc(u.current)}). <a href="#/admin?tab=settings" style="color:var(--accent)">See what's new and update</a></div>`);
  }).catch(() => {});
  if (tab === 'users') await usersTab(el);
  else if (tab === 'activity') await activityTab(el);
  else if (tab === 'settings') await settingsTab(el);
  else if (tab === 'youtube') await youtubeTab(el, ctx);
  else await librariesTab(el, ctx);
}
