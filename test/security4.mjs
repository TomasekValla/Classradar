// Regression checks for the Opus audits A (roles) and B (privacy, robustness) of 2026-11-08, fixed 2026-11-11.
// Run by test/run.mjs on a fresh seed with the default limits.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const B = 'http://127.0.0.1:8099';
const root = path.resolve(import.meta.dirname, '..');
const rndIp = () => `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
const jar = (ip = rndIp()) => { let c = ''; return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const denied = async (p, m, status) => { try { await p; ok(false, m); } catch (e) { ok(status ? e.status === status : e.status >= 400 && e.status < 500, m + ' (' + e.message + ')'); } };
const code = p => p.then(() => 200, e => e.status);
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const stamp = Date.now();

const login = async (who, pw) => { const j = jar(); await j('POST', '/api/login', { email: who + '@classradar.test', password: pw }); return j; };
const sch = await login('skola', 'schoolpass1'), adm = await login('predseda', 'adminpass1'), dep = await login('zastupce', 'deputypass1');
const t = await login('ucitel', 'teacherpass1'), s1 = await login('student', 'studentpass1'), s2 = await login('student2', 'studentpass2');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const otherClass = (await adm('GET', '/api/public')).classes.find(c => c.id !== cid).id;
const people = (await sch('GET', '/api/school/people')).items;
const pid = local => people.find(p => p.email === local + '@classradar.test').id;

// --- Audit A, medium: only the class admin decides which teachers see the class ---
const t2id = pid('ucitel2');
await denied(dep('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: true }), 'deputy cannot allow a teacher to see the class', 403);
await denied(sch('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: true }), 'school admin cannot allow a teacher to see the class', 403);
await adm('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: true });
ok((await adm('GET', `/api/classes/${cid}`)).allowedTeachers.some(x => x.id === t2id), 'class admin can allow a teacher');
await denied(dep('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: false }), 'deputy cannot take a teacher\'s access away', 403);
ok((await adm('GET', `/api/classes/${cid}`)).allowedTeachers.some(x => x.id === t2id), 'the teacher is still allowed after the deputy tried');
await adm('POST', `/api/classes/${cid}/teachers`, { teacherId: t2id, allowed: false });

// --- Audit A, low: a link of a switched-off account shows nothing ---
const lk = jar();
await lk('POST', '/api/register', { terms: true, adult: true, email: `odkaz${stamp}@classradar.test`, name: 'Linda Odkazová', password: 'odkaz-heslo-1', classId: otherClass });
const lkId = (await lk('GET', '/api/me')).user.id;
const tok = (await sch('POST', `/api/school/people/${lkId}/reset-link`)).url.split('/odkaz/')[1];
const anon = jar();
ok((await anon('GET', `/api/link/${tok}`)).name === 'Linda Odkazová', 'a valid link shows whose it is');
await sch('POST', `/api/school/people/${lkId}/disable`);
await denied(anon('GET', `/api/link/${tok}`), 'the link of a switched-off account shows no name or e-mail', 404);
await denied(anon('POST', `/api/link/${tok}`, { password: 'nove-heslo-123' }), 'and cannot be used', 404);

// --- Audit A, low: teachers get no names, and the number of participants only for their own entries ---
const mk = await s1('POST', `/api/classes/${cid}/events`, { kind: 'makeup', subject: 'M', date: day(5), hour: 7, topic: 'Dopisování od třídy', note: '', join: true });
await s2('POST', `/api/events/${mk.id}/join`, { join: true });
const seen = (await t('GET', `/api/classes/${cid}/events`)).items.find(e => e.id === mk.id);
ok(seen && seen.participants.length === 0 && seen.participantCount === null, 'teacher sees neither names nor the number for a make-up session of the class');
const tm = await t('POST', `/api/classes/${cid}/events`, { kind: 'makeup', subject: 'M', date: day(6), hour: 8, topic: 'Dopisování od vyučujícího', note: '' });
await s1('POST', `/api/events/${tm.id}/join`, { join: true });
const own = (await t('GET', `/api/events/${tm.id}`)).item;
ok(own.participantCount === 1 && own.participants.length === 0, 'for their own make-up session the teacher sees how many come, still without names');

// --- Audit B, medium: repeating the same click writes no history ---
for (let i = 0; i < 5; i++) await s1('POST', `/api/events/${tm.id}/join`, { join: true });
const joinLines = (await s1('GET', `/api/events/${tm.id}`)).log.filter(l => /jde na dopisování/.test(l.text)).length;
ok(joinLines === 1, 'joining six times leaves one history line, got ' + joinLines);

// --- Audit B, high: the password check when deleting an account is limited ---
const z = jar();
await z('POST', '/api/register', { terms: true, adult: true, email: `mazani${stamp}@classradar.test`, name: 'Marek Mazal', password: 'spravne-heslo-1', classId: otherClass });
const codes = [];
for (let i = 0; i < 12; i++) codes.push(await code(z('POST', '/api/me/delete', { password: 'spatne-heslo-' + i })));
ok(codes.slice(0, 10).every(c => c === 400) && codes[10] === 429 && codes[11] === 429, 'the eleventh wrong password in ten minutes is refused: ' + codes.join(','));
await denied(z('POST', '/api/me/delete', { password: 'spravne-heslo-1' }), 'while locked even the right password is refused (nothing to learn)', 429);
await denied(z('PATCH', '/api/me', { oldPassword: 'spravne-heslo-1', newPassword: 'uplne-nove-heslo-1' }), 'changing the password shares the same limit', 429);
ok((await z('GET', '/api/me')).user.pendingDeletion === null, 'the account was not marked for deletion');
ok(await code(login('student2', 'studentpass2')) === 200, 'other people log in normally meanwhile');

// --- Audit B, high: a flood of logins from one address does not push others out of the queue ---
const flood = jar('203.0.113.50');
const burst = Array.from({ length: 25 }, (_, i) => code(flood('POST', '/api/login', { email: `nikdo${i}@classradar.test`, password: 'nejake-heslo-' + i })));
const fair = await code(jar('203.0.113.60')('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' }));
const floodCodes = await Promise.all(burst);
ok(fair === 200, 'a login from another address gets through a burst of 25 from one address');
ok(floodCodes.filter(c => c === 429).length >= 10 && floodCodes.filter(c => c === 400).length >= 3,
  'the burst itself is partly turned away: ' + floodCodes.filter(c => c === 429).length + ' refused, ' + floodCodes.filter(c => c === 400).length + ' checked');

// --- School-wide numbers never give away entries hidden from teachers ---
const before = { school: (await t('GET', '/api/stats')).school.tests, cls: (await s1('GET', `/api/stats?classId=${cid}`)).class.tests };
const hid = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'F', date: day(7), hour: 4, topic: 'Skrytý test', note: '' });
await s1('POST', `/api/events/${hid.id}/hide`, { hidden: true });
const afterT = await t('GET', '/api/stats'), afterS = await s1('GET', `/api/stats?classId=${cid}`);
ok(afterT.school.tests === before.school && afterS.school.tests === before.school, 'a hidden test does not change the school-wide numbers');
ok(afterS.class.tests === before.cls + 1, 'the class itself counts it');
ok(afterT.class === null, 'a teacher gets no class numbers');

// --- Requests to join are grouped into one notification ---
const names = ['Adam První', 'Bára Druhá', 'Cyril Třetí'];
for (const [i, name] of names.entries()) await jar()('POST', '/api/register', { terms: true, adult: true, email: `zadost${i}-${stamp}@classradar.test`, name, password: 'zadost-heslo-1', classId: cid });
const joinNotes = (await adm('GET', '/api/notifications')).items.filter(n => /o připojení do třídy/.test(n.text));
ok(joinNotes.length === 1 && /^Cyril Třetí, Bára Druhá a 1 další žádají/.test(joinNotes[0].text), 'three requests make one notification: ' + (joinNotes[0] && joinNotes[0].text));

// --- A whole class can register from one school address (the old limit was 8 an hour) ---
const school = '203.0.113.77';
const regs = [];
for (let i = 0; i < 12; i++) regs.push(await code(jar(school)('POST', '/api/register', { terms: true, adult: true, email: `trida${i}-${stamp}@classradar.test`, name: `Žák Číslo ${i}`, password: 'tridni-heslo-1', classId: otherClass })));
ok(regs.every(c => c === 200), 'twelve registrations from one address pass: ' + regs.join(','));

// --- Audit B, high: erasing a person also removes older names and lines of others that quote them ---
const zd = jar(), zEmail = `prejmenovany${stamp}@classradar.test`;
await zd('POST', '/api/register', { terms: true, adult: true, email: zEmail, name: 'Zdeněk Původní', password: 'heslo-zdenek-1', classId: cid });
const zId = (await zd('GET', '/api/me')).user.id;
await adm('POST', `/api/classes/${cid}/members/${zId}/approve`);
const hw = await zd('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(4), hour: 2, topic: 'Úkol od Zdeňka', note: '' });
const step = (await adm('GET', `/api/events/${hw.id}`)).log.find(l => l.canUndo);
await adm('POST', `/api/log/${step.id}/undo`);                                  // "Jan Novák vrací zpět krok „Zdeněk Původní vytváří úkol“"
await zd('PATCH', '/api/me', { name: 'Zdeněk Nový' });
const zt = await zd('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(3), hour: 3, topic: 'Test od Zdeňka', note: '' });
const st = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'F', date: day(8), hour: 2, topic: 'Test od studenta', note: '' });
await zd('POST', `/api/events/${st.id}/vote`, { value: 1 });                    // s1: "Zdeněk Nový potvrzuje tvůj test"
await zd('POST', `/api/events/${zt.id}/cancel`);                               // class: "Zdeněk Nový ruší test"
const has = async () => {
  const where = [];
  const log = (await adm('GET', `/api/classes/${cid}/log`)).items;
  if (log.some(l => /Zdeněk/.test(l.text))) where.push('class history');
  for (const [who, j] of [['student', s1], ['class admin', adm]]) if ((await j('GET', '/api/notifications')).items.some(n => /Zdeněk/.test(n.text))) where.push('notifications of ' + who);
  if ((await adm('GET', `/api/events/${hw.id}`)).log.some(l => /Zdeněk/.test(l.text))) where.push('entry history');
  if ((await sch('GET', '/api/school/log?limit=300')).items.some(l => /Zdeněk/.test(l.text + ' ' + l.actor + ' ' + l.target))) where.push('admin history');
  if ((await adm('GET', `/api/classes/${cid}`)).members.some(m => /Zdeněk/.test(m.name))) where.push('member list');
  return where;
};
const pre = await has();
ok(['class history', 'notifications of student', 'notifications of class admin', 'entry history', 'admin history', 'member list'].every(w => pre.includes(w)),
  'before erasing, the name is in: ' + pre.join(', '));
const cli = spawnSync(process.execPath, ['scripts/admin.js', 'delete-user', '--email', zEmail, '--yes'], { cwd: root, encoding: 'utf8' });
ok(cli.status === 0, 'delete-user ran' + (cli.status === 0 ? '' : ': ' + cli.stderr));
const post = await has();
ok(post.length === 0, 'after erasing, neither the old nor the new name is left anywhere' + (post.length ? ', still in: ' + post.join(', ') : ''));
ok((await adm('GET', `/api/classes/${cid}/log`)).items.some(l => /Smazaný uživatel/.test(l.text)), 'the lines stay, with a placeholder instead of the name');
await denied(zd('GET', `/api/classes/${cid}/events`), 'the erased account has no access', 401);
