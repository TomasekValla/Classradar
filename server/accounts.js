'use strict';
const U = require('./util');
const crypto = require('node:crypto');
const { SESSION_COOKIE, SESSION_DAYS } = require('./access');
const DEVICE_COOKIE = 'cr_d';

// In-memory rate limits: at most `limit` units per `windowMs` per key. Two tables, because they need
// opposite rules when they fill up:
//  - per account (keys built from a user id): bounded by the number of accounts and never dropped while
//    they are live, so nobody can flush someone's password-guess or daily-change counter;
//  - per address or per typed e-mail (keys an outsider can invent without end): capped. When full, expired
//    entries are swept; if it is still full, new keys are refused instead of forgetting live ones.
const acct = new Map(), addr = new Map();
const MAX_ADDR = 100000;
let nextSweep = 0;
const hkey = key => U.sha256(key).slice(0, 32);
function sweep(map, now) { for (const [k, b] of map) if (now - b.start > b.win) map.delete(k); }
function hit(map, capped, key, limit, windowMs, cost) {
  const now = Date.now(), k = hkey(key);
  let b = map.get(k);
  if (b && now - b.start > b.win) { map.delete(k); b = null; }
  if (!b) {
    if (capped && map.size >= MAX_ADDR) { sweep(map, now); if (map.size >= MAX_ADDR) return true; }
    if (!capped && now > nextSweep) { nextSweep = now + 600000; sweep(map, now); }
    b = { start: now, n: 0, win: windowMs };
    map.set(k, b);
  }
  b.n += cost;
  return b.n > limit;
}
const limited = (key, limit, windowMs, cost = 1) => hit(acct, false, key, limit, windowMs, cost);
const limitedAddr = (key, limit, windowMs, cost = 1) => hit(addr, true, key, limit, windowMs, cost);
function peekAddr(key) { const b = addr.get(hkey(key)); return b && Date.now() - b.start <= b.win ? b.n : 0; }

// Password hashing is deliberately slow (~130 ms, 32 MiB). At most a few run at once; the rest get a polite 429,
// so a flood of logins cannot exhaust memory or the thread pool shared with file serving.
let hashing = 0;
const MAX_HASHING = 3;
const MAX_WAITING = 40;
const MAX_PER_KEY = 4;
const waiting = [];
const perKey = new Map();
// `busy` tells the browser it may simply try again in a moment (the page does that by itself).
const busy = () => new U.HttpError(429, 'Server je teď vytížený. Zkus to za pár vteřin.', { busy: true });
// `key` says who is asking (an address or an account). One key holds at most a few places in the queue,
// so a flood from one place cannot push everyone else out of it.
async function withHashSlot(fn, key = '') {
  const k = key ? U.sha256(String(key)).slice(0, 16) : '';
  if (k) {
    const n = perKey.get(k) || 0;
    if (n >= MAX_PER_KEY) throw busy();
    perKey.set(k, n + 1);
  }
  try {
    if (hashing >= MAX_HASHING) {
      if (waiting.length >= MAX_WAITING) throw busy();
      const got = await new Promise(res => { const w = { res }; waiting.push(w); w.t = setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); res(false); }, 3000); });
      if (!got) throw busy();
    } else hashing++;
    try { return await fn(); } finally {
      const next = waiting.shift();
      if (next) { clearTimeout(next.t); next.res(true); } else hashing--; // the slot passes straight to the next waiter
    }
  } finally {
    if (k) { const n = (perKey.get(k) || 1) - 1; if (n > 0) perKey.set(k, n); else perKey.delete(k); }
  }
}

// Known browser push services. Anything else is refused, so the server never posts to arbitrary hosts.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.microsoft\.com)$/;
const DUMMY_HASH = U.hashPassword(U.token(12));

