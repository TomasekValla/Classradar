// Regression checks for the five small Opus audits of 2026-11-11 (limits, privacy, operator tools).
// Run by test/run.mjs on a fresh seed, with high write limits so the checks themselves are not slowed.
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const B = 'http://127.0.0.1:8099';
const root = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(process.env.CLASSRADAR_CONFIG, 'utf8'));
const sql = (q, ...a) => { const d = new DatabaseSync(path.join(cfg.dataDir, 'classradar.db'), { readOnly: true }); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const admin = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/admin.js', ...args], { cwd: root, encoding: 'utf8' });
let n = 0;
const rndIp = () => `198.19.${Math.floor(++n / 250) % 250}.${n % 250 + 1}`;
// A browser: keeps every cookie the server sets (session and "known device").
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const day = k => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);
const stamp = Date.now();
const login = async (who, pw, ip) => { const j = jar(ip); await j('POST', '/api/login', { email: who + '@classradar.test', password: pw }); return j; };
const own = await login('spravce', 'ownerpass1'), sch = await login('skola', 'schoolpass1'), adm = await login('predseda', 'adminpass1');
const t = await login('ucitel', 'teacherpass1'), s1 = await login('student', 'studentpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const otherClass = (await adm('GET', '/api/public')).classes.find(c => c.id !== cid).id;
const join = async (email, name, password = 'heslo-pro-test-1') => {
  const j = jar(); await j('POST', '/api/register', { terms: true, adult: true, email, name, password, classId: cid });
  const id = (await j('GET', '/api/me')).user.id; await adm('POST', `/api/classes/${cid}/members/${id}/approve`); return { j, id, email };
};
const classLog = async () => (await adm('GET', `/api/classes/${cid}/log`)).items.map(l => l.text);

// --- Nobody can lock another person's account, and a shared address does not lock out known devices ---
const SCHOOL = '203.0.113.200';
const myBrowser = await login('student2', 'studentpass2', SCHOOL);            // has logged in before: a known device
await Promise.all(Array.from({ length: 14 }, async () => { const a = jar(); for (let i = 0; i < 8; i++) await code(a('POST', '/api/login', { email: 'student2@classradar.test', password: 'hadam-' + i })); }));
ok(await code(myBrowser('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' })) === 200, 'after 112 wrong passwords from 14 addresses, the owner of the account still logs in from a known browser');
await new Promise(r => setTimeout(r, 15500));   // attempts on this account are let through one per 15 seconds
ok(await code(jar()('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' })) === 200, 'and from a new address too after a short wait (the account is slowed down, never locked)');
ok(await code(jar()('POST', '/api/login', { email: 'student2@classradar.test', password: 'hadam-znovu' })) === 429, 'further guesses from new addresses are slowed to one per 15 seconds');
ok(await code(myBrowser('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' })) === 200, 'the known browser is not slowed at all');
const noise = jar(SCHOOL);
for (let i = 0; i < 61; i++) await code(noise('POST', '/api/login', { email: `nahodny${i}@classradar.test`, password: 'spatne-heslo' }));
ok(await code(jar(SCHOOL)('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' })) === 429, 'after 60 wrong logins from one address, new browsers on that address wait');
ok(await code(myBrowser('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' })) === 200, 'browsers that were logged in before are not affected by it');

// --- Erasing a person never rewrites other people's lines, whatever names the person used ---
const g = await join(`obecny${stamp}@classradar.test`, 'Gustav Obecný');
await g.j('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(9), hour: 1, topic: 'Gustavův', note: '' });
await g.j('PATCH', '/api/me', { name: 'test' });
await g.j('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'F', date: day(9), hour: 2, topic: 'Pod jménem test', note: '' });
await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'D', date: day(9), hour: 3, topic: 'Test od Petra', note: '' });
const others = (await classLog()).filter(x => /test/.test(x) && !/Gustav|^test |[(]test[)]$/.test(x));   // lines of other people that contain the word
ok(admin('delete-user', '--email', g.email, '--yes').status === 0, 'delete-user ran for an account that was once named "test"');
const after = await classLog();
ok(others.length > 3 && others.every(x => after.includes(x)) && !after.some(x => /vytváří Smazaný uživatel/.test(x)), 'lines of other people containing the word "test" are untouched (' + others.length + ' lines)');
ok(after.filter(x => /^Smazaný uživatel vytváří (test|úkol)/.test(x)).length === 2 && !after.some(x => /Gustav/.test(x)), 'the person\'s own lines carry the placeholder, under both names');

