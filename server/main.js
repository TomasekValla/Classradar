'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Router, readJson, parseCookies, send, staticHandler, SECURITY_HEADERS } = require('./http');
const { HttpError, clientNet, TERMS_VERSION } = require('./util');

// Endpoints an account may still use before it has accepted the current notice/terms (or the pilot stage):
// read its own state, accept, leave, or fix/confirm its e-mail. Everything else is held back until it accepts,
// so the client-side notice screen cannot simply be skipped by calling the API directly.
const ACCEPT_ALLOW = new Set([
  'GET /api/me', 'GET /api/public', 'GET /api/health',
  'POST /api/login', 'POST /api/logout', 'POST /api/me/logout-all', 'POST /api/register', 'POST /api/forgot',
  'POST /api/me/accept', 'POST /api/me/verify-resend', 'POST /api/me/email', 'POST /api/me/delete', 'POST /api/me/cancel-delete'
]);
const DB = require('./db');
const { makeAccess } = require('./access');
const { makePush } = require('./push');
const { createMailer } = require('./mail');

// Database, backups and keys are created readable only by the app's own user.
process.umask(0o077);

const ROOT = path.resolve(__dirname, '..');
const VERSION = require('../package.json').version;

// A list setting must be a JSON array of non-empty strings. A typo (a plain string, a number) stops the start
// instead of quietly meaning "no restriction".
function list(v, key, fallback) {
  if (v === undefined || v === null) return fallback;
  if (!Array.isArray(v) || !v.every(x => typeof x === 'string' && x.trim())) {
    throw new Error(`config.json: "${key}" must be a list of texts, for example ["school.cz"]. Fix it and start again.`);
  }
  return v;
}

function loadConfig() {
  const file = process.env.CLASSRADAR_CONFIG || path.join(ROOT, 'config.json');
  let cfg = {};
  if (fs.existsSync(file)) {
    if (fs.statSync(file).isDirectory()) throw new Error(`${file} is a folder, not a file. Remove that folder and run: bash classradar.sh install`);
    // A byte-order mark at the start (some Windows editors add one) is not part of the JSON.
    try { cfg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
    catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error(`${file} must contain one JSON object.`);
  }
  // Numbers from the config are checked and clamped, so a typo ("14 days") can never turn into "delete every backup".
  const num = (v, def, min, max) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Math.round(Number(v)))) : def;
  const c = {
    port: Number(process.env.PORT || cfg.port || 8080),
    host: process.env.HOST || cfg.host || '0.0.0.0',
    publicUrl: String(cfg.publicUrl || 'http://localhost:8080').replace(/\/+$/, ''),
    schoolName: cfg.schoolName || '',
    allowedEmailDomains: list(cfg.allowedEmailDomains, 'allowedEmailDomains', []).map(d => d.trim().toLowerCase().replace(/^@/, '')),
    dataDir: path.resolve(ROOT, process.env.CLASSRADAR_DATA || cfg.dataDir || 'data'),
    backupDir: cfg.backupDir === null ? null : path.resolve(ROOT, process.env.CLASSRADAR_BACKUPS || cfg.backupDir || 'backups'),
    backupKeep: num(cfg.backupKeep, 14, 1, 365),
    backupHour: num(cfg.backupHour, 3, 0, 23),
    push: cfg.push !== false,
    trustProxy: cfg.trustProxy !== false,
    // The visitor's address is read from this header, and only when the request comes from one of trustedProxies
    // (the reverse proxy or tunnel): cf-connecting-ip (Cloudflare), x-forwarded-for or x-real-ip (nginx, Caddy).
    clientIpHeader: String(cfg.clientIpHeader || 'cf-connecting-ip').toLowerCase(),
    trustedProxies: list(cfg.trustedProxies, 'trustedProxies', ['127.0.0.1/8', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'])
  };
  // Limits against floods. Per address: a school usually shares one public address, so these are generous.
  // Per account: far above what a person does by hand, far below what a script needs to fill the disk.
  const lim = (cfg.limits && typeof cfg.limits === 'object') ? cfg.limits : {};
  c.limits = {
    registrationsPerHour: num(lim.registrationsPerHour, 60, 1, 10000),   // per address: accounts created
    loginsPer10Min: num(lim.loginsPer10Min, 300, 20, 100000),            // per address: all login attempts (protects the hashing queue)
    loginFailsPer10Min: num(lim.loginFailsPer10Min, 60, 10, 10000),      // per address: wrong passwords
    writesPerMinute: num(lim.writesPerMinute, 90, 10, 10000),            // per account: rows changed
    writesPerDay: num(lim.writesPerDay, 2500, 100, 1000000),             // per account
    readsPerMinute: num(lim.readsPerMinute, 600, 60, 100000),            // per account
    statsCacheSeconds: num(lim.statsCacheSeconds, 20, 0, 3600)           // statistics are recounted at most this often
  };
  c.secureCookies = cfg.secureCookies ?? c.publicUrl.startsWith('https://');
  // Pilot stage: "closed" or "open" shows the BETA badge and a notice every account must confirm once.
  if (cfg.beta !== undefined && cfg.beta !== null && cfg.beta !== false && !['closed', 'open'].includes(cfg.beta))
    throw new Error('config.json: "beta" must be "closed", "open" or false.');
  c.beta = cfg.beta || null;
  // Where the data lives, told to the users in the privacy texts: "school" (a school server, the default)
  // or "private" (someone's own server: then the texts say a third party can technically reach the data).
  if (cfg.hosting !== undefined && !['school', 'private'].includes(cfg.hosting))
    throw new Error('config.json: "hosting" must be "school" or "private".');
  c.hosting = cfg.hosting || 'school';
  // Who runs this copy of Classradar, named on the privacy page as the one responsible for the data:
  // "operator": { "name": "...", "contact": "e-mail address or web page" }. Optional; without it the pages
  // say "the operator of this server".
  const op = cfg.operator && typeof cfg.operator === 'object' ? cfg.operator : {};
  const opText = (v, key) => {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v !== 'string' || v.length > 120 || /[\r\n<>]/.test(v)) throw new Error(`config.json: "operator.${key}" must be one line of plain text.`);
    return v.trim();
  };
  c.operator = { name: opText(op.name, 'name'), contact: opText(op.contact, 'contact') };
  // Sending e-mail (verification, forgotten password, setup links). The password comes from the environment.
  if (cfg.mail !== undefined && cfg.mail !== null) {
    const m = cfg.mail;
    const text = (v, key, need) => {
      if (v === undefined || v === null || v === '') { if (need) throw new Error(`config.json: "mail.${key}" is missing.`); return undefined; }
      if (typeof v !== 'string' || /[\r\n\s]/.test(v.trim()) || !v.trim()) throw new Error(`config.json: "mail.${key}" must be one word of text.`);
      return v.trim();
    };
    if (typeof m !== 'object' || Array.isArray(m)) throw new Error('config.json: "mail" must be an object, for example {"host": "smtp.seznam.cz", "port": 465, "user": "noreply@example.cz"}.');
    c.mail = m.outbox ? { outbox: String(m.outbox) } : {
      host: text(m.host, 'host', true),
      port: num(m.port, 465, 1, 65535),
      user: text(m.user, 'user', true),
      from: text(m.from, 'from', false),
      fromName: typeof m.fromName === 'string' ? m.fromName.slice(0, 60) : 'Classradar'
    };
    // Named in the privacy texts ("e-mails leave through ..."), e.g. "Seznam.cz".
    if (typeof m.provider === 'string') c.mail.provider = m.provider.slice(0, 60);
  }
  return c;
}

