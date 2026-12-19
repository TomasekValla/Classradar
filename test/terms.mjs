// Risk notice and terms of use: registration needs both statements (own risk; 18+ or a guardian agrees),
// existing accounts accept them on one screen, the server keeps the version and time. Run by test/run.mjs.
const B = 'http://127.0.0.1:8099';
let n = 0;
const rndIp = () => `198.19.${Math.floor(++n / 250) % 250 + 100}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = p => p.then(() => 200, e => e.status);
// A login from a new browser can be slowed down by the password-guessing test in the same group: retry once.
const login = async (email, pw) => { const j = jar(); try { await j('POST', '/api/login', { email, password: pw }); } catch (e) { if (e.status !== 429) throw e; await new Promise(r => setTimeout(r, 16000)); await j('POST', '/api/login', { email, password: pw }); } return j; };

const anon = jar();
const pub = await anon('GET', '/api/me');
ok(pub.user === null && /^\d{4}-\d{2}-\d{2}$/.test(pub.site.termsVersion) && pub.site.operator && 'name' in pub.site.operator, 'logged out, the page learns the terms version and the operator (for the privacy page)');
const cid = (await anon('GET', '/api/public')).classes[0].id;
const stamp = Date.now();
const reg = (body) => code(jar()('POST', '/api/register', { email: `souhlas-${stamp}-${++n}@classradar.test`, name: 'Souhlasný Žák', password: 'heslo-pro-test-1', classId: cid, ...body }));
ok(await reg({}) === 400, 'registration without the two statements is refused');
ok(await reg({ terms: true }) === 400, '... with only the own-risk statement too');
ok(await reg({ adult: true }) === 400, '... and with only the age statement');
const s = jar();
await s('POST', '/api/register', { terms: true, adult: true, email: `souhlas-ok-${stamp}@classradar.test`, name: 'Souhlasný Žák', password: 'heslo-pro-test-1', classId: cid });
const me = (await s('GET', '/api/me')).user;
ok(me.termsPending === false && /^\d{4}-\d{2}-\d{2}/.test(me.termsAt || ''), 'with both statements the account is created and the acceptance is stored with its time');
const exp = await s('GET', '/api/me/export');
ok(exp.account && exp.account.termsVersionAccepted === pub.site.termsVersion && exp.account.termsAcceptedAt, 'the data export shows which version was accepted and when');

// An account made another way (here a seeded one) has to accept before using the app.
const t = await login('ucitel@classradar.test', 'teacherpass1');
const before = (await t('GET', '/api/me')).user;
if (before.termsPending) {
  ok(await code(t('POST', '/api/me/accept', {})) === 400, 'accepting with nothing ticked is refused');
  ok(await code(t('POST', '/api/me/accept', { terms: true })) === 400, '... with one box ticked too');
  ok(await code(t('POST', '/api/me/accept', { terms: 'true', adult: 'true' })) === 400, '... and only real yes values count');
  ok(await code(t('POST', '/api/me/accept', { terms: true, adult: true })) === 200, 'both boxes ticked: accepted');
}
const after = (await t('GET', '/api/me')).user;
ok(after.termsPending === false && !!after.termsAt, 'after accepting the account is no longer asked');
ok(await code(t('POST', '/api/me/accept', { terms: true, adult: true })) === 200, 'accepting again does no harm');
ok(await code(anon('POST', '/api/me/accept', { terms: true, adult: true })) === 401, 'logged out nobody can accept anything');