// Two people with the same name: erasing one leaves the other one's lines and quotes alone.
const n1 = await join(`dvojnik1-${stamp}@classradar.test`, 'Dvojník Stejný'), n2 = await join(`dvojnik2-${stamp}@classradar.test`, 'Dvojník Stejný');
const e1 = await n1.j('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(10), hour: 1, topic: 'První dvojník', note: '' });
await n2.j('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(10), hour: 2, topic: 'Druhý dvojník', note: '' });
await adm('POST', `/api/log/${(await adm('GET', `/api/events/${e1.id}`)).log.find(l => l.canUndo).id}/undo`);
admin('delete-user', '--email', n2.email, '--yes');
const twins = await classLog();
ok(twins.filter(x => /^Dvojník Stejný vytváří úkol/.test(x)).length === 1 && twins.some(x => /vrací zpět krok „Dvojník Stejný vytváří úkol“/.test(x)), 'the living namesake keeps their own line and the quote of it');
ok((await adm('GET', `/api/classes/${cid}`)).members.filter(m => m.name === 'Dvojník Stejný').length === 1, 'and stays in the class under their name');

// --- An account that changes hands starts empty ---
const squat = await join(`budouci.ucitelka${stamp}@classradar.test`, 'Falešná Učitelka');
const hid = await squat.j('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'ZSV', date: day(11), hour: 4, topic: 'Tajný test třídy', note: 'jen pro třídu' });
await squat.j('POST', `/api/events/${hid.id}/hide`, { hidden: true });
await squat.j('POST', '/api/me/consent', { stats: true });
await adm('POST', `/api/classes/${cid}/members/${squat.id}/remove`);
const made = await sch('POST', '/api/school/teachers', { name: 'Pravá Učitelka', email: squat.email });
const real = jar();
await real('POST', `/api/link/${made.url.split('/odkaz/')[1]}`, { password: 'heslo-prave-ucitelky-1' });
await real('POST', '/api/me/accept', { terms: true, adult: true });   // a handed-over account must accept the notice before using the API
ok(await code(squat.j('GET', '/api/me/export')) === 401, 'the previous holder is logged out');
const seen = (await real('GET', `/api/teacher/events?from=${day(0)}&to=${day(30)}`)).items;
ok(!seen.some(e => e.id === hid.id) && await code(real('GET', `/api/events/${hid.id}`)) === 404, 'the real teacher does not see the entry the previous holder hid from teachers');
const exp = await real('GET', '/api/me/export');
ok(exp.entriesCreated.length === 0 && exp.votes.length === 0 && exp.historyLinesByYou.length === 0 && exp.account.statisticsConsent === 0 && exp.namesUsed.join() === 'Pravá Učitelka',
  'the export of the real teacher holds nothing of the previous holder');
ok((await classLog()).some(x => /^Smazaný uživatel vytváří test/.test(x)) && !(await classLog()).some(x => /Falešná/.test(x)), 'what the previous holder wrote stays for the class, without the name');

// --- Consent belongs to the account ---
const fresh = await join(`souhlas${stamp}@classradar.test`, 'Svatava Souhlasná');
ok((await fresh.j('GET', '/api/me')).user.consentDecided === false, 'a new account has not decided yet');
await fresh.j('POST', '/api/me/consent', { stats: true });
ok((await fresh.j('GET', '/api/me')).user.consentDecided === true && (await s1('GET', '/api/me')).user.consentDecided === false, 'the decision is stored for that account only');
ok((await fresh.j('POST', '/api/stats/ping', { os: 'Linux', browser: 'Firefox' })).counted === true && (await fresh.j('POST', '/api/stats/ping', {})).counted === false, 'one minute of use is counted once a minute');
const lone = jar(); await lone('POST', '/api/register', { terms: true, adult: true, email: `ceka${stamp}@classradar.test`, name: 'Čeněk Čekající', password: 'heslo-pro-test-1', classId: otherClass });
await lone('POST', '/api/me/consent', { stats: true });
ok((await lone('POST', '/api/stats/ping', {})).counted === false, 'an account that is in no class yet is not counted');

// --- History of an entry: small rows, paged ---
const big = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(12), hour: 5, topic: 'Dlouhá historie', note: 'x'.repeat(900) });
for (let i = 0; i < 120; i++) await s1('POST', `/api/events/${big.id}/${i % 2 ? 'restore' : 'cancel'}`);
const d1 = await s1('GET', `/api/events/${big.id}`);
ok(d1.log.length === 100 && d1.logMore === true, 'the entry shows its newest 100 history lines');
const d2 = await s1('GET', `/api/events/${big.id}?before=${d1.log[0].id}`);
ok(d2.log.length === 21 && d2.logMore === false && d2.log.at(-1).id < d1.log[0].id, 'older lines come on request');
const last = sql('SELECT before, after FROM event_log WHERE event_id = ? AND undoable = 1 ORDER BY id DESC LIMIT 1', big.id)[0];
ok(last.before.length + last.after.length < 80, 'a history row stores only what changed: ' + last.before + ' -> ' + last.after);
ok(d1.log.at(-1).canUndo === true && await code(s1('POST', `/api/log/${d1.log.at(-1).id}/undo`)) === 200, 'undo still works on such rows');

// --- Lists with a date range are capped ---
ok(await code(t('GET', '/api/teacher/events?from=2020-01-01&to=2030-01-01')) === 400, 'the teacher list refuses a ten-year range');
ok(await code(s1('GET', `/api/classes/${cid}/oral?from=2020-01-01&to=2030-01-01`)) === 400, 'so does the oral notes list');

// --- Repeating an admin action does not pester the other person ---
const t2id = (await sch('GET', '/api/school/people')).items.find(p => p.email === 'ucitel2@classradar.test').id;
for (let i = 0; i < 5; i++) await adm('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: true });
const t2 = await login('ucitel2', 'teacherpass2');
ok((await t2('GET', '/api/notifications')).items.filter(x => /zpřístupnila/.test(x.text)).length === 1, 'allowing the same teacher five times sends one notification');
const links = [];
for (let i = 0; i < 8; i++) links.push(await code(sch('POST', `/api/school/people/${fresh.id}/reset-link`)));
ok(links.slice(0, 6).every(c => c === 200) && links[6] === 429, 'password links for one account are limited: ' + links.join(','));
ok((await fresh.j('GET', '/api/notifications')).items.filter(x => /odkaz na nastavení/.test(x.text)).length === 1, 'and the person gets one notification about them');

// --- An account waiting for deletion has no calendar ---
const cal = (await fresh.j('GET', '/api/me')).calUrl.replace(/^https?:\/\/[^/]+/, '');
ok((await fetch(B + cal)).status === 200, 'the calendar address works');
await fresh.j('POST', '/api/me/delete', { password: 'heslo-pro-test-1' });
const pending = jar(); await pending('POST', '/api/login', { email: fresh.email, password: 'heslo-pro-test-1' });
const me = await pending('GET', '/api/me');
ok(me.calUrl === null && (await fetch(B + cal)).status === 404, 'not while the account waits for deletion');

// --- The calendar address cannot be fetched without end ---
const mycal = (await s1('GET', '/api/me')).calUrl.replace(/^https?:\/\/[^/]+/, '');
const fetched = [];
for (let i = 0; i < 32; i++) fetched.push((await fetch(B + mycal, { headers: { 'CF-Connecting-IP': '203.0.113.210' } })).status);
ok(fetched.slice(0, 30).every(c => c === 200) && fetched[31] === 429, 'the calendar feed is limited per calendar');

// --- The owner sees whether backups work ---
ok((await own('GET', '/api/school')).backup.enabled === true && (await sch('GET', '/api/school')).backup === undefined, 'the state of backups is shown to the owner only');
