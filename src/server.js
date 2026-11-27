import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { userFromRequest, userFromSignature } from './auth.js';
import { matchRoute } from './api.js';
import { scanAll } from './scanner.js';
import { refreshWatchers } from './watcher.js';
import { sendFile } from './stream.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

function readBody(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isFile()) {
    return sendFile(req, res, file, { cache: rel === '/index.html' || rel === '/sw.js' ? 'no-cache' : 'public, max-age=300' });
  }
  // SPA fallback
  sendFile(req, res, path.join(PUBLIC, 'index.html'), { cache: 'no-cache' });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }
    const r = matchRoute(req.method, url.pathname);
    if (!r) return json(res, 404, { error: 'Not found' });
    try {
      let user = userFromRequest(req, url);
      // Media fetched by cast devices / external players: accept a signed link for this item only.
      if (!user && r.signable && url.searchParams.has('sig')) user = userFromSignature(url, r.params.id);
      if (r.auth && !user) return json(res, 401, { error: 'Please sign in' });
      if (r.admin && !user.isAdmin) return json(res, 403, { error: 'Admins only' });
      // CSRF: state-changing requests must be JSON (which forms cannot send cross-site without CORS).
      if (req.method !== 'GET' && req.method !== 'HEAD' && !req.headers.authorization) {
        const ct = String(req.headers['content-type'] || '');
        if (!ct.includes('application/json')) return json(res, 415, { error: 'Use application/json' });
      }
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
      const out = await r.handler({ req, res, url, params: r.params, body, user });
      if (out !== undefined && !res.headersSent) json(res, 200, out);
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' });
      else res.destroy();
    }
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`Silo is running on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
    console.log(`Data directory: ${config.dataDir}`);
  });
  // Rescan shortly after start, then on an interval.
  setTimeout(scanAll, 5_000).unref();
  refreshWatchers();
  // Re-attach watchers to drives that were unplugged and plugged back in.
  setInterval(refreshWatchers, 5 * 60_000).unref();
  if (config.scanIntervalMinutes > 0) setInterval(scanAll, config.scanIntervalMinutes * 60_000).unref();
  const stop = () => { server.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
