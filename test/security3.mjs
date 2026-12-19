// Regression checks for the Opus review and the privacy features (2026-11-08).
// Run after flow.mjs, security.mjs and security2.mjs on the same fresh seed (dev server on :8099).
const B = 'http://127.0.0.1:8099';
const jar = (ip) => { let c = ''; return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, 'CF-Connecting-IP': ip || `198.18.0.${Math.floor(Math.random() * 250) + 1}` };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const denied = async (p, m) => { try { await p; ok(false, m); } catch (e) { ok(e.status >= 400 && e.status < 500, m + ' (' + e.message + ')'); } };

const own = jar(), sch = jar(), adm = jar(), dep = jar(), t = jar(), t2 = jar(), s1 = jar(), s2 = jar();
await own('POST', '/api/login', { email: 'spravce@classradar.test', password: 'ownerpass1' });
await sch('POST', '/api/login', { email: 'skola@classradar.test', password: 'schoolpass1' });
await adm('POST', '/api/login', { email: 'predseda@classradar.test', password: 'adminpass1' });
await dep('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'deputypass1' });
await t('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' });
await t2('POST', '/api/login', { email: 'ucitel2@classradar.test', password: 'teacherpass2' });
await s1('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' });
await s2('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' });
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const cls = await adm('GET', `/api/classes/${cid}`);
const id = e => cls.members.find(m => m.email === e).id;

// H1: a school admin cannot put a (second) account into a class that has its own admin
const alt = jar();
await alt('POST', '/api/register', { terms: true, adult: true, email: `druhy.ucet${Date.now()}@classradar.test`, name: 'Druhý Účet', password: 'druhy-ucet-heslo', classId: (await alt('GET', '/api/public')).classes.find(c => c.id !== cid).id });
const altId = (await alt('GET', '/api/me')).user.id;
const r1 = await sch('POST', `/api/school/people/${altId}/class`, { classId: cid, role: 'member' });
ok(r1.pending === true, 'school admin adding to a class with an admin only creates a request');
await denied(alt('GET', `/api/classes/${cid}/events`), 'that account still cannot read the class');
await denied(sch('POST', `/api/classes/${cid}/members/${altId}/approve`), 'school admin cannot approve requests in a class with an admin');
await adm('POST', `/api/classes/${cid}/members/${altId}/reject`);

