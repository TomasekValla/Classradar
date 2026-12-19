// Risk notice and terms of use. Run by test/run.mjs in its own group with the pilot on (beta: closed), so a
// freshly registered account has accepted the terms but not yet the pilot notice -> it is "pending" and the
// server must hold it back from the data API until it accepts. Covers: the register-time checkbox check, the
// stored version/time, the data export, server-side enforcement of acceptance, and the /api/me/accept endpoint.
const B = 'http://127.0.0.1:8099';
let n = 0;
const rndIp = () => `198.19.${Math.floor(++n / 250) % 250 + 100}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
  return { status: r.status, body: j }; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const code = r => r.status;

const anon = jar();
const pub = (await anon('GET', '/api/me')).body;
ok(pub.user === null && /^\d{4}-\d{2}-\d{2}$/.test(pub.site.termsVersion) && pub.site.operator && 'name' in pub.site.operator,
  'logged out, the page learns the terms version and the operator (for the privacy page)');
const VER = pub.site.termsVersion;
const cid = (await anon('GET', '/api/public')).body.classes[0].id;
const stamp = Date.now();
const regBody = (extra) => ({ email: `terms-${stamp}-${++n}@classradar.test`, name: 'Souhlasný Žák', password: 'heslo-pro-test-1', classId: cid, ...extra });

// --- register-time checkbox is enforced by the server ---
ok(code(await jar()('POST', '/api/register', regBody({}))) === 400, 'registration without the two statements is refused');
ok(code(await jar()('POST', '/api/register', regBody({ terms: true }))) === 400, '... with only the own-risk statement too');
ok(code(await jar()('POST', '/api/register', regBody({ adult: true }))) === 400, '... and with only the age statement');

// --- a real sign-up: both statements, stored with version and time ---
const s = jar();
const body = regBody({ terms: true, adult: true });
ok(code(await s('POST', '/api/register', body)) === 200, 'with both statements the account is created');
const me = (await s('GET', '/api/me')).body.user;
ok(me.termsPending === false && /^\d{4}-\d{2}-\d{2}/.test(me.termsAt || ''), 'the terms acceptance is stored with its time');

// --- the pilot notice is still pending, and the server now ENFORCES it (not only the browser) ---
ok(me.betaPending === true, 'during the pilot a fresh account still has the beta notice pending');
ok(code(await s('GET', '/api/notifications')) === 403, 'a pending account is blocked from the data API by the server');
ok((await s('GET', '/api/me')).status === 200, '... but it can still read its own state (to see the notice)');
ok(code(await s('POST', '/api/me/accept', {})) === 400, 'accepting with nothing ticked is refused');
ok(code(await s('POST', '/api/me/accept', { terms: true })) === 400, '... with one box ticked too');
ok(code(await s('POST', '/api/me/accept', { terms: true, adult: true })) === 200, 'both boxes ticked: accepted');
ok(code(await s('GET', '/api/notifications')) === 200, 'after accepting, the data API works');
ok((await s('GET', '/api/me')).body.user.betaPending === false, 'and the notice is no longer pending');

// --- the acceptance is in the data export, and accepting again is harmless ---
const exp = (await s('GET', '/api/me/export')).body;
ok(exp.account && exp.account.termsVersionAccepted === VER && exp.account.termsAcceptedAt, 'the data export shows which version was accepted and when');
ok(code(await s('POST', '/api/me/accept', { terms: true, adult: true })) === 200, 'accepting again does no harm');
ok(code(await anon('POST', '/api/me/accept', { terms: true, adult: true })) === 401, 'logged out nobody can accept anything');
