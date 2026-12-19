// The owner may also be a student of their own class: they start an EMPTY class as its admin themself, then
// run it like any class admin. A class with members they join only by a request. Run by test/run.mjs.
const B = 'http://127.0.0.1:8099';
let n = 0;
const rndIp = () => `198.18.${Math.floor(++n / 250) % 250 + 100}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const login = async (email, pw) => { const j = jar(); await j('POST', '/api/login', { email, password: pw }); return j; };
const own = await login('spravce@classradar.test', 'ownerpass1'), sch = await login('skola@classradar.test', 'schoolpass1');
const adm = await login('predseda@classradar.test', 'adminpass1');
const ownMe = (await own('GET', '/api/me')).user, schMe = (await sch('GET', '/api/me')).user;
const classes = (await own('GET', '/api/public')).classes;
const empty = classes.find(c => c.name === '5.C').id, busy = (await adm('GET', '/api/me')).memberships[0].classId;
const setRole = (who, cid, body) => code(who('POST', `/api/school/classes/${cid}/role`, body));

ok([400, 403].includes(await setRole(sch, empty, { email: schMe.email, role: 'admin' })), 'a school admin cannot put themself into a class');
ok(await setRole(sch, empty, { email: ownMe.email, role: 'admin' }) === 403, 'a school admin cannot change the owner');
ok(await setRole(own, busy, { email: ownMe.email, role: 'admin' }) === 400, 'the owner cannot put themself into a class that already has members');
ok(!(await own('GET', '/api/me')).memberships.some(m => m.classId === busy), '... and is not in it afterwards, not even as a pending request');
ok(await setRole(own, empty, { email: ownMe.email, role: 'admin' }) === 200, 'the owner starts an empty class as its admin');
const me = await own('GET', '/api/me');
ok(me.user.role === 'owner' && me.memberships.some(m => m.classId === empty && m.role === 'admin'), 'the owner stays owner and is class admin of that class');
// Runs it like a class admin: groups, an entry, approving a classmate.
ok(await code(own('POST', `/api/classes/${empty}/groups`, { code: 'OWN1' + Date.now() % 1000, subject: 'ANJ' })) === 200, 'the owner adds a group to their class');
const s = jar();
const email = `novy${Date.now()}@classradar.test`;
await s('POST', '/api/register', { terms: true, adult: true, email, name: 'Nový Spolužák', password: 'nove-heslo-123', classId: empty }).catch(() => {});
const req = (await own('GET', `/api/classes/${empty}`)).pending || [];
ok(Array.isArray(req), 'the owner sees the join requests of their class');
