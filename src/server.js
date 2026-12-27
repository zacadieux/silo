import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { userFromRequest, userFromSignature } from './auth.js';
import { matchRoute } from './api.js';
import { scanAll } from './scanner.js';
import { refreshWatchers } from './watcher.js';
import { pruneCache } from './cache.js';
import { seedFromEnv } from './seed.js';
import { startYouTube } from './youtube.js';
import { startBackups } from './backup.js';
import { startUpdateChecks, hooks as updateHooks } from './updater.js';
import zlib from 'node:zlib';
import { sendFile, mimeFor } from './stream.js';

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

// Compression: library pages and the app's scripts shrink 5-10x, which matters on Wi-Fi and phones.
function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  return /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null;
}
function compress(buf, enc) {
  return enc === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    : zlib.gzipSync(buf, { level: 6 });
}

function json(res, status, data, req) {
  let body = Buffer.from(JSON.stringify(data));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  const enc = req && body.length > 1024 ? pickEncoding(req) : null;
  if (enc) { body = compress(body, enc); headers['Content-Encoding'] = enc; }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}

// Text assets are compressed once and kept in memory (keyed by file + mtime).
const TEXT_ASSET = /\.(js|css|html|svg|json|webmanifest|txt)$/;
const assetCache = new Map();
function sendAsset(req, res, file, cache) {
  const enc = pickEncoding(req);
  if (!enc || !TEXT_ASSET.test(file) || req.headers.range) return sendFile(req, res, file, { cache });
  let st;
  try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end(); }
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}-${enc}"`;
  const headers = { 'Content-Type': mimeFor(file), 'Cache-Control': cache, ETag: etag, Vary: 'Accept-Encoding', 'Content-Encoding': enc };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  const key = `${file}:${enc}`;
  let hit = assetCache.get(key);
  if (!hit || hit.etag !== etag) {
    hit = { etag, body: compress(fs.readFileSync(file), enc) };
    assetCache.set(key, hit);
  }
  headers['Content-Length'] = hit.body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : hit.body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isFile()) {
    const cache = rel === '/index.html' || rel === '/sw.js' ? 'no-cache' : /^\/(vendor|themes)\//.test(rel) ? 'public, max-age=604800' : 'public, max-age=300';
    return sendAsset(req, res, file, cache);
  }
  // SPA fallback
  sendAsset(req, res, path.join(PUBLIC, 'index.html'), 'no-cache');
}

export function createServer() {
  return http.createServer(async (req, res) => {
    // Everything that reads the request stays inside the try: an error here must answer 400, not stop the server.
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
        decodeURIComponent(url.pathname);
      } catch { return json(res, 400, { error: 'Bad address' }); }
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
        return serveStatic(req, res, url.pathname);
      }
      const r = matchRoute(req.method, url.pathname);
      if (!r) return json(res, 404, { error: 'Not found' });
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
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req, r.bodyLimit) : {};
      const out = await r.handler({ req, res, url, params: r.params, body, user });
      if (out !== undefined && !res.headersSent) json(res, 200, out, req);
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' });
      else res.destroy();
    }
  });
}

/** Start listening and the background jobs (scans, folder watching, cache pruning). */
export function startServer() {
  seedFromEnv();
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`Silo is running on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
    console.log(`Data directory: ${config.dataDir}`);
    console.log(`ffmpeg: ${config.ffmpeg}  ffprobe: ${config.ffprobe}`);
  });
  // Rescan shortly after start, then on an interval.
  setTimeout(scanAll, 5_000).unref();
  refreshWatchers();
  // Re-attach watchers to drives that were unplugged and plugged back in.
  setInterval(refreshWatchers, 5 * 60_000).unref();
  startYouTube();
  startUpdateChecks();
  startBackups();
  // Before an update restarts Silo: stop listening and drop open connections, so the new version can take the port.
  updateHooks.beforeRestart = () => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
    setTimeout(resolve, 2000).unref();
  });
  setTimeout(() => pruneCache(), 30_000).unref();
  setInterval(() => pruneCache(), 60 * 60_000).unref();
  if (config.scanIntervalMinutes > 0) setInterval(scanAll, config.scanIntervalMinutes * 60_000).unref();
  const stop = () => { server.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) startServer();
