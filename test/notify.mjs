// Grouped notifications (2026-11-08). Run on a fresh seed against the dev server on :8099.
const B = 'http://127.0.0.1:8099';
const jar = () => { let c = ''; const ip = `198.19.0.${Math.floor(Math.random() * 250) + 1}`; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: c, 'CF-Connecting-IP': ip }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${r.status} ${j && j.error}`); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const login = async (email, password) => { const j = jar(); await j('POST', '/api/login', { email: email + '@classradar.test', password }); return j; };

const s1 = await login('student', 'studentpass1'), s2 = await login('student2', 'studentpass2'), adm = await login('predseda', 'adminpass1'), dep = await login('zastupce', 'deputypass1'), t = await login('ucitel', 'teacherpass1');
const cid = (await s1('GET', '/api/me')).memberships[0].classId;
const notes = async j => (await j('GET', '/api/notifications')).items;
const today = new Date(); const d = new Date(today.getTime() + 3 * 86400000).toISOString().slice(0, 10);

const ev = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'M', date: d, hour: 3, topic: 'Notifikace', note: '' });
await s2('POST', `/api/events/${ev.id}/vote`, { value: 1 });
let n = (await notes(s1)).filter(x => /potvrzuj/.test(x.text));
ok(n.length === 1 && /Prokop Dveře potvrzuje tvůj test/.test(n[0].text), 'first confirmation: "X potvrzuje tvůj test"');
await adm('POST', `/api/events/${ev.id}/vote`, { value: 1 });
await dep('POST', `/api/events/${ev.id}/vote`, { value: 1 });
n = (await notes(s1)).filter(x => /potvrzuj/.test(x.text));
ok(n.length === 1 && /^Jana Nováková, Jan Novák a 1 další potvrzují tvůj test/.test(n[0].text) && !n[0].read, 'grouped into one notification, newest first, unread again: ' + (n[0] && n[0].text));

await s2('POST', `/api/events/${ev.id}/vote`, { value: -1 });
const no = (await notes(s1)).find(x => /nesouhlasí/.test(x.text));
ok(no && !/Prokop/.test(no.text), 'disagreement notified without names: ' + (no && no.text));

await t('POST', `/api/events/${ev.id}/confirm`);
const conf = (await notes(adm)).find(x => /Vyučující Marie Učitelová potvrzuje/.test(x.text));
ok(!!conf, 'yes-voters hear that the teacher confirmed');

await adm('POST', `/api/events/${ev.id}/cancel`);
const ch = (await notes(s2)).find(x => /Jan Novák ruší test/.test(x.text));
ok(!!ch, 'class members hear about a cancelled test in the next 14 days');
ok(!(await notes(adm)).some(x => /Jan Novák ruší/.test(x.text)), 'the person who cancelled is not notified');
