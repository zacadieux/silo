import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-theme-'));
process.env.SILO_DATA_DIR = tmp;
const { createServer } = await import('../src/server.js');
const { createUser } = await import('../src/auth.js');
const { THEMES, seasonOf } = await import('../src/theme.js');
let server;
let token;
const call = async (p, method = 'GET', body) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return r.headers.get('content-type')?.includes('json') ? r.json() : { status: r.status, type: r.headers.get('content-type') };
};
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  createUser('admin', 'password123', true);
  token = (await call('/api/login', 'POST', { username: 'admin', password: 'password123', device: 'test' })).token;
});
after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('every month has its season, north and south, with holidays on top', () => {
  const year = (o) => Array.from({ length: 12 }, (_, m) => seasonOf(new Date(2026, m, 28), o)[1]).join('');
  assert.equal(year({ holidays: false }), 'iipppuuuuuui'); // w-i-nter, s-p-ring, s-u-mmer, a-u-tumn
  assert.equal(year({ holidays: false, south: true }), 'uuuuuiiipppu');
  const on = (m, d, o) => seasonOf(new Date(2026, m - 1, d), o);
  assert.deepEqual([on(10, 14), on(10, 15), on(10, 31), on(11, 1)], ['autumn', 'halloween', 'halloween', 'autumn']);
  assert.deepEqual([on(11, 30), on(12, 1), on(12, 26), on(12, 27)], ['autumn', 'christmas', 'christmas', 'winter']);
  assert.equal(on(12, 27, { south: true }), 'summer');
});

test('a profile follows the season until it picks a theme', async () => {
  const me = await call('/api/me');
  assert.equal(me.theme.choice, 'auto');
  assert.equal(me.theme.name, seasonOf());
  await call('/api/me/prefs', 'PUT', { theme: 'spring' });
  await call('/api/me/prefs', 'PUT', { autoplayNext: false }); // an older app that doesn't know themes
  assert.equal((await call('/api/me')).theme.name, 'spring');
  await call('/api/me/prefs', 'PUT', { animations: false });
  assert.deepEqual([(await call('/api/me')).prefs.animations, (await call('/api/me')).prefs.theme], [false, 'spring']);
  await call('/api/me/prefs', 'PUT', { theme: 'nonsense' });
  assert.equal((await call('/api/me')).theme.name, 'spring');
  await call('/api/me/prefs', 'PUT', { theme: 'auto' });
  await call('/api/settings', 'PUT', { themeHolidays: false, themeSouth: true });
  assert.equal((await call('/api/me')).theme.name, seasonOf(new Date(), { south: true, holidays: false }));
  assert.equal((await call('/api/status')).theme.name, seasonOf(new Date(), { south: true, holidays: false }));
});

test('every theme has its drawings, and text on it is easy to read', async () => {
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, { colors: k }] of Object.entries(THEMES)) {
    for (const bg of [k.bg, k.bg2, k.bg3]) for (const fg of [k.accent, k.accent2, k.muted]) assert.ok(contrast(fg, bg) >= 4.5, `${name}: ${fg} on ${bg} is ${contrast(fg, bg).toFixed(1)}`);
    assert.ok(contrast('#1b1d22', k.accent) >= 4.5, `${name}: dark text on its button`);
    assert.match((await call(`/themes/${name}-mark.png`)).type, /png/);
    if (name === 'classic') continue;
    assert.match((await call(`/themes/${name}.svg`)).type, /svg/);
    assert.match((await call(`/themes/${name}.png`)).type, /png/);
  }
});
