// Profiles: "Who's watching?" picker and profile management.
import { $, esc, api, toast, state, modal } from './util.js';

export const AVATARS = ['🦊', '🐼', '🐯', '🐸', '🐙', '🦄', '🐶', '🐱', '🦁', '🐧', '🚀', '🌟', '🎮', '🎸', '⚽', '🌈', '🍕', '👾', '🤖', '🦖'];
export const COLORS = ['#f2a93b', '#e5604d', '#d94f8a', '#8e6cf0', '#4f8df5', '#2bb3a3', '#5cb85c', '#8a8f98'];

/** Round avatar: the profile's emoji on its color, or its initial. */
export function avatarHtml(p, size = 'md') {
  const bg = p.color || COLORS[(p.id || 0) % COLORS.length];
  const inner = p.avatar ? esc(p.avatar) : esc((p.name || p.displayName || '?').trim()[0]?.toUpperCase() || '?');
  return `<span class="avatar ${size}${p.avatar ? ' emoji' : ''}" style="--av:${esc(bg)}">${inner}</span>`;
}

function pinDialog(p) {
  return new Promise((resolve) => {
    const m = modal(`<form id="pin-form" class="pin-box">
      ${avatarHtml(p, 'lg')}
      <h3>Enter ${esc(p.name)}’s PIN</h3>
      <input name="pin" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="off" class="pin-input" required autofocus aria-label="PIN">
      <div class="error" id="pin-err"></div>
      <div class="row" style="justify-content:center"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Continue</button></div>
    </form>`);
    const f = $('#pin-form', m.el);
    const input = $('.pin-input', m.el);
    setTimeout(() => input.focus(), 30);
    const submit = async () => {
      try {
        await api(`/api/profiles/${p.id}/select`, { method: 'POST', body: { pin: input.value } });
        m.close();
        resolve(true);
      } catch (e) {
        $('#pin-err', m.el).textContent = e.message;
        input.value = '';
        input.focus();
      }
    };
    input.oninput = () => { input.value = input.value.replace(/\D/g, ''); if (input.value.length === 4) submit(); };
    f.onsubmit = (e) => { e.preventDefault(); submit(); };
    $('[data-cancel]', m.el).onclick = () => { m.close(); resolve(false); };
  });
}

/** Full-screen picker. `onSelected` reloads the app as the chosen profile. */
export async function profilesView(root, { onSelected, manage = false }) {
  const data = await api('/api/profiles');
  const me = data.profiles.find((p) => p.current);
  const main = data.profiles.find((p) => p.isAccount);
  const hint = manage && data.canManage && !main.hasPin && data.profiles.some((p) => p.kid)
    ? '<p class="profiles-hint">Tip: give your own profile a PIN so kids can’t switch to it.</p>' : '';
  root.innerHTML = `<div class="profiles-screen">
    <div class="brand"><img src="/icon.svg" alt=""><span>Silo</span></div>
    <h1>${manage ? 'Manage profiles' : 'Who’s watching?'}</h1>
    <div class="profile-tiles">
      ${data.profiles.map((p) => `<button class="profile-tile${p.current ? ' current' : ''}" data-id="${p.id}">
          <span class="av-wrap">${avatarHtml(p, 'xl')}${manage ? '<span class="edit-ov">✎</span>' : ''}</span>
          <span class="pname">${esc(p.name)}</span>
          <span class="ptags">${p.kid ? '<span class="badge kids">Kids</span>' : ''}${p.hasPin ? '<span class="lock" title="PIN protected">🔒</span>' : ''}</span>
        </button>`).join('')}
      ${manage && data.canManage && data.profiles.length < data.max ? `<button class="profile-tile add" data-add>
          <span class="av-wrap"><span class="avatar xl add">＋</span></span><span class="pname">Add profile</span><span class="ptags"></span></button>` : ''}
    </div>
    ${hint}
    <div class="row" style="justify-content:center;gap:10px">
      ${manage ? '<button class="btn primary" data-done>Done</button>'
        : `${data.canManage ? '<button class="btn ghost" data-manage>Manage profiles</button>' : ''}${me && !state.justSignedIn ? '<button class="btn ghost" data-back>Back</button>' : ''}`}
    </div>
  </div>`;
  const rerender = (m = manage) => profilesView(root, { onSelected, manage: m });
  root.onclick = async (e) => {
    if (e.target.closest('[data-manage]')) return rerender(true);
    if (e.target.closest('[data-done]')) return rerender(false);
    if (e.target.closest('[data-back]')) { history.length > 1 ? history.back() : (location.hash = '#/'); return; }
    if (e.target.closest('[data-add]')) return editProfile(null, data, () => rerender(true));
    const tile = e.target.closest('.profile-tile[data-id]');
    if (!tile) return;
    const p = data.profiles.find((x) => x.id === Number(tile.dataset.id));
    if (manage) {
      if (data.canManage || p.current) editProfile(p, data, () => rerender(true));
      else toast('Switch to the main profile to change other profiles', true);
      return;
    }
    if (p.current) return onSelected(false);
    if (p.hasPin) { if (await pinDialog(p)) onSelected(true); return; }
    try {
      await api(`/api/profiles/${p.id}/select`, { method: 'POST' });
      onSelected(true);
    } catch (err) { toast(err.message, true); }
  };
}

