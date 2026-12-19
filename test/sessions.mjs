// Logging out, "log out other devices", a password change and a school admin's "log out everywhere" also stop
// notifications on the affected devices, change the private calendar address, and the "known device" marker
// is dropped on logout and tied to the current password (verification audit of 2026-12-18).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
const B = 'http://127.0.0.1:8099';
const cfg = JSON.parse(fs.readFileSync(process.env.CLASSRADAR_CONFIG, 'utf8'));
const sql = (q, ...a) => { const d = new DatabaseSync(path.join(cfg.dataDir, 'classradar.db'), { readOnly: true }); try { return d.prepare(q).all(...a); } finally { d.close(); } };
let n = 0;
const jar = () => { const ip = `198.17.0.${++n}`; const cookies = new Map(); const f = async (m, p, body) => {
  const headers = { 'Content-Type': 'application/json', 'X-Classradar': '1', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'CF-Connecting-IP': ip };
  const r = await fetch(B + p, { method: m, headers, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0], i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) cookies.set(kv.slice(0, i), v); else cookies.delete(kv.slice(0, i)); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${j && j.error}`), { status: r.status }); return j; }; f.cookies = cookies; return f; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const out = async j => (await j('GET', '/api/me')).user === null;   // logged out: /api/me answers with no user
const stamp = Date.now();
const sub = (j, k) => j('POST', '/api/push/subscribe', { endpoint: `https://fcm.googleapis.com/fcm/send/test-${stamp}-${k}`, keys: { p256dh: 'BTestKeyTestKeyTestKey', auth: 'authauthauth' } });
const subs = id => sql('SELECT endpoint FROM push_subs WHERE user_id = ?', id).map(r => r.endpoint.split('-').pop());
const sch = jar(); await sch('POST', '/api/login', { email: 'skola@classradar.test', password: 'schoolpass1' });

const email = `zarizeni${stamp}@classradar.test`, pw = 'heslo-zarizeni-1';
const phone = jar(); await phone('POST', '/api/register', { terms: true, adult: true, email, name: 'Zuzana Zařízení', password: pw, classId: (await sch('GET', '/api/public')).classes[0].id });
const id = (await phone('GET', '/api/me')).user.id;
const pc = jar(); await pc('POST', '/api/login', { email, password: pw });
await sub(phone, 'phone'); await sub(pc, 'pc');
const cal0 = (await pc('GET', '/api/me')).calUrl;

// Lost phone: "log out other devices" from the PC.
await pc('POST', '/api/me/logout-all');
ok(await out(phone), 'the phone is logged out');
ok(subs(id).join() === 'pc', 'notifications stop on the phone, the PC keeps its own: ' + subs(id).join());
const cal1 = (await pc('GET', '/api/me')).calUrl;
ok(cal1 && cal1 !== cal0, 'the private calendar address changes');

// Logging out stops this device's notifications even if the browser could not report its subscription.
ok(!!pc.cookies.get('cr_d'), 'a logged-in browser carries the known-device marker');
await pc('POST', '/api/logout', {});
ok(subs(id).length === 0, 'logging out removes the notifications of that session without the browser sending anything');
ok(!pc.cookies.get('cr_d'), 'logging out removes the known-device marker from the browser');

// Password change: other sessions, their notifications and older device markers stop working.
const a = jar(); await a('POST', '/api/login', { email, password: pw });
const b = jar(); await b('POST', '/api/login', { email, password: pw });
await sub(b, 'b');
const markerB = b.cookies.get('cr_d');
await a('PATCH', '/api/me', { oldPassword: pw, newPassword: 'nove-heslo-zarizeni-2' });
ok(await out(b) && subs(id).length === 0, 'a password change logs out the other browser and stops its notifications');
ok(a.cookies.get('cr_d') && a.cookies.get('cr_d') !== markerB, 'the known-device marker is renewed for the new password, the old one no longer matches');
ok((await a('GET', '/api/me')).calUrl !== cal1, 'and the calendar address changes too');

// A school admin's "log out everywhere".
await sub(a, 'a');
await sch('POST', `/api/school/people/${id}/logout-all`);
ok(await out(a) && subs(id).length === 0, 'a school admin logging the account out everywhere also stops all its notifications');
