'use strict';
// Personal data and statistics: consent, export of one's own data, deleting one's account
// (14-day grace period), anonymous usage statistics, and the statistics page.
const U = require('./util');

const OS = ['Windows', 'macOS', 'iOS', 'iPadOS', 'Android', 'Linux', 'ChromeOS', 'Jiný'];
const BROWSERS = ['Chrome', 'Edge', 'Firefox', 'Safari', 'Opera', 'Brave', 'Samsung Internet', 'Vivaldi', 'Jiný'];
const OTHER = 'Jiný';
// Usage is kept only for days on which at least this many people (with consent) used the app, and a device
// family is named only if at least this many of them used it that day. So every number describes a group.
const MIN_GROUP = 5;

function register(r, S) {
  const { db, access, config } = S;

  // --- Consent: decided by each account for itself, never copied from a browser ---
  r.post('/api/me/consent', ctx => {
    const u = access.requireUser(ctx);
    const stats = ctx.body.stats ? 1 : 0;
    db.run("UPDATE users SET consent_stats = ?, consent_at = datetime('now') WHERE id = ?", stats, u.id);
    if (!stats) db.run('DELETE FROM usage_raw WHERE user_id = ?', u.id);
    return { ok: true };
  });

  // --- Risk notice, terms of use and the beta notice, accepted together on one screen ---
  // terms = read and accepts the notice, uses the app at own risk; adult = 18 or older, or a legal guardian agrees.
  // Stored with the version and time, asked again when the text (U.TERMS_VERSION) or the pilot stage changes.
  r.post('/api/me/accept', ctx => {
    const u = access.requireUser(ctx);
    if (ctx.body.terms !== true || ctx.body.adult !== true) throw U.bad('Zaškrtni obě políčka, jinak Classradar používat nejde.');
    if (u.terms_ver !== U.TERMS_VERSION) {
      db.run("UPDATE users SET terms_ver = ?, terms_at = datetime('now') WHERE id = ?", U.TERMS_VERSION, u.id);
      S.audit && S.audit(u, { target: u.id, text: `přijímá upozornění a podmínky (verze ${U.TERMS_VERSION}) a potvrzuje 18+ nebo souhlas zákonného zástupce` });
    }
    if (config.beta) db.run('UPDATE users SET beta_ack = ? WHERE id = ?', config.beta, u.id);
    return { ok: true };
  });

  // --- Usage ping: one minute of use, the device family. Only with consent; raw rows live at most two days. ---
  r.post('/api/stats/ping', ctx => {
    const u = access.requireUser(ctx);
    if (!u.consent_stats) return { ok: true, counted: false };
    // Counted are people who really use the app (members of a class, staff), at most one minute per minute
    // and eight hours a day, so nobody can blow the totals up.
    const active = u.role !== 'student' || !!db.get("SELECT 1 FROM memberships WHERE user_id = ? AND status = 'approved'", u.id);
    if (!active || S.limited('ping1:' + u.id, 1, 50000)) return { ok: true, counted: false };
    const os = OS.includes(ctx.body.os) ? ctx.body.os : OTHER;
    const browser = BROWSERS.includes(ctx.body.browser) ? ctx.body.browser : OTHER;
    db.run(`INSERT INTO usage_raw(user_id, date, seconds, os, browser) VALUES(?, ?, 60, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET seconds = MIN(seconds + 60, 28800), os = excluded.os, browser = excluded.browser`,
      u.id, U.todayPrague(), os, browser);
    return { ok: true, counted: true };
  });

  // Nightly roll-up: per-person rows of finished days become plain totals, then are deleted.
  // A day with fewer than MIN_GROUP people is dropped entirely; device families with fewer than MIN_GROUP
  // people that day are merged into "Jiný" (and left out if even that group is too small).
  S.rollupStats = today => {
    if (db.setting('lastRollup') === today) return;
    db.tx(() => {
      const days = db.all('SELECT DISTINCT date FROM usage_raw WHERE date < ?', today).map(d => d.date);
      for (const d of days) {
        const t = db.get('SELECT SUM(seconds) AS s, COUNT(*) AS n FROM usage_raw WHERE date = ? AND seconds > 0', d);
        if ((t.n || 0) >= MIN_GROUP) {
          db.run('INSERT INTO stats_daily(date, seconds, users) VALUES(?, ?, ?) ON CONFLICT(date) DO UPDATE SET seconds = seconds + excluded.seconds, users = users + excluded.users', d, t.s || 0, t.n);
          for (const kind of ['os', 'browser']) {
            const folded = new Map();
            for (const g of db.all(`SELECT ${kind} AS name, COUNT(*) AS n FROM usage_raw WHERE date = ? AND seconds > 0 GROUP BY ${kind}`, d)) {
              const name = g.n >= MIN_GROUP ? g.name : OTHER;
              folded.set(name, (folded.get(name) || 0) + g.n);
            }
            for (const [name, n] of folded) {
              if (n < MIN_GROUP) continue;
              db.run('INSERT INTO stats_client(date, kind, name, users) VALUES(?, ?, ?, ?) ON CONFLICT(date, kind, name) DO UPDATE SET users = users + excluded.users', d, kind, name, n);
            }
          }
        }
        db.run('DELETE FROM usage_raw WHERE date = ?', d);
      }
      db.setSetting('lastRollup', today);
    });
  };

  // Numbers for the whole school are seen by everyone, teachers included. Entries a class hides from teachers
  // are left out, so the totals can never give away that a hidden entry exists. A class sees its own in full.
  const SCHOOL_WIDE = 'AND e.hidden = 0';
  function counts(where, args) {
    const by = Object.fromEntries(db.all(`SELECT kind, COUNT(*) AS n FROM events e WHERE e.status != 'deleted' AND e.kind != 'tip' ${where} GROUP BY kind`, ...args).map(x => [x.kind, x.n]));
    const one = sql => db.get(sql, ...args).n;
    return {
      tests: by.test || 0, homework: by.homework || 0, presentations: by.presentation || 0, makeups: by.makeup || 0, other: by.other || 0,
      bigTests: one(`SELECT COUNT(*) AS n FROM events e WHERE e.status != 'deleted' AND e.kind = 'test' AND e.size = 'big' ${where}`),
      cancelled: one(`SELECT COUNT(*) AS n FROM events e WHERE e.status = 'cancelled' AND e.kind != 'tip' ${where}`),
      confirmedByTeacher: one(`SELECT COUNT(*) AS n FROM events e WHERE e.status != 'deleted' AND e.kind != 'tip' AND e.teacher_confirmed IS NOT NULL ${where}`),
      votes: one(`SELECT COUNT(*) AS n FROM votes v JOIN events e ON e.id = v.event_id WHERE e.kind != 'tip' ${where}`),
      busiestWeekday: (db.get(`SELECT CAST(strftime('%w', e.date) AS INTEGER) AS wd, COUNT(*) AS n FROM events e WHERE e.status = 'active' AND e.kind = 'test' ${where} GROUP BY wd ORDER BY n DESC LIMIT 1`, ...args) || {}).wd ?? null,
      topSubjects: db.all(`SELECT e.subject AS code, COALESCE(s.name, e.subject) AS name, COUNT(*) AS n FROM events e LEFT JOIN subjects s ON s.class_id = e.class_id AND s.code = e.subject
        WHERE e.status != 'deleted' AND e.kind = 'test' ${where} GROUP BY COALESCE(s.name, e.subject) ORDER BY n DESC LIMIT 5`, ...args)
    };
  }

  function shares(kind) {
    const rows = db.all("SELECT name, SUM(users) AS n FROM stats_client WHERE kind = ? AND date >= date('now', '-90 days') GROUP BY name ORDER BY n DESC", kind);
    const total = rows.reduce((a, x) => a + x.n, 0);
    return { total, items: total ? rows.map(x => ({ name: x.name, pct: Math.round(1000 * x.n / total) / 10 })) : [] };
  }

  function buildSchool() {
    const today = U.todayPrague();
    // Only finished, rolled-up days: today's per-person rows are never part of what everyone sees.
    const t = db.get('SELECT SUM(seconds) AS s, SUM(users) AS n, COUNT(*) AS days FROM stats_daily');
    const firstEvent = db.get('SELECT MIN(created_at) AS d FROM events').d;
    return {
      since: firstEvent ? firstEvent.slice(0, 10) : today,
      classes: db.get('SELECT COUNT(*) AS n FROM classes WHERE archived = 0').n,
      students: db.get("SELECT COUNT(DISTINCT m.user_id) AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.status = 'approved' AND u.disabled = 0").n,
      teachers: db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'teacher' AND disabled = 0 AND pass_hash IS NOT NULL").n,
      ...counts(SCHOOL_WIDE, []),
      time: t.n ? { totalHours: Math.round(t.s / 360) / 10, avgMinutesPerDay: Math.round(t.s / t.n / 6) / 10, days: t.days } : null,
      os: shares('os'),
      browsers: shares('browser'),
      perClass: db.all(`SELECT c.name, COUNT(e.id) AS n FROM classes c LEFT JOIN events e ON e.class_id = c.id AND e.status != 'deleted' AND e.kind != 'tip' AND e.hidden = 0
        WHERE c.archived = 0 GROUP BY c.id ORDER BY n DESC, c.sort LIMIT 20`)
    };
  }
  function buildClass(classId) {
    return {
      name: db.get('SELECT name FROM classes WHERE id = ?', classId).name,
      members: db.get("SELECT COUNT(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.status = 'approved' AND u.disabled = 0 AND u.delete_requested_at IS NULL", classId).n,
      ...counts('AND e.class_id = ?', [classId])
    };
  }

  // The counting goes over every entry the school ever had, so the result is kept: it is rebuilt only after
  // something changed, and then not more often than every limits.statsCacheSeconds (20 s by default).
  const cache = new Map();
  function cached(key, build) {
    const c = cache.get(key), ttl = config.limits.statsCacheSeconds * 1000;
    if (c && (c.seq === S.writeSeq || Date.now() - c.at < ttl)) return c.data;
    if (cache.size > 500) cache.clear();
    const data = build();
    cache.set(key, { seq: S.writeSeq, at: Date.now(), data });
    return data;
  }

  r.get('/api/stats', ctx => {
    const u = access.requireUser(ctx);
    if (S.limited('heavy:' + u.id, 30, 60000)) throw new U.HttpError(429, 'Moc požadavků najednou. Chvilku počkej.');
    const classId = ctx.query.classId ? U.int(ctx.query.classId, { min: 1 }) : null;
    const mine = classId && access.membership(u, classId);
    return { school: cached('school', buildSchool), class: mine ? cached('class:' + classId, () => buildClass(classId)) : null, minGroup: MIN_GROUP };
  });

  // --- Export of one's own data (GDPR art. 15/20) ---
  r.get('/api/me/export', ctx => {
    const u = access.requireUser(ctx, { allowPending: true });
    if (S.limited('export:' + u.id, 5, 600000)) throw new U.HttpError(429, 'Export jde stáhnout nejvýš pětkrát za 10 minut.');
    const entry = 'e.id AS entryId, c.name AS class, e.kind, e.subject, e.date';
    const data = {
      exportedAt: new Date().toISOString(),
      app: 'Classradar',
      account: db.get(`SELECT id, email, name, role, created_at AS createdAt, last_login AS lastLogin, consent_stats AS statisticsConsent,
        consent_at AS statisticsConsentDecidedAt, terms_ver AS termsVersionAccepted, terms_at AS termsAcceptedAt, delete_requested_at AS deletionRequestedAt, cal_token IS NOT NULL AS hasCalendarAddress FROM users WHERE id = ?`, u.id),
      namesUsed: db.all('SELECT name FROM user_names WHERE user_id = ?', u.id).map(x => x.name),
      classes: db.all("SELECT c.name AS class, m.role, m.status, m.created_at AS requestedAt, m.decided_at AS decidedAt FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ?", u.id),
      groups: db.all('SELECT c.name AS class, g.code AS grp FROM user_groups ug JOIN groups g ON g.id = ug.group_id JOIN classes c ON c.id = g.class_id WHERE ug.user_id = ?', u.id),
      entriesCreated: db.all("SELECT e.id, c.name AS class, e.kind, e.size, e.subject, e.date, e.hour, e.topic, e.note, e.status, e.created_at AS createdAt FROM events e JOIN classes c ON c.id = e.class_id WHERE e.created_by = ? ORDER BY e.date", u.id),
      entriesConfirmedAsTeacher: db.all(`SELECT ${entry} FROM events e JOIN classes c ON c.id = e.class_id WHERE e.teacher_confirmed = ? ORDER BY e.date`, u.id),
      votes: db.all(`SELECT ${entry}, v.value, v.at FROM votes v JOIN events e ON e.id = v.event_id JOIN classes c ON c.id = e.class_id WHERE v.user_id = ? ORDER BY v.at`, u.id),
      participation: db.all(`SELECT ${entry} FROM participants p JOIN events e ON e.id = p.event_id JOIN classes c ON c.id = e.class_id WHERE p.user_id = ? ORDER BY e.date`, u.id),
      oralNotes: db.all('SELECT date, hour, subject, kind, text, at, removed FROM oral_notes WHERE user_id = ? ORDER BY id', u.id),
      historyLinesByYou: S.maskLog(db.all('SELECT id, event_id, user_id, ref_log, at, text FROM event_log WHERE user_id = ? ORDER BY id', u.id)).map(l => ({ entryId: l.event_id, at: l.at, text: l.text })),
      notifications: db.all(`SELECT at, text, read FROM notifications WHERE user_id = ?${S.shownNotes} ORDER BY id`, u.id),
      adminChangesAboutYou: db.all('SELECT at, text FROM admin_log WHERE target_id = ? ORDER BY id', u.id),
      adminChangesByYou: db.all('SELECT at, text FROM admin_log WHERE actor_id = ? ORDER BY id', u.id),
      passwordLinks: db.all(`SELECT l.kind, l.expires_at AS expiresAt, l.used_at AS usedOrCancelledAt, ${S.nameSql('c')} AS createdBy FROM links l LEFT JOIN users c ON c.id = l.created_by WHERE l.user_id = ?`, u.id),
      membershipRequestsDecidedByYou: db.get('SELECT COUNT(*) AS n FROM memberships WHERE decided_by = ?', u.id).n,
      asTeacher: u.role === 'teacher' ? {
        classesThatAllowYou: db.all('SELECT c.name AS class, t.allowed_at AS allowedAt FROM class_teachers t JOIN classes c ON c.id = t.class_id WHERE t.teacher_id = ?', u.id),
        subjects: db.all('SELECT c.name AS class, s.code, s.name FROM subjects s JOIN classes c ON c.id = s.class_id WHERE s.teacher_id = ?', u.id),
        timetableLessons: db.all('SELECT c.name AS class, t.day, t.hour, t.subject FROM timetable t JOIN classes c ON c.id = t.class_id WHERE t.teacher_id = ?', u.id)
      } : undefined,
      devicesWithNotifications: db.get('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?', u.id).n,
      sessions: db.all('SELECT created_at AS createdAt, last_seen AS lastUsed FROM sessions WHERE user_id = ?', u.id),
      usageToday: db.get('SELECT date, seconds, os, browser FROM usage_raw WHERE user_id = ?', u.id) || null,
      note: 'Hesla se ukládají jen jako otisk (scrypt), nejde je zobrazit. Statistiky starších dnů jsou jen souhrnné, bez vazby na vás. ' +
        'Texty oznámení a historie mohou jmenovat i jiné lidi (kdo co potvrdil nebo změnil).'
    };
    ctx.raw(200, JSON.stringify(data, null, 2), {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="classradar-moje-data-${U.todayPrague()}.json"`
    });
  });

  // --- Deleting one's own account: confirmed by password, erased after 14 days, cancellable until then ---
  r.post('/api/me/delete', async ctx => {
    const u = access.requireUser(ctx);
    // Another owner who is leaving too does not count: the school must keep one.
    if (u.role === 'owner' && !db.get("SELECT 1 FROM users WHERE role = 'owner' AND disabled = 0 AND delete_requested_at IS NULL AND id != ?", u.id)) {
      throw U.bad('Jste jediný hlavní správce. Nejdřív předejte správu jinému (příkazem na serveru).');
    }
    if (!await S.verifyUserPassword(u, ctx.body.password)) throw U.bad('Heslo nesedí.');
    db.tx(() => {
      db.run("UPDATE users SET delete_requested_at = datetime('now'), cal_token = ? WHERE id = ?", U.token(18), u.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
      db.run('DELETE FROM push_subs WHERE user_id = ?', u.id);
      db.run("UPDATE links SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", u.id);
      S.audit(u, { target: u.id, text: 'žádá o smazání účtu (za 14 dní)' });
    });
    return { ok: true };
  });

  r.post('/api/me/cancel-delete', ctx => {
    const u = access.requireUser(ctx, { allowPending: true });
    if (!u.delete_requested_at) return { ok: true };
    db.run('UPDATE users SET delete_requested_at = NULL WHERE id = ?', u.id);
    S.audit(u, { target: u.id, text: 'ruší žádost o smazání účtu' });
    return { ok: true };
  });
}

module.exports = { register, OS, BROWSERS, MIN_GROUP };
