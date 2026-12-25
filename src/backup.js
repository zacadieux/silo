// Automatic database backups: one a day (the last 7 are kept) and one right before every update.
// They live in <data folder>/backups. Media files and artwork aren't included.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';
import { diskSpace } from './disk.js';

const DAY = 24 * 3600_000;
export const backupDir = path.join(config.dataDir, 'backups');
export const backupsEnabled = () => process.env.SILO_BACKUP !== '0';
export const backupKeep = () => Math.max(1, Math.floor(Number(process.env.SILO_BACKUP_KEEP)) || 7);
// daily: automatic · update: before an update · manual: "Back up now" (never removed automatically)
const NAME = /^silo-(\d{8}-\d{6})-(daily|update|manual)\.db$/;

export function listBackups() {
  let names = [];
  try { names = fs.readdirSync(backupDir); } catch { return []; }
  return names.flatMap((name) => {
    const m = name.match(NAME);
    if (!m) return [];
    try { const st = fs.statSync(path.join(backupDir, name)); return [{ name, kind: m[2], size: st.size, at: st.mtimeMs }]; } catch { return []; }
  }).sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
}

/** Path of a listed backup; null for anything else, so a name can't point outside the folder. */
export function backupFile(name) {
  return listBackups().some((b) => b.name === name) ? path.join(backupDir, name) : null;
}

/** Consistent copy of the database while Silo keeps running. */
export function writeCopy(file) {
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  fs.chmodSync(file, 0o600); // it holds password hashes and sign-in tokens
}

export function makeBackup(kind = 'manual') {
  fs.mkdirSync(backupDir, { recursive: true });
  const need = fs.statSync(path.join(config.dataDir, 'silo.db')).size * 1.2 + 20e6;
  const disk = diskSpace(backupDir);
  if (disk && disk.free < need) throw new Error('Not enough free space on the drive with the config folder');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const name = `silo-${stamp}-${kind}.db`;
  const file = path.join(backupDir, name);
  const part = `${file}.part`; // a copy that was cut short never looks like a finished backup
  fs.rmSync(part, { force: true });
  try {
    writeCopy(part);
    fs.renameSync(part, file);
  } catch (e) { fs.rmSync(part, { force: true }); throw e; }
  const keep = { daily: backupKeep(), update: 3 }[kind];
  if (keep) for (const old of listBackups().filter((b) => b.kind === kind).slice(keep)) fs.rmSync(path.join(backupDir, old.name), { force: true });
  return name;
}

export const backupState = { error: null };
/** Makes today's backup if the last daily one is a day old. */
export function backupIfDue(now = Date.now()) {
  const last = listBackups().find((b) => b.kind === 'daily');
  if (last && now - last.at < DAY - 10 * 60_000) return null;
  try {
    const name = makeBackup('daily');
    backupState.error = null;
    return name;
  } catch (e) {
    backupState.error = e.message;
    console.error('[backup]', e.message);
    return null;
  }
}

export function startBackups() {
  if (!backupsEnabled()) return;
  setTimeout(backupIfDue, 5 * 60_000).unref();
  setInterval(backupIfDue, 3600_000).unref();
}
