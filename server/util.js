'use strict';
const crypto = require('node:crypto');

const TZ = 'Europe/Prague';

// --- Dates. All school dates are plain 'YYYY-MM-DD' strings in Prague local time. ---

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});

function todayPrague(now = new Date()) { return dayFmt.format(now); }

function praguePartsNow(now = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, second: +p.second };
}

// Converts a Prague wall-clock time to a UTC Date (handles summer time).
function pragueToUtc(date, hh, mm) {
  const [y, m, d] = date.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(partsFmt.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(guess);
}

function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t;
}
function fmtDate(t) { return t.toISOString().slice(0, 10); }
function addDays(s, n) { const t = parseDate(s); t.setUTCDate(t.getUTCDate() + n); return fmtDate(t); }
function weekday(s) { const w = parseDate(s).getUTCDay(); return w === 0 ? 7 : w; } // 1 = Monday
function diffDays(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }

function isoWeek(s) {
  const t = parseDate(s);
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}

// --- Ids, tokens, passwords ---

function token(bytes = 24) { return crypto.randomBytes(bytes).toString('base64url'); }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

// Password hashing: scrypt with a random 16-byte salt per password. Parameters follow the OWASP
// Password Storage Cheat Sheet (N=2^15, r=8, p=3, about 32 MiB per hash). They are stored inside
// the hash, so they can be raised later; older hashes are upgraded on the next successful login.
const SCRYPT = { N: 32768, r: 8, p: 3 };
const LEGACY = { N: 16384, r: 8, p: 1 }; // format used before 2026-11-07 afternoon: scrypt$salt$key
const maxmem = o => 256 * o.N * o.r + 16 * 1024 * 1024;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw).normalize('NFC'), salt, 32, { ...SCRYPT, maxmem: maxmem(SCRYPT) });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
function parseHash(stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return null;
  const parts = stored.split('$');
  if (parts.length === 3) return { ...LEGACY, salt: parts[1], key: parts[2], legacy: true };
  if (parts.length !== 6) return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  // Refuse absurd parameters from a tampered database instead of burning CPU or memory.
  if (![16384, 32768, 65536, 131072].includes(N) || r !== 8 || !(p >= 1 && p <= 10)) return null;
  return { N, r, p, salt: parts[4], key: parts[5], legacy: false };
}
function verifyPassword(pw, stored) {
  const h = parseHash(stored);
  if (!h) return false;
  const o = { N: h.N, r: h.r, p: h.p };
  const key = crypto.scryptSync(h.legacy ? String(pw) : String(pw).normalize('NFC'), Buffer.from(h.salt, 'base64'), 32, { ...o, maxmem: maxmem(o) });
  const want = Buffer.from(h.key, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
// Async variants for request handlers: scrypt runs in the libuv thread pool and does not block other requests.
const scryptAsync = (pw, salt, len, o) => new Promise((res, rej) => crypto.scrypt(pw, salt, len, o, (e, k) => e ? rej(e) : res(k)));
async function hashPasswordAsync(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(String(pw).normalize('NFC'), salt, 32, { ...SCRYPT, maxmem: maxmem(SCRYPT) });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPasswordAsync(pw, stored) {
  const h = parseHash(stored);
  if (!h) return false;
  const o = { N: h.N, r: h.r, p: h.p };
  const key = await scryptAsync(h.legacy ? String(pw) : String(pw).normalize('NFC'), Buffer.from(h.salt, 'base64'), 32, { ...o, maxmem: maxmem(o) });
  const want = Buffer.from(h.key, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
function needsRehash(stored) {
  const h = parseHash(stored);
  return !h || h.N !== SCRYPT.N || h.r !== SCRYPT.r || h.p !== SCRYPT.p;
}

// --- Validation helpers ---

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);
const forbidden = (msg = 'Na tohle nemáš oprávnění.') => new HttpError(403, msg);
const notFound = (msg = 'Nenalezeno.') => new HttpError(404, msg);

function str(v, { max = 200, min = 0, field = 'Text' } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${field}: neplatná hodnota.`);
  // Direction overrides and invisible characters could make a name or log line look like something else.
  v = v.replace(/[؜​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '');
  v = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (v.length < min) throw bad(min === 1 ? `${field} je potřeba vyplnit.` : `${field} je moc krátký.`);
  if (v.length > max) throw bad(`${field} je moc dlouhý (nejvýš ${max} znaků).`);
  return v;
}
function int(v, { min = -1e9, max = 1e9, field = 'Číslo', optional = false } = {}) {
  if (optional && (v === undefined || v === null || v === '')) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${field}: neplatná hodnota.`);
  return n;
}
function date(v, field = 'Datum') {
  if (!parseDate(v)) throw bad(`${field}: neplatné datum.`);
  return v;
}
function oneOf(v, list, field = 'Hodnota') {
  if (!list.includes(v)) throw bad(`${field}: neplatná hodnota.`);
  return v;
}
function email(v) {
  v = str(v, { max: 120, min: 3, field: 'E-mail' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad('Tohle nevypadá jako e-mail.');
  return v;
}

module.exports = {
  TZ, todayPrague, praguePartsNow, pragueToUtc, parseDate, fmtDate, addDays, weekday, diffDays, isoWeek,
  token, sha256, hashPassword, verifyPassword, hashPasswordAsync, verifyPasswordAsync, needsRehash,
  HttpError, bad, forbidden, notFound, str, int, date, oneOf, email
};

// Person names: plain text only. "(vyučující)" is reserved for the app's own history lines.
function personName(v) {
  const s = str(v, { min: 3, max: 60, field: 'Jméno' }).replace(/[\n\t]+/g, ' ').replace(/\(\s*vyu[čc]uj[íi]c[íi]\s*\)/gi, '').replace(/\s{2,}/g, ' ').trim();
  if (s.length < 3) throw bad('Jméno je moc krátké.');
  // Reserved for erased and hidden accounts, so a living person can never look like one.
  if (/^smazan[ýy] u[žz]ivatel$/i.test(s)) throw bad('Tohle jméno je vyhrazené. Vyber si jiné.');
  return s;
}
module.exports.personName = personName;

// Version of the risk notice and terms of use (public/js/views/legal.js). Every account accepts the current
// version once; change this date whenever the text changes in substance, and everyone is asked again.
module.exports.TERMS_VERSION = '2026-12-19';

// Client network for rate limits: an IPv4 address as it is, an IPv6 address as its /64
// (one customer owns the whole /64, so counting single IPv6 addresses would limit nothing).
function clientNet(ip) {
  ip = String(ip || '').toLowerCase().trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');
  if (!ip.includes(':')) return ip.slice(0, 45);
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '') || '0').join(':') + '::/64';
}
module.exports.clientNet = clientNet;
