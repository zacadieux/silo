// Built-in updater. Checks GitHub for a newer Silo release (tags vX.Y.Z, made by .github/workflows/release.yml)
// and installs it the way this copy of Silo runs:
//
//   docker  Never changes its own files (they'd be lost when the container is recreated). With Watchtower's
//           HTTP API set up (SILO_WATCHTOWER_URL + SILO_WATCHTOWER_TOKEN), "Update" asks Watchtower to pull
//           the new image and restart Silo; otherwise the Dashboard shows the steps.
//   git     A git checkout: fetch the release tag, check it out, restart.
//   files   Any other install (plain folder, hosting panel): download the release archive, check its SHA-256,
//           swap the app files (the old ones are kept in .update-backup), restart.
//
// SILO_UPDATE_CHECK=0 turns checking off. SILO_UPDATE_REPO picks another GitHub repository (owner/name).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeBackup } from './backup.js';
import { getSetting, setSetting } from './db.js';

const env = process.env;
const APP_DIR = path.resolve(env.SILO_APP_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const REPO = env.SILO_UPDATE_REPO || 'zacadieux/silo';
const API = (env.SILO_UPDATE_API || 'https://api.github.com').replace(/\/$/, '');
/** What a release replaces. The data folder, media and settings are never touched. */
const APP_FILES = ['src', 'public', 'scripts', 'package.json', 'package-lock.json', 'README.md', 'Dockerfile'];

export function currentVersion(appDir = APP_DIR) {
  try { return JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
}

/** What Silo's package.json may be called (the second is the current name). */
const PACKAGE_NAMES = ['silo', 'silo-media-server'];

/** -1, 0 or 1. "1.10.0" > "1.9.2"; a pre-release ("1.2.0-beta") is older than the release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [main, pre] = String(v).replace(/^v/, '').split('-');
    return { n: main.split('.').map((x) => Number(x) || 0), pre: pre || null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) > (y.n[i] || 0) ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

function installMethod(appDir = APP_DIR) {
  if (env.SILO_UPDATE_METHOD) return env.SILO_UPDATE_METHOD;
  if (fs.existsSync('/.dockerenv') || env.SILO_IN_DOCKER) return 'docker';
  if (fs.existsSync(path.join(appDir, '.git'))) return 'git';
  return 'files';
}

const updateState = { checking: false, installing: false, step: null, error: null };

function saved() {
  try { return JSON.parse(getSetting('update_info') || 'null'); } catch { return null; }
}

async function github(p) {
  const r = await fetch(`${API}${p}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Silo-updater' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return r.json();
}

/** Looks for the newest release (not drafts or pre-releases) and remembers it. */
export async function checkForUpdate() {
  updateState.checking = true;
  try {
    const releases = await github(`/repos/${REPO}/releases?per_page=20`);
    const rel = releases
      .filter((r) => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+/.test(r.tag_name))
      .sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0];
    const info = { checkedAt: Date.now(), error: null, latest: null };
    if (rel) {
      const version = rel.tag_name.replace(/^v/, '');
      const archive = rel.assets.find((a) => a.name === `silo-${version}.tar.gz`);
      const sum = rel.assets.find((a) => a.name === `silo-${version}.tar.gz.sha256`);
      info.latest = {
        version, tag: rel.tag_name, name: rel.name || rel.tag_name, notes: String(rel.body || '').slice(0, 20_000),
        url: rel.html_url, publishedAt: rel.published_at,
        archive: archive?.browser_download_url || null, sha256Url: sum?.browser_download_url || null,
      };
    }
    setSetting('update_info', JSON.stringify(info));
    return info;
  } catch (e) {
    const info = { ...(saved() || {}), checkedAt: Date.now(), error: e.message };
    setSetting('update_info', JSON.stringify(info));
    return info;
  } finally {
    updateState.checking = false;
  }
}

/** Everything the Dashboard shows about updates. */
export function updateStatus() {
  const info = saved() || {};
  const current = currentVersion();
  const method = installMethod();
  const latest = info.latest || null;
  const available = !!latest && compareVersions(latest.version, current) > 0;
  const watchtower = !!(env.SILO_WATCHTOWER_URL && env.SILO_WATCHTOWER_TOKEN);
  return {
    current, latest, available, method,
    canInstall: available && (method === 'git' || (method === 'files' && !!latest.archive) || (method === 'docker' && watchtower)),
    watchtower,
    checkedAt: info.checkedAt || null, checkError: info.error || null,
    enabled: env.SILO_UPDATE_CHECK !== '0',
    ...updateState,
  };
}

// ---------- installing ----------

async function download(url, file) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Silo-updater' }, signal: AbortSignal.timeout(10 * 60_000) });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function hasCommand(cmd) {
  try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

/**
 * Downloads and checks the release archive, then swaps the app files in appDir.
 * The previous files go to appDir/.update-backup (replacing an older backup).
 */
async function installFiles(latest, appDir = APP_DIR) {
  if (!latest.archive || !latest.sha256Url) throw new Error('This release has no download for this kind of install');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-update-'));
  try {
    updateState.step = 'Downloading';
    const archive = path.join(work, 'silo.tar.gz');
    await download(latest.archive, archive);
    await download(latest.sha256Url, path.join(work, 'sum'));
    const expected = fs.readFileSync(path.join(work, 'sum'), 'utf8').trim().split(/\s+/)[0].toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expected) || sha256(archive) !== expected) throw new Error('The download is damaged (checksum does not match); nothing was changed');

    updateState.step = 'Unpacking';
    const unpacked = path.join(work, 'new');
    fs.mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', archive, '-C', unpacked]);
    // The archive holds one top folder (silo-X.Y.Z/) or the files directly.
    const tops = fs.readdirSync(unpacked);
    const root = tops.length === 1 && fs.statSync(path.join(unpacked, tops[0])).isDirectory() ? path.join(unpacked, tops[0]) : unpacked;
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (!PACKAGE_NAMES.includes(pkg.name) || compareVersions(pkg.version, latest.version) !== 0) throw new Error('The download is not the expected Silo release; nothing was changed');
    if (!fs.existsSync(path.join(root, 'src', 'server.js'))) throw new Error('The download is incomplete; nothing was changed');

    updateState.step = 'Installing';
    const backup = path.join(appDir, '.update-backup');
    fs.rmSync(backup, { recursive: true, force: true });
    fs.mkdirSync(backup);
    const oldDeps = JSON.stringify(readPkg(appDir)?.dependencies || {}) + JSON.stringify(readPkg(appDir)?.optionalDependencies || {});
    const moved = [];
    try {
      for (const name of APP_FILES) {
        const from = path.join(root, name);
        const to = path.join(appDir, name);
        if (fs.existsSync(to)) { fs.renameSync(to, path.join(backup, name)); moved.push(name); }
        if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
      }
    } catch (e) {
      // Put everything back the way it was.
      for (const name of APP_FILES) fs.rmSync(path.join(appDir, name), { recursive: true, force: true });
      for (const name of moved) fs.renameSync(path.join(backup, name), path.join(appDir, name));
      throw new Error(`Couldn't replace the app files (${e.message}); the old version was restored`);
    }
    const newDeps = JSON.stringify(pkg.dependencies || {}) + JSON.stringify(pkg.optionalDependencies || {});
    if (newDeps !== oldDeps && hasCommand('npm')) {
      updateState.step = 'Installing packages';
      try { execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: appDir, stdio: 'ignore', timeout: 10 * 60_000 }); } catch { /* optional packages */ }
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const readPkg = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } };

