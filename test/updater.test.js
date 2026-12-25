// Built-in updater against a stand-in for GitHub: finding the latest release, installing it into a
// scratch copy of the app, refusing damaged downloads, and Docker installs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-upd-'));
const app = path.join(tmp, 'app');
process.env.SILO_DATA_DIR = path.join(tmp, 'data');
process.env.SILO_APP_DIR = app;
process.env.SILO_UPDATE_METHOD = 'files';

// The installed copy: version 0.9.0, plus a file that isn't part of the app (must survive).
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
write(path.join(app, 'package.json'), JSON.stringify({ name: 'silo', version: '0.9.0' }));
write(path.join(app, 'src', 'server.js'), '// old');
write(path.join(app, 'public', 'old.js'), '// old');
write(path.join(app, 'stack.env'), 'MINE=1');

// Release 0.10.0 as the release workflow packs it.
const pack = (version, extra = {}) => {
  const d = path.join(tmp, 'pack', `silo-${version}`);
  write(path.join(d, 'package.json'), JSON.stringify({ name: 'silo-media-server', version, ...extra }));
  write(path.join(d, 'src', 'server.js'), `// new ${version}`);
  write(path.join(d, 'public', 'app.js'), '// new');
  const file = path.join(tmp, `silo-${version}.tar.gz`);
  execFileSync('tar', ['czf', file, '-C', path.join(tmp, 'pack'), `silo-${version}`]);
  return file;
};
const archive = pack('0.10.0');
let sum = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');

let base;
const asked = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/repos/zacadieux/silo/releases')) {
    const asset = (n) => ({ name: n, browser_download_url: `${base}/dl/${n}` });
    const rel = (tag, more = {}) => ({ tag_name: tag, name: `Silo ${tag}`, body: `Notes for ${tag}`, html_url: `https://example/${tag}`, draft: false, prerelease: false,
      assets: [asset(`silo-${tag.slice(1)}.tar.gz`), asset(`silo-${tag.slice(1)}.tar.gz.sha256`)], ...more });
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify([rel('v0.9.5'), rel('v0.10.0'), rel('v0.11.0', { prerelease: true }), rel('v1.0.0', { draft: true }), rel('androidtv-latest')]));
  }
  if (req.url === '/dl/silo-0.10.0.tar.gz') return res.end(fs.readFileSync(archive));
  if (req.url === '/dl/silo-0.10.0.tar.gz.sha256') return res.end(`${sum}  silo-0.10.0.tar.gz\n`);
  if (req.url.startsWith('/wt-ok/v1/update')) {
    asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    res.statusCode = req.method === 'POST' ? 202 : 405; // like nickfedor/watchtower
    return res.end();
  }
  res.statusCode = 404;
  res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
base = `http://127.0.0.1:${server.address().port}`;
process.env.SILO_UPDATE_API = base;
after(() => server.close());

const upd = await import('../src/updater.js');
let restarted = 0;
upd.hooks.restart = () => { restarted++; };

test('version order', () => {
  const c = upd.compareVersions;
  assert.equal(c('0.10.0', '0.9.9'), 1);
  assert.equal(c('v1.2.3', '1.2.3'), 0);
  assert.equal(c('1.2.0-beta', '1.2.0'), -1);
  assert.equal(c('1.2.0', '1.10.0'), -1);
});

test('finds the newest release, skipping pre-releases, drafts and other tags', async () => {
  const info = await upd.checkForUpdate();
  assert.equal(info.latest.version, '0.10.0');
  assert.equal(info.latest.notes, 'Notes for v0.10.0');
  const st = upd.updateStatus();
  assert.deepEqual([st.current, st.available, st.method, st.canInstall], ['0.9.0', true, 'files', true]);
});

test('a damaged download changes nothing', async () => {
  const good = sum;
  sum = 'f'.repeat(64);
  await assert.rejects(upd.installUpdate(), /damaged/);
  sum = good;
  assert.equal(fs.readFileSync(path.join(app, 'src', 'server.js'), 'utf8'), '// old');
  assert.equal(restarted, 0);
  assert.match(upd.updateStatus().error, /damaged/);
});

test('installs the release, keeps a backup and the files that are not part of the app, then restarts', async () => {
  await upd.installUpdate();
  assert.equal(fs.readFileSync(path.join(app, 'src', 'server.js'), 'utf8'), '// new 0.10.0');
  assert.ok(fs.existsSync(path.join(app, 'public', 'app.js')));
  assert.ok(!fs.existsSync(path.join(app, 'public', 'old.js')), 'old app files are replaced, not merged');
  assert.equal(fs.readFileSync(path.join(app, 'stack.env'), 'utf8'), 'MINE=1');
  assert.equal(fs.readFileSync(path.join(app, '.update-backup', 'src', 'server.js'), 'utf8'), '// old');
  assert.equal(restarted, 1);
  const st = upd.updateStatus();
  assert.equal(st.current, '0.10.0');
  assert.equal(st.available, false);
  assert.throws(() => upd.startInstall(), /up to date/);
});

test('Docker installs need Watchtower to update from the Dashboard', async () => {
  write(path.join(app, 'package.json'), JSON.stringify({ name: 'silo', version: '0.9.0' }));
  process.env.SILO_UPDATE_METHOD = 'docker';
  const st = upd.updateStatus();
  assert.deepEqual([st.available, st.canInstall, st.watchtower], [true, false, false]);
  assert.throws(() => upd.startInstall(), /pulling the new image/);
  process.env.SILO_WATCHTOWER_URL = `${base}/wt`;
  process.env.SILO_WATCHTOWER_TOKEN = 'x';
  assert.equal(upd.updateStatus().canInstall, true);
  await assert.rejects(upd.installUpdate(), /Watchtower answered 404/);
  process.env.SILO_WATCHTOWER_URL = `${base}/wt-ok/`;
  await upd.installUpdate();
  assert.deepEqual(asked, ['POST /wt-ok/v1/update?async=true Bearer x']);
});
