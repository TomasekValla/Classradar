// Operator command line (scripts/admin.js): typos change nothing, demo data cannot swallow real accounts,
// and removing the demo data works and leaves real people alone.
// Run by test/run.mjs on a fresh seed while the server is running.
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const B = 'http://127.0.0.1:8099';
const root = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(process.env.CLASSRADAR_CONFIG, 'utf8'));
const admin = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/admin.js', ...args], { cwd: root, encoding: 'utf8' });
const sql = (q, ...a) => { const d = new DatabaseSync(path.join(cfg.dataDir, 'classradar.db'), { readOnly: true }); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const users = () => sql('SELECT COUNT(*) AS n FROM users')[0].n;
const jar = () => { let c = ''; const ip = `198.18.7.${Math.floor(Math.random() * 250) + 1}`; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, 'CF-Connecting-IP': ip }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.getSetCookie().find(x => x.startsWith('cr_s=')); if (sc) c = sc.split(';')[0];
  const j = await r.json().catch(() => null); if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const login = async (who, pw) => { const j = jar(); await j('POST', '/api/login', { email: who + '@classradar.test', password: pw }); return j; };
const SEED = ['seed-demo', '--domain', 'classradar.test', '--logins', 'test/dev-logins.json'];

// --- Mistakes on the command line change nothing ---
const before = users();
for (const [args, what] of [
  [['wipe-dmeo', '--yes'], 'a mistyped command'],
  [['wipe-demo', '--yess'], 'a mistyped option'],
  [['create-owner', '--name', '--email', 'student@classradar.test'], 'an option without its value'],
  [['set-role', '--email', 'nikdo@nikde.example', '--role', 'owner'], 'an unknown account'],
  [['backup', '--yes'], 'an option of another command']
]) {
  const r = admin(...args);
  ok(r.status !== 0 && users() === before && r.stderr.split('\n').filter(Boolean).length <= 2, `${what} exits with an error in one line and changes nothing`);
}
ok(sql("SELECT name, role FROM users WHERE email = 'student@classradar.test'")[0].role === 'student', 'nobody became owner by accident');

// --- seed-demo refuses anything that could mix demo and real accounts ---
ok(admin('seed-demo', '--domain', 'gymnazium-nekde.cz').status !== 0, 'a domain that could be real is refused');
ok(admin('seed-demo', '--logins', 'test/no-such-file.json').status !== 0, 'a missing logins file is an error, not "random passwords"');
// Running it again on its own demo data is fine, and cancels every earlier login of the demo accounts.
const old = await login('student', 'studentpass1');
ok(admin(...SEED).status === 0 && await code(old('GET', '/api/notifications')) === 401, 'a second seed-demo works and logs the demo accounts out');
// Somebody registers an address on the demo domain: it is never taken over and never counted as demo data.
const stranger = jar();
await stranger('POST', '/api/register', { terms: true, adult: true, email: 'skolnik@classradar.test', name: 'Cizí Člověk', password: 'cizi-heslo-12345', classId: (await stranger('GET', '/api/public')).classes[0].id });
const strangerId = (await stranger('GET', '/api/me')).user.id;
const again = admin(...SEED);
ok(again.status !== 0 && /did not create/.test(again.stderr), 'seed-demo refuses when somebody else holds an address on the demo domain');
ok((await stranger('GET', '/api/me')).user.role === 'student', 'that account keeps its login and gets no demo role');

// --- A real student joins the demo class and mixes with the demo accounts in every way ---
const adm = await login('predseda', 'adminpass1'), s1 = await login('student', 'studentpass1'), t = await login('ucitel', 'teacherpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const real = jar();
await real('POST', '/api/register', { terms: true, adult: true, email: 'radka.skutecna@skola.example', name: 'Radka Skutečná', password: 'opravdove-heslo-1', classId: cid });
const realId = (await real('GET', '/api/me')).user.id;
await adm('POST', `/api/classes/${cid}/members/${realId}/approve`);
const mine = await real('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(5), hour: 2, topic: 'Test skutečné studentky', note: '' });
await s1('POST', `/api/events/${mine.id}/vote`, { value: 1 });                 // a demo account votes on a real entry
await t('POST', `/api/events/${mine.id}/confirm`);                             // a demo teacher confirms it
const demoEntry = await s1('POST', `/api/classes/${cid}/events`, { kind: 'makeup', subject: 'F', date: day(6), hour: 7, topic: 'Ukázkové dopisování', note: '' });
await real('POST', `/api/events/${demoEntry.id}/vote`, { value: 1 });           // the real student votes on a demo entry
await real('POST', `/api/events/${demoEntry.id}/join`, { join: true });
await adm('POST', `/api/classes/${cid}/members/${realId}/role`, { role: 'deputy' });
// A demo teacher adds a test to another (real) class: that entry belongs to the class and must stay.
const elsewhere = (await t('GET', '/api/public')).classes.find(c => c.id !== cid).id;
const inOther = await t('POST', `/api/classes/${elsewhere}/events`, { kind: 'test', subject: 'M', date: day(8), hour: 3, topic: 'Test v jiné třídě', note: '' });
ok(admin(...SEED).status !== 0, 'seed-demo refuses once real accounts exist');

// --- wipe-demo ---
const n0 = users();
const dry = admin('wipe-demo');
ok(dry.status !== 0 && users() === n0, 'wipe-demo without --yes removes nothing');
const lastOwner = admin('wipe-demo', '--yes');
ok(lastOwner.status !== 0 && /only owner is a demo account/.test(lastOwner.stderr) && users() === n0, 'it refuses to remove the only owner');
const co = admin('create-owner', '--email', 'reditel@skola.example', '--name', 'Radek Ředitel');
ok(co.status === 0 && /odkaz/.test(co.stdout), 'create-owner makes the real owner and prints a setup link');
const list = admin('wipe-demo');
ok(/spravce@classradar\.test/.test(list.stdout) && !/skolnik@|radka|reditel/.test(list.stdout), 'without --yes it lists exactly the demo accounts');
const run = admin('wipe-demo', '--yes');
ok(run.status === 0, 'wipe-demo --yes finishes' + (run.status === 0 ? '' : ': ' + (run.stderr || run.stdout).split('\n').slice(0, 3).join(' | ')));
ok(/Backup written/.test(run.stdout), 'it writes a backup first');
ok(sql('PRAGMA foreign_key_check').length === 0, 'no row points to a removed account');
ok(sql("SELECT email FROM users WHERE email LIKE '%@classradar.test'").map(u => u.email).join() === 'skolnik@classradar.test', 'every demo account is gone; the stranger on the same domain is not touched');
ok(sql('SELECT COUNT(*) AS n FROM user_names WHERE user_id NOT IN (SELECT id FROM users)')[0].n === 0, 'and so are their stored names');
const u = sql('SELECT * FROM users WHERE id = ?', realId)[0];
ok(u && u.name === 'Radka Skutečná' && u.pass_hash && sql('SELECT role FROM users WHERE id = ?', strangerId)[0].role === 'student', 'the real accounts are untouched');
const m = sql('SELECT * FROM memberships WHERE user_id = ? AND class_id = ?', realId, cid)[0];
ok(m && m.status === 'approved' && m.role === 'deputy', 'she is still in her class with her role');
const e = sql('SELECT * FROM events WHERE id = ?', mine.id)[0];
ok(e && e.status === 'active' && e.created_by === realId && e.teacher_confirmed === null, 'her entry stays; the demo teacher\'s confirmation is gone');
ok(sql('SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND user_id != ?', mine.id, realId)[0].n === 0, 'votes of demo accounts on her entry are gone');
ok(sql('SELECT COUNT(*) AS n FROM events WHERE id = ?', demoEntry.id)[0].n === 0, 'entries made by demo accounts in the demo class are gone');
const kept = sql('SELECT * FROM events WHERE id = ?', inOther.id)[0];
ok(kept && kept.created_by === null && /other classes were kept/.test(run.stdout), 'an entry a demo teacher added to another class stays for that class');
ok(!sql('SELECT text FROM event_log').some(l => /Marie Učitelová|Petr Svetr|Jan Novák/.test(l.text)), 'no history line carries a demo name any more');
ok(sql('SELECT COUNT(*) AS n FROM timetable WHERE class_id = ?', cid)[0].n > 0, 'the timetable of a class with a real member is kept');
ok(/now have none/.test(run.stdout), 'the operator is told that the class lost its (demo) class admin');
ok((await real('GET', `/api/classes/${cid}/events`)).items.some(x => x.id === mine.id), 'the running app still works for her afterwards');
ok(await code(login('student', 'studentpass1')) === 400, 'demo logins no longer work');

// --- Owners: an account that asked for deletion is not silently promoted, the last owner stays ---
await real('POST', '/api/me/delete', { password: 'opravdove-heslo-1' });
const promote = admin('set-role', '--email', 'radka.skutecna@skola.example', '--role', 'owner');
ok(promote.status !== 0 && /asked for its account to be deleted/.test(promote.stderr), 'set-role refuses an account that asked for deletion unless told to keep it');
ok(admin('set-role', '--email', 'reditel@skola.example', '--role', 'student').status !== 0, 'the last owner cannot be demoted');
ok(admin('delete-user', '--email', 'reditel@skola.example', '--yes').status !== 0, 'nor erased');

// --- Small things ---
const rem = admin('send-reminders');
ok(rem.status === 0 && sql("SELECT value FROM settings WHERE key = 'lastReminder'")[0].value.includes(new Date().getFullYear()), 'send-reminders marks the day as done, so the server does not repeat them');
ok(/last nightly backup/.test(admin('stats').stdout), 'stats shows the state of the nightly backup');
ok(admin('revoke-sessions').status === 0 && sql('SELECT COUNT(*) AS n FROM users WHERE cal_token IS NOT NULL')[0].n === 0, 'revoke-sessions also cancels calendar addresses');
