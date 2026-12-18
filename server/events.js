'use strict';
const U = require('./util');

const KINDS = ['test', 'homework', 'presentation', 'makeup', 'tip', 'other'];
const SIZES = ['small', 'normal', 'big'];
// Fields captured before/after every change, so any change can be undone.
const SNAP = ['kind', 'size', 'subject', 'group_id', 'date', 'hour', 'topic', 'note', 'status', 'hidden', 'teacher_confirmed', 'series_id'];

const KIND_WORD = { test: 'test', homework: 'úkol', presentation: 'prezentaci', makeup: 'dopisování', tip: 'tip na test', other: 'záznam' };
const DISPUTE_MIN = 3;

function czDate(s) { const [, m, d] = s.split('-'); return `${+d}. ${+m}.`; }
const WD = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
const wdDate = s => `${WD[new Date(s + 'T12:00:00Z').getUTCDay()]} ${czDate(s)}`;
// Words for notifications: "tvůj test", "tvou prezentaci", "tvé dopisování"
const NOUN = { test: ['test', 'tvůj'], homework: ['úkol', 'tvůj'], presentation: ['prezentaci', 'tvou'], makeup: ['dopisování', 'tvé'], other: ['záznam', 'tvůj'], tip: ['tip', 'tvůj'] };

function register(r, S) {
  const { db, access } = S;

  const isDisputed = (yes, no, ev) => !ev.teacher_confirmed && no >= DISPUTE_MIN && no > yes;

  // --- Notifications about entries (grouped, see S.notifyGrouped) ---
  const subjectOf = e => { const r = db.get('SELECT name FROM subjects WHERE class_id = ? AND code = ?', e.class_id, e.subject); return r ? r.name : e.subject; };
  const what = e => `${NOUN[e.kind] ? NOUN[e.kind][0] : 'záznam'} (${subjectOf(e)}, ${wdDate(e.date)})`;
  const yours = e => `${NOUN[e.kind] ? NOUN[e.kind][1] : 'tvůj'} ${what(e)}`;
  const isMember = (userId, classId) => { const u = userId && db.get('SELECT * FROM users WHERE id = ?', userId); return !!(u && access.membership(u, classId)); };
  // Members the entry concerns: the whole class, or the group plus people who ticked no group at all.
  function affectedMembers(e) {
    const all = db.all(`SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.class_id = ? AND m.status = 'approved' AND u.disabled = 0 AND u.role IN ('student','owner')`, e.class_id).map(x => x.user_id);
    if (!e.group_id) return all;
    const inGroup = new Set(db.all('SELECT user_id FROM user_groups WHERE group_id = ?', e.group_id).map(x => x.user_id));
    const anyGroup = new Set(db.all('SELECT DISTINCT ug.user_id FROM user_groups ug JOIN groups g ON g.id = ug.group_id WHERE g.class_id = ?', e.class_id).map(x => x.user_id));
    return all.filter(id => inGroup.has(id) || !anyGroup.has(id));
  }
  function notifyVote(e, u, value) {
    if (!e.created_by || e.created_by === u.id || e.kind === 'tip' || !isMember(e.created_by, e.class_id)) return;
    if (value === 1) {
      S.notifyGrouped(e.created_by, 'yes:' + e.id, { id: u.id, name: u.name }, a => `${S.namesPhrase(a)} ${a.length === 1 ? 'potvrzuje' : 'potvrzují'} ${yours(e)}.`, `#/e/${e.id}`);
    } else if (value === -1) {
      const no = db.get('SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND value = -1', e.id).n;
      // No names here: disagreeing should not turn personal.
      S.notifyGrouped(e.created_by, 'no:' + e.id, null, () => `${no === 1 ? 'Jeden člověk nesouhlasí' : no <= 4 ? no + ' lidé nesouhlasí' : no + ' lidí nesouhlasí'} s tím, co jsi přidal: ${what(e)}. Zkontroluj to.`, `#/e/${e.id}`);
    }
  }
  function notifyTeacherConfirm(e, teacher) {
    const voters = db.all('SELECT user_id FROM votes WHERE event_id = ? AND value = 1', e.id).map(x => x.user_id);
    const to = [...new Set([e.created_by, ...voters])].filter(id => id && id !== teacher.id && isMember(id, e.class_id));
    to.forEach(id => S.notifyGrouped(id, 'confirm:' + e.id, { id: teacher.id, name: teacher.name }, a => `Vyučující ${a[0]} potvrzuje ${what(e)}. Platí to.`, `#/e/${e.id}`));
  }
  // Cancelled, moved or brought back within the next 14 days: everyone it concerns hears about it.
  function notifyChange(before, e, u) {
    if (e.kind === 'tip') return;
    const today = U.todayPrague(), limit = U.addDays(today, 14);
    const soon = d => d >= today && d <= limit;
    if (!soon(before.date) && !soon(e.date)) return;
    let text = null;
    if (before.status !== 'cancelled' && e.status === 'cancelled') text = `${u.name} ruší ${what(before)}.`;
    else if (before.status === 'cancelled' && e.status === 'active') text = `${u.name} vrací ${what(e)}, zase platí.`;
    else if (e.status === 'active' && (before.date !== e.date || before.hour !== e.hour)) {
      text = `${u.name} přesouvá ${what(before)} na ${wdDate(e.date)}${e.hour !== null && e.hour !== undefined ? `, ${e.hour}. hodinu` : ''}.`;
    }
    if (!text) return;
    // One person can make the whole class's phones buzz only a few times an hour; after that the change
    // still shows in the app, just without a push.
    const push = !S.limited('chg-push:' + u.id, 6, 3600000);
    affectedMembers(e).filter(id => id !== u.id).forEach(id => S.notifyGrouped(id, 'change:' + e.id, { id: u.id, name: u.name }, () => text, `#/e/${e.id}`, { push }));
  }

  // --- Loading and serialising ---

  function teacherFilter(viewer) {
    // Teachers who are not members see: no tips, nothing hidden, unless they entered or confirmed it.
    return { sql: ` AND e.kind != 'tip' AND (e.hidden = 0 OR e.created_by = ? OR e.teacher_confirmed = ?)`, args: [viewer.id, viewer.id] };
  }

  function serialize(rows, viewer, opts = {}) {
    if (!rows.length) return [];
    const ids = rows.map(e => e.id);
    const idList = JSON.stringify(ids);      // bound as one parameter, keeps the statement cache small
    const votes = new Map();
    db.all(`SELECT event_id, SUM(value = 1) AS yes, SUM(value = -1) AS no FROM votes WHERE event_id IN (SELECT value FROM json_each(?)) GROUP BY event_id`, idList).forEach(v => votes.set(v.event_id, v));
    const mine = new Map(db.all(`SELECT event_id, value FROM votes WHERE user_id = ? AND event_id IN (SELECT value FROM json_each(?))`, viewer.id, idList).map(v => [v.event_id, v.value]));
    const parts = new Map();
    db.all(`SELECT p.event_id, u.id, ${S.nameSql('u')} AS name FROM participants p JOIN users u ON u.id = p.user_id WHERE p.event_id IN (SELECT value FROM json_each(?)) ORDER BY u.name COLLATE NOCASE`, idList)
      .forEach(p => { if (!parts.has(p.event_id)) parts.set(p.event_id, []); parts.get(p.event_id).push({ id: p.id, name: p.name }); });
    const names = new Map();
    const nameOf = id => { if (!id) return null; if (!names.has(id)) { const u = db.get(`SELECT ${S.nameSql('users')} AS name FROM users WHERE id = ?`, id); names.set(id, u ? u.name : '?'); } return names.get(id); };
    return rows.map(e => {
      const v = votes.get(e.id) || { yes: 0, no: 0 };
      const p = parts.get(e.id) || [];
      return {
        id: e.id, classId: e.class_id, className: opts.className ? opts.className(e.class_id) : undefined,
        kind: e.kind, size: e.size, subject: e.subject, groupId: e.group_id, date: e.date, hour: e.hour,
        topic: e.topic, note: e.note, status: e.status, seriesId: e.series_id, hidden: !!e.hidden,
        teacherConfirmed: !!e.teacher_confirmed, teacherName: nameOf(e.teacher_confirmed),
        createdBy: opts.anon && e.created_by !== viewer.id ? null : e.created_by,
        createdByName: opts.anon && e.created_by !== viewer.id ? null : nameOf(e.created_by), createdAt: e.created_at,
        yes: v.yes || 0, no: v.no || 0, myVote: mine.get(e.id) || 0,
        disputed: isDisputed(v.yes || 0, v.no || 0, e),
        // Teachers never get names. The number alone only for an entry they entered or confirmed themselves
        // (how many come to their make-up session); otherwise null = not told.
        participants: opts.anon ? [] : p,
        participantCount: !opts.anon || e.created_by === viewer.id || e.teacher_confirmed === viewer.id ? p.length : null,
        joined: p.some(x => x.id === viewer.id)
      };
    });
  }

  function viewAccess(u, classId) {
    const a = access.classAccess(u, classId);
    if (!a.member && !a.teacherView && !a.teacher) throw U.forbidden();
    return a;
  }

  r.get('/api/classes/:id/events', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    const a = viewAccess(u, classId);
    const from = U.date(ctx.query.from || U.addDays(U.todayPrague(), -7), 'Od');
    const to = U.date(ctx.query.to || U.addDays(from, 60), 'Do');
    if (U.diffDays(from, to) > 400) throw U.bad('Moc dlouhé období.');
    let sql = "SELECT e.* FROM events e WHERE e.class_id = ? AND e.date BETWEEN ? AND ? AND e.status != 'deleted'";
    const args = [classId, from, to];
    if (!a.member) {
      if (a.teacherView) { const f = teacherFilter(u); sql += f.sql; args.push(...f.args); }
      else { sql += ' AND (e.created_by = ? OR e.teacher_confirmed = ?)'; args.push(u.id, u.id); }
    }
    sql += ' ORDER BY e.date, COALESCE(e.hour, 99), e.id LIMIT 2000';
    return { items: serialize(db.all(sql, ...args), u, { anon: !a.member }) };
  });

  // Teacher dashboard: allowed classes + anything they entered or confirmed anywhere.
  r.get('/api/teacher/events', ctx => {
    const u = access.requireUser(ctx);
    if (!access.isTeacher(u)) throw U.forbidden();
    const from = U.date(ctx.query.from || U.todayPrague(), 'Od');
    const to = U.date(ctx.query.to || U.addDays(from, 45), 'Do');
    if (U.diffDays(from, to) > 120) throw U.bad('Moc dlouhé období.');
    const rows = db.all(`SELECT e.* FROM events e WHERE e.date BETWEEN ? AND ? AND e.status != 'deleted' AND e.kind != 'tip' AND (
        (e.class_id IN (SELECT class_id FROM class_teachers WHERE teacher_id = ?) AND (e.hidden = 0 OR e.created_by = ? OR e.teacher_confirmed = ?))
        OR e.created_by = ? OR e.teacher_confirmed = ?)
      ORDER BY e.date, COALESCE(e.hour, 99), e.class_id LIMIT 2000`, from, to, u.id, u.id, u.id, u.id, u.id);
    const cn = new Map(db.all('SELECT id, name FROM classes').map(c => [c.id, c.name]));
    const subjRows = db.all('SELECT class_id, code, name, teacher_id FROM subjects');
    const subj = new Map(subjRows.map(s => [s.class_id + ':' + s.code, s.name]));
    // "Mine": the class says this teacher teaches the subject (subject list or timetable).
    const confirmedBy = new Map(rows.map(x => [x.id, x.teacher_confirmed]));
    const mineSet = new Set(subjRows.filter(s => s.teacher_id === u.id).map(s => s.class_id + ':' + s.code));
    db.all('SELECT class_id, subject FROM timetable WHERE teacher_id = ?', u.id).forEach(t => mineSet.add(t.class_id + ':' + t.subject));
    const grp = new Map(db.all('SELECT id, code FROM groups').map(g => [g.id, g.code]));
    return {
      items: serialize(rows, u, { anon: true, className: id => cn.get(id) }).map(e => ({ ...e, subjectName: subj.get(e.classId + ':' + e.subject) || e.subject, groupCode: e.groupId ? grp.get(e.groupId) : null,
        mine: mineSet.has(e.classId + ':' + e.subject) || confirmedBy.get(e.id) === u.id || e.createdBy === u.id })),
      allowed: db.all('SELECT c.id, c.name FROM class_teachers t JOIN classes c ON c.id = t.class_id WHERE t.teacher_id = ? AND c.archived = 0 ORDER BY c.sort, c.name', u.id),
      classes: db.all('SELECT id, name FROM classes WHERE archived = 0 ORDER BY sort, name')
    };
  });

  function loadEvent(u, id) {
    const e = db.get('SELECT * FROM events WHERE id = ?', id);
    if (!e || e.status === 'deleted' && !db.get('SELECT 1 FROM event_log WHERE event_id = ? LIMIT 1', id)) throw U.notFound('Záznam neexistuje.');
    const a = access.classAccess(u, e.class_id);
    const own = (a.member || a.teacher) && (e.created_by === u.id || e.teacher_confirmed === u.id);
    if (!a.member) {
      if (e.status === 'deleted') throw U.notFound('Záznam neexistuje.');
      const teacherOk = a.teacherView && e.kind !== 'tip' && (!e.hidden || own);
      if (!teacherOk && !own) throw U.notFound('Záznam neexistuje.');
    }
    return { e, a, own };
  }

  function canEdit(u, e, a, own) {
    if (a.classAdmin) return true;
    if (e.teacher_confirmed && e.teacher_confirmed !== u.id && a.member) return false; // the teacher's word wins
    if (a.member) return true;
    return own;
  }

  r.get('/api/events/:id', ctx => {
    const u = access.requireUser(ctx);
    const { e, a, own } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    const [item] = serialize([e], u, { anon: !a.member });
    const showUndo = a.member || own;
    // The newest 100 history lines; older ones are loaded on request (?before=<id of the oldest line shown>).
    const beforeId = ctx.query.before ? U.int(ctx.query.before, { min: 1, field: 'Historie' }) : null;
    const page = db.all(`SELECT l.id, l.event_id, l.at, l.text, l.undone, l.user_id, l.ref_log FROM event_log l WHERE l.event_id = ?${a.member ? '' : ' AND l.user_id = ?'}${beforeId ? ' AND l.id < ?' : ''} ORDER BY l.id DESC LIMIT 101`,
      ...[e.id, ...(a.member ? [] : [u.id]), ...(beforeId ? [beforeId] : [])]);
    const logMore = page.length > 100;
    const log = S.maskLog(page.slice(0, 100).reverse());
    const lastUndoable = db.get('SELECT id FROM event_log WHERE event_id = ? AND undoable = 1 AND undone = 0 ORDER BY id DESC LIMIT 1', e.id);
    const voters = a.member ? db.all(`SELECT ${S.nameSql('u')} AS name, v.value FROM votes v JOIN users u ON u.id = v.user_id WHERE v.event_id = ? ORDER BY v.at`, e.id) : [];
    return {
      item: { ...item, deleted: e.status === 'deleted' },
      log: log.map(l => ({ id: l.id, at: l.at, text: l.text, undone: !!l.undone,
        canUndo: showUndo && lastUndoable && l.id === lastUndoable.id && (l.user_id === u.id || a.classAdmin) })),
      logMore,
      voters: { yes: voters.filter(v => v.value === 1).map(v => v.name), no: voters.filter(v => v.value === -1).map(v => v.name) },
      can: {
        edit: canEdit(u, e, a, own) && e.status !== 'deleted',
        vote: a.member && e.status === 'active',
        hide: (e.created_by === u.id || a.classAdmin) && a.member,
        remove: (e.created_by === u.id || a.classAdmin) && e.status !== 'deleted',
        confirm: (a.teacher || a.teacherView) && !e.teacher_confirmed && e.kind !== 'tip',
        join: a.member && e.kind === 'makeup' && e.status === 'active'
      },
      seriesCount: e.series_id ? db.get(`SELECT COUNT(*) AS n FROM events WHERE series_id = ? AND date >= ? AND status != 'deleted'${a.member ? '' : ' AND hidden = 0 AND kind != \'tip\''}`, e.series_id, e.date).n : 0
    };
  });

  // --- Changes with undo ---

  // Does the entry still hold these values? (the fields a history row recorded)
  const fits = (e, part) => Object.keys(part).every(k => (e[k] ?? null) === (part[k] ?? null));

  // Only the fields that really changed are stored in the history (older rows hold a whole snapshot; undo reads
  // both). A row is then a few dozen bytes instead of the whole entry twice.
  function applyChange(e, changes, text, u, batch) {
    const keys = Object.keys(changes).filter(k => SNAP.includes(k) && (e[k] ?? null) !== (changes[k] ?? null));
    if (!keys.length) return false;
    const before = Object.fromEntries(keys.map(k => [k, e[k] ?? null]));
    const after = Object.fromEntries(keys.map(k => [k, changes[k] ?? null]));
    db.run(`UPDATE events SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`, ...keys.map(k => after[k]), e.id);
    db.run('INSERT INTO event_log(event_id, user_id, text, before, after, undoable, batch) VALUES(?, ?, ?, ?, ?, 1, ?)',
      e.id, u.id, text, JSON.stringify(before), JSON.stringify(after), batch);
    Object.assign(e, changes);
    return true;
  }
  function logOnly(eventId, u, text) {
    db.run('INSERT INTO event_log(event_id, user_id, text) VALUES(?, ?, ?)', eventId, u ? u.id : null, text);
  }

  // Events touched by a change: just this one, or this and the following ones in its series.
  function scopeEvents(e, scope, u, a, includeDeleted = false) {
    if (scope !== 'following' || !e.series_id) return [e];
    const rows = db.all(`SELECT * FROM events WHERE series_id = ? AND date >= ? ${includeDeleted ? '' : "AND status != 'deleted'"} ORDER BY date`, e.series_id, e.date);
    // Each following entry is checked on its own: one may be teacher-confirmed or hidden from this user.
    return rows.filter(x => {
      if (x.id === e.id) return true;
      const own = (a.member || a.teacher) && (x.created_by === u.id || x.teacher_confirmed === u.id);
      const visible = a.member || own || (a.teacherView && x.kind !== 'tip' && !x.hidden);
      return visible && canEdit(u, x, a, own);
    });
  }

  function inHoliday(d) { return !!db.get('SELECT 1 FROM holidays WHERE ? BETWEEN date_from AND date_to', d); }

  function cleanFields(b, classId, partial) {
    const out = {};
    if (!partial || b.kind !== undefined) out.kind = U.oneOf(b.kind, KINDS, 'Druh');
    if (!partial || b.size !== undefined) out.size = U.oneOf(b.size || 'normal', SIZES, 'Velikost');
    if (!partial || b.subject !== undefined) {
      out.subject = U.str(b.subject, { min: 1, max: 12, field: 'Předmět' });
      if (!db.get('SELECT 1 FROM subjects WHERE class_id = ? AND code = ?', classId, out.subject)) throw U.bad('Tenhle předmět třída nemá.');
    }
    if (!partial || b.groupId !== undefined) {
      const g = U.int(b.groupId, { min: 1, optional: true, field: 'Skupina' });
      if (g && !db.get('SELECT 1 FROM groups WHERE id = ? AND class_id = ?', g, classId)) throw U.bad('Neplatná skupina.');
      out.group_id = g;
    }
    if (!partial || b.date !== undefined) out.date = U.date(b.date);
    if (!partial || b.hour !== undefined) out.hour = U.int(b.hour, { min: 0, max: 10, optional: true, field: 'Hodina' });
    if (!partial || b.topic !== undefined) out.topic = U.str(b.topic, { max: 200, field: 'Popis' });
    if (!partial || b.note !== undefined) out.note = U.str(b.note, { max: 1000, field: 'Poznámka' });
    return out;
  }

  function setParticipants(eventId, classId, ids, u) {
    if (!Array.isArray(ids)) return;
    const valid = new Set(db.all("SELECT user_id FROM memberships WHERE class_id = ? AND status = 'approved'", classId).map(x => x.user_id));
    db.run('DELETE FROM participants WHERE event_id = ?', eventId);
    ids.map(x => Number(x)).filter(x => valid.has(x)).slice(0, 40).forEach(x => db.run('INSERT OR IGNORE INTO participants(event_id, user_id) VALUES(?, ?)', eventId, x));
    if (u) logOnly(eventId, u, `${u.name} upravuje, kdo prezentuje`);
  }

  // Merge target for a teacher's test: same class, day, lesson and subject, compatible group.
  function findMergeTarget(classId, f) {
    return db.get(`SELECT * FROM events WHERE class_id = ? AND date = ? AND subject = ? AND status = 'active' AND kind IN ('test','tip')
      AND (hour IS ? OR hour IS NULL OR ? IS NULL) AND (group_id IS ? OR group_id IS NULL OR ? IS NULL)
      ORDER BY (hour IS ?) DESC, (kind = 'test') DESC LIMIT 1`, classId, f.date, f.subject, f.hour, f.hour, f.group_id, f.group_id, f.hour);
  }

  r.post('/api/classes/:id/events', ctx => {
    const u = access.requireUser(ctx);
    if (db.get("SELECT COUNT(*) AS n FROM events WHERE created_by = ? AND created_at > datetime('now', '-1 day')", u.id).n >= 200) throw new U.HttpError(429, 'Za dnešek už je toho moc. Zkus to zítra.');
    const classId = U.int(ctx.params.id, { min: 1 });
    const a = access.classAccess(u, classId);
    const isTeacherAdd = !a.member && (a.teacher || access.isTeacher(u));
    if (!a.member && !isTeacherAdd) throw U.forbidden();
    const b = ctx.body;
    const f = cleanFields(b, classId, false);
    if (isTeacherAdd && !['test', 'homework', 'presentation', 'makeup', 'other'].includes(f.kind)) throw U.bad('Neplatný druh.');
    if (f.kind !== 'test' && f.kind !== 'tip') f.size = 'normal';

    return db.tx(() => {
      // A teacher adding a test the class already has (even hidden, by design): merge instead of duplicating.
      // The entry stays hidden from other teachers; only the confirming teacher sees it.
      const teacherTest = (isTeacherAdd || a.teacher) && f.kind === 'test';
      const batchM = U.token(8);
      const mergeInto = d => {
        const t = findMergeTarget(classId, { ...f, date: d });
        if (!t) return null;
        if (t.teacher_confirmed && t.teacher_confirmed !== u.id) return t.id; // already confirmed by another teacher: change nothing
        const changes = { kind: 'test', teacher_confirmed: u.id, series_id: t.kind === 'tip' ? null : t.series_id };
        if (t.hour === null && f.hour !== null) changes.hour = f.hour;
        if (!t.topic && f.topic) changes.topic = f.topic;
        if (f.size !== 'normal') changes.size = f.size;
        applyChange(t, changes, `${u.name} (vyučující) potvrzuje ${t.kind === 'tip' ? 'tip, test opravdu bude' : 'test'}`, u, batchM);
        notifyTeacherConfirm(t, u);
        return t.id;
      };
      if (teacherTest && !(b.repeat && b.repeat.every)) {
        const mid = mergeInto(f.date);
        if (mid) return { id: mid, merged: true, batch: batchM };
      }
      let seriesId = null;
      let dates = [f.date];
      if (b.repeat && b.repeat.every) {
        const every = U.int(b.repeat.every, { min: 1, max: 4, field: 'Opakování' });
        const until = U.date(b.repeat.until, 'Opakovat do');
        if (until <= f.date) throw U.bad('Konec opakování musí být po prvním termínu.');
        if (U.diffDays(f.date, until) > 370) throw U.bad('Opakovat jde nejvýš na rok dopředu.');
        dates = [];
        for (let d = f.date; d <= until && dates.length < 60; d = U.addDays(d, 7 * every)) if (!inHoliday(d)) dates.push(d);
        if (!dates.length) throw U.bad('Všechny termíny padly na prázdniny.');
        seriesId = Number(db.run('INSERT INTO series(class_id, kind, every, until, created_by) VALUES(?, ?, ?, ?, ?)', classId, f.kind, every, until, u.id).lastInsertRowid);
      }
      const batch = teacherTest ? batchM : U.token(8);
      let firstId = null, merged = 0;
      for (const d of dates) {
        if (teacherTest && seriesId) { const mid = mergeInto(d); if (mid) { merged++; if (!firstId) firstId = mid; continue; } }
        const id = Number(db.run(`INSERT INTO events(class_id, kind, size, subject, group_id, date, hour, topic, note, series_id, teacher_confirmed, created_by, status)
          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          classId, f.kind, f.size, f.subject, f.group_id, d, f.hour, f.topic, f.note, seriesId, (isTeacherAdd || a.teacher) ? u.id : null, u.id).lastInsertRowid);
        const e = db.get('SELECT * FROM events WHERE id = ?', id);
        const word = KIND_WORD[f.kind];
        const text = `${u.name}${isTeacherAdd ? ' (vyučující)' : ''} vytváří ${seriesId ? (f.kind === 'tip' ? 'pravidelný tip' : 'pravidelný ' + word) : word}`;
        db.run('INSERT INTO event_log(event_id, user_id, text, before, after, undoable, batch) VALUES(?, ?, ?, ?, ?, 1, ?)',
          id, u.id, text, JSON.stringify({ status: 'deleted' }), JSON.stringify({ status: 'active' }), batch);
        if (a.member && f.kind !== 'tip') db.run('INSERT OR IGNORE INTO votes(event_id, user_id, value) VALUES(?, ?, 1)', id, u.id);
        if (a.member && f.kind === 'presentation' && Array.isArray(b.participants)) setParticipants(id, classId, b.participants, null);
        if (f.kind === 'makeup' && a.member && b.join) db.run('INSERT OR IGNORE INTO participants(event_id, user_id) VALUES(?, ?)', id, u.id);
        if (!firstId) firstId = id;
      }
      S.charge(u.id, dates.length - 1);
      return { id: firstId, count: dates.length, merged, batch };
    });
  });

  function editable(ctx) {
    const u = access.requireUser(ctx);
    const { e, a, own } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (!canEdit(u, e, a, own)) throw U.forbidden(e.teacher_confirmed ? 'Tenhle test potvrdil vyučující. Měnit ho může on nebo správce třídy.' : undefined);
    return { u, e, a };
  }

  r.patch('/api/events/:id', ctx => {
    const { u, e, a } = editable(ctx);
    if (e.status === 'deleted') throw U.bad('Záznam je smazaný. Nejdřív ho vrať zpět.');
    const f = cleanFields(ctx.body, e.class_id, true);
    if (f.kind && f.kind !== 'test' && f.kind !== 'tip') f.size = 'normal';
    const scope = ctx.body.scope === 'following' ? 'following' : 'one';
    return db.tx(() => {
      const batch = U.token(8);
      const shift = f.date ? U.diffDays(e.date, f.date) : 0;
      let n = 0;
      for (const x of scopeEvents(e, scope, u, a)) {
        const ch = { ...f };
        if (f.date) ch.date = U.addDays(x.date, shift);
        // A tip is never shown to teachers, so turning an entry into a tip needs the same right as hiding it.
        if (ch.kind === 'tip' && x.kind !== 'tip' && x.created_by !== u.id && !(a.member && a.classAdmin)) {
          if (x.id === e.id) throw U.forbidden('Na tip může záznam změnit jen jeho autor nebo správce třídy.');
          delete ch.kind;
        }
        const parts = [];
        if (ch.date && ch.date !== x.date) parts.push(`přesouvá na ${czDate(ch.date)}`);
        if (ch.hour !== undefined && ch.hour !== x.hour) parts.push(ch.hour === null ? 'ruší hodinu' : `mění hodinu na ${ch.hour}.`);
        if (ch.topic !== undefined && ch.topic !== x.topic) parts.push(`mění popis na „${ch.topic}“`);
        if (ch.size !== undefined && ch.size !== x.size && (ch.kind || x.kind) === 'test') parts.push(`mění velikost na ${{ small: 'malý', normal: 'běžný', big: 'velký' }[ch.size]}`);
        if (ch.kind !== undefined && ch.kind !== x.kind) parts.push(`mění druh na ${KIND_WORD[ch.kind]}`);
        if (ch.subject !== undefined && ch.subject !== x.subject) parts.push(`mění předmět na ${ch.subject}`);
        if (ch.group_id !== undefined && ch.group_id !== x.group_id) parts.push('mění skupinu');
        if (ch.note !== undefined && ch.note !== x.note) parts.push('upravuje poznámku');
        if (!parts.length) continue;
        const before = { ...x };
        if (applyChange(x, ch, `${u.name} ${parts.join(', ')}${scope === 'following' ? ' (i další v řadě)' : ''}`, u, batch)) { n++; notifyChange(before, x, u); }
      }
      // "Who presents" is for presentations only; make-up sign-ups are each person's own (join).
      if (a.member && (f.kind || e.kind) === 'presentation' && Array.isArray(ctx.body.participants)) setParticipants(e.id, e.class_id, ctx.body.participants, u);
      S.charge(u.id, n - 1);   // a change of a whole series counts as that many changes
      return { ok: true, changed: n, batch };
    });
  });

  function statusChange(ctx, status, verb) {
    const { u, e, a } = editable(ctx);
    const scope = ctx.body.scope === 'following' ? 'following' : 'one';
    return db.tx(() => {
      const batch = U.token(8);
      let n = 0;
      for (const x of scopeEvents(e, scope, u, a, status === 'active')) {
        if (x.status === status) continue;
        if (x.status === 'deleted' && status !== 'active') continue; // cancelling must not bring deleted entries back
        // A deleted entry comes back only by its author or a class admin, also inside "this and following".
        if (x.status === 'deleted' && x.created_by !== u.id && !(a.member && a.classAdmin)) continue;
        const before = { ...x };
        if (applyChange(x, { status }, `${u.name} ${verb(x)}${scope === 'following' ? ' (i další v řadě)' : ''}`, u, batch)) { n++; notifyChange(before, x, u); }
      }
      S.charge(u.id, n - 1);
      return { ok: true, changed: n, batch };
    });
  }
  r.post('/api/events/:id/cancel', ctx => statusChange(ctx, 'cancelled', x => `ruší ${KIND_WORD[x.kind]}`));
  r.post('/api/events/:id/restore', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (e.status === 'deleted' && e.created_by !== u.id && !a.classAdmin) throw U.forbidden('Smazaný záznam vrací autor nebo správce třídy.');
    return statusChange(ctx, 'active', x => x.status === 'deleted' ? 'obnovuje smazaný záznam' : 'vrací zrušení zpět');
  });
  r.post('/api/events/:id/delete', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (e.created_by !== u.id && !a.classAdmin) throw U.forbidden('Smazat může jen autor nebo správce třídy. Zrušit může kdokoliv.');
    return statusChange(ctx, 'deleted', () => 'maže záznam');
  });

  r.post('/api/events/:id/hide', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (!a.member || (e.created_by !== u.id && !a.classAdmin)) throw U.forbidden('Skrýt může jen autor nebo správce třídy.');
    const hidden = ctx.body.hidden ? 1 : 0;
    db.tx(() => applyChange(e, { hidden }, `${u.name} ${hidden ? 'skrývá záznam před vyučujícími' : 'ukazuje záznam vyučujícím'}`, u, U.token(8)));
    return { ok: true };
  });

  r.post('/api/events/:id/confirm', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (!a.teacher && !a.teacherView) throw U.forbidden('Potvrdit může vyučující.');
    if (e.kind === 'tip') throw U.bad('Tip nejde potvrdit.');
    if (e.teacher_confirmed) throw U.bad('Už to potvrdil vyučující.');
    db.tx(() => { applyChange(e, { teacher_confirmed: u.id }, `${u.name} (vyučující) potvrzuje`, u, U.token(8)); notifyTeacherConfirm(e, u); });
    return { ok: true };
  });

  r.post('/api/events/:id/tip-to-test', ctx => {
    const { u, e } = editable(ctx);
    if (e.kind !== 'tip') throw U.bad('Tohle není tip.');
    db.tx(() => {
      applyChange(e, { kind: 'test', series_id: null }, `${u.name} mění tip na ohlášený test`, u, U.token(8));
      db.run('INSERT OR IGNORE INTO votes(event_id, user_id, value) VALUES(?, ?, 1)', e.id, u.id);
    });
    return { ok: true };
  });

  r.post('/api/events/:id/vote', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (!a.member) throw U.forbidden();
    const value = U.int(ctx.body.value, { min: -1, max: 1, field: 'Hlas' });
    db.tx(() => {
      if (value === 0) db.run('DELETE FROM votes WHERE event_id = ? AND user_id = ?', e.id, u.id);
      else db.run("INSERT INTO votes(event_id, user_id, value) VALUES(?, ?, ?) ON CONFLICT(event_id, user_id) DO UPDATE SET value = excluded.value, at = datetime('now')", e.id, u.id, value);
      const v = db.get('SELECT SUM(value = 1) AS yes, SUM(value = -1) AS no FROM votes WHERE event_id = ?', e.id);
      const disputed = isDisputed(v.yes || 0, v.no || 0, e);
      if (disputed && !e.disputed_notified) {
        db.run('UPDATE events SET disputed_notified = 1 WHERE id = ?', e.id);
        logOnly(e.id, null, 'Moc lidí nesouhlasí, záznam je sporný. Dostal to na stůl správce třídy.');
        const admins = db.all("SELECT user_id FROM memberships WHERE class_id = ? AND status = 'approved' AND role IN ('admin','deputy')", e.class_id).map(x => x.user_id);
        S.notify(admins, `Sporný záznam: ${e.subject} ${czDate(e.date)}. Podívej se na něj.`, `#/e/${e.id}`);
      }
      if (!disputed && e.disputed_notified) db.run('UPDATE events SET disputed_notified = 0 WHERE id = ?', e.id);
      if (value !== 0 && e.status === 'active') notifyVote(e, u, value);
    });
    return { ok: true };
  });

  r.post('/api/events/:id/join', ctx => {
    const u = access.requireUser(ctx);
    const { e, a } = loadEvent(u, U.int(ctx.params.id, { min: 1 }));
    if (!a.member || e.kind !== 'makeup') throw U.forbidden();
    if (e.status !== 'active') throw U.bad('Tohle dopisování neplatí.');
    const on = !!ctx.body.join;
    db.tx(() => {
      const changed = on ? db.run('INSERT OR IGNORE INTO participants(event_id, user_id) VALUES(?, ?)', e.id, u.id).changes
        : db.run('DELETE FROM participants WHERE event_id = ? AND user_id = ?', e.id, u.id).changes;
      // A history line only when something really changed, so repeating the same click writes nothing.
      if (changed) logOnly(e.id, u, on ? `${u.name} jde na dopisování` : `${u.name} na dopisování nejde`);
    });
    return { ok: true };
  });

  // Undo a change (and everything made in the same batch), only if nothing changed since.
  function undoBatch(u, logRows) {
    for (const l of logRows) {
      const e = db.get('SELECT * FROM events WHERE id = ?', l.event_id);
      if (!fits(e, JSON.parse(l.after))) throw U.bad('Mezitím to někdo změnil, vrátit zpět už nejde. Uprav to ručně.');
    }
    for (const l of logRows) {
      const before = JSON.parse(l.before);
      const keys = Object.keys(before).filter(k => SNAP.includes(k));
      if (keys.length) db.run(`UPDATE events SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`, ...keys.map(k => before[k]), l.event_id);
      db.run('UPDATE event_log SET undone = 1 WHERE id = ?', l.id);
      // ref_log: which line this one quotes, so the quote can be found by id when its author is erased.
      db.run('INSERT INTO event_log(event_id, user_id, text, ref_log) VALUES(?, ?, ?, ?)', l.event_id, u.id, `${u.name} vrací zpět krok „${l.text}“`, l.id);
    }
  }

  r.post('/api/log/:id/undo', ctx => {
    const u = access.requireUser(ctx);
    const l = db.get('SELECT * FROM event_log WHERE id = ?', U.int(ctx.params.id, { min: 1 }));
    if (!l || !l.undoable || l.undone) throw U.bad('Tohle už vrátit nejde.');
    const { a, own } = loadEvent(u, l.event_id);
    if (l.user_id !== u.id && !a.classAdmin) throw U.forbidden('Vrátit může ten, kdo změnu udělal, nebo správce třídy.');
    if (!a.member && !own) throw U.forbidden();
    const rows = l.batch ? db.all('SELECT * FROM event_log WHERE batch = ? AND undone = 0 AND undoable = 1 ORDER BY id DESC', l.batch) : [l];
    // Every event in the batch must have this change as its latest undoable step.
    for (const x of rows) {
      const last = db.get('SELECT id FROM event_log WHERE event_id = ? AND undoable = 1 AND undone = 0 ORDER BY id DESC LIMIT 1', x.event_id);
      if (!last || last.id !== x.id) throw U.bad('Po téhle změně přišly další. Nejdřív vrať ty novější.');
    }
    db.tx(() => undoBatch(u, rows));
    S.charge(u.id, rows.length - 1);
    return { ok: true, count: rows.length };
  });

  r.post('/api/batch/:batch/undo', ctx => {
    const u = access.requireUser(ctx);
    const rows = db.all('SELECT * FROM event_log WHERE batch = ? AND undone = 0 AND undoable = 1 ORDER BY id DESC', String(ctx.params.batch).slice(0, 40));
    if (!rows.length) throw U.bad('Tohle už vrátit nejde.');
    for (const x of rows) {
      const { a } = loadEvent(u, x.event_id);
      if (x.user_id !== u.id && !a.classAdmin) throw U.forbidden();
      const last = db.get('SELECT id FROM event_log WHERE event_id = ? AND undoable = 1 AND undone = 0 ORDER BY id DESC LIMIT 1', x.event_id);
      if (!last || last.id !== x.id) throw U.bad('Po téhle změně přišly další. Vrať to v historii záznamu.');
    }
    db.tx(() => undoBatch(u, rows));
    S.charge(u.id, rows.length - 1);
    return { ok: true, count: rows.length };
  });

  // Deleted entries of a class (nothing is really deleted, admins can bring them back).
  r.get('/api/classes/:id/deleted', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    const a = access.classAccess(u, classId);
    if (!a.member) throw U.forbidden();
    return { items: serialize(db.all("SELECT * FROM events WHERE class_id = ? AND status = 'deleted' ORDER BY updated_at DESC LIMIT 50", classId), u) };
  });

  // --- Oral examination notes per lesson ---

  r.get('/api/classes/:id/oral', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    if (!access.membership(u, classId)) throw U.forbidden();
    const from = U.date(ctx.query.from || U.todayPrague(), 'Od');
    const to = U.date(ctx.query.to || U.addDays(from, 14), 'Do');
    if (U.diffDays(from, to) > 62) throw U.bad('Moc dlouhé období.');
    return {
      items: db.all(`SELECT o.id, o.date, o.hour, o.subject, o.kind, o.text, o.at, o.user_id AS userId, ${S.nameSql('u')} AS name FROM oral_notes o JOIN users u ON u.id = o.user_id
        WHERE o.class_id = ? AND o.date BETWEEN ? AND ? AND o.removed = 0 ORDER BY o.date, o.hour, o.id`, classId, from, to)
    };
  });

  r.post('/api/classes/:id/oral', ctx => {
    const u = access.requireUser(ctx);
    const classId = U.int(ctx.params.id, { min: 1 });
    if (!access.membership(u, classId)) throw U.forbidden();
    const b = ctx.body;
    const d = U.date(b.date), hour = U.int(b.hour, { min: 0, max: 10, field: 'Hodina' });
    const subject = U.str(b.subject, { min: 1, max: 12, field: 'Předmět' });
    const kind = U.oneOf(b.kind, ['volunteer', 'noexam', 'note'], 'Druh');
    if (db.get("SELECT COUNT(*) AS n FROM oral_notes WHERE user_id = ? AND at > datetime('now', '-1 day')", u.id).n >= 100) throw new U.HttpError(429, 'Za dnešek už je toho moc.');
    const text = U.str(b.text, { max: 300, field: 'Poznámka', min: kind === 'note' ? 1 : 0 });
    if (kind === 'volunteer' || kind === 'noexam') {
      const ex = db.get('SELECT id FROM oral_notes WHERE class_id = ? AND date = ? AND hour = ? AND kind = ? AND user_id = ? AND removed = 0', classId, d, hour, kind, u.id);
      if (ex) { db.run('UPDATE oral_notes SET removed = 1 WHERE id = ?', ex.id); return { ok: true, removed: true }; }
    }
    db.run('INSERT INTO oral_notes(class_id, date, hour, subject, kind, text, user_id) VALUES(?, ?, ?, ?, ?, ?, ?)', classId, d, hour, subject, kind, text, u.id);
    return { ok: true };
  });

  r.del('/api/oral/:id', ctx => {
    const u = access.requireUser(ctx);
    const o = db.get('SELECT * FROM oral_notes WHERE id = ?', U.int(ctx.params.id, { min: 1 }));
    if (!o) throw U.notFound();
    const a = access.classAccess(u, o.class_id);
    if (o.user_id !== u.id && !a.classAdmin) throw U.forbidden();
    db.run('UPDATE oral_notes SET removed = 1 WHERE id = ?', o.id);
    return { ok: true };
  });
}

module.exports = { register, KINDS };
