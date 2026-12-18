'use strict';
const U = require('./util');
const { DEFAULT_SUBJECTS } = require('./classes');

const DEFAULT_BELLS = [
  ['07:10', '07:55'], ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
  ['11:50', '12:35'], ['12:45', '13:30'], ['13:40', '14:25'], ['14:35', '15:20'], ['15:30', '16:15'], ['16:20', '17:05']
];

function register(r, S) {
  const { db, access, config } = S;

  S.schoolInfo = () => ({
    name: db.setting('schoolName', config.schoolName || ''),
    bells: db.setting('bells', DEFAULT_BELLS),
    parityOffset: db.setting('parityOffset', 0),
    reminderHour: db.setting('reminderHour', 18),
    holidays: db.all('SELECT id, date_from AS "from", date_to AS "to", name FROM holidays ORDER BY date_from')
  });

  S.createClass = name => {
    const id = Number(db.run('INSERT INTO classes(name, sort) VALUES(?, ?)', name, classSort(name)).lastInsertRowid);
    DEFAULT_SUBJECTS.forEach(([code, n]) => db.run('INSERT INTO subjects(class_id, code, name) VALUES(?, ?, ?)', id, code, n));
    return id;
  };
  // "3.B" sorts by letter, then by year.
  function classSort(name) {
    const m = /^(\d+)\.?\s*([A-Za-z])/.exec(name);
    return m ? m[2].toUpperCase().charCodeAt(0) * 100 + Number(m[1]) : 9999;
  }

  function userByEmailOrId(b) {
    if (b.userId) return db.get('SELECT * FROM users WHERE id = ?', U.int(b.userId, { min: 1 }));
    return db.get('SELECT * FROM users WHERE email = ?', U.email(b.email));
  }

  r.get('/api/school', ctx => {
    const u = access.requireSchool(ctx);
    return {
      me: { role: u.role },
      backup: u.role === 'owner' ? { enabled: !!config.backupDir, lastOk: db.setting('lastBackupOk'), error: db.setting('lastBackupError') } : undefined,
      info: S.schoolInfo(),
      classes: db.all(`SELECT c.id, c.name, c.archived, c.auto_reject AS autoReject,
          (SELECT COUNT(*) FROM memberships m WHERE m.class_id = c.id AND m.status = 'approved') AS members,
          (SELECT COUNT(*) FROM memberships m WHERE m.class_id = c.id AND m.status = 'pending') AS pending,
          (SELECT group_concat(u.name, ', ') FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = c.id AND m.status = 'approved' AND m.role = 'admin') AS admins,
          (SELECT group_concat(u.name, ', ') FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = c.id AND m.status = 'approved' AND m.role = 'deputy') AS deputies
        FROM classes c ORDER BY c.archived, c.sort, c.name`),
      teachers: db.all(`SELECT u.id, u.name, u.email, u.disabled, (u.pass_hash IS NOT NULL) AS active,
          (SELECT group_concat(c.name, ', ') FROM class_teachers t JOIN classes c ON c.id = t.class_id WHERE t.teacher_id = u.id) AS classes
        FROM users u WHERE u.role = 'teacher' ORDER BY u.name COLLATE NOCASE`),
      admins: db.all("SELECT id, name, email, role FROM users WHERE role IN ('owner','school_admin') ORDER BY role DESC, name")
    };
  });

  r.post('/api/school/classes', ctx => {
    access.requireSchool(ctx);
    const name = U.str(ctx.body.name, { min: 1, max: 20, field: 'Název třídy' });
    if (db.get('SELECT 1 FROM classes WHERE name = ?', name)) throw U.bad('Třída s tímhle názvem už existuje.');
    const id = S.createClass(name);
    S.audit(ctx.user, { classId: id, text: 'zakládá třídu ' + name });
    return { id };
  });

  r.patch('/api/school/classes/:id', ctx => {
    access.requireSchool(ctx);
    const id = U.int(ctx.params.id, { min: 1 });
    const old = db.get('SELECT * FROM classes WHERE id = ?', id);
    if (!old) throw U.notFound();
    if (ctx.body.name !== undefined) {
      const name = U.str(ctx.body.name, { min: 1, max: 20, field: 'Název třídy' });
      if (db.get('SELECT 1 FROM classes WHERE name = ? AND id != ?', name, id)) throw U.bad('Třída s tímhle názvem už existuje.');
      db.run('UPDATE classes SET name = ?, sort = ? WHERE id = ?', name, classSort(name), id);
      if (name !== old.name) S.audit(ctx.user, { classId: id, text: 'přejmenovává třídu ' + old.name + ' na ' + name });
    }
    if (ctx.body.archived !== undefined && !!ctx.body.archived !== !!old.archived) {
      db.run('UPDATE classes SET archived = ? WHERE id = ?', ctx.body.archived ? 1 : 0, id);
      S.audit(ctx.user, { classId: id, text: (ctx.body.archived ? 'archivuje' : 'obnovuje z archivu') + ' třídu ' + old.name });
    }
    return { ok: true };
  });

  // Make someone class admin or deputy (adds them to the class if needed).
  r.post('/api/school/classes/:id/role', ctx => {
    const me = access.requireSchool(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    if (!db.get('SELECT 1 FROM classes WHERE id = ?', classId)) throw U.notFound();
    const role = U.oneOf(ctx.body.role, ['admin', 'deputy', 'member'], 'Role');
    const t = userByEmailOrId(ctx.body);
    if (!t) throw U.notFound('Účet s tímhle e-mailem neexistuje. Ať se nejdřív zaregistruje.');
    // Another owner is never changed from here; an owner may put themself into an empty class (see schoolSetClassRole).
    if ((t.role === 'owner' && t.id !== me.id) || (t.role === 'school_admin' && me.role !== 'owner')) throw U.forbidden();
    const cls = db.get('SELECT * FROM classes WHERE id = ?', classId);
    return S.schoolSetClassRole(me, t, cls, role);
  });

  r.post('/api/school/teachers', ctx => {
    const me = access.requireSchool(ctx);
    const name = U.personName(ctx.body.name);
    const email = U.email(ctx.body.email);
    const ex = db.get('SELECT * FROM users WHERE email = ?', email);
    let id;
    if (ex) {
      if (ex.role !== 'student' && ex.role !== 'teacher') throw U.bad('Tenhle účet už má jinou roli.');
      if (db.get("SELECT 1 FROM memberships WHERE user_id = ? AND status = 'approved'", ex.id)) throw U.bad('Tenhle účet je členem třídy. Vyučující nemůže být zároveň členem třídy.');
      if (ex.delete_requested_at) throw U.bad('Tenhle účet čeká na smazání. Až bude smazaný, můžete vyučujícího založit znovu.');
      id = ex.id;
      // A self-registered account may belong to someone else than the teacher: drop its password and sessions
      // first (the previous holder's traces are detached under their names, not under the teacher's new one).
      if (ex.role === 'student') S.resetCredentials(id);
      db.run("UPDATE users SET role = 'teacher', name = ? WHERE id = ?", name, ex.id);
      if (ex.role === 'student') db.run('DELETE FROM user_names WHERE user_id = ? AND name != ?', id, name);   // the new holder's only name
      S.audit(me, { target: id, text: 'mění existující účet na vyučujícího' + (ex.role === 'student' ? ' (původní heslo a přihlášení zrušeny)' : '') });
    } else {
      id = Number(db.run("INSERT INTO users(email, name, role, cal_token) VALUES(?, ?, 'teacher', ?)", email, name, U.token(18)).lastInsertRowid);
      S.audit(me, { target: id, text: 'zakládá účet vyučujícího' });
    }
    // A fresh setup link replaces any older unused one.
    db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", id);
    return { id, url: S.makeLink(id, 'setup', me.id, 24 * 14), mailed: S.mailOn };
  });

  r.put('/api/school/settings', ctx => {
    const me = access.requireSchool(ctx);
    const b = ctx.body;
    const LABEL = { name: 'název školy', parityOffset: 'lichý/sudý týden', reminderHour: 'čas připomínky', bells: 'zvonění', holidays: 'prázdniny' };
    const changed = Object.keys(LABEL).filter(k => b[k] !== undefined);
    if (changed.length) S.audit(me, { text: 'mění nastavení školy: ' + changed.map(k => LABEL[k]).join(', ') });
    if (b.name !== undefined) db.setSetting('schoolName', U.str(b.name, { max: 80, field: 'Název školy' }));
    if (b.parityOffset !== undefined) db.setSetting('parityOffset', b.parityOffset ? 1 : 0);
    if (b.reminderHour !== undefined) db.setSetting('reminderHour', U.int(b.reminderHour, { min: 12, max: 22, field: 'Čas připomínky' }));
    if (b.bells !== undefined) {
      if (!Array.isArray(b.bells) || b.bells.length > 11) throw U.bad('Neplatné zvonění.');
      const re = /^([01]\d|2[0-3]):[0-5]\d$/;
      b.bells.forEach(x => { if (!Array.isArray(x) || !re.test(x[0]) || !re.test(x[1])) throw U.bad('Časy zvonění piš jako 08:00.'); });
      db.setSetting('bells', b.bells);
    }
    if (b.holidays !== undefined) {
      if (!Array.isArray(b.holidays) || b.holidays.length > 60) throw U.bad('Neplatné prázdniny.');
      const clean = b.holidays.map(h => {
        if (!h || typeof h !== 'object') throw U.bad('Neplatné prázdniny.');
        const from = U.date(h.from, 'Začátek'), to = U.date(h.to || h.from, 'Konec');
        if (to < from) throw U.bad('Konec prázdnin je před začátkem.');
        return { from, to, name: U.str(h.name, { min: 1, max: 60, field: 'Název' }) };
      });
      db.tx(() => {
        db.run('DELETE FROM holidays');
        clean.forEach(h => db.run('INSERT INTO holidays(date_from, date_to, name) VALUES(?, ?, ?)', h.from, h.to, h.name));
      });
    }
    return { ok: true };
  });
}

module.exports = { register, DEFAULT_BELLS };