function ipv4ToInt(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
function inRange(ip, range) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  const [base, bitsStr] = range.split('/');
  if (base.includes(':')) {
    if (range === 'fc00::/7') return /^f[cd][0-9a-f]{2}:/i.test(ip);
    return ip === base;
  }
  const a = ipv4ToInt(ip), b = ipv4ToInt(base);
  if (a === null || b === null) return false;
  const bits = bitsStr === undefined ? 32 : Number(bitsStr);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}
// Secrets in paths (one-time links, calendar tokens) are not written to logs.
const redactPath = p => String(p).split('/').map(seg => seg.length > 16 ? '…' : seg).join('/');

function createApp(config) {
  if (config.secureCookies) SECURITY_HEADERS['Strict-Transport-Security'] = 'max-age=15552000';
  const db = DB.open(config.dataDir);
  const S = { db, config, access: makeAccess(db), version: VERSION, writeSeq: 0 };
  S.mail = createMailer(config);
  if (config.mail && !S.mail.enabled) console.warn('[mail] config.json has "mail", but CLASSRADAR_SMTP_PASSWORD is empty: e-mail is OFF (no verification, no password reset by e-mail).');
  if (S.mail.enabled && !config.allowedEmailDomains.length) console.warn('[mail] e-mail is on and allowedEmailDomains is empty: anyone can make the app send confirmation e-mails to any address. Set the school domain in config.json.');
  if (S.mail.enabled) console.log(`[mail] e-mail is on${config.mail.outbox ? ' (test outbox folder, nothing is really sent)' : ''}`);
  S.push = config.push ? makePush(config.dataDir, config.publicUrl.startsWith('https://') ? config.publicUrl : 'mailto:admin@localhost') : null;

  const router = new Router();
  require('./jobs').register(router, S);       // defines S.notify first
  require('./people').register(router, S);       // defines S.audit
  require('./school').register(router, S);
  require('./accounts').register(router, S);
  require('./classes').register(router, S);
  require('./events').register(router, S);
  require('./privacy').register(router, S);
  router.get('/api/health', () => ({ ok: true, version: VERSION }));

  const serveStatic = staticHandler(path.join(ROOT, 'public'));

  async function handle(req, res) {
    const remote = req.socket.remoteAddress;
    const viaProxy = config.trustProxy && config.trustedProxies.some(r => inRange(remote, r));
    // Of several addresses in the header, the last one was added by our own proxy; earlier ones can be written
    // by the visitor. IPv6 visitors are counted by their /64 network.
    const fwd = viaProxy ? String(req.headers[config.clientIpHeader] || '').split(',').map(s => s.trim()).filter(Boolean) : [];
    const ip = clientNet((fwd.length ? fwd[fwd.length - 1].slice(0, 64) : '') || remote);
    const outCookies = [];
    let pathname = '?';
    const ctx = {
      req, res, ip, params: {}, query: {}, body: {}, cookies: {},
      user: null,
      setCookie: c => outCookies.push(c),
      raw: (status, body, headers) => { ctx.sent = true; send(res, status, body, headers); }
    };
    try {
      let url;
      try { url = new URL(req.url, 'http://x'); } catch { throw new HttpError(400, 'Neplatná adresa.'); }
      pathname = url.pathname;
      ctx.query = Object.fromEntries(url.searchParams);
      const cookies = parseCookies(req.headers.cookie);
      ctx.cookies = cookies;
      const m = router.match(req.method, pathname);
      if (!m) {
        if (pathname.startsWith('/api/') || pathname.startsWith('/cal/')) throw new HttpError(404, 'Nenalezeno.');
        if (serveStatic(req, res, pathname)) return;
        if (req.method === 'GET' && !path.extname(pathname)) { serveStatic(req, res, '/'); return; }
        throw new HttpError(404, 'Nenalezeno.');
      }
      if (req.method !== 'GET') {
        // CSRF guard: state-changing requests must come from our own page as JSON.
        if (req.headers['x-classradar'] !== '1') throw new HttpError(403, 'Neplatný požadavek.');
        ctx.body = await readJson(req);
        if (typeof ctx.body !== 'object' || ctx.body === null || Array.isArray(ctx.body)) ctx.body = {};
      }
      ctx.params = m.params;
      ctx.user = S.access.userFromRequest(cookies);
      // Consent gate: an account that has not accepted the current notice and terms (or, during a pilot, the
      // current stage) may only read its own state and accept or leave. The SPA shows the notice; this makes it
      // real, so a direct API call cannot act on data without accepting.
      if (ctx.user) {
        const u = ctx.user;
        const mustAccept = !u.delete_requested_at && (u.terms_ver !== TERMS_VERSION || (config.beta && u.beta_ack !== config.beta));
        if (mustAccept && !ACCEPT_ALLOW.has(req.method + ' ' + pathname) && !pathname.startsWith('/api/verify/') && !pathname.startsWith('/api/link/')) {
          throw new HttpError(403, 'Nejdřív prosím potvrď upozornění a podmínky.');
        }
      }
      // General ceiling per account. Every change writes a history row, so unlimited changes could fill the disk;
      // unlimited reads could keep the single database thread busy.
      if (ctx.user) {
        const L = config.limits, id = ctx.user.id;
        if (req.method === 'GET') {
          if (S.limited('rd:' + id, L.readsPerMinute, 60000)) throw new HttpError(429, 'Moc požadavků najednou. Chvilku počkej.');
        } else if (pathname === '/api/stats/ping') {
          // The once-a-minute usage ping writes no history; it has its own small limit and does not eat the daily one.
          if (S.limited('ping:' + id, 4, 60000)) throw new HttpError(429, 'Moc požadavků najednou. Chvilku počkej.');
        } else if (S.limited('wr:' + id, L.writesPerMinute, 60000) || S.limited('wrd:' + id, L.writesPerDay, 86400000)) {
          throw new HttpError(429, 'Moc změn najednou. Chvilku počkej a zkus to znovu.');
        }
      }
      const out = await m.handler(ctx);
      if (req.method !== 'GET') S.writeSeq++;   // cached read results (statistics) are rebuilt after any change
      if (ctx.sent) return;
      send(res, 200, out === undefined ? { ok: true } : out, outCookies.length ? { 'Set-Cookie': outCookies } : {});
    } catch (e) {
      if (ctx.sent || res.headersSent) { try { res.end(); } catch {} return; }
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(`[${new Date().toISOString()}] ${req.method} ${redactPath(pathname)}`, e);
      send(res, status, { error: status === 500 ? 'Něco se pokazilo na serveru. Zkus to znovu.' : e.message, ...(e.extra || {}) },
        outCookies.length ? { 'Set-Cookie': outCookies } : {});
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => { console.error('[handler]', e); try { if (!res.headersSent) send(res, 500, { error: 'Chyba serveru.' }); else res.end(); } catch {} });
  });
  server.headersTimeout = 20000;
  server.requestTimeout = 30000;
  return { server, S };
}

if (require.main === module) {
  let config, app;
  try { config = loadConfig(); app = createApp(config); }
  catch (e) { console.error('Classradar cannot start: ' + e.message); process.exit(1); }
  const { server, S } = app;
  const timer = S.startJobs();
  server.listen(config.port, config.host, () => console.log(`Classradar ${VERSION} listening on ${config.host}:${config.port}, public URL ${config.publicUrl}`));
  const stop = () => { clearInterval(timer); server.close(() => { try { S.db.raw.close(); } catch {} process.exit(0); }); setTimeout(() => { try { S.db.raw.close(); } catch {} process.exit(0); }, 3000); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = { createApp, loadConfig, SECURITY_HEADERS };
