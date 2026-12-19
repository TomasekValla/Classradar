'use strict';
// School > People: one place to see every account and its roles, change them, and see who changed what.
// The owner role is never changed here; it is managed only from the server command line (scripts/admin.js).
const U = require('./util');

const ROLE_NAME = { owner: 'hlavní správce', school_admin: 'školní admin', teacher: 'vyučující', student: 'student' };
const CLASS_ROLE_NAME = { admin: 'správce třídy', deputy: 'zástupce', member: 'člen' };

function register(r, S) {
  const { db, access } = S;

  // Every administrative change goes through here. actor = null means the server command line.
  S.audit = (actor, { target = null, classId = null, text }) => {
    db.run('INSERT INTO admin_log(actor_id, target_id, class_id, text) VALUES(?, ?, ?, ?)', actor ? actor.id : null, target, classId, text);
  };

  // A self-registered (student) account proves nothing about who holds it: anyone could have registered
  // the future teacher's e-mail. When such an account gets more rights, it changes hands: everything of the
  // previous holder is dropped (password, sessions, links, devices, calendar address, class memberships, votes,
  // notes, notifications, consent) and what they wrote is detached from the account, so the real person gets
  // an empty account and only the new setup link opens it.
  // keepMemberships = the same person keeps the account (an owner made on the server): only the access is renewed.
  S.resetCredentials = (userId, { keepMemberships = false } = {}) => {
    const u = db.get('SELECT * FROM users WHERE id = ?', userId);
    if (!u) return;
    db.run('UPDATE users SET pass_hash = NULL, cal_token = ? WHERE id = ?', U.token(18), userId);
    db.run('DELETE FROM sessions WHERE user_id = ?', userId);
    db.run('DELETE FROM push_subs WHERE user_id = ?', userId);
    db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", userId);
    if (keepMemberships) return;
    detachTraces(u);
    db.run('UPDATE event_log SET user_id = NULL WHERE user_id = ?', userId);
    db.run('UPDATE events SET created_by = NULL WHERE created_by = ?', userId);
    db.run('UPDATE series SET created_by = NULL WHERE created_by = ?', userId);
    db.run('UPDATE users SET consent_stats = 0, consent_at = NULL, delete_requested_at = NULL, terms_ver = NULL, terms_at = NULL, beta_ack = NULL WHERE id = ?', userId);
    db.run('DELETE FROM user_names WHERE user_id = ?', userId);
    db.run('INSERT OR IGNORE INTO user_names(user_id, name) SELECT id, name FROM users WHERE id = ?', userId);
  };

  // History lines always start with the name of the person who did the step. When a person is erased (or an
  // account changes hands), only that leading name is replaced, and only in lines known to be theirs by id.
  // Names are free text: one may equal an ordinary word or somebody else's name, so nothing is ever replaced
  // by searching the whole school's texts for a name.
  const PLACEHOLDER = 'Smazaný uživatel';
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Every name the account ever had (a rename must not leave the older one behind), longest first.
  const namesOf = u => [...new Set([u.name, ...db.all('SELECT name FROM user_names WHERE user_id = ?', u.id).map(x => x.name)])]
    .filter(n => n && n !== PLACEHOLDER).sort((a, b) => b.length - a.length);
  const leadWith = (names, t) => { for (const n of names) if (t.startsWith(n) && !/^[\p{L}\p{N}]/u.test(t.slice(n.length))) return PLACEHOLDER + t.slice(n.length); return t; };

  // An account waiting for deletion (14 days, can be cancelled) is hidden from everybody else at once: its name
  // is shown as the placeholder and it leaves member lists. Nothing is rewritten in the database, so cancelling
  // the deletion brings the name back. School management (People and roles) still sees the account, marked.
  S.PLACEHOLDER = PLACEHOLDER;
  S.pendingIds = () => new Set(db.all('SELECT id FROM users WHERE delete_requested_at IS NOT NULL').map(x => x.id));
  // SQL expression for the shown name of a joined users row (alias = the table alias in the query).
  S.nameSql = alias => `CASE WHEN ${alias}.delete_requested_at IS NULL THEN ${alias}.name ELSE '${PLACEHOLDER}' END`;
  // History lines read from event_log (with user_id and ref_log): the leading name of a hidden account is
  // replaced, and so is a quote of its line inside somebody else's line (found by ref_log, never by text search).
  S.maskLog = rows => {
    const hidden = S.pendingIds();
    if (!hidden.size || !rows.length) return rows;
    const names = new Map();
    const namesFor = id => { if (!names.has(id)) { const u = db.get('SELECT id, name FROM users WHERE id = ?', id); names.set(id, u ? namesOf(u) : []); } return names.get(id); };
    const refs = [...new Set(rows.filter(r => r.ref_log).map(r => r.ref_log))];
    const quoted = new Map(refs.length ? db.all('SELECT id, user_id, text FROM event_log WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(refs)).map(x => [x.id, x]) : []);
    // Older lines carry no ref_log: their quotes are matched like the erasure does it, by the exact text of a
    // hidden account's own line on the same entry.
    const legacyEvents = [...new Set(rows.filter(r => !r.ref_log && r.event_id && r.text.includes('„')).map(r => r.event_id))];
    const ownLines = new Map();
    if (legacyEvents.length) {
      for (const x of db.all('SELECT event_id, user_id, text FROM event_log WHERE event_id IN (SELECT value FROM json_each(?)) AND user_id IN (SELECT value FROM json_each(?))', JSON.stringify(legacyEvents), JSON.stringify([...hidden]))) {
        if (!ownLines.has(x.event_id)) ownLines.set(x.event_id, []);
        ownLines.get(x.event_id).push(x);
      }
    }
    return rows.map(r => {
      let text = r.text;
      if (hidden.has(r.user_id)) text = leadWith(namesFor(r.user_id), text);
      const q = r.ref_log && quoted.get(r.ref_log);
      if (q && hidden.has(q.user_id)) text = text.split('„' + q.text + '“').join('„' + leadWith(namesFor(q.user_id), q.text) + '“');
      if (!r.ref_log) for (const x of ownLines.get(r.event_id) || []) text = text.split('„' + x.text + '“').join('„' + leadWith(namesFor(x.user_id), x.text) + '“');
      return text === r.text ? r : { ...r, text };
    });
  };

  function detachTraces(u) {
    const names = namesOf(u);
    const lead = t => leadWith(names, t);
    // 1. Their own history lines.
    const own = db.all('SELECT id, event_id, text FROM event_log WHERE user_id = ?', u.id).map(r => ({ ...r, clean: lead(r.text) })).filter(r => r.clean !== r.text);
    for (const r of own) db.run('UPDATE event_log SET text = ? WHERE id = ?', r.clean, r.id);
    // 2. Lines of others that quote one of those lines ("X vrací zpět krok „Y vytváří test“"): found by the
    //    reference to the quoted line, or for older lines by the exact quoted text on the same entry.
    for (const r of own) {
      const q = '„' + r.text + '“';
      db.run('UPDATE event_log SET text = replace(text, ?, ?) WHERE (ref_log = ? OR (ref_log IS NULL AND event_id = ?)) AND instr(text, ?) > 0', q, '„' + r.clean + '“', r.id, r.event_id, q);
    }
    // 3. Other people's notifications about this person, marked by id when they were written.
    db.run('DELETE FROM notifications WHERE user_id != ? AND actor_ids IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(notifications.actor_ids) WHERE value = ?)', u.id, u.id);
    //    Older notifications carry no ids. They are removed only when they contain a full name (two words or
    //    more) that no other living account has or had. Teacher names typed into timetables are free text of the
    //    class and are never touched by text (only rows linked to the account by id, below).
    const taken = new Set(db.all("SELECT DISTINCT n.name FROM user_names n JOIN users x ON x.id = n.user_id WHERE n.user_id != ? AND x.email NOT LIKE 'deleted-%@invalid'", u.id).map(x => x.name));
    const safe = names.filter(n => /\S\s+\S/.test(n) && n.length >= 5 && !taken.has(n));
    if (safe.length) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${safe.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'u');
      for (const r of db.all(`SELECT id, text FROM notifications WHERE actor_ids IS NULL AND user_id != ? AND (${safe.map(() => 'instr(text, ?) > 0').join(' OR ')})`, u.id, ...safe)) {
        if (re.test(r.text)) db.run('DELETE FROM notifications WHERE id = ?', r.id);
      }
    }
    // 4. Their rename lines in the admin history hold the old and the new name.
    db.run("UPDATE admin_log SET text = 'mění si jméno' WHERE (target_id = ? OR actor_id = ?) AND text LIKE 'mění si jméno z „%'", u.id, u.id);
    // 5. What belongs to the person and nobody else needs.
    for (const t of ['sessions', 'links', 'notifications', 'push_subs', 'user_groups', 'votes', 'participants', 'oral_notes', 'usage_raw']) db.run(`DELETE FROM ${t} WHERE user_id = ?`, u.id);
    db.run("UPDATE timetable SET teacher_name = '' WHERE teacher_id = ?", u.id);
    db.run('UPDATE timetable SET teacher_id = NULL WHERE teacher_id = ?', u.id);
    db.run('UPDATE subjects SET teacher_id = NULL WHERE teacher_id = ?', u.id);
    db.run('DELETE FROM class_teachers WHERE teacher_id = ?', u.id);
    db.run("UPDATE memberships SET status = 'removed', role = 'member' WHERE user_id = ? AND status != 'removed'", u.id);
  }

  // Erasing a person (right to erasure, self-deletion after the grace period, admin delete-user):
  // name and e-mail are replaced, every access and personal trace is removed. Entries they wrote stay
  // for the class, without their name.
  S.eraseUser = userId => {
    const u = db.get('SELECT * FROM users WHERE id = ?', userId);
    if (!u) return;
    db.tx(() => {
      detachTraces(u);
      db.run(`UPDATE users SET name = ?, email = ?, pass_hash = NULL, cal_token = NULL, disabled = 1, last_login = NULL,
        delete_requested_at = NULL, consent_stats = 0, consent_at = NULL, terms_ver = NULL, terms_at = NULL, beta_ack = NULL,
        role = CASE role WHEN 'owner' THEN 'student' ELSE role END WHERE id = ?`,
        PLACEHOLDER, `deleted-${u.id}@invalid`, u.id);
      db.run('DELETE FROM user_names WHERE user_id = ?', u.id);
      S.audit(null, { target: u.id, text: 'maže osobní údaje účtu' });
    });
    // secure_delete zeroes the freed bytes in the database file, but in WAL mode the old name still sits in the
    // write-ahead log until a checkpoint. Flush and truncate it now, so an erased person is really gone from disk.
    try { db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* another reader holds the WAL; the next checkpoint clears it */ }
  };

  function person(id) {
    const u = db.get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw U.notFound('Účet neexistuje.');
    return u;
  }

  // Who may manage whom: nobody touches an owner in the app, only the owner manages school admins, nobody manages themselves.
  const erased = t => /^deleted-\d+@invalid$/.test(t.email);
  function canManage(actor, target) {
    if (target.id === actor.id) return false;
    if (erased(target)) return false;   // an erased account is final: never switched on or given a link again
    if (target.role === 'owner') return false;
    if (target.role === 'school_admin') return actor.role === 'owner';
    return true;
  }
  function requireManage(actor, target) {
    if (target.id === actor.id) throw U.bad('Sám sobě role a účet tady měnit nemůžete. Požádejte jiného správce.');
    if (erased(target)) throw U.forbidden('Účet je smazaný. Nejde ho znovu zapnout; založte nový.');
    if (!canManage(actor, target)) throw U.forbidden(target.role === 'owner' ? 'Hlavního správce jde měnit jen příkazem na serveru.' : 'Školní adminy spravuje jen hlavní správce.');
  }

  r.get('/api/school/people', ctx => {
    const me = access.requireSchool(ctx);
    const rows = db.all('SELECT id, name, email, role, disabled, pass_hash IS NOT NULL AS has_pw, last_login, created_at, delete_requested_at FROM users ORDER BY name COLLATE NOCASE');
    const mem = new Map();
    db.all(`SELECT m.user_id, m.role, m.status, c.id, c.name FROM memberships m JOIN classes c ON c.id = m.class_id
      WHERE m.status IN ('approved','pending') ORDER BY c.sort, c.name`).forEach(m => {
      if (!mem.has(m.user_id)) mem.set(m.user_id, []);
      mem.get(m.user_id).push({ id: m.id, name: m.name, role: m.role, status: m.status });
    });
    const sees = new Map();
    db.all('SELECT t.teacher_id, c.name FROM class_teachers t JOIN classes c ON c.id = t.class_id ORDER BY c.sort, c.name').forEach(t => {
      if (!sees.has(t.teacher_id)) sees.set(t.teacher_id, []);
      sees.get(t.teacher_id).push(t.name);
    });
    return {
      me: { id: me.id, role: me.role },
      classes: db.all('SELECT id, name FROM classes WHERE archived = 0 ORDER BY sort, name'),
      items: rows.map(u => ({
        id: u.id, name: u.name, email: u.email, role: u.role, disabled: !!u.disabled, hasPassword: !!u.has_pw,
        lastLogin: u.last_login, createdAt: u.created_at, pendingDeletion: u.delete_requested_at || null,
        classes: mem.get(u.id) || [], sees: sees.get(u.id) || [],
        manageable: canManage(me, u)
      }))
    };
  });

  r.get('/api/school/log', ctx => {
    access.requireSchool(ctx);
    const target = ctx.query.target ? U.int(ctx.query.target, { min: 1 }) : null;
    const limit = ctx.query.limit ? U.int(ctx.query.limit, { min: 1, max: 300, field: 'Počet' }) : 100;
    const rows = db.all(`SELECT l.id, l.at, l.text, a.name AS actor, t.name AS target, t.id AS target_id, c.name AS class
      FROM admin_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users t ON t.id = l.target_id LEFT JOIN classes c ON c.id = l.class_id
      ${target ? 'WHERE l.target_id = ?' : ''} ORDER BY l.id DESC LIMIT ?`, ...(target ? [target] : []), limit);
    return { items: rows.map(x => ({ id: x.id, at: x.at, text: x.text, actor: x.actor || 'Server (příkazová řádka)', target: x.target, targetId: x.target_id, className: x.class })) };
  });

  // Role in the school: school_admin (owner only), teacher, student.
  r.post('/api/school/people/:id/role', ctx => {
    const me = access.requireSchool(ctx);
    const t = person(U.int(ctx.params.id, { min: 1 }));
    requireManage(me, t);
    const role = U.oneOf(ctx.body.role, ['school_admin', 'teacher', 'student'], 'Role');
    if (t.delete_requested_at && role !== t.role) throw U.bad('Účet čeká na smazání. Roli mu nejde změnit, dokud žádost o smazání sám nezruší.');
    if (role === t.role) return { ok: true };
    if (role === 'school_admin' && me.role !== 'owner') throw U.forbidden('Školního admina jmenuje jen hlavní správce.');
    if ((role === 'teacher' || role === 'school_admin') && db.get("SELECT 1 FROM memberships WHERE user_id = ? AND status = 'approved'", t.id)) {
      throw U.bad('Je členem třídy. Vyučující ani školní admin nemůže být zároveň členem třídy, nejdřív ho ze třídy odeberte.');
    }
    // Raising a self-registered student account: the previous holder loses access, the real person gets a setup link.
    const elevateStudent = t.role === 'student' && role !== 'student';
    let url = null;
    db.tx(() => {
      db.run('UPDATE users SET role = ? WHERE id = ?', role, t.id);
      if (t.role === 'teacher' && role !== 'teacher') db.run('DELETE FROM class_teachers WHERE teacher_id = ?', t.id);
      if (elevateStudent) { S.resetCredentials(t.id); url = S.makeLink(t.id, 'setup', me.id, 24 * 14); }
      S.audit(me, { target: t.id, text: `mění roli: ${ROLE_NAME[t.role]} na ${ROLE_NAME[role]}${elevateStudent ? ' (původní heslo a přihlášení zrušeny, nový odkaz na nastavení účtu)' : ''}` });
    });
    S.notify([t.id], `Vaše role v Classradaru je teď: ${ROLE_NAME[role]}.`, '#/');
    return url ? { ok: true, url, name: t.name, kind: 'setup', mailed: S.mailOn } : { ok: true };
  });

  // Role in a class (students only): admin / deputy / member, or remove from the class.
  r.post('/api/school/people/:id/class', ctx => {
    const me = access.requireSchool(ctx);
    const t = person(U.int(ctx.params.id, { min: 1 }));
    requireManage(me, t);
    if (t.role !== 'student') throw U.bad('Do tříd patří jen studentské účty.');
    const classId = U.int(ctx.body.classId, { min: 1, field: 'Třída' });
    const cls = db.get('SELECT * FROM classes WHERE id = ?', classId);
    if (!cls) throw U.notFound('Třída neexistuje.');
    const role = U.oneOf(ctx.body.role, ['admin', 'deputy', 'member', 'remove'], 'Role');
    return S.schoolSetClassRole(me, t, cls, role);
  });

  // A school admin must not be able to put any account (e.g. their own second account) into a class and read it.
  // So: once a class has any members, a new member proposed by the school admin only becomes a pending request
  // that the class admin approves. Directly only in an empty class (to start it up). Demoting the class admin
  // first does not change that.
  // Changing the role of someone who already is a member gives the school admin no access, so it stays direct.
  S.schoolSetClassRole = (me, t, cls, role) => {
    const classId = cls.id;
    // The owner may also be a student of one class (a pupil who runs the app for their own class). They can
    // start an EMPTY class as its admin themself: there is nothing to read in it yet. A class that already has
    // members they join like anyone else, by a request its class admin approves.
    const selfOwner = t.id === me.id && me.role === 'owner';
    if (t.id === me.id && !selfOwner) throw U.bad('Sebe do třídy přidat nemůžete.');
    if (t.role !== 'student' && !selfOwner) throw U.bad('Do tříd patří jen studentské účty.');
    const before = db.get('SELECT * FROM memberships WHERE user_id = ? AND class_id = ?', t.id, classId);
    const isMember = before && before.status === 'approved';
    const hasAdmin = !!db.get("SELECT 1 FROM memberships WHERE class_id = ? AND status = 'approved' AND user_id != ?", classId, t.id);   // any members
    const managers = () => db.all("SELECT user_id FROM memberships WHERE class_id = ? AND status = 'approved' AND role IN ('admin','deputy') AND user_id != ?", classId, t.id).map(x => x.user_id);
    if (role === 'remove') {
      if (!before || before.status === 'removed' || before.status === 'rejected') return { ok: true };
      db.tx(() => {
        db.run("UPDATE memberships SET status = 'removed', role = 'member', decided_by = ?, decided_at = datetime('now') WHERE user_id = ? AND class_id = ?", me.id, t.id, classId);
        S.audit(me, { target: t.id, classId, text: `odebírá ze třídy ${cls.name}` });
      });
      S.notify(managers(), `Školní admin ${me.name} odebral ze třídy ${cls.name}: ${t.name}.`, '#/trida', [me.id, t.id]);
      S.notify([t.id], `Už nejste ve třídě ${cls.name}.`, '#/');
      return { ok: true };
    }
    if (selfOwner && !isMember && hasAdmin && role !== 'remove') throw U.bad('Ve třídě už jsou členové. Přidejte se žádostí o připojení, kterou schválí správce třídy.');
    if (!isMember && hasAdmin) {
      db.tx(() => {
        db.run(`INSERT INTO memberships(user_id, class_id, role, status) VALUES(?, ?, 'member', 'pending')
          ON CONFLICT(user_id, class_id) DO UPDATE SET role = 'member', status = 'pending', created_at = datetime('now'), decided_by = NULL, decided_at = NULL`, t.id, classId);
        S.audit(me, { target: t.id, classId, text: `navrhuje přidat do třídy ${cls.name} (čeká na správce třídy)` });
      });
      S.notify(managers(), `Školní admin ${me.name} navrhuje přidat do třídy ${cls.name}: ${t.name}. Schvalte to v žádostech, jen pokud ho znáte.`, '#/trida', [me.id, t.id]);
      return { ok: true, pending: true };
    }
    db.tx(() => {
      db.run(`INSERT INTO memberships(user_id, class_id, role, status, decided_by, decided_at) VALUES(?, ?, ?, 'approved', ?, datetime('now'))
        ON CONFLICT(user_id, class_id) DO UPDATE SET role = excluded.role, status = 'approved', decided_by = excluded.decided_by, decided_at = excluded.decided_at`, t.id, classId, role, me.id);
      const was = isMember ? CLASS_ROLE_NAME[before.role] : before && before.status === 'pending' ? 'čekal na schválení' : 'nebyl ve třídě';
      S.audit(me, { target: t.id, classId, text: `třída ${cls.name}: ${was} na ${CLASS_ROLE_NAME[role]}` });
    });
    // Everyone in the class learns that the school admin changed its membership.
    const everyone = db.all("SELECT user_id FROM memberships WHERE class_id = ? AND status = 'approved' AND user_id != ?", classId, t.id).map(x => x.user_id);
    S.notify(everyone, `Školní admin ${me.name} změnil ve třídě ${cls.name}: ${t.name} (${CLASS_ROLE_NAME[role]}).`, '#/trida', [me.id, t.id]);
    S.notify([t.id], `Ve třídě ${cls.name} jste teď: ${CLASS_ROLE_NAME[role]}.`, '#/');
    return { ok: true };
  };

  r.post('/api/school/people/:id/:action', ctx => {
    const me = access.requireSchool(ctx);
    const t = person(U.int(ctx.params.id, { min: 1 }));
    const action = U.oneOf(ctx.params.action, ['disable', 'enable', 'reset-link', 'logout-all'], 'Akce');
    requireManage(me, t);
    switch (action) {
      case 'disable':
        db.tx(() => { db.run('UPDATE users SET disabled = 1 WHERE id = ?', t.id); db.run('DELETE FROM sessions WHERE user_id = ?', t.id); db.run('DELETE FROM push_subs WHERE user_id = ?', t.id); db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", t.id); S.audit(me, { target: t.id, text: 'vypíná účet' }); });
        return { ok: true };
      case 'enable':
        db.tx(() => { db.run('UPDATE users SET disabled = 0 WHERE id = ?', t.id); S.audit(me, { target: t.id, text: 'zapíná účet' }); });
        return { ok: true };
      case 'logout-all':
        db.tx(() => { S.dropOtherAccess(t.id); S.audit(me, { target: t.id, text: 'odhlašuje ze všech zařízení' }); });
        return { ok: true };
      case 'reset-link': {
        // The person asked to be erased: nobody else may open the account (and cancel that) in the meantime.
        if (t.delete_requested_at) throw U.bad('Účet čeká na smazání. Odkaz se pro něj nedělá; zrušit smazání může jen jeho majitel, nebo správce příkazem na serveru.');
        const kind = t.pass_hash ? 'reset' : 'setup';
        const url = S.makeLink(t.id, kind, me.id, 72);
        S.audit(me, { target: t.id, text: kind === 'reset' ? 'vytváří odkaz na nové heslo' : 'vytváří odkaz na nastavení účtu' });
        return { url, name: t.name, kind, mailed: S.mailOn };
      }
    }
  });
}

module.exports = { register, ROLE_NAME };
