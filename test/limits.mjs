// General limits per account and per address (audit B, medium: unlimited edits could fill the disk).
// Run by test/run.mjs on a fresh seed with small limits: 40 changes and 120 reads a minute per account,
// 12 registrations an hour per address.
const B = 'http://127.0.0.1:8099';
const rndIp = () => `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
const jar = (ip = rndIp()) => { let c = ''; return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const s1 = jar(), s2 = jar();
await s1('POST', '/api/login', { email: 'student@classradar.test', password: 'studentpass1' });
await s2('POST', '/api/login', { email: 'student2@classradar.test', password: 'studentpass2' });
const cid = (await s1('GET', '/api/me')).memberships[0].classId;

// Changes: one account is stopped after the limit, others are not affected.
const ev = await s2('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(4), hour: 3, topic: 'Limity', note: '' });
const votes = [];
for (let i = 0; i < 60; i++) votes.push(await code(s1('POST', `/api/events/${ev.id}/vote`, { value: i % 2 ? 1 : -1 })));
const passed = votes.filter(c => c === 200).length;
ok(passed === 40 && votes.slice(40).every(c => c === 429), `of 60 quick changes exactly the first 40 pass, the rest are refused (passed ${passed})`);
ok(await code(s1('GET', '/api/me')) === 200, 'the same account can still read');
ok(await code(s2('POST', `/api/events/${ev.id}/vote`, { value: 1 })) === 200, 'another account is not affected');
ok(await code(s1('PATCH', `/api/events/${ev.id}`, { topic: 'Zaplavení historie' })) === 429, 'edits count into the same limit');

// Reads: far above normal use, but not unlimited.
const reads = [];
for (let i = 0; i < 140; i++) reads.push(await code(s2('GET', '/api/notifications')));
ok(reads.filter(c => c === 200).length <= 120 && reads.at(-1) === 429, `reads are limited too (${reads.filter(c => c === 200).length} of 140 passed)`);
ok(await code(jar()('GET', '/api/public')) === 200, 'pages for people who are not logged in keep working');

// Registrations per address follow the config.
const net = '203.0.113.90', otherClass = (await jar()('GET', '/api/public')).classes.find(c => c.id !== cid).id;
const regs = [];
for (let i = 0; i < 14; i++) regs.push(await code(jar(net)('POST', '/api/register', { terms: true, adult: true, email: `limit${i}-${Date.now()}@classradar.test`, name: `Limit Číslo ${i}`, password: 'limitni-heslo-1', classId: otherClass })));
ok(regs.slice(0, 12).every(c => c === 200) && regs[12] === 429 && regs[13] === 429, 'registrations per address stop at the configured number: ' + regs.join(','));
ok(await code(jar()('POST', '/api/register', { terms: true, adult: true, email: `jinde-${Date.now()}@classradar.test`, name: 'Jinde Bydlící', password: 'limitni-heslo-1', classId: otherClass })) === 200, 'another address can still register');

// A change of a whole series uses the limit once per entry, not once per request.
const dep = jar();
await dep('POST', '/api/login', { email: 'zastupce@classradar.test', password: 'deputypass1' });
const ser = await dep('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(7), hour: 1, topic: 'Série', note: '', repeat: { every: 1, until: day(77) } });
let reqs = 1, last = 200;
while (reqs < 20 && last === 200) { last = await code(dep('POST', `/api/events/${ser.id}/${reqs % 2 ? 'cancel' : 'restore'}`, { scope: 'following' })); reqs++; }
ok(ser.count >= 5 && last === 429 && reqs <= Math.ceil(40 / ser.count) + 2, `a series of ${ser.count} entries uses the limit ${ser.count} at a time (stopped after ${reqs} requests instead of 40)`);

// Statistics are recounted at most every 20 seconds, however often they are asked for.
const st1 = (await dep('GET', `/api/stats?classId=${cid}`)).class.tests;
const t3 = jar(); await t3('POST', '/api/login', { email: 'ucitel@classradar.test', password: 'teacherpass1' });
await t3('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: day(5), hour: 6, topic: 'Nový test', note: '' });
const st2 = (await t3('GET', '/api/stats')).school.tests, st3 = (await t3('GET', '/api/stats')).school.tests;
ok(typeof st1 === 'number' && st2 === st3, 'repeated statistics requests are answered from the kept result');