function register(r, S) {
  // Notifications that name an account waiting for deletion stay out of sight until the deletion is cancelled
  // (or until the erasure removes them). Found by the ids stored with the notification, never by its text.
  const shownNotes = S.shownNotes = ` AND NOT EXISTS (SELECT 1 FROM json_each(COALESCE(notifications.actor_ids, '[]')) j JOIN users x ON x.id = j.value
    WHERE x.delete_requested_at IS NOT NULL AND x.id != notifications.user_id)`;
  const { db, access, config } = S;

  // "Log out everywhere else" (own button, password change, a school admin's button): every other session ends,
  // notifications stop on the devices those sessions turned them on (and on any not tied to a session), and the
  // private calendar address changes, since it may have been copied on a lost or shared device.
  // keepSession = null ends them all.
  S.dropOtherAccess = (userId, keepSession = null) => {
    db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?', userId, keepSession);
    db.run('DELETE FROM push_subs WHERE user_id = ? AND (session_hash IS NULL OR session_hash IS NOT ?)', userId, keepSession);
    db.run('UPDATE users SET cal_token = ? WHERE id = ? AND cal_token IS NOT NULL', U.token(18), userId);
  };

  function startSession(ctx, userId) {
    const t = U.token(32);
    db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", userId);
    db.run('INSERT INTO sessions(token_hash, user_id) VALUES(?, ?)', U.sha256(t), userId);
    const secure = config.secureCookies ? '; Secure' : '';
    ctx.setCookie(`${SESSION_COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
    markDevice(ctx, userId);
  }

  S.limited = limited;
  S.limitedAddr = limitedAddr;
  // A change that wrote several rows (a whole series) counts as that many changes.
  S.charge = (userId, extra) => { if (extra > 0) { limited('wr:' + userId, Infinity, 60000, extra); limited('wrd:' + userId, Infinity, 86400000, extra); } };
  const L = config.limits;
  const secureFlag = config.secureCookies ? '; Secure' : '';

  // "Known device": a signed cookie saying this browser has logged in to this account before. Limits that other
  // people can trip (the shared school address, someone guessing this account's password) do not lock out a
  // known device. It proves nothing else and gives no access; the password is always checked.
  let deviceKey = db.setting('deviceKey');
  if (!deviceKey) { deviceKey = U.token(32); db.setSetting('deviceKey', deviceKey); }
  // Signed together with the current password hash: any new password (changed, reset, set up anew) makes
  // every older marker worthless. Logging out removes the marker from that browser (shared school computers).
  const deviceSig = id => {
    const u = db.get('SELECT pass_hash FROM users WHERE id = ?', id);
    return crypto.createHmac('sha256', deviceKey).update(`device:${id}:${(u && u.pass_hash) || ''}`).digest('base64url').slice(0, 32);
  };
  function knownDevice(ctx, userId) {
    const [id, sig] = String((ctx.cookies || {})[DEVICE_COOKIE] || '').split('.');
    const want = deviceSig(userId);
    return Number(id) === userId && typeof sig === 'string' && sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  }
  const markDevice = (ctx, userId) => ctx.setCookie(`${DEVICE_COOKIE}=${userId}.${deviceSig(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}${secureFlag}`);

  // Confirming something with the current password (changing it, deleting the account). Every attempt counts,
  // so a stolen session cannot be used to guess the password, and one account cannot keep the hash queue busy.
  S.verifyUserPassword = (u, pw) => {
    if (limited('pw:' + u.id, 10, 600000)) throw new U.HttpError(429, 'Moc pokusů o heslo. Zkus to za 10 minut.');
    return withHashSlot(() => U.verifyPasswordAsync(String(pw || '').slice(0, 200), u.pass_hash), 'u:' + u.id);
  };

  function checkPassword(pw) {
    if (typeof pw !== 'string' || pw.length < 8) throw U.bad('Heslo musí mít aspoň 8 znaků.');
    if (pw.length > 200) throw U.bad('Heslo je moc dlouhé.');
    return pw;
  }

  function domainAllowed(email) {
    const list = (config.allowedEmailDomains || []).map(d => d.toLowerCase().replace(/^@/, ''));
    if (!list.length) return true;
    const dom = email.split('@')[1];
    return list.includes(dom);
  }

  // Requests to join are grouped into one notification per class manager ("Jan, Jana a 5 dalších žádají..."),
  // so a wave of registrations (or of fake ones) never floods anybody's phone.
  function notifyJoinRequest(cls, user) {
    const ids = db.all("SELECT user_id FROM memberships WHERE class_id = ? AND status = 'approved' AND role IN ('admin','deputy')", cls.id).map(x => x.user_id);
    ids.forEach(id => S.notifyGrouped(id, 'join:' + cls.id, { id: user.id, name: user.name },
      a => `${S.namesPhrase(a)} ${a.length === 1 ? 'žádá' : 'žádají'} o připojení do třídy ${cls.name}`, `#/trida/${cls.id}`));
  }

  function requestMembership(user, classId) {
    // Teachers and school admins never join classes (they would see entries hidden from them).
    if (!access.canBeMember(user)) throw U.forbidden('Vyučující a školní admini nemůžou být členy třídy.');
    const cls = db.get('SELECT * FROM classes WHERE id = ? AND archived = 0', classId);
    if (!cls) throw U.bad('Vyber třídu.');
    const ex = db.get('SELECT * FROM memberships WHERE user_id = ? AND class_id = ?', user.id, classId);
    if (ex && ex.status === 'approved') return;
    if (ex && ex.status === 'pending') return; // already waiting, do not notify again
    if (ex && (ex.status === 'rejected' || ex.status === 'removed') && ex.decided_at &&
        Date.now() - Date.parse(ex.decided_at + 'Z') < 7 * 86400000) {
      throw U.bad('Tvoje žádost byla nedávno zamítnutá. Domluv se se správcem třídy, novou žádost půjde poslat za týden.');
    }
    if (cls.auto_reject) {
      throw U.bad(`Třída ${cls.name} je už kompletní a další žádosti automaticky zamítá. Napiš správci třídy.`);
    }
    if (limited('req:' + user.id, 5, 86400000)) throw new U.HttpError(429, 'Moc žádostí. Zkus to zítra.');
    // A flood of made-up accounts must not bury the real requests: at most 60 wait in one class at a time.
    if (db.get("SELECT COUNT(*) AS n FROM memberships WHERE class_id = ? AND status = 'pending'", classId).n >= 60) {
      throw new U.HttpError(429, `Třída ${cls.name} má teď moc nevyřízených žádostí. Napiš správci třídy, ať je projde.`);
    }
    if (ex) db.run("UPDATE memberships SET status = 'pending', role = 'member', created_at = datetime('now'), decided_by = NULL, decided_at = NULL WHERE user_id = ? AND class_id = ?", user.id, classId);
    else db.run("INSERT INTO memberships(user_id, class_id, role, status) VALUES(?, ?, 'member', 'pending')", user.id, classId);
    notifyJoinRequest(cls, user);
  }
  S.requestMembership = requestMembership;

  // --- E-mail (verification, forgotten password, links) ---
  // With e-mail on, a self-registered student proves the address by opening a link before any class sees the
  // request. Teachers and admins are vouched for by whoever created them; this applies to students only.
  const mailOn = S.mailOn = !!(S.mail && S.mail.enabled);
  // A school admin who puts the account into a class vouches for it, so an approved membership also counts.
  S.needsVerify = u => mailOn && !!u && u.role === 'student' && !!u.email_unverified &&
    !db.get("SELECT 1 FROM memberships WHERE user_id = ? AND status = 'approved'", u.id);
  const MAIL_FOOT = '\n\nTenhle e-mail poslal Classradar automaticky, neodpovídej na něj.';
  const sendMail = (to, subject, text) => mailOn ? S.mail.send({ to, subject, text: text + MAIL_FOOT }) : Promise.resolve(false);
  S.sendMail = sendMail;
  // For the privacy texts: whether e-mails leave the server, and through whom (config mail.provider).
  const mailInfo = () => mailOn ? { provider: (config.mail && config.mail.provider) || '' } : null;
  const siteInfo = () => ({ beta: config.beta, hosting: config.hosting, backupHour: config.backupDir ? config.backupHour : null,
    backupKeep: config.backupDir ? config.backupKeep : null, operator: config.operator || { name: '', contact: '' }, push: !!S.push,
    termsVersion: U.TERMS_VERSION, mailProvider: mailOn ? (config.mail && config.mail.provider) || '' : null });

  // A token of its own kind: opening it only confirms the address, it can never set a password.
  function makeVerifyLink(userId) {
    const t = U.token(24);
    db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND kind = 'verify' AND used_at IS NULL", userId);
    db.run("INSERT INTO links(token_hash, user_id, kind, created_by, expires_at) VALUES(?, ?, 'verify', NULL, datetime('now', '+48 hours'))", U.sha256(t), userId);
    return `${config.publicUrl}/#/overit/${t}`;
  }
  function sendVerifyMail(u) {
    const cls = u.want_class ? db.get('SELECT name FROM classes WHERE id = ?', u.want_class) : null;
    return sendMail(u.email, 'Potvrď svůj e-mail v Classradaru',
      `Ahoj,\n\nněkdo (nejspíš ty) si v Classradaru založil účet s touhle adresou${cls ? ` a žádá o přístup do třídy ${cls.name}` : ''}.\n` +
      `Potvrď, že adresa patří tobě:\n\n${makeVerifyLink(u.id)}\n\nOdkaz platí 48 hodin. Pokud jsi účet nezakládal ty, nic nedělej, účet se za týden sám smaže.`);
  }
  // The address is proven (verification link, or a password link that reached it). The class chosen at
  // registration gets the request now.
  function markVerified(userId) {
    const changed = db.run('UPDATE users SET email_unverified = 0 WHERE id = ? AND email_unverified = 1', userId).changes;
    const u = db.get('SELECT * FROM users WHERE id = ?', userId);
    if (u && u.want_class) {
      db.run('UPDATE users SET want_class = NULL WHERE id = ?', userId);
      try { requestMembership(u, u.want_class); } catch { /* class archived or closed meanwhile: the person picks again */ }
    }
    return changed > 0;
  }

  // --- Public ---

  r.get('/api/public', () => ({
    schoolName: config.schoolName || '',
    classes: db.all('SELECT id, name FROM classes WHERE archived = 0 ORDER BY sort, name'),
    domainHint: (config.allowedEmailDomains || []).length ? 'Použij svůj školní e-mail.' : '',
    mail: mailOn
  }));

  r.post('/api/register', async ctx => {
    // A whole class may register from one school network at once, so the limit per address is generous
    // (config: limits.registrationsPerHour) and counts only accounts really created. All attempts have a
    // higher ceiling of their own; the slow password hashing queue is what really bounds the cost.
    if (peekAddr('reg:' + ctx.ip) >= L.registrationsPerHour) throw new U.HttpError(429, 'Z téhle sítě je teď moc registrací. Zkus to za hodinu.');
    const b = ctx.body;
    const email = U.email(b.email);
    const name = U.personName(b.name);
    const pw = checkPassword(b.password);
    const classId = U.int(b.classId, { min: 1, field: 'Třída' });
    if (!b.terms || !b.adult) throw U.bad('Bez souhlasu s upozorněním a potvrzení věku (nebo souhlasu zákonného zástupce) se zaregistrovat nejde.');
    // Only well-formed attempts count, so a stream of empty requests cannot block real registrations.
    if (limitedAddr('reg-try:' + ctx.ip, L.registrationsPerHour * 5, 3600000)) throw new U.HttpError(429, 'Z téhle sítě je teď moc registrací. Zkus to za hodinu.');
    if (!domainAllowed(email)) throw U.bad('Použij svůj školní e-mail.');
    // E-mails to addresses a stranger types: a ceiling per network, so registration cannot be used to spam.
    if (mailOn && peekAddr('mail-ip:' + ctx.ip) >= 30) throw new U.HttpError(429, 'Z téhle sítě teď odešlo moc e-mailů. Zkus to za hodinu.');
    const cls = db.get('SELECT * FROM classes WHERE id = ? AND archived = 0', classId);
    if (!cls) throw U.bad('Vyber třídu.');
    if (cls.auto_reject) throw U.bad(`Třída ${cls.name} je už kompletní a další žádosti automaticky zamítá. Napiš správci třídy.`);
    // Always hash, so the response time does not tell a stranger whether the address already has an account.
    const hash = await withHashSlot(() => U.hashPasswordAsync(pw), 'ip:' + ctx.ip);
    const existing = db.get('SELECT id FROM users WHERE email = ?', email);
    if (existing) {
      // Do not reveal to a stranger that the address is taken. With e-mail on, quietly let the real owner know
      // and answer exactly like a fresh sign-up (the client shows "check your mailbox"); no session is created.
      limitedAddr('reg:' + ctx.ip, Infinity, 3600000);
      if (mailOn) {
        if (!limited('reg-exists:' + existing.id, 1, 3600000)) {
          limitedAddr('mail-ip:' + ctx.ip, Infinity, 3600000);
          sendMail(email, 'Někdo zadal tvůj e-mail při registraci do Classradaru',
            'Ahoj,\n\nněkdo se zkusil zaregistrovat do Classradaru s tvým e-mailem. Účet s touto adresou už existuje.\n\n' +
            'Pokud jsi to byl ty, stačí se přihlásit (nebo si přes „Zapomněl jsi heslo?“ nastav nové heslo). Pokud ne, nemusíš nic dělat.');
        }
        return { ok: true };
      }
      throw U.bad('Účet s tímto e-mailem už existuje. Přihlas se.');
    }
    const user = db.tx(() => {
      if (db.get('SELECT 1 FROM users WHERE email = ?', email)) throw U.bad('Účet s tímto e-mailem už existuje. Přihlas se.');
      // With e-mail on, the class sees the request only after the address is confirmed.
      const id = Number(db.run("INSERT INTO users(email, name, pass_hash, role, cal_token, email_unverified, want_class, terms_ver, terms_at) VALUES(?, ?, ?, 'student', ?, ?, ?, ?, datetime('now'))",
        email, name, hash, U.token(18), mailOn ? 1 : 0, mailOn ? classId : null, U.TERMS_VERSION).lastInsertRowid);
      S.audit && S.audit({ id }, { target: id, text: `při registraci přijímá upozornění a podmínky (verze ${U.TERMS_VERSION}) a potvrzuje 18+ nebo souhlas zákonného zástupce` });
      const u = db.get('SELECT * FROM users WHERE id = ?', id);
      if (!mailOn) requestMembership(u, classId);
      return u;
    });
    limitedAddr('reg:' + ctx.ip, Infinity, 3600000);
    if (mailOn) { limited('verify-mail:' + user.id, Infinity, 3600000); limitedAddr('mail-ip:' + ctx.ip, Infinity, 3600000); sendVerifyMail(user); }
    startSession(ctx, user.id);
    return { ok: true };
  });

  // Confirming the address. The page asks for a click first, so mail scanners that open links do not confirm it.
  r.post('/api/verify/:token', ctx => {
    if (limitedAddr('link:' + ctx.ip, 30, 600000)) throw new U.HttpError(429, 'Moc pokusů. Zkus to za 10 minut.');
    const h = U.sha256(ctx.params.token);
    const l = db.get("SELECT l.*, u.email FROM links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.kind = 'verify' AND l.used_at IS NULL AND l.expires_at > datetime('now') AND u.disabled = 0 AND u.delete_requested_at IS NULL", h);
    if (!l) throw U.notFound('Odkaz už neplatí. Přihlas se a nech si poslat nový.');
    db.tx(() => {
      if (!db.run("UPDATE links SET used_at = datetime('now') WHERE token_hash = ? AND used_at IS NULL", h).changes) throw U.notFound('Odkaz už neplatí. Přihlas se a nech si poslat nový.');
      markVerified(l.user_id);
      S.audit && S.audit({ id: l.user_id }, { target: l.user_id, text: 'potvrzuje svůj e-mail' });
    });
    const mine = !!ctx.user && ctx.user.id === l.user_id;
    const m = db.get("SELECT c.name FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.status = 'pending' LIMIT 1", l.user_id);
    return { ok: true, loggedIn: mine, className: m ? m.name : null };
  });

  r.post('/api/me/verify-resend', ctx => {
    const u = access.requireUser(ctx);
    if (!S.needsVerify(u)) return { ok: true, already: true };
    if (limited('verify-mail:' + u.id, 4, 3600000)) throw new U.HttpError(429, 'Odkaz už odešel několikrát. Zkontroluj spam a zkus to za hodinu.');
    if (limitedAddr('mail-ip:' + ctx.ip, 30, 3600000)) throw new U.HttpError(429, 'Z téhle sítě teď odešlo moc e-mailů. Zkus to za hodinu.');
    sendVerifyMail(u);
    return { ok: true };
  });

  // A typo in the address at registration: until it is confirmed, the student may fix it.
  r.post('/api/me/email', ctx => {
    const u = access.requireUser(ctx);
    if (!S.needsVerify(u)) throw U.bad('E-mail jde opravit jen před jeho potvrzením. Jinak napiš správci.');
    const email = U.email(ctx.body.email);
    if (email === u.email) return { ok: true };
    if (!domainAllowed(email)) throw U.bad('Použij svůj školní e-mail.');
    if (limited('email-fix:' + u.id, 3, 86400000)) throw new U.HttpError(429, 'E-mail jde opravit nejvýš třikrát za den.');
    if (db.get('SELECT 1 FROM users WHERE email = ?', email)) throw U.bad('Účet s tímto e-mailem už existuje. Přihlas se do něj.');
    db.run('UPDATE users SET email = ? WHERE id = ?', email, u.id);
    db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", u.id);   // nothing sent to the old address works
    limited('verify-mail:' + u.id, Infinity, 3600000);
    sendVerifyMail({ ...u, email });
    return { ok: true };
  });

  // Forgotten password: the same answer whether the account exists or not, and the e-mail leaves in the
  // background, so neither the text nor the response time tells which addresses have an account.
  r.post('/api/forgot', ctx => {
    if (!mailOn) throw U.bad('Obnovu hesla e-mailem tahle škola nemá zapnutou. Napiš správci třídy, pošle ti odkaz.');
    const email = U.email(ctx.body.email);
    if (limitedAddr('forgot:' + ctx.ip, 20, 3600000)) throw new U.HttpError(429, 'Moc žádostí z téhle sítě. Zkus to za hodinu.');
    const answer = { ok: true };
    // One e-mail per address per 5 minutes, silently: nobody can flood a mailbox through this form, and nobody
    // can use up the owner's attempts for long (a counter per hour could be drained by an outsider).
    if (limitedAddr('forgot-mail:' + email, 1, 300000)) return answer;
    if (limitedAddr('mail-ip:' + ctx.ip, 30, 3600000)) return answer;
    const u = db.get('SELECT * FROM users WHERE email = ? AND disabled = 0 AND delete_requested_at IS NULL', email);
    if (!u) return answer;
    const url = S.makeLink(u.id, u.pass_hash ? 'reset' : 'setup', null, 2);
    sendMail(u.email, 'Nové heslo do Classradaru',
      `Ahoj,\n\nněkdo (nejspíš ty) požádal o nové heslo k Classradaru. Nastavíš ho tady:\n\n${url}\n\n` +
      'Odkaz platí 2 hodiny a jde použít jen jednou. Pokud jsi o nové heslo nežádal ty, nic nedělej, tvoje současné heslo dál platí.');
    return answer;
  });

  r.post('/api/login', async ctx => {
    const email = typeof ctx.body.email === 'string' ? ctx.body.email.trim().toLowerCase().slice(0, 254) : '';
    const pw = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, 200) : '';
    const u = db.get('SELECT * FROM users WHERE email = ?', email);
    const known = !!u && knownDevice(ctx, u.id);
    const pair = 'login-pair:' + ctx.ip + '|' + email;
    if (known) {
      // A browser that logged in to this account before is not held back by what others do from the same
      // school address; it has its own limit per account instead.
      if (limited('login-known:' + u.id, 30, 600000)) throw new U.HttpError(429, 'Moc pokusů o přihlášení. Zkus to za 10 minut.');
    } else {
      // All attempts per address: only protects the hashing queue, so it is high (a whole school shares one address).
      if (limitedAddr('login-all:' + ctx.ip, L.loginsPer10Min, 600000)) throw new U.HttpError(429, 'Moc pokusů o přihlášení z téhle sítě. Zkus to za 10 minut.');
      // Wrong passwords for one account from one address.
      if (peekAddr(pair) >= 8) throw new U.HttpError(429, 'Moc špatných pokusů. Zkus to za 10 minut.');
      // Wrong passwords from one address for any accounts (somebody trying many accounts).
      if (peekAddr('login-ipfail:' + ctx.ip) >= L.loginFailsPer10Min) {
        throw new U.HttpError(429, 'Z téhle sítě přišlo moc špatných přihlášení. Zkus to za 10 minut, nebo z prohlížeče, kde už jsi přihlášený byl.');
      }
      // Wrong passwords for one account from anywhere (somebody guessing it from many addresses): the account is
      // not locked, guesses are only slowed down to one per 15 seconds. Known devices are not slowed at all.
      if (peekAddr('login-fail:' + email) >= 100 && limitedAddr('login-slow:' + email, 1, 15000)) {
        throw new U.HttpError(429, 'Na tenhle účet teď míří moc špatných pokusů. Zkus to za chvíli znovu, nebo z prohlížeče, kde už jsi přihlášený byl.');
      }
    }
    // Same work for unknown accounts, so the response time does not reveal which e-mails exist.
    const good = await withHashSlot(() => U.verifyPasswordAsync(pw, (u && u.pass_hash) || DUMMY_HASH), 'ip:' + ctx.ip);
    if (!u || !u.pass_hash || !good) {
      limitedAddr(pair, Infinity, 600000);
      limitedAddr('login-ipfail:' + ctx.ip, Infinity, 600000);
      limitedAddr('login-fail:' + email, Infinity, 3600000);
      throw U.bad('E-mail nebo heslo nesedí.');
    }
    if (u.disabled) throw U.bad('Tento účet je vypnutý. Napiš správci.');
    if (U.needsRehash(u.pass_hash)) {
      const nh = await withHashSlot(() => U.hashPasswordAsync(pw), 'ip:' + ctx.ip).catch(() => null);
      if (nh) db.run('UPDATE users SET pass_hash = ? WHERE id = ? AND pass_hash = ?', nh, u.id, u.pass_hash);
    }
    startSession(ctx, u.id);
    return { ok: true };
  });

  r.post('/api/logout', ctx => {
    if (ctx.user) {
      db.run('DELETE FROM sessions WHERE token_hash = ?', ctx.user.sessionHash);
      db.run('DELETE FROM push_subs WHERE session_hash = ?', ctx.user.sessionHash);   // even if the browser could not report it
      if (typeof ctx.body.endpoint === 'string') db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', ctx.body.endpoint, ctx.user.id);
    }
    ctx.setCookie(`${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    ctx.setCookie(`${DEVICE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });

  // One-time links (password reset by a class admin, account setup for teachers).
  r.get('/api/link/:token', ctx => {
    if (limitedAddr('link:' + ctx.ip, 30, 600000)) throw new U.HttpError(429, 'Moc pokusů. Zkus to za 10 minut.');
    // A link of a switched-off account shows nothing (same answer as a link that never existed).
    const l = db.get("SELECT l.*, u.name, u.email FROM links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.kind IN ('reset','setup') AND l.used_at IS NULL AND l.expires_at > datetime('now') AND u.disabled = 0 AND u.delete_requested_at IS NULL", U.sha256(ctx.params.token));
    if (!l) throw U.notFound('Odkaz už neplatí. Požádej o nový.');
    return { name: l.name, email: l.email, kind: l.kind };
  });
  r.post('/api/link/:token', async ctx => {
    if (limitedAddr('link:' + ctx.ip, 20, 600000)) throw new U.HttpError(429, 'Moc pokusů. Zkus to za 10 minut.');
    const h = U.sha256(ctx.params.token);
    const l = db.get("SELECT l.* FROM links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.kind IN ('reset','setup') AND l.used_at IS NULL AND l.expires_at > datetime('now') AND u.disabled = 0 AND u.delete_requested_at IS NULL", h);
    if (!l) throw U.notFound('Odkaz už neplatí. Požádej o nový.');
    const pw = checkPassword(ctx.body.password);
    const hash = await withHashSlot(() => U.hashPasswordAsync(pw), 'ip:' + ctx.ip);
    db.tx(() => {
      // Claim the link atomically, so the same link cannot be used twice in parallel.
      const claimed = db.run("UPDATE links SET used_at = datetime('now') WHERE token_hash = ? AND used_at IS NULL", h).changes;
      if (!claimed) throw U.notFound('Odkaz už neplatí. Požádej o nový.');
      // New password: every other session, the calendar address and push subscriptions start fresh,
      // so whoever had the account before keeps nothing.
      db.run('UPDATE users SET pass_hash = ?, cal_token = ? WHERE id = ?', hash, U.token(18), l.user_id);
      db.run('DELETE FROM sessions WHERE user_id = ?', l.user_id);
      db.run('DELETE FROM push_subs WHERE user_id = ?', l.user_id);
      db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", l.user_id);
      // The link reached the person (by e-mail, or from whoever vouched for them), so the address counts as confirmed.
      markVerified(l.user_id);
      S.audit && S.audit({ id: l.user_id }, { target: l.user_id, text: l.kind === 'setup' ? 'nastavuje si heslo přes odkaz' : 'mění si heslo přes odkaz' });
    });
    startSession(ctx, l.user_id);
    return { ok: true };
  });

  S.makeLink = (userId, kind, createdBy, hours = 72) => {
    // Links made in the app for one account are limited, so nobody can pester a person with them.
    if (createdBy && limited('mklink:' + userId, 6, 3600000)) throw new U.HttpError(429, 'Pro tenhle účet už bylo za poslední hodinu vytvořeno moc odkazů. Zkus to později.');
    const t = U.token(24);
    // Only the newest link works; older unused ones are cancelled.
    db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND kind IN ('reset','setup') AND used_at IS NULL", userId);
    // The account owner is told, so a link made behind their back does not go unnoticed. Repeats update the
    // same notification instead of adding new ones.
    if (createdBy && createdBy !== userId) {
      const by = db.get('SELECT name FROM users WHERE id = ?', createdBy);
      S.notifyGrouped(userId, 'link', by ? { id: createdBy, name: by.name } : null,
        a => `${a[0] || 'Správce'} vytvořil odkaz na nastavení tvého hesla. Pokud o tom nevíš, napiš mu.`, '');
    }
    db.run(`INSERT INTO links(token_hash, user_id, kind, created_by, expires_at) VALUES(?, ?, ?, ?, datetime('now', '+${hours} hours'))`, U.sha256(t), userId, kind, createdBy);
    const url = `${config.publicUrl}/#/odkaz/${t}`;
    // With e-mail on, a link made by an admin also goes straight to the person's own address.
    if (createdBy && mailOn) {
      const u = db.get('SELECT name, email FROM users WHERE id = ?', userId);
      const by = db.get('SELECT name FROM users WHERE id = ?', createdBy);
      const valid = hours >= 48 ? `${Math.round(hours / 24)} dní` : `${hours} hodin`;
      if (u) sendMail(u.email, kind === 'setup' ? 'Tvůj účet v Classradaru' : 'Nové heslo do Classradaru',
        (kind === 'setup'
          ? `Dobrý den,\n\n${by ? by.name : 'správce'} pro vás v Classradaru${config.schoolName ? ` (${config.schoolName})` : ''} připravil účet. Heslo si nastavíte tady:\n\n`
          : `Ahoj ${u.name},\n\n${by ? by.name : 'správce'} ti poslal odkaz na nové heslo do Classradaru:\n\n`) +
        `${url}\n\nOdkaz platí ${valid} a jde použít jen jednou.`);
    }
    return url;
  };

  // --- Me ---

  r.get('/api/me', ctx => {
    const u = ctx.user;
    if (!u) return { user: null, mail: mailInfo(), site: siteInfo() };
    const memberships = db.all(`SELECT m.class_id AS classId, c.name AS className, m.role, m.status FROM memberships m
      JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.status IN ('approved','pending') AND c.archived = 0 ORDER BY c.sort, c.name`, u.id);
    const teacherClasses = u.role === 'teacher'
      ? db.all('SELECT c.id, c.name FROM class_teachers t JOIN classes c ON c.id = t.class_id WHERE t.teacher_id = ? AND c.archived = 0 ORDER BY c.sort, c.name', u.id)
      : [];
    if (!u.cal_token) { u.cal_token = U.token(18); db.run('UPDATE users SET cal_token = ? WHERE id = ?', u.cal_token, u.id); }
    return {
      user: { id: u.id, name: u.name, email: u.email, role: u.role, consentStats: !!u.consent_stats, consentDecided: !!u.consent_at, pendingDeletion: u.delete_requested_at || null, emailUnverified: S.needsVerify(u), betaPending: !!config.beta && !u.delete_requested_at && u.beta_ack !== config.beta, termsPending: !u.delete_requested_at && u.terms_ver !== U.TERMS_VERSION, termsAt: u.terms_at || null },
      memberships,
      teacherClasses,
      calUrl: u.delete_requested_at ? null : `${config.publicUrl}/cal/${u.cal_token}.ics`,
      unread: db.get(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0${shownNotes}`, u.id).n,
      vapidKey: S.push ? S.push.publicKey : null,
      school: S.schoolInfo(),
      today: U.todayPrague(),
      mail: mailInfo(),
      site: siteInfo()
    };
  });

  r.patch('/api/me', async ctx => {
    const u = access.requireUser(ctx);
    const b = ctx.body;
    if (b.name !== undefined) {
      const nn = U.personName(b.name);
      if (nn !== u.name) {
        if (limited('name:' + u.id, 3, 86400000)) throw new U.HttpError(429, 'Jméno jde změnit nejvýš třikrát za den.');
        db.run('UPDATE users SET name = ? WHERE id = ?', nn, u.id);
        S.audit(u, { target: u.id, text: `mění si jméno z „${u.name}“ na „${nn}“` });
      }
    }
    if (b.newPassword !== undefined) {
      const newPw = checkPassword(b.newPassword);
      if (!await S.verifyUserPassword(u, b.oldPassword)) throw U.bad('Současné heslo nesedí.');
      db.run('UPDATE users SET pass_hash = ? WHERE id = ?', await withHashSlot(() => U.hashPasswordAsync(newPw), 'u:' + u.id), u.id);
      S.dropOtherAccess(u.id, u.sessionHash);
      markDevice(ctx, u.id);   // this browser stays a known device under the new password
    }
    return { ok: true };
  });

  r.post('/api/me/request', ctx => {
    const u = access.requireUser(ctx);
    if (S.needsVerify(u)) throw U.forbidden('Nejdřív potvrď svůj e-mail odkazem, který ti přišel.');
    requestMembership(u, U.int(ctx.body.classId, { min: 1, field: 'Třída' }));
    return { ok: true };
  });

  r.post('/api/me/calendar-reset', ctx => {
    const u = access.requireUser(ctx);
    db.run('UPDATE users SET cal_token = ? WHERE id = ?', U.token(18), u.id);
    return { ok: true };
  });

  r.post('/api/me/logout-all', ctx => {
    const u = access.requireUser(ctx);
    S.dropOtherAccess(u.id, u.sessionHash);
    return { ok: true };
  });

  // --- Notifications ---

  r.get('/api/notifications', ctx => {
    const u = access.requireUser(ctx);
    return { items: db.all(`SELECT id, at, text, link, read FROM notifications WHERE user_id = ?${shownNotes} ORDER BY id DESC LIMIT 50`, u.id) };
  });
  r.post('/api/notifications/read', ctx => {
    const u = access.requireUser(ctx);
    db.run('UPDATE notifications SET read = 1 WHERE user_id = ?', u.id);
    return { ok: true };
  });

  r.post('/api/push/subscribe', ctx => {
    const u = access.requireUser(ctx);
    const s = ctx.body || {};
    const endpoint = U.str(s.endpoint, { max: 1000, min: 10, field: 'Endpoint' });
    let host = '';
    try { const p = new URL(endpoint); if (p.protocol === 'https:') host = p.hostname; } catch {}
    if (!PUSH_HOSTS.test(host) || /@/.test(endpoint.split('/')[2] || '')) throw U.bad('Neznámá služba upozornění.');
    const owner = db.get('SELECT user_id FROM push_subs WHERE endpoint = ?', endpoint);
    if (!owner && db.get('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?', u.id).n >= 10) {
      db.run('DELETE FROM push_subs WHERE endpoint = (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY created_at LIMIT 1)', u.id);
    }
    const p256dh = U.str(s.keys && s.keys.p256dh, { max: 200, min: 10, field: 'Klíč' });
    const auth = U.str(s.keys && s.keys.auth, { max: 100, min: 8, field: 'Klíč' });
    db.run('INSERT INTO push_subs(endpoint, user_id, p256dh, auth, session_hash) VALUES(?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, session_hash = excluded.session_hash', endpoint, u.id, p256dh, auth, u.sessionHash);
    return { ok: true };
  });
  r.post('/api/push/unsubscribe', ctx => {
    const u = access.requireUser(ctx);
    db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', String(ctx.body.endpoint || ''), u.id);
    return { ok: true };
  });
  r.post('/api/push/test', async ctx => {
    const u = access.requireUser(ctx);
    if (limited('pushtest:' + u.id, 5, 3600000)) throw new U.HttpError(429, 'Zkušebních upozornění už bylo dost. Zkus to za hodinu.');
    const n = await S.pushTo([u.id], { title: 'Classradar', body: 'Upozornění fungují.', url: '/' });
    return { sent: n };
  });
}

module.exports = { register };