// M2: strictly downward inside a class
await adm('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/role`, { role: 'deputy' });
await denied(dep('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/remove`), 'deputy cannot remove another deputy');
await denied(dep('POST', `/api/classes/${cid}/members/${id('predseda@classradar.test')}/remove`), 'deputy cannot remove the class admin');
await adm('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/role`, { role: 'admin' });
await denied(adm('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/remove`), 'class admin cannot remove another class admin');
await denied(adm('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/role`, { role: 'member' }), 'class admin cannot demote another class admin');
await sch('POST', `/api/classes/${cid}/members/${id('student2@classradar.test')}/role`, { role: 'member' });

// M3: a teacher's merge never takes over another teacher's confirmation
const confirmed = (await s1('GET', `/api/classes/${cid}/events`)).items.find(e => e.teacherConfirmed && e.kind === 'test');
const m3 = await t2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: confirmed.subject, date: confirmed.date, hour: confirmed.hour, topic: '', note: '' });
const after = await s1('GET', `/api/events/${confirmed.id}`);
ok(m3.merged && after.item.teacherName === confirmed.teacherName, 'merge keeps the first teacher as confirmer');

// M4: teachers cannot learn members through participants
const pres = await t2('POST', `/api/classes/${cid}/events`, { kind: 'presentation', subject: 'D', date: '2026-12-01', hour: 4, topic: 'x', note: '', participants: [id('student@classradar.test'), id('zastupce@classradar.test')] });
const pd = await t2('GET', `/api/events/${pres.id}`);
ok(pd.item.participants.length === 0 && pd.item.participantCount === 0, 'participants from a teacher are ignored and names hidden');

// M1: bounded limit
await denied(sch('GET', '/api/school/log?limit=-1'), 'negative limit refused');

// L2: a link cannot open a disabled account
const sp = (await sch('GET', '/api/school/people')).items.find(p => p.email === 'student@classradar.test');
const link = await sch('POST', `/api/school/people/${sp.id}/reset-link`);
await sch('POST', `/api/school/people/${sp.id}/disable`);
const token = link.url.split('/odkaz/')[1];
await denied(jar()('POST', `/api/link/${token}`, { password: 'nove-heslo-123' }), 'link refuses a disabled account');
await sch('POST', `/api/school/people/${sp.id}/enable`);
await s1('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' });

// L3: teacher dashboard is for teachers only
await denied(sch('GET', '/api/teacher/events'), 'school admin has no teacher dashboard');

// L4: restoring a deleted entry follows the delete rule
const del = await s2('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: '2026-12-02', hour: 1, topic: 'smazat', note: '' });
await s2('POST', `/api/events/${del.id}/delete`);
await denied(s1('POST', `/api/events/${del.id}/restore`), 'another member cannot bring back a deleted entry');

// L6: name changes are limited and logged
await s1('PATCH', '/api/me', { name: 'Petr Svetr A' });
await s1('PATCH', '/api/me', { name: 'Petr Svetr B' });
await s1('PATCH', '/api/me', { name: 'Petr Svetr' });
await denied(s1('PATCH', '/api/me', { name: 'Marie Učitelová' }), 'fourth name change in a day refused');

// Subject teachers: the teacher's own subjects are marked
const te = await t('GET', '/api/teacher/events');
ok(te.items.some(e => e.mine) && te.items.some(e => !e.mine), 'teacher sees own subjects marked and others not');

// Class history for members only
const lg = await s1('GET', `/api/classes/${cid}/log`);
ok(lg.items.length > 0 && !lg.items.some(x => /odkaz/.test(x.text)), 'class history works and hides password links');
await denied(t('GET', `/api/classes/${cid}/log`), 'teacher cannot read class history');

// Consent and statistics
await denied(s1('POST', '/api/stats/ping', {}) .then(r => { if (r.counted) throw Object.assign(new Error('counted without consent'), { status: 500 }); throw Object.assign(new Error('not counted'), { status: 400 }); }), 'no usage counted without consent');
await s1('POST', '/api/me/consent', { stats: true });
const pg = await s1('POST', '/api/stats/ping', { seconds: 60, os: 'Windows', browser: 'Firefox' });
ok(pg.counted, 'usage counted with consent');
const st = await s1('GET', `/api/stats?classId=${cid}`);
ok(st.school && st.class && st.class.tests >= 1 && st.school.os.items.length === 0, 'statistics: totals shown, device shares hidden below 5 people');

// Export of own data
const ex = await s1('GET', '/api/me/export');
ok(ex.account && ex.account.email === 'student@classradar.test' && Array.isArray(ex.entriesCreated) && !JSON.stringify(ex).includes('pass_hash'), 'export contains own data and no password hash');

// Self-deletion with grace period
const del2 = jar();
const em = `smazat${Date.now()}@classradar.test`;
await del2('POST', '/api/register', { terms: true, adult: true, email: em, name: 'Kdo Se Maže', password: 'smazat-heslo-1', classId: cid });
await denied(del2('POST', '/api/me/delete', { password: 'spatne' }), 'deletion needs the right password');
await del2('POST', '/api/me/delete', { password: 'smazat-heslo-1' });
await denied(del2('GET', '/api/me/export').then(() => { throw Object.assign(new Error('session survived'), { status: 500 }); }), 'deletion ends the session');
const back = jar();
await back('POST', '/api/login', { email: em, password: 'smazat-heslo-1' });
const meBack = await back('GET', '/api/me');
ok(!!meBack.user.pendingDeletion, 'login shows the pending deletion');
await denied(back('GET', `/api/classes/${cid}/events`), 'pending account cannot use the app');
await back('POST', '/api/me/cancel-delete');
ok(!(await back('GET', '/api/me')).user.pendingDeletion, 'deletion can be cancelled');
