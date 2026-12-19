// Regression checks for the verification audit of 2026-12-18 (roles, limits, configuration).
// Run by test/run.mjs on a fresh seed, after the other files of its group (it adds groups to the demo class).
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const B = 'http://127.0.0.1:8099';
const root = path.resolve(import.meta.dirname, '..');
const admin = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/admin.js', ...args], { cwd: root, encoding: 'utf8' });
let n = 0;
const rndIp = () => `198.16.${Math.floor(++n / 250) % 250}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) cookies.set(kv.slice(0, i), v); else cookies.delete(kv.slice(0, i)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const day = k => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);
const stamp = Date.now();
const login = async (who, pw, ip) => { const j = jar(ip); await j('POST', '/api/login', { email: who + '@classradar.test', password: pw }); return j; };
const sch = await login('skola', 'schoolpass1'), adm = await login('predseda', 'adminpass1');
const s1 = await login('student', 'studentpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const classes = (await adm('GET', '/api/public')).classes;
const join = async (email, name, classId = cid) => {
  const j = jar(); await j('POST', '/api/register', { terms: true, adult: true, email, name, password: 'heslo-pro-test-1', classId });
  const id = (await j('GET', '/api/me')).user.id; if (classId === cid) await adm('POST', `/api/classes/${cid}/members/${id}/approve`); return { j, id, email };
};

const s2 = (await join(`spoluzak-${stamp}@classradar.test`, 'Spolužák Auditní')).j;   // student2 is slowed down by an earlier test of this group

// --- Roles ---
// "Restore this and following" brings back only entries the person may restore themselves.
const series = await s1('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(20), hour: 1, topic: 'Řada od studenta', note: '', repeat: { every: 1, until: day(45) } });
const rows = (await s1('GET', `/api/classes/${cid}/events?from=${day(19)}&to=${day(46)}`)).items.filter(e => e.seriesId && e.topic === 'Řada od studenta');
await adm('POST', `/api/events/${rows[1].id}/delete`); await adm('POST', `/api/events/${rows[2].id}/delete`);
const back = await s2('POST', `/api/events/${rows[0].id}/restore`, { scope: 'following' });
ok(back.changed === 0, 'a classmate cannot bring back deleted entries of somebody else\'s series through "this and following"');

// A school admin cannot let an account of their choice into a class that already has members.
const startClass = classes.find(c => c.id !== cid && c.name !== '3.B').id;
const p1 = await join(`loutka1-${stamp}@classradar.test`, 'Loutka První', startClass), p2 = await join(`loutka2-${stamp}@classradar.test`, 'Loutka Druhá', startClass);
await code(p1.j('GET', '/api/me')); await code(p2.j('GET', '/api/me'));
const r1 = await sch('POST', `/api/school/people/${p1.id}/class`, { classId: startClass, role: 'member' });
const r2 = await sch('POST', `/api/school/people/${p2.id}/class`, { classId: startClass, role: 'admin' });
ok(!r1.pending && r2.pending, 'in an empty class the school admin adds directly; once it has a member, only as a request (also without a class admin)');
ok(await code(sch('POST', `/api/classes/${startClass}/members/${p2.id}/approve`)) === 403, 'and cannot approve that request themselves');

// "Who presents" is for presentations only; make-up sign-ups stay each person's own.
const mk = await s1('POST', `/api/classes/${cid}/events`, { kind: 'makeup', subject: 'F', date: day(9), hour: 7, topic: 'Dopisování audit', note: '' });
await adm('POST', `/api/events/${mk.id}/join`, { join: true });
await s2('PATCH', `/api/events/${mk.id}`, { participants: [] });
ok((await s1('GET', `/api/events/${mk.id}`)).item.participants.length === 1, 'a classmate cannot sign others out of a make-up session');

// Turning somebody else's entry into a tip hides it from teachers: same right as hiding.
const test = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(12), hour: 3, topic: 'Test pro učitele', note: '' });
ok(await code(s2('PATCH', `/api/events/${test.id}`, { kind: 'tip' })) === 403, 'a classmate cannot turn somebody else\'s test into a tip');
ok(await code(s1('PATCH', `/api/events/${test.id}`, { kind: 'tip' })) === 200, 'the author can');

// An erased account is final.
const gone = await join(`smazany-${stamp}@classradar.test`, 'Bude Smazaný');
admin('delete-user', '--email', gone.email, '--yes');
ok(await code(sch('POST', `/api/school/people/${gone.id}/enable`)) === 403 && await code(sch('POST', `/api/school/people/${gone.id}/reset-link`)) === 403, 'an erased account cannot be switched on again or given a link');

// Switching an account off cancels its open password links.
const off = await join(`vypnuty-${stamp}@classradar.test`, 'Vypnutý Žák');
const link = (await adm('POST', `/api/classes/${cid}/members/${off.id}/reset-link`)).url.split('/odkaz/')[1];
await sch('POST', `/api/school/people/${off.id}/disable`); await sch('POST', `/api/school/people/${off.id}/enable`);
ok(await code(jar()('GET', `/api/link/${link}`)) === 404, 'a link made before the account was switched off does not work after it is switched on again');

// Accounts waiting for deletion: no links from school management either.
const leaving = await join(`odchazi-${stamp}@classradar.test`, 'Odchází Brzy');
await leaving.j('POST', '/api/me/delete', { password: 'heslo-pro-test-1' });
ok(await code(sch('POST', `/api/school/people/${leaving.id}/reset-link`)) === 400, 'school management cannot make a link for an account waiting for deletion');
ok(/cancel-deletion/.test(admin('reset-link', '--email', leaving.email).stderr + admin('reset-link', '--email', leaving.email).stdout), 'the server tool asks for --cancel-deletion first');

// --- Limits ---
// A classmate guessing a friend's password from the school address does not lock the friend's own browser out.
const SCHOOL = '203.0.113.150';
const friend = await login('zastupce', 'deputypass1', SCHOOL).catch(() => null);
if (friend) {
  const mate = jar(SCHOOL);
  for (let i = 0; i < 9; i++) await code(mate('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'hadam-' + i }));
  ok(await code(friend('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'deputypass1' })) === 200, 'after 9 wrong guesses from the same address, the owner still logs in from a browser that knows the account');
  ok(await code(mate('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'hadam-dal' })) === 429, 'while the guesser is stopped');
} else ok(false, 'deputy test account not found');

// Empty or broken registration requests do not use up the address's registrations.
const REG = '203.0.113.151';
for (let i = 0; i < 305; i++) await code(jar(REG)('POST', '/api/register', {}));
ok(await code(jar(REG)('POST', '/api/register', { terms: true, adult: true, email: `poctivy-${stamp}@classradar.test`, name: 'Poctivý Žák', password: 'heslo-pro-test-1', classId: cid })) === 200, 'after 305 broken registration requests an honest one from the same address still works');

// At most 30 groups per class.
let made = 0, last = 200;
for (let i = 0; i < 40 && last === 200; i++) { last = await code(adm('POST', `/api/classes/${cid}/groups`, { code: `G${stamp % 1000}-${i}` })); if (last === 200) made++; }
const groups = (await adm('GET', `/api/classes/${cid}`)).groups.length;
ok(last === 400 && groups === 30, `a class keeps at most 30 groups (${groups})`);

// --- Configuration typos stop the start instead of switching protections off ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'classradar-cfg-'));
const startWith = extra => new Promise(res => {
  const cfg = path.join(tmp, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ port: 8098, host: '127.0.0.1', dataDir: path.join(tmp, 'data'), push: false, ...extra }));
  const p = spawn(process.execPath, ['server/main.js'], { cwd: root, env: { ...process.env, CLASSRADAR_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  const t = setTimeout(() => { p.kill(); res({ code: 'running', out }); }, 4000);
  p.on('exit', c => { clearTimeout(t); res({ code: c, out }); });
});
const a = await startWith({ allowedEmailDomains: 'gymnazium.test' });
ok(a.code === 1 && /allowedEmailDomains/.test(a.out), 'a single domain written as text instead of a list stops the start with a clear message');
const b = await startWith({ trustedProxies: [123] });
ok(b.code === 1 && /trustedProxies/.test(b.out), 'a number in trustedProxies stops the start too');
fs.rmSync(tmp, { recursive: true, force: true });
