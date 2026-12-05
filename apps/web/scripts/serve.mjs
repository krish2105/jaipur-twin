#!/usr/bin/env node
/* global process, URL, setTimeout, console */
/**
 * A static server for measuring the production build the way it will be delivered
 * (docs/15 section 1): gzip for text and binary scene files, images as they are, and the cache
 * headers of `_headers`. Optionally throttled, so time to first building can be measured on a
 * 20 Mbit/s link (docs/05 section 15).
 *
 *   node scripts/serve.mjs [--port 4173] [--mbit 20] [--latency-ms 40]
 *
 * Serves apps/web/dist, except /scene/ which comes straight from apps/web/public/scene (so a
 * re-bake does not need a rebuild). No dependencies; not used in production.
 */

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = fileURLToPath(new URL('.', import.meta.url));
const DIST = resolve(here, '../dist');
const SCENE = resolve(here, '../public/scene');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? Number(args[at + 1]) : fallback;
};
const PORT = option('port', 4173);
const MBIT = option('mbit', 0); // 0 = not throttled
const LATENCY_MS = option('latency-ms', 0);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};
/** Compressed by the host (docs/15): text, JSON and the binary chunk files. Images and fonts are not. */
const COMPRESS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.bin', '.svg']);

const cache = new Map();
function body(path) {
  const hit = cache.get(path);
  if (hit && hit.mtime === statSync(path).mtimeMs) return hit;
  const raw = readFileSync(path);
  const entry = {
    mtime: statSync(path).mtimeMs,
    raw,
    gz: COMPRESS.has(extname(path)) ? gzipSync(raw, { level: 6 }) : null,
  };
  cache.set(path, entry);
  return entry;
}

function cacheControl(urlPath) {
  if (urlPath === '/scene/current.json' || urlPath === '/' || urlPath.endsWith('.html')) return 'no-cache';
  if (urlPath.startsWith('/scene/') || urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

// One token bucket for the whole link, shared by every connection, like a real access line.
const bytesPerMs = MBIT > 0 ? (MBIT * 1e6) / 8 / 1000 : Infinity;
let lineFreeAt = 0;
function reserve(bytes) {
  const now = Date.now();
  const start = Math.max(now, lineFreeAt);
  lineFreeAt = start + bytes / bytesPerMs;
  return lineFreeAt - now;
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function send(res, buffer) {
  if (!Number.isFinite(bytesPerMs)) return void res.end(buffer);
  const piece = 16 * 1024;
  for (let at = 0; at < buffer.length; at += piece) {
    const part = buffer.subarray(at, at + piece);
    const wait = reserve(part.length);
    if (wait > 0) await sleep(wait);
    if (res.destroyed) return;
    res.write(part);
  }
  res.end();
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let urlPath = decodeURIComponent(url.pathname);
  if (urlPath === '/') urlPath = '/index.html';
  const root = urlPath.startsWith('/scene/') ? SCENE : DIST;
  const rel = urlPath.startsWith('/scene/') ? urlPath.slice('/scene'.length) : urlPath;
  const path = normalize(join(root, rel));
  if (!path.startsWith(root) || !existsSync(path) || statSync(path).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return void res.end('not found');
  }
  const entry = body(path);
  const gzip = entry.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const payload = gzip ? entry.gz : entry.raw;
  if (LATENCY_MS > 0) await sleep(LATENCY_MS);
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
    'Content-Length': payload.length,
    'Cache-Control': cacheControl(urlPath),
    ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  });
  if (req.method === 'HEAD') return void res.end();
  await send(res, payload);
}).listen(PORT, () => {
  const line = MBIT > 0 ? `, throttled to ${MBIT} Mbit/s with ${LATENCY_MS} ms latency` : '';
  console.log(`serving apps/web/dist on http://localhost:${PORT}${line}`);
});
