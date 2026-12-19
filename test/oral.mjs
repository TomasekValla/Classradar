// Oral examination notes: "chci být zkoušený" (volunteer), "dnes ne" (noexam) and free notes per lesson.
// Only members of the class see them, never teachers. Run by test/run.mjs on a fresh seed.
const B = 'http://127.0.0.1:8099';
let n = 0;
const rndIp = () => `198.18.${Math.floor(++n / 250) % 250}.${n % 250 + 1}`;
const jar = (ip = rndIp()) => { const cookies = new Map(); return async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const day = k => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);
const stamp = Date.now();
// security5 guesses student2's password 112 times on purpose; logins to it from a new browser are then slowed to
// one per 15 seconds, so wait and try once more instead of failing.
const login = async (email, pw) => { const j = jar(); try { await j('POST', '/api/login', { email, password: pw }); }
  catch (e) { if (e.status !== 429) throw e; await new Promise(r => setTimeout(r, 16000)); await j('POST', '/api/login', { email, password: pw }); } return j; };
const sch = await login('skola@classradar.test', 'schoolpass1'), adm = await login('predseda@classradar.test', 'adminpass1');
const s1 = await login('student@classradar.test', 'studentpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;
const s2 = await login('student2@classradar.test', 'studentpass2'), t = await login('ucitel@classradar.test', 'teacherpass1');
const code = p => p.then(() => 200, e => e.status);
const list = async (who) => (await who('GET', `/api/classes/${cid}/oral?from=${day(0)}&to=${day(14)}`)).items;
const D = day(13), H = 0, at = (items, kind, name) => items.filter(o => o.date === D && o.hour === H && o.kind === kind && (!name || o.name === name));
const me1 = (await s1('GET', '/api/me')).user, me2 = (await s2('GET', '/api/me')).user;

ok(!(await list(s1)).some(o => o.date === D && o.hour === H), 'the chosen lesson starts with no notes (the demo seed has its own)');
// Volunteer: on, seen by a classmate with the name, off again with the same click.
let r = await s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' });
ok(r.ok && !r.removed, 'a student volunteers for the oral exam');
ok(at(await list(s2), 'volunteer', me1.name).length === 1, 'a classmate sees who volunteered');
await s2('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' });
{ const v = at(await list(s1), 'volunteer'); ok(v.length === 2, 'two volunteers for the same lesson are both listed' + (v.length === 2 ? '' : ' ' + JSON.stringify(v))); }
r = await s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' });
ok(r.removed === true && at(await list(s2), 'volunteer', me1.name).length === 0, 'clicking again takes the volunteering back');
r = await s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' });
ok(!r.removed && at(await list(s2), 'volunteer', me1.name).length === 1, 'and a third click volunteers again');

// "Not today" is its own toggle and does not cancel volunteering of others.
await s2('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'noexam', text: '' });
ok(at(await list(s1), 'noexam', me2.name).length === 1, '"not today" is listed with the name');
r = await s2('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'noexam', text: '' });
ok(r.removed === true && at(await list(s1), 'noexam').length === 0, '"not today" can be taken back');

// Notes need text and can be removed by the author or the class admin, not by another student.
ok(await code(s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'note', text: '' })) === 400, 'an empty note is refused');
await s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'note', text: 'Zkouší z derivací' });
const note = at(await list(s2), 'note')[0];
ok(note && note.text === 'Zkouší z derivací', 'a note is visible to the class');
ok(await code(s2('DELETE', `/api/oral/${note.id}`)) === 403, 'another student cannot remove the note');
await adm('DELETE', `/api/oral/${note.id}`);
ok(!at(await list(s1), 'note').length, 'the class admin can remove it');
await s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'note', text: 'Moje' });
const mine = at(await list(s1), 'note')[0];
await s1('DELETE', `/api/oral/${mine.id}`);
ok(!at(await list(s1), 'note').length, 'the author can remove their own note');

// Bad input and outsiders.
ok(await code(s1('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'cheat', text: '' })) === 400, 'an unknown kind is refused');
ok(await code(s1('POST', `/api/classes/${cid}/oral`, { date: 'zitra', hour: H, subject: 'M', kind: 'volunteer', text: '' })) === 400, 'a bad date is refused');
ok(await code(t('GET', `/api/classes/${cid}/oral`)) === 403, 'a teacher cannot read the oral notes');
ok(await code(t('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' })) === 403, 'a teacher cannot write them');
const out = jar();
await out('POST', '/api/register', { terms: true, adult: true, email: `cizi${stamp}@classradar.test`, name: 'Cizí Člověk', password: 'heslo-ciziho-1', classId: cid });
ok(await code(out('POST', `/api/classes/${cid}/oral`, { date: D, hour: H, subject: 'M', kind: 'volunteer', text: '' })) === 403, 'someone not yet approved cannot volunteer');
ok(await code(out('GET', `/api/classes/${cid}/oral`)) === 403, 'nor read who volunteered');
