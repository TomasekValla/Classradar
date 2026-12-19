// E-mail verification, forgotten password and links sent by e-mail. Run by test/run.mjs with e-mail on in test mode:
// messages are written to a folder (CLASSRADAR_TEST_OUTBOX) instead of being sent.
import fs from 'node:fs';
import path from 'node:path';

const B = 'http://127.0.0.1:8099';
const OUT = process.env.CLASSRADAR_TEST_OUTBOX;
let n = 0;
const rndIp = () => `198.18.${Math.floor(++n / 250) % 250}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) cookies.set(kv.slice(0, i), v); else cookies.delete(kv.slice(0, i)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = Date.now();

// Messages in the outbox for one address, oldest first.
async function mails(to, wait = true) {
  for (let i = 0; i < 30; i++) {
    const list = fs.existsSync(OUT) ? fs.readdirSync(OUT).sort().map(f => JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'))).filter(m => m.to === to) : [];
    if (list.length || !wait) return list;
    await sleep(100);
  }
  return [];
}
const tokenIn = (text, kind) => { const m = text.match(new RegExp(`#/${kind}/([A-Za-z0-9_-]+)`)); return m && m[1]; };
const login = async (who, pw) => { const j = jar(); await j('POST', '/api/login', { email: who + '@classradar.test', password: pw }); return j; };

ok((await jar()('GET', '/api/public')).mail === true, 'the login page knows e-mail is on');