async function installGit(latest, appDir = APP_DIR) {
  const git = (...a) => execFileSync('git', a, { cwd: appDir, encoding: 'utf8', timeout: 5 * 60_000 }).trim();
  updateState.step = 'Fetching';
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('This checkout has local changes; commit or undo them first, then update with git');
  git('fetch', '--tags', '--force', 'origin', `refs/tags/${latest.tag}:refs/tags/${latest.tag}`);
  updateState.step = 'Installing';
  git('checkout', '--quiet', latest.tag);
}

async function askWatchtower() {
  // The maintained fork (nickfedor/watchtower) only takes POST, and answers right away with async=true.
  // The original takes any method and answers when it's done, which can be after this container is replaced.
  let r;
  try {
    r = await fetch(`${env.SILO_WATCHTOWER_URL.replace(/\/$/, '')}/v1/update?async=true`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.SILO_WATCHTOWER_TOKEN}` }, signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') return; // accepted, still pulling the image
    throw new Error("Couldn't reach Watchtower. Check SILO_WATCHTOWER_URL and that its container is running");
  }
  if (!r.ok) throw new Error(`Watchtower answered ${r.status}`);
}

/** How the new version starts: hooks.restart can be replaced in tests. */
export const hooks = {
  restart() {
    // Under a supervisor (systemd, pm2, a hosting panel's app runner) exiting is enough: it starts Silo again.
    const supervised = env.INVOCATION_ID || env.pm_id !== undefined || env.PASSENGER_APP_ENV || env.LSNODE_SOCKET || env.SILO_SUPERVISED === '1';
    if (!supervised) {
      // Started by hand: start the new version ourselves once this one has let go of the port.
      const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { cwd: process.cwd(), env, detached: true, stdio: 'ignore' });
      child.unref();
    }
    setTimeout(() => process.exit(supervised ? 75 : 0), 300);
  },
  beforeRestart: async () => {},
};

/**
 * Starts installing the latest release and returns at once (the Dashboard follows updateState, then waits
 * for the new version to answer). Throws right away if there's nothing to install or it can't be done here.
 */
export function startInstall() {
  const st = updateStatus();
  if (!st.available) throw new Error('Silo is up to date');
  if (updateState.installing) throw new Error('An update is already being installed');
  if (!st.canInstall) throw new Error(st.method === 'docker' ? 'Docker installs update by pulling the new image (see the steps on the Dashboard)' : 'This release has no download for this kind of install');
  updateState.installing = true;
  updateState.error = null;
  updateState.step = 'Starting';
  setTimeout(() => installUpdate().catch(() => {}), 500); // let the answer to this request go out first
  return { started: true, method: st.method };
}

/** Installs the latest release and restarts. */
export async function installUpdate() {
  const st = updateStatus();
  updateState.installing = true;
  updateState.error = null;
  try {
    // A copy of the database from before the new version touches it. Not having one shouldn't block an update.
    updateState.step = 'Backing up the database';
    try { makeBackup('update'); } catch (e) { console.error('[backup]', e.message); }
    if (st.method === 'docker') {
      if (!st.watchtower) throw new Error('Docker installs update by pulling the new image (see the steps on the Dashboard)');
      updateState.step = 'Asking Watchtower to update the container';
      await askWatchtower();
      // Watchtower normally replaces this container. If it found nothing to do, stop waiting for it.
      const asked = updateState.step;
      setTimeout(() => { if (updateState.step === asked) updateState.step = null; }, 10 * 60_000).unref();
      return { restarting: true };
    }
    if (st.method === 'git') await installGit(st.latest);
    else await installFiles(st.latest);
    updateState.step = 'Restarting';
    await hooks.beforeRestart();
    hooks.restart();
    return { restarting: true };
  } catch (e) {
    updateState.error = e.message;
    updateState.step = null;
    throw e;
  } finally {
    updateState.installing = false;
  }
}

/** Checks shortly after start, then twice a day. */
export function startUpdateChecks() {
  if (env.SILO_UPDATE_CHECK === '0') return;
  setTimeout(() => checkForUpdate().catch(() => {}), 2 * 60_000).unref();
  setInterval(() => checkForUpdate().catch(() => {}), 12 * 3600_000).unref();
}
