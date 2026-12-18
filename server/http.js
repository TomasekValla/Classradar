'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { HttpError } = require('./util');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    this.routes.push({ method, re, keys, handler });
  }
  get(p, h) { this.add('GET', p, h); }
  post(p, h) { this.add('POST', p, h); }
  put(p, h) { this.add('PUT', p, h); }
  patch(p, h) { this.add('PATCH', p, h); }
  del(p, h) { this.add('DELETE', p, h); }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (m) {
        try { return { handler: r.handler, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; }
        catch { return null; } // malformed %-encoding: treat as not found
      }
    }
    return null;
  }
}

function readJson(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Požadavek je moc velký.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Neplatná data.')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i <= 0) return;
    let v = p.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch { /* keep the raw value */ }
    out[p.slice(0, i).trim()] = v;
  });
  return out;
}

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(data);
}

// Fingerprint of everything in public/: the page loads code and styles from /r/<build>/..., so a new version
// has new addresses. A proxy or CDN that forces long browser caching (Cloudflare's Browser Cache TTL does) can
// then never leave anyone with an old or half old, half new app after an update.
function buildId(rootAbs) {
  const h = crypto.createHash('sha256');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else { h.update(path.relative(rootAbs, p)); h.update(fs.readFileSync(p)); }
  });
  walk(rootAbs);
  return h.digest('hex').slice(0, 10);
}

function staticHandler(root) {
  const rootAbs = path.resolve(root);
  const build = buildId(rootAbs);
  // index.html with its code and style links pointing into the fingerprinted folder (made once at start).
  const indexHtml = Buffer.from(fs.readFileSync(path.join(rootAbs, 'index.html'), 'utf8')
    .replace(/(href|src)="(app\.css|js\/[a-z0-9.-]+\.js)(\?v=\d+)?"/g, (m, attr, file) => `${attr}="/r/${build}/${file}"`));
  const indexEtag = `"i-${build}"`;
  return (req, res, pathname) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (pathname === '/' || pathname === '/index.html') {
      const headers = { ...SECURITY_HEADERS, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', ETag: indexEtag };
      if (req.headers['if-none-match'] === indexEtag) { res.writeHead(304, headers); res.end(); return true; }
      res.writeHead(200, { ...headers, 'Content-Length': indexHtml.length });
      res.end(req.method === 'HEAD' ? undefined : indexHtml);
      return true;
    }
    // /r/<build>/x: the file x. The current build may be cached for good; an older build number (a page
    // opened before an update) still gets the current file, revalidated like any other.
    let immutable = false;
    const fp = /^\/r\/([0-9a-f]{1,16})(\/.*)$/.exec(pathname);
    if (fp) { immutable = fp[1] === build; pathname = fp[2]; }
    let rel = pathname;
    let file;
    try { file = path.resolve(rootAbs, '.' + decodeURIComponent(rel)); } catch { return false; }
    if (file.includes('\0')) return false;
    if (!file.startsWith(rootAbs + path.sep)) return false;
    let st;
    try { st = fs.statSync(file); } catch { return false; }
    if (!st.isFile()) return false;
    const ext = path.extname(file).toLowerCase();
    // Code and pages are revalidated on every load (cheap 304s), so an update reaches everyone at once.
    // Images and fonts may be cached for a week.
    const noCache = ['.html', '.js', '.css', '.webmanifest', '.json'].includes(ext);
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : noCache ? 'no-cache' : 'public, max-age=604800',
      ETag: etag
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true; }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return true; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy()); // file removed mid-request (e.g. during an update)
    stream.pipe(res);
    return true;
  };
}

module.exports = { Router, readJson, parseCookies, send, staticHandler, SECURITY_HEADERS };
