// Optional first-run setup from environment variables, for servers set up without a browser
// (hosting panels, CI, demo and review servers). Every step only adds what is missing, so it is
// safe to leave the variables set.
//
//   SILO_ADMIN_USERNAME / SILO_ADMIN_PASSWORD   create this admin when the server has no accounts yet
//   SILO_SEED_MEDIA                             a folder with movies/, shows/ and/or music/ inside:
//                                               each becomes a library (Movies, TV Shows, Music)
//   SILO_SEED_DEMO=1                            fill SILO_SEED_MEDIA with generated test videos and songs
//                                               first (scripts/demo-media.js; runs in the background once)
//   SILO_SEED_USERNAME / SILO_SEED_PASSWORD     a regular account that only sees those libraries
//                                               (its password follows the variable when it changes)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q } from './db.js';
import { createUser, userCount, hashPassword, verifyPassword } from './auth.js';
import { queueScan } from './scanner.js';

const APP_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const KINDS = [['movies', 'movies', 'Movies'], ['shows', 'tv', 'TV Shows'], ['music', 'music', 'Music']];

const DONE_MARK = '.demo-media-complete';

export function seedFromEnv(env = process.env) {
  seedOnce(env);
  const root = env.SILO_SEED_MEDIA && path.resolve(APP_ROOT, env.SILO_SEED_MEDIA);
  if (root && /^(1|true|yes)$/i.test(env.SILO_SEED_DEMO || '') && !fs.existsSync(path.join(root, DONE_MARK))) {
    console.log(`[seed] Generating demo media in ${root} (a few minutes)`);
    const child = spawn(process.execPath, [path.join(APP_ROOT, 'scripts', 'demo-media.js'), root], { stdio: 'inherit' });
    child.on('error', (e) => console.error(`[seed] demo media: ${e.message}`));
    child.on('exit', (code) => {
      if (code !== 0) return console.error(`[seed] demo media generator exited with ${code}; it resumes on the next start`);
      fs.writeFileSync(path.join(root, DONE_MARK), new Date().toISOString());
      seedOnce(env);
      queueScan(q('SELECT id FROM libraries').all().map((r) => r.id));
    });
  }
}

function seedOnce(env) {
  try {
    if (env.SILO_ADMIN_USERNAME && env.SILO_ADMIN_PASSWORD && userCount() === 0) {
      createUser(env.SILO_ADMIN_USERNAME, env.SILO_ADMIN_PASSWORD, true);
      console.log(`[seed] Created admin ${env.SILO_ADMIN_USERNAME}`);
    }

    const libIds = [];
    if (env.SILO_SEED_MEDIA) {
      const root = path.resolve(APP_ROOT, env.SILO_SEED_MEDIA);
      for (const [dir, type, name] of KINDS) {
        const folder = path.join(root, dir);
        if (!fs.existsSync(folder)) continue;
        let lib = q('SELECT id, paths FROM libraries').all().find((l) => JSON.parse(l.paths).includes(folder));
        if (!lib) {
          const r = q('INSERT INTO libraries (name, type, paths, created_at) VALUES (?, ?, ?, ?)').run(name, type, JSON.stringify([folder]), Date.now());
          lib = { id: Number(r.lastInsertRowid) };
          console.log(`[seed] Added library ${name}: ${folder}`);
        }
        libIds.push(lib.id);
      }
    }

    const { SILO_SEED_USERNAME: name, SILO_SEED_PASSWORD: pass } = env;
    if (name && pass) {
      const row = q('SELECT id, password_hash, is_admin FROM users WHERE username = ? AND parent_id IS NULL').get(name);
      if (!row) {
        createUser(name, pass, false, libIds.length ? libIds : null);
        console.log(`[seed] Created account ${name}${libIds.length ? ` (libraries ${libIds.join(', ')})` : ''}`);
      } else if (!row.is_admin) {
        if (!verifyPassword(pass, row.password_hash)) q('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pass), row.id);
        if (libIds.length) q('UPDATE users SET library_ids = ? WHERE id = ?').run(JSON.stringify(libIds), row.id);
      }
    }
  } catch (e) {
    console.error(`[seed] ${e.message}`);
  }
}
