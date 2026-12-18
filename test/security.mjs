// Security regression checks. Run after flow.mjs on the same fresh seed.
const B = 'http://127.0.0.1:8099';
const jar = () => { let c = ''; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const j = await r.json().catch(() => null); if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const denied = async (p, m) => { try { await p; ok(false, m); } catch (e) { ok(e.status >= 400 && e.status < 500, m + ' (' + e.message + ')'); } };
// crash attempt
await fetch(B + '/api/me', { headers: { cookie: 'x=%E0' } }).catch(() => {});
ok((await fetch(B + '/api/health')).ok, 'server survives bad cookie');
const dep = jar(), sch = jar(), t = jar(), t2 = jar(), stu2 = jar();
await dep('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'deputypass1' });
await sch('POST', '/api/login', { email: 'skola@classradar.test', password: 'schoolpass1' });
await t('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' });
await t2('POST', '/api/login', { email: 'ucitel2@classradar.test', password: 'teacherpass2' });
await stu2('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' });
const me = await dep('GET', '/api/me'); const cid = me.memberships[0].classId;
const cls = await dep('GET', `/api/classes/${cid}`);
const adminId = cls.members.find(m => m.role === 'admin').id;
await denied(dep('POST', `/api/classes/${cid}/members/${adminId}/reset-link`), 'deputy cannot reset admin password');
const sm = await sch('GET', '/api/school');
const ownerId = sm.admins.find(a => a.role === 'owner').id;
await denied(sch('POST', `/api/school/classes/${cid}/role`, { userId: ownerId, role: 'member' }), 'school admin cannot add owner to class');
const schoolMe = await sch('GET', '/api/me');
await denied(sch('POST', `/api/school/classes/${cid}/role`, { userId: schoolMe.user.id, role: 'admin' }), 'school admin cannot add self');
await denied(sch('POST', `/api/classes/${cid}/teachers`, { teacherId: 3, allowed: true }), 'school admin cannot allow teachers');
await denied(sch('GET', `/api/classes/${cid}/events`), 'school admin cannot read entries');
// series following with teacher-confirmed member
const s = await stu2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'BI', date: '2026-11-19', hour: 4, topic: 'S', note: '', repeat: { every: 1, until: '2026-12-20' } });
const list = (await stu2('GET', `/api/classes/${cid}/events?from=2026-11-18&to=2026-12-31`)).items.filter(e => e.topic === 'S');
const third = list[2];
await t('POST', `/api/events/${third.id}/confirm`);
await stu2('PATCH', `/api/events/${list[0].id}`, { topic: 'hacked', scope: 'following' });
const d3 = await stu2('GET', `/api/events/${third.id}`);
ok(d3.item.topic === 'S', 'following edit skips teacher-confirmed entry');
await denied(t('POST', `/api/events/${third.id}/confirm`), 'second confirm refused');
// hidden + teacher2 merge stays hidden
const hid = (await stu2('GET', `/api/classes/${cid}/events`)).items.find(e => e.hidden);
const mg = await t2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: hid.subject, date: hid.date, hour: hid.hour, topic: '', note: '' });
ok(mg.merged, 'teacher test merges into hidden entry (by design)');
const tv = await t('GET', `/api/classes/${cid}/events`);
ok(!tv.items.some(e => e.id === hid.id), 'other allowed teacher still does not see it');
// push SSRF
await denied(stu2('POST', '/api/push/subscribe', { endpoint: 'https://127.0.0.1/x', keys: { p256dh: 'aaaaaaaaaaaaaaaa', auth: 'aaaaaaaaaa' } }), 'push endpoint to private host refused');
// cancel on deleted does not resurrect
const del = await stu2('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: '2026-11-20', hour: 1, topic: 'd', note: '' });
await stu2('POST', `/api/events/${del.id}/delete`);
await stu2('POST', `/api/events/${del.id}/cancel`).catch(() => {});
ok((await stu2('GET', `/api/events/${del.id}`)).item.deleted, 'cancel does not resurrect deleted');
// ics injection
const inj = await stu2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: '2026-11-20', hour: 2, topic: 'x\rEND:VEVENT\rBEGIN:VEVENT', note: '' });
const stuMe = await stu2('GET', '/api/me');
const ics = await (await fetch(stuMe.calUrl.replace('http://localhost:8099', B))).text();
ok(!/\rEND:VEVENT\r[^\n]/.test(ics) && (ics.match(/BEGIN:VEVENT/g) || []).length === (ics.match(/END:VEVENT/g) || []).length, 'no ICS line injection');
// --- People management (School > People) ---
const own = jar();
await own('POST', '/api/login', { email: 'spravce@classradar.test', password: 'ownerpass1' });
const ppl = (await sch('GET', '/api/school/people')).items;
const byEmail = e => ppl.find(p => p.email === e);
const ownerP = byEmail('spravce@classradar.test'), schoolP = byEmail('skola@classradar.test'), stuP = byEmail('student@classradar.test'), teachP = byEmail('ucitel@classradar.test');
await denied(sch('POST', `/api/school/people/${ownerP.id}/role`, { role: 'student' }), 'school admin cannot change owner role');
await denied(sch('POST', `/api/school/people/${ownerP.id}/disable`), 'school admin cannot disable owner');
await denied(sch('POST', `/api/school/people/${ownerP.id}/reset-link`), 'school admin cannot get owner reset link');
await denied(sch('POST', `/api/school/people/${schoolP.id}/role`, { role: 'student' }), 'school admin cannot change own role');
await denied(sch('POST', `/api/school/people/${stuP.id}/role`, { role: 'school_admin' }), 'school admin cannot make school admins');
await denied(own('POST', `/api/school/people/${stuP.id}/role`, { role: 'owner' }), 'owner role cannot be given in the app');
await denied(own('POST', `/api/school/people/${ownerP.id}/role`, { role: 'student' }), 'owner cannot change own role in the app');
await denied(sch('POST', `/api/school/people/${stuP.id}/role`, { role: 'teacher' }), 'class member cannot become teacher');
await denied(sch('POST', `/api/school/people/${teachP.id}/class`, { classId: cid, role: 'member' }), 'teacher cannot be added to a class');
await denied(dep('GET', '/api/school/people'), 'class deputy cannot list people');
await own('POST', `/api/school/people/${schoolP.id}/role`, { role: 'teacher' });
await denied(sch('GET', '/api/school/people'), 'demoted school admin loses access at once');
await own('POST', `/api/school/people/${schoolP.id}/role`, { role: 'school_admin' });
const lg = (await own('GET', `/api/school/log?target=${schoolP.id}`)).items;
ok(lg.length >= 2 && lg[0].actor === 'Hlavní Správce', 'role changes are in the admin history');