function editProfile(p, data, done) {
  const isNew = !p;
  p = p || { name: '', avatar: AVATARS[data.profiles.length % AVATARS.length], color: COLORS[data.profiles.length % COLORS.length], kid: false, maxLevel: null, allowUnrated: true, libraryIds: null };
  const full = data.canManage; // only the main profile may change limits and PINs
  const limits = full && !p.isAccount;
  const libs = state.libraries;
  const m = modal(`<h3 style="margin-top:0">${isNew ? 'Add a profile' : `Edit ${esc(p.name)}`}</h3>
    <form id="profile-form">
      <div class="row" style="gap:14px;align-items:center;margin-bottom:12px">
        <span id="av-preview">${avatarHtml(p, 'lg')}</span>
        <label class="field" style="flex:1;margin:0">Name<input name="name" value="${esc(p.name)}" required maxlength="30" autofocus></label>
      </div>
      <div class="small muted">Picture</div>
      <div class="av-grid">${AVATARS.map((a) => `<button type="button" class="av-opt${a === p.avatar ? ' sel' : ''}" data-av="${a}">${a}</button>`).join('')}
        <button type="button" class="av-opt${!p.avatar ? ' sel' : ''}" data-av="" title="Use the first letter">Aa</button></div>
      <div class="small muted">Color</div>
      <div class="color-row">${COLORS.map((c) => `<button type="button" class="color-opt${c === p.color ? ' sel' : ''}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
      ${full ? `<label class="field">PIN <span class="muted small">(4 digits, asked when switching to this profile)</span>
        <input name="pin" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" autocomplete="new-password" placeholder="${p.hasPin ? 'Leave blank to keep the current PIN' : 'No PIN'}"></label>
        ${p.hasPin ? '<label class="check"><input type="checkbox" name="removePin"> Remove the PIN</label>' : ''}` : ''}
      ${limits ? `<label class="check" style="margin-top:6px"><input type="checkbox" name="kid" ${p.kid ? 'checked' : ''}> Kids profile <span class="muted small">(simpler, and limited by age rating)</span></label>
        <div id="limits">
          <label class="field">Show titles rated up to<select name="maxLevel"><option value="">Any rating</option>${data.levels.map((l, i) => `<option value="${i}" ${p.maxLevel === i ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" name="allowUnrated" ${p.allowUnrated ? 'checked' : ''}> Also show movies and shows with no rating</label>
        </div>
        ${libs.length > 1 ? `<div class="small muted" style="margin-top:10px">Libraries</div>
          <div class="lib-checks">${libs.map((l) => `<label class="check"><input type="checkbox" name="lib" value="${l.id}" ${!p.libraryIds || p.libraryIds.includes(l.id) ? 'checked' : ''}> ${esc(l.name)}</label>`).join('')}</div>` : ''}` : ''}
      <div class="error" id="pf-err"></div>
      <div class="row" style="margin-top:12px">${!isNew && !p.isAccount && full ? '<button type="button" class="btn ghost danger" data-del>Delete profile</button>' : ''}<span class="spacer"></span>
        <button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">${isNew ? 'Add' : 'Save'}</button></div>
    </form>`);
  const f = $('#profile-form', m.el);
  let avatar = p.avatar || '';
  let color = p.color || COLORS[0];
  const preview = () => { $('#av-preview', m.el).innerHTML = avatarHtml({ ...p, name: f.name.value || p.name, avatar, color }, 'lg'); };
  const kidBox = f.kid;
  if (kidBox) kidBox.onchange = () => {
    if (kidBox.checked && f.maxLevel.value === '') { f.maxLevel.value = '1'; f.allowUnrated.checked = false; }
    if (!kidBox.checked) { f.maxLevel.value = ''; f.allowUnrated.checked = true; }
  };
  f.name.oninput = preview;
  m.el.addEventListener('click', async (e) => {
    const av = e.target.closest('[data-av]');
    if (av) { avatar = av.dataset.av; m.el.querySelectorAll('.av-opt').forEach((b) => b.classList.toggle('sel', b === av)); preview(); }
    const co = e.target.closest('[data-color]');
    if (co) { color = co.dataset.color; m.el.querySelectorAll('.color-opt').forEach((b) => b.classList.toggle('sel', b === co)); preview(); }
    if (e.target.closest('[data-cancel]')) m.close();
    if (e.target.closest('[data-del]')) {
      if (!confirmInline(e.target.closest('[data-del]'))) return;
      try {
        await api(`/api/profiles/${p.id}`, { method: 'DELETE' });
        m.close();
        toast(`Deleted ${p.name}`);
        done();
      } catch (err) { toast(err.message, true); }
    }
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, avatar, color };
    if (full) {
      if (f.removePin?.checked) body.pin = '';
      else if (f.pin.value) {
        if (!/^\d{4}$/.test(f.pin.value)) { $('#pf-err', m.el).textContent = 'PIN must be 4 digits'; return; }
        body.pin = f.pin.value;
      }
    }
    if (limits) {
      body.kid = f.kid.checked;
      body.maxLevel = f.maxLevel.value === '' ? null : Number(f.maxLevel.value);
      body.allowUnrated = f.allowUnrated.checked;
      const boxes = [...m.el.querySelectorAll('input[name=lib]')];
      if (boxes.length) body.libraryIds = boxes.every((b) => b.checked) ? null : boxes.filter((b) => b.checked).map((b) => Number(b.value));
    }
    try {
      await api(isNew ? '/api/profiles' : `/api/profiles/${p.id}`, { method: isNew ? 'POST' : 'PUT', body });
      m.close();
      toast(isNew ? `Added ${body.name}` : 'Profile saved');
      if (p.current) state.me = await api('/api/me');
      done();
    } catch (err) { $('#pf-err', m.el).textContent = err.message; }
  };
}

/** Two-step delete without a browser dialog: the first click arms the button. */
function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1';
  btn.textContent = 'Click again to delete';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Delete profile'; }, 3000);
  return false;
}
