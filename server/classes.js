'use strict';
const U = require('./util');

const DEFAULT_SUBJECTS = [
  ['ČJ', 'Čeština'], ['M', 'Matematika'], ['ANJ', 'Angličtina'], ['NEJ', 'Němčina'], ['FRJ', 'Francouzština'],
  ['ŠJ', 'Španělština'], ['RJ', 'Ruština'], ['F', 'Fyzika'], ['CH', 'Chemie'], ['BI', 'Biologie'], ['ZE', 'Zeměpis'],
  ['D', 'Dějepis'], ['ZSV', 'Společenské vědy'], ['INF', 'Informatika'], ['HV', 'Hudební výchova'],
  ['VV', 'Výtvarná výchova'], ['TV', 'Tělocvik']
];

function register(r, S) {
  const { db, access } = S;

  function people(classId) {
    return db.all(`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.class_id = ? AND m.status = 'approved' AND u.disabled = 0 AND u.delete_requested_at IS NULL ORDER BY u.name COLLATE NOCASE`, classId);
  }

  function classData(u, classId) {
    const a = access.classAccess(u, classId);
    if (!a.structure && !a.teacherView) throw U.forbidden();
    const out = {
      class: { id: a.cls.id, name: a.cls.name, autoReject: !!a.cls.auto_reject },
      access: { role: a.role, member: a.member, manage: a.manage, classAdmin: a.classAdmin, teacherView: a.teacherView, teacher: a.teacher, school: a.school },
      subjects: db.all(`SELECT s.code, s.name, s.teacher_id AS teacherId, ${S.nameSql('t')} AS teacherName FROM subjects s LEFT JOIN users t ON t.id = s.teacher_id AND t.role = 'teacher'
        WHERE s.class_id = ? ORDER BY s.name COLLATE NOCASE`, classId),
      groups: db.all('SELECT id, code, subject FROM groups WHERE class_id = ? AND archived = 0 ORDER BY code', classId),
      timetable: db.all(`SELECT t.id, t.day, t.hour, t.subject, t.group_id AS groupId, t.teacher_id AS teacherId,
        CASE WHEN tu.delete_requested_at IS NOT NULL THEN '${S.PLACEHOLDER}' ELSE COALESCE(NULLIF(t.teacher_name, ''), tu.name, '') END AS teacherName, t.parity FROM timetable t
        LEFT JOIN users tu ON tu.id = t.teacher_id WHERE t.class_id = ? ORDER BY t.day, t.hour`, classId),
      memberCount: db.get("SELECT COUNT(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.status = 'approved' AND u.disabled = 0 AND u.delete_requested_at IS NULL", classId).n,
      allowedTeachers: db.all(`SELECT u.id, ${S.nameSql('u')} AS name FROM class_teachers t JOIN users u ON u.id = t.teacher_id
        WHERE t.class_id = ? ORDER BY u.name COLLATE NOCASE`, classId)
    };
    if (a.member) {
      out.myGroups = db.all(`SELECT g.id FROM user_groups ug JOIN groups g ON g.id = ug.group_id WHERE ug.user_id = ? AND g.class_id = ?`, u.id, classId).map(x => x.id);
      out.people = people(classId);
    }
    if (a.manage) {
      out.members = db.all(`SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.class_id = ? AND m.status = 'approved' AND u.delete_requested_at IS NULL ORDER BY CASE m.role WHEN 'admin' THEN 0 WHEN 'deputy' THEN 1 ELSE 2 END, u.name COLLATE NOCASE`, classId);
      out.requests = db.all(`SELECT u.id, u.name, u.email, m.created_at AS at FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.class_id = ? AND m.status = 'pending' AND u.delete_requested_at IS NULL ORDER BY m.created_at`, classId);
      out.allTeachers = db.all("SELECT id, name FROM users WHERE role = 'teacher' AND disabled = 0 AND delete_requested_at IS NULL ORDER BY name COLLATE NOCASE");
    }
    return out;
  }
  S.classData = classData;

  r.get('/api/classes/:id', ctx => classData(access.requireUser(ctx), U.int(ctx.params.id, { min: 1 })));

  function manageable(ctx) {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    const a = access.classAccess(u, classId);
    if (!a.manage) throw U.forbidden('Tohle může jen správce třídy.');
    return { u, classId, a };
  }

  r.patch('/api/classes/:id', ctx => {
    const { classId } = manageable(ctx);
    if (ctx.body.autoReject !== undefined) db.run('UPDATE classes SET auto_reject = ? WHERE id = ?', ctx.body.autoReject ? 1 : 0, classId);
    return { ok: true };
  });

  // --- Members ---

  r.post('/api/classes/:id/members/:uid/:action', ctx => {
    const { u, classId, a } = manageable(ctx);
    const uid = U.int(ctx.params.uid, { min: 1 });
    const action = U.oneOf(ctx.params.action, ['approve', 'reject', 'remove', 'role', 'reset-link'], 'Akce');
    const m = db.get('SELECT * FROM memberships WHERE user_id = ? AND class_id = ?', uid, classId);
    if (!m) throw U.notFound('Tenhle člověk ve třídě není.');
    const target = db.get('SELECT * FROM users WHERE id = ?', uid);
    // Nobody manages their own membership, and accounts that cannot be members are never let in.
    if (uid === u.id && action !== 'role') throw U.bad('Tohle si sám sobě udělat nemůžeš. Požádej jiného správce.');
    // An account waiting for deletion is out of the class's reach (its name is hidden, no links are made for it).
    if (target && target.delete_requested_at) throw U.notFound('Tenhle člověk ve třídě není.');
    if (action === 'approve' || action === 'reject') {
      if (m.status !== 'pending') throw U.bad('Žádost už je vyřízená.');
      if (action === 'approve' && !access.canBeMember(target)) throw U.forbidden('Vyučující a školní admini nemůžou být členy třídy.');
      // Once a class has members, requests are decided by the class, not by the school admin (otherwise a school
      // admin could demote the class admin and let in a second account of their own). In a class whose managers
      // left, the school admin first makes an existing member the class admin.
      if (!a.classAdmin && db.get("SELECT 1 FROM memberships WHERE class_id = ? AND status = 'approved' AND user_id != ?", classId, uid)) {
        throw U.forbidden('Žádosti v této třídě vyřizuje její správce. Když třída správce nemá, udělejte správcem někoho z jejích členů.');
      }
      db.run("UPDATE memberships SET status = ?, decided_by = ?, decided_at = datetime('now') WHERE user_id = ? AND class_id = ?",
        action === 'approve' ? 'approved' : 'rejected', u.id, uid, classId);
      if (action === 'approve') S.notify([uid], `Jsi ve třídě ${a.cls.name}. Vítej!`, `#/prehled`);
      S.audit(u, { target: uid, classId, text: 'třída ' + a.cls.name + ': ' + (action === 'approve' ? 'přijímá žádost' : 'odmítá žádost') });
      return { ok: true };
    }
    if (m.status !== 'approved') throw U.bad('Tenhle člověk ve třídě není.');
    const RANK = { member: 0, deputy: 1, admin: 2 };
    // Inside a class everything goes strictly downward: a deputy manages members, a class admin manages
    // members and deputies. Other class admins are handled by the school admin.
    const above = !a.classAdmin ? a.school : RANK[a.role] > RANK[m.role];
    // School rights never reach the owner (the owner is managed only on the server).
    if (!a.classAdmin && a.school && target.role === 'owner' && u.role !== 'owner' && uid !== u.id) throw U.forbidden('Hlavního správce jde měnit jen příkazem na serveru.');
    if (action === 'remove') {
      if (uid === u.id) throw U.bad('Sebe odebrat nemůžeš.');
      if (!above) throw U.forbidden(m.role === 'admin' ? 'Správce třídy může odebrat jen školní admin.' : 'Zástupce může odebrat jen správce třídy.');
      db.run("UPDATE memberships SET status = 'removed', role = 'member', decided_by = ?, decided_at = datetime('now') WHERE user_id = ? AND class_id = ?", u.id, uid, classId);
      S.audit(u, { target: uid, classId, text: 'odebírá ze třídy ' + a.cls.name });
      return { ok: true };
    }
    if (action === 'role') {
      const role = U.oneOf(ctx.body.role, ['admin', 'deputy', 'member'], 'Role');
      if (!a.school && a.role !== 'admin') throw U.forbidden('Role mění jen správce třídy.');
      // Stepping down yourself is fine (unless you are the last class admin); demoting another admin is not.
      if (uid !== u.id && !above) throw U.forbidden('Roli jiného správce třídy mění jen školní admin.');
      if (uid === u.id && RANK[role] > RANK[m.role]) throw U.forbidden();
      if (uid === u.id && role !== 'admin' && !a.school) {
        const admins = db.get("SELECT COUNT(*) AS n FROM memberships WHERE class_id = ? AND status = 'approved' AND role = 'admin'", classId).n;
        if (admins <= 1) throw U.bad('Třída musí mít správce. Nejdřív předej správu někomu jinému.');
      }
      db.run('UPDATE memberships SET role = ? WHERE user_id = ? AND class_id = ?', role, uid, classId);
      if (role !== m.role) S.audit(u, { target: uid, classId, text: 'třída ' + a.cls.name + ': ' + { admin: 'správce třídy', deputy: 'zástupce', member: 'člen' }[m.role] + ' na ' + { admin: 'správce třídy', deputy: 'zástupce', member: 'člen' }[role] });
      return { ok: true };
    }
    if (action === 'reset-link') {
      // Class-level password links only for students. Teachers and admins go through the school admin.
      if (target.role !== 'student') throw U.forbidden('Heslo vyučujícího nebo správce aplikace obnovuje školní admin.');
      if (!a.school) {
        // Strictly downward: a deputy only for members, a class admin for members and deputies.
        // Another class admin's password is renewed by the school admin.
        const rank = { member: 0, deputy: 1, admin: 2 };
        if (a.role === 'deputy' && m.role !== 'member') throw U.forbidden('Zástupce může poslat odkaz jen běžnému členovi.');
        if (rank[m.role] >= rank[a.role]) throw U.forbidden('Odkaz pro dalšího správce třídy pošle školní admin.');
        const other = db.get("SELECT 1 FROM memberships WHERE user_id = ? AND class_id != ? AND status = 'approved'", uid, classId);
        if (other) throw U.forbidden('Tenhle člověk je i v jiné třídě. Odkaz mu pošle školní admin.');
      }
      const url = S.makeLink(uid, 'reset', u.id, 72);
      S.audit(u, { target: uid, classId, text: 'vytváří odkaz na nové heslo' });
      return { url, name: target.name, mailed: S.mailOn };
    }
  });

  // --- Class history: everything that happened in the class (members only) ---
  r.get('/api/classes/:id/log', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    if (!access.membership(u, classId)) throw U.forbidden();
    const before = ctx.query.before ? String(ctx.query.before).slice(0, 19) : '9999-12-31 23:59:59';
    const entries = S.maskLog(db.all(`SELECT l.at, l.text, l.undone, l.user_id, l.ref_log, l.event_id, e.id AS eventId, e.subject, e.date, e.kind FROM event_log l JOIN events e ON e.id = l.event_id
      WHERE e.class_id = ? AND l.at < ? ORDER BY l.at DESC, l.id DESC LIMIT 100`, classId, before));
    // Membership changes, without password links (those are private to the person).
    const admin = db.all(`SELECT l.at, l.text, ${S.nameSql('a')} AS actor, ${S.nameSql('t')} AS target FROM admin_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users t ON t.id = l.target_id
      WHERE l.class_id = ? AND l.at < ? AND l.text NOT LIKE '%odkaz%' ORDER BY l.at DESC, l.id DESC LIMIT 100`, classId, before);
    const items = [
      ...entries.map(x => ({ at: x.at, text: x.text, undone: !!x.undone, eventId: x.eventId, subject: x.subject, date: x.date, kind: x.kind })),
      ...admin.map(x => ({ at: x.at, text: `${x.actor || 'Server'} ${x.text}${x.target ? ` (${x.target})` : ''}`, admin: true }))
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
    return { items, more: items.length === 100 };
  });

  // --- My groups ---

  r.put('/api/classes/:id/my-groups', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    if (!access.membership(u, classId)) throw U.forbidden();
    const ids = Array.isArray(ctx.body.groupIds) ? ctx.body.groupIds.map(x => U.int(x, { min: 1 })) : [];
    const valid = new Set(db.all('SELECT id FROM groups WHERE class_id = ? AND archived = 0', classId).map(g => g.id));
    db.tx(() => {
      db.run('DELETE FROM user_groups WHERE user_id = ? AND group_id IN (SELECT id FROM groups WHERE class_id = ?)', u.id, classId);
      ids.filter(i => valid.has(i)).forEach(i => db.run('INSERT OR IGNORE INTO user_groups(user_id, group_id) VALUES(?, ?)', u.id, i));
    });
    return { ok: true };
  });

  // --- Groups, subjects, timetable (class admin) ---

  r.post('/api/classes/:id/groups', ctx => {
    const { classId } = manageable(ctx);
    const code = U.str(ctx.body.code, { min: 1, max: 12, field: 'Název skupiny' });
    const subject = ctx.body.subject ? U.str(ctx.body.subject, { max: 12, field: 'Předmět' }) : null;
    if (db.get('SELECT 1 FROM groups WHERE class_id = ? AND code = ? AND archived = 0', classId, code)) throw U.bad('Skupina s tímhle názvem už existuje.');
    if (db.get('SELECT COUNT(*) AS n FROM groups WHERE class_id = ? AND archived = 0', classId).n >= 30) throw U.bad('Třída už má 30 skupin. Nepoužívané nejdřív odeberte.');
    const id = Number(db.run('INSERT INTO groups(class_id, code, subject) VALUES(?, ?, ?)', classId, code, subject).lastInsertRowid);
    return { id };
  });
  r.patch('/api/classes/:id/groups/:gid', ctx => {
    const { classId } = manageable(ctx);
    const gid = U.int(ctx.params.gid, { min: 1 });
    const g = db.get('SELECT * FROM groups WHERE id = ? AND class_id = ?', gid, classId);
    if (!g) throw U.notFound();
    if (ctx.body.archived !== undefined) db.run('UPDATE groups SET archived = ? WHERE id = ?', ctx.body.archived ? 1 : 0, gid);
    if (ctx.body.code !== undefined) db.run('UPDATE groups SET code = ? WHERE id = ?', U.str(ctx.body.code, { min: 1, max: 12, field: 'Název skupiny' }), gid);
    if (ctx.body.subject !== undefined) db.run('UPDATE groups SET subject = ? WHERE id = ?', ctx.body.subject ? U.str(ctx.body.subject, { max: 12 }) : null, gid);
    return { ok: true };
  });

  r.put('/api/classes/:id/subjects', ctx => {
    const { classId } = manageable(ctx);
    const list = Array.isArray(ctx.body.subjects) ? ctx.body.subjects : [];
    if (list.length > 60) throw U.bad('Moc předmětů.');
    const teachers = new Set(db.all("SELECT id FROM users WHERE role = 'teacher'").map(t => t.id));
    const clean = list.map(s => {
      const tid = U.int(s.teacherId, { min: 1, optional: true, field: 'Vyučující' });
      return { code: U.str(s.code, { min: 1, max: 12, field: 'Zkratka' }), name: U.str(s.name, { min: 1, max: 40, field: 'Název předmětu' }), teacherId: tid && teachers.has(tid) ? tid : null };
    });
    const codes = new Set();
    clean.forEach(s => { if (codes.has(s.code)) throw U.bad(`Zkratka ${s.code} je tam dvakrát.`); codes.add(s.code); });
    db.tx(() => {
      db.run('DELETE FROM subjects WHERE class_id = ?', classId);
      clean.forEach(s => db.run('INSERT INTO subjects(class_id, code, name, teacher_id) VALUES(?, ?, ?, ?)', classId, s.code, s.name, s.teacherId));
    });
    return { ok: true };
  });

  r.put('/api/classes/:id/timetable', ctx => {
    const { classId } = manageable(ctx);
    const slots = Array.isArray(ctx.body.slots) ? ctx.body.slots : [];
    if (slots.length > 200) throw U.bad('Moc hodin v rozvrhu.');
    const groups = new Set(db.all('SELECT id FROM groups WHERE class_id = ?', classId).map(g => g.id));
    const teachers = new Set(db.all("SELECT id FROM users WHERE role = 'teacher'").map(t => t.id));
    const clean = slots.map(s => {
      const groupId = U.int(s.groupId, { min: 1, optional: true });
      const teacherId = U.int(s.teacherId, { min: 1, optional: true });
      return {
        day: U.int(s.day, { min: 1, max: 5, field: 'Den' }),
        hour: U.int(s.hour, { min: 0, max: 10, field: 'Hodina' }),
        subject: U.str(s.subject, { min: 1, max: 12, field: 'Předmět' }),
        groupId: groupId && groups.has(groupId) ? groupId : null,
        teacherId: teacherId && teachers.has(teacherId) ? teacherId : null,
        teacherName: U.str(s.teacherName, { max: 60, field: 'Vyučující' }),
        parity: U.oneOf(s.parity || 'all', ['all', 'odd', 'even'], 'Týden')
      };
    });
    db.tx(() => {
      db.run('DELETE FROM timetable WHERE class_id = ?', classId);
      clean.forEach(s => db.run('INSERT INTO timetable(class_id, day, hour, subject, group_id, teacher_id, teacher_name, parity) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        classId, s.day, s.hour, s.subject, s.groupId, s.teacherId, s.teacherName, s.parity));
    });
    return { ok: true };
  });

  // --- Teacher visibility ---

  r.post('/api/classes/:id/teachers', ctx => {
    const { u, classId, a } = manageable(ctx);
    // Which teachers see the class's entries is decided by the class admin alone: not by a deputy
    // and not by the school admin.
    if (a.role !== 'admin') throw U.forbidden('Vyučující povoluje jen správce třídy.');
    const tid = U.int(ctx.body.teacherId, { min: 1, field: 'Vyučující' });
    const t = db.get("SELECT * FROM users WHERE id = ? AND role = 'teacher'", tid);
    if (!t) throw U.notFound('Vyučující neexistuje.');
    if (ctx.body.allowed) {
      // Only a real change is recorded and announced, so repeating the request does nothing.
      if (db.run('INSERT OR IGNORE INTO class_teachers(class_id, teacher_id, allowed_by) VALUES(?, ?, ?)', classId, tid, u.id).changes) {
        S.audit(u, { target: tid, classId, text: 'třída povoluje vyučujícímu své testy' });
        const cls = db.get('SELECT name FROM classes WHERE id = ?', classId);
        S.notify([tid], `Třída ${cls.name} ti zpřístupnila své testy`, '#/ucitel');
      }
    } else if (db.run('DELETE FROM class_teachers WHERE class_id = ? AND teacher_id = ?', classId, tid).changes) {
      S.audit(u, { target: tid, classId, text: 'třída ruší vyučujícímu přístup' });
    }
    return { ok: true };
  });
}

module.exports = { register, DEFAULT_SUBJECTS };
