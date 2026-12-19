// An account waiting for deletion is hidden from everybody else at once (decision of 2026-12-18):
// its name leaves entries, history, votes, participants, oral notes, member lists and other people's
// notifications. Cancelling the deletion brings everything back, because nothing was rewritten.
// Run by test/run.mjs on a fresh seed.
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
const login = async (email, pw) => { const j = jar(); await j('POST', '/api/login', { email, password: pw }); return j; };
const sch = await login('skola@classradar.test', 'schoolpass1'), adm = await login('predseda@classradar.test', 'adminpass1');
const s1 = await login('student@classradar.test', 'studentpass1');
const cid = (await adm('GET', '/api/me')).memberships[0].classId;

// Pavla joins the class and leaves traces of every kind.
const NAME = 'Pavla Odchodová', email = `odchod${stamp}@classradar.test`, pw = 'heslo-pavla-1';
const pv = jar();
await pv('POST', '/api/register', { terms: true, adult: true, email, name: NAME, password: pw, classId: cid });
const pid = (await pv('GET', '/api/me')).user.id;
await adm('POST', `/api/classes/${cid}/members/${pid}/approve`);
const hw = await pv('POST', `/api/classes/${cid}/events`, { kind: 'homework', subject: 'M', date: day(4), hour: 2, topic: 'Úkol od Pavly', note: '' });
const step = (await adm('GET', `/api/events/${hw.id}`)).log.find(l => l.canUndo);
await adm('POST', `/api/log/${step.id}/undo`);                       // "<admin> vrací zpět krok „Pavla Odchodová vytváří úkol“"
const st = await s1('POST', `/api/classes/${cid}/events`, { kind: 'test', subject: 'F', date: day(8), hour: 2, topic: 'Test od studenta', note: '' });
await pv('POST', `/api/events/${st.id}/vote`, { value: 1 });         // s1 gets "Pavla Odchodová potvrzuje tvůj test"
const mk = await s1('POST', `/api/classes/${cid}/events`, { kind: 'makeup', subject: 'F', date: day(6), hour: 7, topic: 'Dopisování', note: '' });
await pv('POST', `/api/events/${mk.id}/join`, { join: true });
await pv('POST', `/api/classes/${cid}/oral`, { date: day(2), hour: 3, subject: 'M', kind: 'volunteer', text: '' });

// Where can classmates and the class admin still see her name?
const seen = async () => {
  const where = [];
  const has = x => JSON.stringify(x).includes('Pavla');
  if (has((await adm('GET', `/api/classes/${cid}/log`)).items)) where.push('class history');
  if (has((await adm('GET', `/api/events/${hw.id}`)))) where.push('entry with history');
  if (has((await s1('GET', `/api/events/${st.id}`)).voters)) where.push('voters');
  if (has((await s1('GET', `/api/events/${mk.id}`)).item)) where.push('participants');
  if (has((await s1('GET', `/api/classes/${cid}/oral?from=${day(0)}&to=${day(10)}`)).items)) where.push('oral notes');
  if (has((await s1('GET', `/api/classes/${cid}`)).people)) where.push('classmates list');
  const c = await adm('GET', `/api/classes/${cid}`);
  if (has(c.members) || has(c.requests)) where.push('members for the class admin');
  if (has((await s1('GET', '/api/notifications')).items)) where.push('notifications of a classmate');
  return where;
};
const before = await seen();
ok(before.length === 8, 'before the request her name is visible in all 8 places: ' + before.join(', '));
const unreadBefore = (await s1('GET', '/api/me')).unread;

// She asks for deletion.
await pv('POST', '/api/me/delete', { password: pw });
const during = await seen();
ok(during.length === 0, 'right after the deletion request, classmates see her name nowhere' + (during.length ? ': ' + during.join(', ') : ''));
ok((await adm('GET', `/api/events/${hw.id}`)).item.createdByName === 'Smazaný uživatel', 'her entry shows the placeholder as the author');
ok((await adm('GET', `/api/events/${hw.id}`)).log.some(l => l.text.includes('„Smazaný uživatel vytváří')), 'a line of somebody else that quotes her step shows the placeholder in the quote');
ok((await s1('GET', '/api/me')).unread < unreadBefore, 'the unread counter of a classmate does not count the hidden notification');
const inSchool = (await sch('GET', '/api/school/people')).items.find(u => u.id === pid);
ok(inSchool && inSchool.name === NAME && inSchool.pendingDeletion, 'school management still sees the account, marked as waiting for deletion');

// She changes her mind.
const back = await login(email, pw);
await back('POST', '/api/me/cancel-delete');
const after = await seen();
ok(after.length === 8, 'after cancelling, her name is back in all 8 places: ' + after.join(', '));
ok(!(await sch('GET', '/api/school/people')).items.find(u => u.id === pid).pendingDeletion, 'and the mark in school management is gone');

// The data export follows the same rule as the notification list.
const pv2 = jar(); await pv2('POST', '/api/login', { email, password: pw });
await pv2('POST', `/api/events/${st.id}/vote`, { value: -1 }); await pv2('POST', `/api/events/${st.id}/vote`, { value: 1 });
await pv2('POST', '/api/me/delete', { password: pw });
ok(!JSON.stringify((await s1('GET', '/api/me/export')).notifications).includes('Pavla'), 'the export of a classmate holds back notifications naming an account waiting for deletion');

// Verification audit of 2026-12-18 (erasure area).
const code = p => p.then(() => 200, e => e.status);
const errOf = p => p.then(() => '', e => e.message);
await adm('POST', `/api/events/${st.id}/vote`, { value: 1 });   // a living classmate confirms after Pavla's request
const notes = (await s1('GET', '/api/notifications')).items;
ok(notes.some(x => /potvrzuj/.test(x.text)) && !JSON.stringify(notes).includes('Pavla'), 'a new confirmation by a living classmate shows, without the hidden name: ' + notes.map(x => x.text).join(' | '));
ok(await code(adm('POST', `/api/classes/${cid}/members/${pid}/reset-link`)) === 404, 'the class admin cannot make a password link for an account waiting for deletion');
const cls = await s1('GET', `/api/classes/${cid}`);
ok(cls.memberCount === cls.people.length, `the member count leaves the hidden account out too (${cls.memberCount} = ${cls.people.length})`);
ok(/vyhrazen/.test(await errOf(s1('PATCH', '/api/me', { name: 'Smazaný uživatel' }))), 'nobody can take the placeholder as a name');
ok(/čeká na smazání/.test(await errOf(sch('POST', `/api/school/people/${pid}/role`, { role: 'teacher' }))), 'a school admin cannot change the role of an account waiting for deletion (it would cancel the request)');
