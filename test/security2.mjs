// Regression checks for the second security review (2026-11-07). Run after flow.mjs and security.mjs
// on the same fresh seed, against the dev server on :8099 (see flow.mjs for the setup).
const B = 'http://127.0.0.1:8099';
const jar = (ip) => { let c = ''; return async (m, p, body, extra = {}) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...extra };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const j = await r.json().catch(() => null); if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const denied = async (p, m) => { try { await p; ok(false, m); } catch (e) { ok(e.status >= 400 && e.status < 500, m + ' (' + e.message + ')'); } };
const ip = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

const own = jar(ip()), sch = jar(ip()), adm = jar(ip()), dep = jar(ip()), t = jar(ip()), s2 = jar(ip());
await own('POST', '/api/login', { email: 'spravce@classradar.test', password: 'ownerpass1' });
await sch('POST', '/api/login', { email: 'skola@classradar.test', password: 'schoolpass1' });
await adm('POST', '/api/login', { email: 'predseda@classradar.test', password: 'adminpass1' });
await dep('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'deputypass1' });
await t('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' });
await s2('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' });
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const other = (await adm('GET', '/api/public')).classes.find(c => c.id !== cid).id;

// H1: school admin / owner / teacher cannot get into a class
await denied(sch('POST', '/api/me/request', { classId: other }), 'school admin cannot request class membership');
await denied(t('POST', '/api/me/request', { classId: cid }), 'teacher cannot request class membership');
await own('POST', '/api/me/request', { classId: other });
const schMe = await sch('GET', '/api/me'), ownMe = await own('GET', '/api/me');
await denied(own('POST', `/api/classes/${other}/members/${ownMe.user.id}/approve`), 'owner cannot approve own membership');
await denied(sch('GET', `/api/classes/${cid}/events`), 'school admin still cannot read entries');

// H2: pre-registered address of a future teacher
const victim = `nova.ucitelka${Date.now()}@classradar.test`;
const att = jar(ip());
await att('POST', '/api/register', { terms: true, adult: true, email: victim, name: 'Útočník', password: 'utocnik-heslo-1', classId: cid });
const added = await sch('POST', '/api/school/teachers', { name: 'Nová Učitelka', email: victim });
ok(!!added.url, 'school admin gets a setup link for the teacher');
await denied(att('GET', '/api/teacher/events'), 'attacker session is gone after promotion');
const att2 = jar(ip());
await denied(att2('POST', '/api/login', { email: victim, password: 'utocnik-heslo-1' }), 'attacker password no longer works');

// M3: class admin cannot reset another class admin, deputies only members; the target is told
const cls = await adm('GET', `/api/classes/${cid}`);
const deputyId = cls.members.find(m => m.role === 'deputy').id;
await adm('POST', `/api/classes/${cid}/members/${deputyId}/role`, { role: 'admin' });
await denied(adm('POST', `/api/classes/${cid}/members/${deputyId}/reset-link`), 'class admin cannot reset another class admin');
await denied(adm('POST', `/api/classes/${cid}/members/${deputyId}/role`, { role: 'deputy' }), 'class admin cannot demote another class admin');
await sch('POST', `/api/classes/${cid}/members/${deputyId}/role`, { role: 'deputy' });
const plain = cls.members.find(m => m.role === 'member' && m.email === 'student2@classradar.test');
await adm('POST', `/api/classes/${cid}/members/${plain.id}/reset-link`);
const notes = (await s2('GET', '/api/notifications')).items;
ok(notes.some(n => /odkaz na nastavení tvého hesla/.test(n.text)), 'account holder is notified about a password link');

// M4: oversized e-mail and parallel logins
const t0 = Date.now();
await denied(jar(ip())('POST', '/api/login', { email: 'x'.repeat(250000) + '@a.cz', password: 'x' }), 'huge e-mail is refused');
const burst = await Promise.allSettled(Array.from({ length: 60 }, () => jar(ip())('POST', '/api/login', { email: 'nikdo@classradar.test', password: 'spatne-heslo' })));
const busy = burst.filter(r => r.status === 'rejected' && r.reason.status === 429).length;
const ts = Date.now(); await fetch(B + '/index.html'); const staticMs = Date.now() - ts;
ok(busy > 0, `parallel password checks are capped (${busy} of 60 got 429, the rest waited in a short queue)`);
ok(staticMs < 1000, `static files stay fast during a login burst (${staticMs} ms)`);

// M5: failures from one IP do not lock the account for everyone
const bad = jar('203.0.113.7');
for (let i = 0; i < 10; i++) await bad('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'spatne' }).catch(() => {});
const good = jar('203.0.113.99');
await new Promise(r => setTimeout(r, 400));
try { await good('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' }); ok(true, 'account not locked by another IP'); }
catch (e) { ok(false, 'account not locked by another IP (' + e.message + ')'); }

// M7: repeated join requests do not spam the class admins
const spam = jar(ip());
await spam('POST', '/api/register', { terms: true, adult: true, email: `spam${Date.now()}@classradar.test`, name: 'Spammer', password: 'spam-heslo-123', classId: cid });
const before = (await adm('GET', '/api/notifications')).items.length;
for (let i = 0; i < 5; i++) await spam('POST', '/api/me/request', { classId: cid }).catch(() => {});
const after = (await adm('GET', '/api/notifications')).items.length;
ok(after === before, `repeated requests add no notifications (${before} -> ${after})`);

// L12: teachers do not see who wrote an entry, nor deleted entries
const tv = await t('GET', `/api/classes/${cid}/events`);
ok(tv.items.every(e => e.createdByName === null || e.createdBy === null), 'teacher sees no student author names');
const mine = await s2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: '2026-11-25', hour: 2, topic: 'smazat', note: '' });
await s2('POST', `/api/events/${mine.id}/delete`);
await denied(t('GET', `/api/events/${mine.id}`), 'teacher cannot open deleted entries');
const det = await t('GET', `/api/events/${tv.items[0].id}`);
ok(det.log.every(l => !/Jan Novák|Jana Nováková|Petr Svetr|Prokop Dveře/.test(l.text)), 'teacher history shows no student names');

// L13: malformed encodings give 404, not 500
ok((await fetch(B + '/cal/%zz')).status === 404 && (await fetch(B + '/api/classes/%zz')).status === 404, 'malformed %-encoding is 404');

// L17: push endpoint with credentials is refused
await denied(s2('POST', '/api/push/subscribe', { endpoint: 'https://u:p@fcm.googleapis.com/x', keys: { p256dh: 'a'.repeat(20), auth: 'a'.repeat(10) } }), 'push endpoint with credentials refused');

// L18: reserved "(vyučující)" and bidi characters are removed from names
await s2('PATCH', '/api/me', { name: 'Prokop (vyučující) Dveře‮' });
ok((await s2('GET', '/api/me')).user.name === 'Prokop Dveře', 'reserved suffix and bidi marks stripped from names');

// HSTS is only for https deployments; locally there must be none, the header list must still be sane
const h = await fetch(B + '/');
ok(h.headers.get('content-security-policy').includes("script-src 'self'"), 'CSP present');
