'use strict';
const { sha256, HttpError, forbidden, notFound } = require('./util');

const SESSION_COOKIE = 'cr_s';
const SESSION_DAYS = 180;
const SESSION_IDLE_DAYS = 60;

function makeAccess(db) {
  function userFromRequest(cookies) {
    const t = cookies[SESSION_COOKIE];
    if (!t || t.length > 100) return null;
    const h = sha256(t);
    const row = db.get(`SELECT u.*, s.last_seen, s.created_at AS s_created FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND u.disabled = 0`, h);
    if (!row) return null;
    const ageDays = (Date.now() - Date.parse(row.s_created + 'Z')) / 86400000;
    const idleDays = (Date.now() - Date.parse(row.last_seen + 'Z')) / 86400000;
    // Absolute limit 180 days, and 60 days without use (shared school computers).
    if (ageDays > SESSION_DAYS || idleDays > SESSION_IDLE_DAYS) { db.run('DELETE FROM sessions WHERE token_hash = ?', h); db.run('DELETE FROM push_subs WHERE session_hash = ?', h); return null; }
    if (Date.now() - Date.parse(row.last_seen + 'Z') > 3600000) db.run("UPDATE sessions SET last_seen = datetime('now') WHERE token_hash = ?", h);
    row.sessionHash = h;
    return row;
  }

  const isSchoolAdmin = u => !!u && (u.role === 'owner' || u.role === 'school_admin');
  const isTeacher = u => !!u && u.role === 'teacher';

  // Only students (and the owner, who may also be a student of a class) can be class members.
  // A membership row of a teacher or school admin is ignored, so a role change can never leak entries.
  const canBeMember = u => !!u && (u.role === 'student' || u.role === 'owner');
  function membership(u, classId) {
    if (!canBeMember(u)) return null;
    return db.get("SELECT * FROM memberships WHERE user_id = ? AND class_id = ? AND status = 'approved'", u.id, classId) || null;
  }
  function teacherAllowed(u, classId) {
    return !!db.get('SELECT 1 FROM class_teachers WHERE class_id = ? AND teacher_id = ?', classId, u.id);
  }

  // What this user may do in this class.
  function classAccess(u, classId) {
    const cls = db.get('SELECT * FROM classes WHERE id = ?', classId);
    if (!cls) throw notFound('Třída neexistuje.');
    const m = membership(u, classId);
    const school = isSchoolAdmin(u);
    const teacher = isTeacher(u);
    const allowed = teacher && teacherAllowed(u, classId);
    return {
      cls,
      role: m ? m.role : null,
      member: !!m,
      manage: (m && (m.role === 'admin' || m.role === 'deputy')) || school,
      classAdmin: !!m && (m.role === 'admin' || m.role === 'deputy'),
      school,
      teacher,
      teacherView: !m && allowed,     // sees entries, filtered
      structure: !!m || school || teacher
    };
  }

  function requireUser(ctx, { allowPending = false } = {}) {
    if (!ctx.user) throw new HttpError(401, 'Nejdřív se přihlas.');
    // An account waiting for deletion can only cancel the deletion, export its data or log out.
    if (ctx.user.delete_requested_at && !allowPending) throw new HttpError(423, 'Účet čeká na smazání. Smazání můžeš zrušit v Nastavení.');
    return ctx.user;
  }
  function requireSchool(ctx) {
    const u = requireUser(ctx);
    if (!isSchoolAdmin(u)) throw forbidden();
    return u;
  }

  return { userFromRequest, isSchoolAdmin, isTeacher, canBeMember, membership, teacherAllowed, classAccess, requireUser, requireSchool };
}

module.exports = { makeAccess, SESSION_COOKIE, SESSION_DAYS };
