// End-to-end API checks against a local dev server on :8099 seeded with
// `node scripts/admin.js seed-demo --domain classradar.test --logins <file>` using the passwords below.
// Run: node test/flow.mjs && node test/security.mjs (on a fresh seed)
const B = 'http://127.0.0.1:8099';
const jar = () => { let c = ''; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${j && j.error}`); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const admin = jar(), stu = jar(), t = jar(), neu = jar(), t2 = jar();
await admin('POST', '/api/login', { email: 'predseda@classradar.test', password: 'adminpass1' });
await t('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' });
await t2('POST', '/api/login', { email: 'ucitel2@classradar.test', password: 'teacherpass2' });
const me = await admin('GET', '/api/me'); const cid = me.memberships[0].classId;
// registration + approval
const em = `novy${Date.now()}@classradar.test`;
await neu('POST', '/api/register', { terms: true, adult: true, email: em, name: 'Nový Student', password: 'heslo12345', classId: cid });
let ev; try { await neu('GET', `/api/classes/${cid}/events`); ok(false, 'pending cannot read events'); } catch { ok(true, 'pending cannot read events'); }
const cls = await admin('GET', `/api/classes/${cid}`); const req = cls.requests.find(r => r.email === em);
await admin('POST', `/api/classes/${cid}/members/${req.id}/approve`);
ev = await neu('GET', `/api/classes/${cid}/events`); ok(ev.items.length > 0, 'approved can read events');
// series
const d0 = '2026-11-16';
const s = await neu('POST', `/api/classes/${cid}/events`, { kind: 'test', size: 'small', subject: 'CH', groupId: null, date: d0, hour: 6, topic: 'Série', note: '', repeat: { every: 1, until: '2027-01-15' } });
ok(s.count >= 6, `series created ${s.count} (holidays skipped)`);
const all = (await neu('GET', `/api/classes/${cid}/events?from=2026-11-01&to=2027-02-01`)).items.filter(e => e.topic === 'Série');
ok(!all.some(e => e.date >= '2026-12-23' && e.date <= '2027-01-03'), 'no series item in Christmas holidays');
const third = all[2];
const p = await neu('PATCH', `/api/events/${third.id}`, { topic: 'Série změněná', scope: 'following' });
const after = (await neu('GET', `/api/classes/${cid}/events?from=2026-11-01&to=2027-02-01`)).items.filter(e => e.seriesId === s && 0 || e.topic.startsWith('Série'));
ok(after.filter(e => e.topic === 'Série').length === 2 && after.filter(e => e.topic === 'Série změněná').length === all.length - 2, 'edit following changed only later items');
await neu('POST', `/api/batch/${p.batch}/undo`);
const und = (await neu('GET', `/api/classes/${cid}/events?from=2026-11-01&to=2027-02-01`)).items.filter(e => e.topic === 'Série');
ok(und.length === all.length, 'undo of following edit restores all');
// teacher merge with tip
const tips = ev.items.filter(e => e.kind === 'tip');
const tip = tips[0];
const m = await t('POST', `/api/classes/${cid}/events`, { kind: 'test', size: 'normal', subject: tip.subject, groupId: null, date: tip.date, hour: tip.hour, topic: 'Derivace', note: '' });
ok(m.merged && m.id === tip.id, 'teacher test merged into tip');
const det = await admin('GET', `/api/events/${tip.id}`); ok(det.item.kind === 'test' && det.item.teacherConfirmed, 'tip became confirmed test');
// teacher visibility
const tv = await t('GET', `/api/classes/${cid}/events`); ok(!tv.items.some(e => e.hidden || e.kind === 'tip'), 'allowed teacher sees no hidden/tips');
const t2v = await t2('GET', '/api/teacher/events'); ok(t2v.items.length === 0, 'not-allowed teacher sees nothing');
try { await t2('GET', `/api/classes/${cid}/oral`); ok(false, 'teacher cannot read oral notes'); } catch { ok(true, 'teacher cannot read oral notes'); }
// student cannot edit teacher-confirmed
try { await stu('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' }); await stu('PATCH', `/api/events/${tip.id}`, { topic: 'x' }); ok(false, 'student blocked from editing teacher-confirmed'); } catch (e) { ok(/vyučující/.test(e.message), 'student blocked from editing teacher-confirmed'); }
// disputed notify
const ch = ev.items.find(e => e.subject === 'CH' && e.kind === 'test' && e.disputed !== undefined && e.topic === 'Redoxní reakce');
ok(ch && ch.disputed, 'seeded chemistry test is disputed');
// calendar
const cal = await (await fetch(me.calUrl.replace('http://localhost:8099', B))).text();
ok(cal.startsWith('BEGIN:VCALENDAR') && cal.includes('VALARM'), 'calendar feed with alarm');
ok(!cal.includes('Možná test'), 'calendar has no tips');