const adm = await login('predseda', 'adminpass1');
const sch = await login('skola', 'schoolpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const requests = async () => (await adm('GET', `/api/classes/${cid}`)).requests.map(r => r.email);

// --- Registration waits for the address ---
const email = `novacek-${stamp}@classradar.test`;
const s = jar();
await s('POST', '/api/register', { terms: true, adult: true, email, name: 'Nováček Ověřovací', password: 'heslo-pro-test-1', classId: cid });
const me = await s('GET', '/api/me');
ok(me.user.emailUnverified === true && !me.memberships.length, 'a new student starts with an unconfirmed address and no request yet');
ok(!(await requests()).includes(email), 'the class admin does not see the request before the address is confirmed');
ok(await code(s('POST', '/api/me/request', { classId: cid })) === 403, 'a class cannot be asked through the back door before confirming');
const vm = await mails(email);
const vt = vm.length && tokenIn(vm[0].text, 'overit');
ok(vm.length === 1 && vt && /Potvrď/.test(vm[0].subject), 'the confirmation e-mail arrives with a link');
ok(await code(jar()('GET', '/api/link/' + vt)) === 404 && await code(jar()('POST', '/api/link/' + vt, { password: 'cizi-heslo-123' })) === 404,
  'a confirmation link can never set a password');

// Confirming from another device (the phone) works without logging in there.
const v = await jar()('POST', '/api/verify/' + vt, {});
ok(v.ok && v.className && !v.loggedIn, 'opening the link confirms the address and names the class');
ok((await s('GET', '/api/me')).user.emailUnverified === false && (await requests()).includes(email), 'now the request reaches the class admin');
ok(await code(jar()('POST', '/api/verify/' + vt, {})) === 404, 'the link works only once');

// --- Resend and a typo fix ---
const t2 = `preklep-${stamp}@classradar.test`, t2fix = `opraveno-${stamp}@classradar.test`;
const s2 = jar();
await s2('POST', '/api/register', { terms: true, adult: true, email: t2, name: 'Překlep Testovací', password: 'heslo-pro-test-1', classId: cid });
const first = tokenIn((await mails(t2))[0].text, 'overit');
await s2('POST', '/api/me/email', { email: t2fix });
const fixed = await mails(t2fix);
ok(fixed.length === 1 && (await s2('GET', '/api/me')).user.email === t2fix, 'a typo in the address can be fixed and the link goes to the new one');
ok(await code(jar()('POST', '/api/verify/' + first, {})) === 404, 'the link sent to the mistyped address stops working');
ok(await code(s2('POST', '/api/me/email', { email: 'predseda@classradar.test' })) === 400, 'the fix cannot take an address that already has an account');
let resent = 0;
for (let i = 0; i < 6; i++) if (await code(s2('POST', '/api/me/verify-resend', {})) === 200) resent++;
ok(resent >= 1 && resent <= 4, 'resending is limited, so nobody can flood a mailbox');
ok(await code(adm('POST', '/api/me/email', { email: `x-${stamp}@classradar.test` })) === 400, 'a confirmed account cannot change its address this way');

// --- Forgotten password ---
const before = (await mails('nikdo-' + stamp + '@classradar.test', false)).length;
const a1 = await jar()('POST', '/api/forgot', { email: 'nikdo-' + stamp + '@classradar.test' });
const a2 = await jar()('POST', '/api/forgot', { email });
ok(JSON.stringify(a1) === JSON.stringify(a2), 'the answer is the same whether the account exists or not');
await sleep(300);
ok((await mails('nikdo-' + stamp + '@classradar.test', false)).length === before, 'nothing is sent to an address without an account');
const rm = (await mails(email)).filter(m => /heslo/i.test(m.subject));
const rt = rm.length && tokenIn(rm[rm.length - 1].text, 'odkaz');
ok(rt && (await jar()('GET', '/api/link/' + rt)).kind === 'reset', 'the reset e-mail carries a working password link');
const fresh = jar();
await fresh('POST', '/api/link/' + rt, { password: 'nove-heslo-456' });
ok((await fresh('GET', '/api/me')).user.email === email, 'the new password is set and the person is logged in');
ok(await code(s('GET', '/api/me').then(r => { if (r.user) throw Object.assign(new Error('still in'), { status: 500 }); })) === 200, 'sessions from before the reset end');
const relog = jar();
await relog('POST', '/api/login', { email, password: 'nove-heslo-456' });
ok(!!(await relog('GET', '/api/me')).user, 'logging in with the new password works');
for (let i = 0; i < 5; i++) await jar()('POST', '/api/forgot', { email });
await sleep(300);
ok((await mails(email)).filter(m => /heslo/i.test(m.subject)).length === 1, 'at most one reset e-mail per address per 5 minutes, silently');
ok(!(await mails(email)).some(m => m.text.includes('Nováček')), 'e-mails to a typed address carry no text a stranger typed (the name)');
ok(await code(jar()('POST', '/api/forgot', { email: 'neni to adresa' })) === 400, 'a malformed address is refused');

// --- Links made by admins go to the person too ---
const tEmail = `ucitel-${stamp}@classradar.test`;
const t = await sch('POST', '/api/school/teachers', { name: 'Učitel Poštovní', email: tEmail });
const tm = await mails(tEmail);
ok(t.mailed === true && tm.length === 1 && tokenIn(tm[0].text, 'odkaz') === t.url.split('/').pop(), 'a new teacher gets the setup link by e-mail');
const tl = jar();
await tl('POST', '/api/link/' + tokenIn(tm[0].text, 'odkaz'), { password: 'ucitelske-heslo-1' });
const tme = await tl('GET', '/api/me');
ok(tme.user.role === 'teacher' && tme.user.emailUnverified === false, 'the teacher sets a password and is never asked to confirm the address');
const stu = (await adm('GET', `/api/classes/${cid}`)).members.find(m => m.email === 'student@classradar.test');
const rl = await adm('POST', `/api/classes/${cid}/members/${stu.id}/reset-link`);
ok(rl.mailed === true && (await mails('student@classradar.test')).some(m => m.text.includes(rl.url)), 'a password link from the class admin also goes to the student\'s address');

// A school admin who puts an unconfirmed account into a class vouches for it for good (it is never cleaned up later).
const lone = `samotar-${stamp}@classradar.test`, lj = jar();
await lj('POST', '/api/register', { terms: true, adult: true, email: lone, name: 'Samotář Neověřený', password: 'heslo-pro-test-1', classId: cid });
const loneId = (await lj('GET', '/api/me')).user.id;
const empty = (await sch('GET', '/api/public')).classes.find(c => c.id !== cid && c.name !== '3.B' && !c.name.startsWith('9'));
const added = await sch('POST', `/api/school/people/${loneId}/class`, { classId: empty.id, role: 'member' }).catch(e => e);
const meLone = await lj('GET', '/api/me');
ok(added && !added.status && meLone.user.emailUnverified === false && meLone.memberships.some(m => m.status === 'approved'), 'an account the school admin put into a class counts as confirmed');
await sch('POST', `/api/classes/${empty.id}/members/${loneId}/remove`).catch(() => {});
ok((await lj('GET', '/api/me')).user.emailUnverified === false, 'and stays confirmed after leaving the class');

// Accounts made on the server or by admins never get stuck waiting for confirmation.
ok((await adm('GET', '/api/me')).user.emailUnverified === false && (await sch('GET', '/api/me')).user.emailUnverified === false,
  'seeded and admin-made accounts count as confirmed');

// --- Registering an address that already has an account must not reveal it (no enumeration) ---
const dupEmail = `dup-${stamp}@classradar.test`;
const d1 = jar();
await d1('POST', '/api/register', { terms: true, adult: true, email: dupEmail, name: 'Dup Prvni', password: 'heslo-pro-test-1', classId: cid });
const d2 = jar();
const dupStatus = await code(d2('POST', '/api/register', { terms: true, adult: true, email: dupEmail, name: 'Dup Druhy', password: 'heslo-pro-test-2', classId: cid }));
ok(dupStatus === 200, 'registering an address that already exists returns the same success, not an "account exists" error');
ok((await d2('GET', '/api/me')).user === null, 'the second attempt gets no session (cannot act as the account)');
ok((await mails(dupEmail)).some(m => /zaregistrovat/i.test(m.subject) || /už existuje/i.test(m.text)), 'the real owner is told someone tried to register with their address');
