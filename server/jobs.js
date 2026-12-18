'use strict';
const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');

const KIND_LABEL = { test: 'Test', homework: 'Úkol', presentation: 'Prezentace', makeup: 'Dopisování', other: 'Jiné' };
const SIZE_LABEL = { small: 'Malý test', normal: 'Test', big: 'Velký test' };

function label(e) { return e.kind === 'test' ? SIZE_LABEL[e.size] : KIND_LABEL[e.kind] || 'Záznam'; }

// Events a user should be reminded of / see in their calendar: their classes, whole class + their groups, no tips.
function userEvents(db, userId, from, to) {
  const u = db.get('SELECT * FROM users WHERE id = ?', userId);
  if (!u) return [];
  if (u.role === 'teacher') {
    return db.all(`SELECT e.*, c.name AS class_name, s.name AS subject_name, g.code AS group_code FROM events e
      JOIN classes c ON c.id = e.class_id LEFT JOIN subjects s ON s.class_id = e.class_id AND s.code = e.subject LEFT JOIN groups g ON g.id = e.group_id
      WHERE e.date BETWEEN ? AND ? AND e.status IN ('active','cancelled') AND e.kind != 'tip' AND (
        (e.class_id IN (SELECT class_id FROM class_teachers WHERE teacher_id = ?) AND e.hidden = 0) OR e.created_by = ? OR e.teacher_confirmed = ?)
      ORDER BY e.date, e.hour LIMIT 2000`, from, to, userId, userId, userId);
  }
  return db.all(`SELECT e.*, c.name AS class_name, s.name AS subject_name, g.code AS group_code FROM events e
    JOIN classes c ON c.id = e.class_id LEFT JOIN subjects s ON s.class_id = e.class_id AND s.code = e.subject LEFT JOIN groups g ON g.id = e.group_id
    JOIN memberships m ON m.class_id = e.class_id AND m.user_id = ? AND m.status = 'approved'
    WHERE e.date BETWEEN ? AND ? AND e.status IN ('active','cancelled') AND e.kind != 'tip'
      AND (e.group_id IS NULL OR e.group_id IN (SELECT group_id FROM user_groups WHERE user_id = ?))
    ORDER BY e.date, e.hour LIMIT 2000`, userId, from, to, userId);
}

function register(r, S) {
  const { db, config } = S;

  // --- Private calendar feed (ICS) ---
  r.get('/cal/:file', ctx => {
    // Calendar apps fetch every couple of hours; anything far above that is refused.
    if (S.limitedAddr('cal:' + ctx.ip, 120, 600000)) throw new U.HttpError(429, 'Too many requests.');
    const m = /^([A-Za-z0-9_-]{10,40})\.ics$/.exec(ctx.params.file);
    if (!m) throw U.notFound();
    const u = db.get('SELECT * FROM users WHERE cal_token = ? AND disabled = 0 AND delete_requested_at IS NULL', m[1]);
    if (!u) throw U.notFound();
    if (S.limited('calu:' + u.id, 30, 600000)) throw new U.HttpError(429, 'Too many requests.');
    const today = U.todayPrague();
    const items = userEvents(db, u.id, U.addDays(today, -30), U.addDays(today, 180));
    const { bells, reminderHour } = S.schoolInfo();
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
    const fold = line => { const out = []; let s = line; while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; if (/[\uD800-\uDBFF]/.test(s[n - 1])) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); } out.push(s); return out.join('\r\n'); };
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Classradar//CS', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${esc('Classradar' + (u.role === 'teacher' ? '' : ''))}`, 'X-PUBLISHED-TTL:PT2H', 'REFRESH-INTERVAL;VALUE=DURATION:PT2H'];
    for (const e of items) {
      const title = `${label(e)}: ${e.subject_name || e.subject}${e.group_code ? ' (' + e.group_code + ')' : ''}${u.role === 'teacher' ? ', ' + e.class_name : ''}`;
      lines.push('BEGIN:VEVENT', `UID:event-${e.id}@classradar`, `DTSTAMP:${stamp}`);
      const bell = e.hour !== null && bells[e.hour];
      if (bell) {
        const [h1, m1] = bell[0].split(':').map(Number), [h2, m2] = bell[1].split(':').map(Number);
        lines.push(`DTSTART:${utc(U.pragueToUtc(e.date, h1, m1))}`, `DTEND:${utc(U.pragueToUtc(e.date, h2, m2))}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${U.addDays(e.date, 1).replace(/-/g, '')}`);
      }
      lines.push(`SUMMARY:${esc((e.status === 'cancelled' ? 'ZRUŠENO: ' : '') + title)}`);
      const desc = [e.topic, e.hour !== null ? `${e.hour}. hodina` : '', e.note].filter(Boolean).join('\n');
      if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
      lines.push(`URL:${config.publicUrl}/#/e/${e.id}`);
      if (e.status === 'cancelled') lines.push('STATUS:CANCELLED');
      else if (e.kind === 'test' || e.kind === 'homework' || e.kind === 'presentation') {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc('Zítra: ' + title)}`,
          `TRIGGER;VALUE=DATE-TIME:${utc(U.pragueToUtc(U.addDays(e.date, -1), reminderHour, 0))}`, 'END:VALARM');
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    ctx.raw(200, lines.map(fold).join('\r\n') + '\r\n', { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=600' });
  });

  // --- Notifications (in app + push) ---
  // Accounts that are switched off or waiting for deletion get nothing new.
  const reachable = id => !!db.get('SELECT 1 FROM users WHERE id = ? AND disabled = 0 AND delete_requested_at IS NULL', id);
  // actorIds: the accounts the text names. When one of them is erased, the notification is removed by that id
  // (never by searching texts for a name).
  S.notify = (userIds, text, link = '', actorIds = []) => {
    const ids = [...new Set(userIds)].filter(id => id && reachable(id));
    const about = [...new Set(actorIds.filter(Boolean))];
    ids.forEach(id => db.run('INSERT INTO notifications(user_id, text, link, actor_ids) VALUES(?, ?, ?, ?)', id, text, link, about.length ? JSON.stringify(about) : null));
    // A text naming an account waiting for deletion stays held back in the app; it must not reach a phone either.
    const hidden = S.pendingIds();
    if (about.some(a => hidden.has(a))) return Promise.resolve(0);
    return ids.length ? S.pushTo(ids, { title: 'Classradar', body: text, url: '/' + (link || '') }).catch(() => 0) : Promise.resolve(0);
  };

  // Grouped notification: one row per person and topic (ref). Each new actor ({ id, name }) updates the same row
  // ("Jan, Jana a 5 dalších ...") and marks it unread again. The phone gets a push the first time and then
  // at most once every 3 hours for the same topic, so likes never turn into spam.
  S.notifyGrouped = (userId, ref, actor, render, link = '', { push = true } = {}) => {
    if (!userId || !reachable(userId)) return;
    const row = db.get('SELECT * FROM notifications WHERE user_id = ? AND ref = ?', userId, ref);
    // actors: [{ id, name }] (older rows hold plain names). Accounts waiting for deletion are dropped from the
    // row as soon as somebody else adds to it, so the row (and its push) names only people who may be named.
    let actors = [], about = [];
    try { actors = row && row.actors ? JSON.parse(row.actors) : []; } catch { actors = []; }
    try { about = row && row.actor_ids ? JSON.parse(row.actor_ids) : []; } catch { about = []; }
    const hidden = S.pendingIds();
    actors = actors.filter(a => !(a && typeof a === 'object' && hidden.has(a.id)));
    about = about.filter(id => !hidden.has(id));
    const nameOf = a => (a && typeof a === 'object' ? a.name : a);
    if (actor && actor.name) { actors = actors.filter(a => (a && typeof a === 'object' && actor.id ? a.id !== actor.id : nameOf(a) !== actor.name)); actors.unshift(actor.id ? { id: actor.id, name: actor.name } : actor.name); }
    if (actor && actor.id && !about.includes(actor.id)) about.push(actor.id);
    actors = actors.slice(0, 200);
    about = about.slice(-400);
    const text = render(actors.map(nameOf));
    const now = Date.now();
    const pushDue = push && (!row || !row.pushed_at || now - Date.parse(row.pushed_at + 'Z') > 3 * 3600000);
    const ids = about.length ? JSON.stringify(about) : null;
    if (row) db.run("UPDATE notifications SET text = ?, actors = ?, actor_ids = ?, link = ?, read = 0, at = datetime('now')" + (pushDue ? ", pushed_at = datetime('now')" : '') + ' WHERE id = ?', text, JSON.stringify(actors), ids, link, row.id);
    else db.run('INSERT INTO notifications(user_id, text, link, ref, actors, actor_ids, pushed_at) VALUES(?, ?, ?, ?, ?, ?, ' + (pushDue ? "datetime('now')" : 'NULL') + ')', userId, text, link, ref, JSON.stringify(actors), ids);
    if (pushDue) S.pushTo([userId], { title: 'Classradar', body: text, url: '/' + (link || '') }).catch(() => {});
  };
  // "Jan Novák", "Jan Novák a Jana Nováková", "Jan Novák, Jana Nováková a 5 dalších"
  S.namesPhrase = actors => {
    if (actors.length <= 1) return actors[0] || 'Někdo';
    if (actors.length === 2) return `${actors[0]} a ${actors[1]}`;
    const rest = actors.length - 2;
    return `${actors[0]}, ${actors[1]} a ${rest} ${rest === 1 ? 'další' : rest <= 4 ? 'další' : 'dalších'}`;
  };

  S.pushTo = async (userIds, message) => {
    if (!S.push) return 0;
    let n = 0;
    for (const id of userIds) {
      for (const sub of db.all('SELECT * FROM push_subs WHERE user_id = ?', id)) {
        const res = await S.push.send(sub, message);
        if (res === 'gone') db.run('DELETE FROM push_subs WHERE endpoint = ?', sub.endpoint);
        if (res === 'ok') n++;
      }
    }
    return n;
  };

  // Evening reminder: what is tomorrow (or on Monday, when sent on Friday).
  // S.lastPushes resolves when the phone notifications of the last run have been handed over (the command line waits for it).
  function sendReminders(date) {
    const wd = U.weekday(date);
    const target = wd === 5 ? U.addDays(date, 3) : wd >= 6 ? null : U.addDays(date, 1);
    S.lastPushes = Promise.resolve();
    if (!target) return 0;
    const users = db.all(`SELECT DISTINCT u.id FROM users u WHERE u.disabled = 0 AND u.delete_requested_at IS NULL AND (
      u.id IN (SELECT user_id FROM memberships WHERE status = 'approved') OR u.role = 'teacher')`);
    let n = 0;
    const pushes = [];
    for (const { id } of users) {
      const items = userEvents(db, id, target, target).filter(e => e.status === 'active');
      if (!items.length) continue;
      const when = wd === 5 ? 'V pondělí' : 'Zítra';
      const list = items.slice(0, 4).map(e => `${label(e)} ${e.subject_name || e.subject}`).join(', ') + (items.length > 4 ? ` a ${items.length - 4} další` : '');
      pushes.push(S.notify([id], `${when}: ${list}`, '#/prehled'));
      n++;
    }
    S.lastPushes = Promise.allSettled(pushes);
    return n;
  }
  S.sendReminders = sendReminders;

  // --- Nightly backup into backups/ (keeps the newest N) ---
  // Nightly backups are named by date (one per day, the newest `backupKeep` are kept).
  // Manual and pre-update backups get a unique name with the time and a tag, so they never overwrite
  // an earlier good copy (the newest 10 are kept).
  function backup(tag) {
    const dir = config.backupDir;
    if (!dir) return null;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Leftovers of a backup that failed half-way (full disk) only take space.
    for (const f of fs.readdirSync(dir)) if (/^classradar-.*\.db\.partial$/.test(f)) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
    const now = U.praguePartsNow();
    const stamp = [now.hour, now.minute, now.second].map(n => String(n).padStart(2, '0')).join('');
    const safeTag = tag ? String(tag).replace(/[^a-z0-9-]/gi, '').slice(0, 20) : '';
    const name = safeTag ? `classradar-${now.date}-${stamp}-${safeTag}.db` : `classradar-${now.date}.db`;
    let file = path.join(dir, name);
    for (let i = 2; safeTag && fs.existsSync(file); i++) file = path.join(dir, name.replace(/.db$/, `-${i}.db`));
    const tmp = file + '.partial';
    try {
      db.raw.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, file);   // a half-written file never replaces a good one
    } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
    // Old copies are removed only after the new one is safely written, and the new one is never removed.
    const keep = config.backupKeep;
    const mine = path.basename(file);
    const TAGGED = /^classradar-\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+\.db$/i;
    // The newest copy from before an update and from before a restore are the way back: they do not count
    // among the 10 tagged copies (they still expire by age below).
    const newestOf = re => fs.readdirSync(dir).filter(f => TAGGED.test(f) && re.test(f)).sort().pop();
    const wayBack = new Set([newestOf(/-before-update(-\d+)?\.db$/i), newestOf(/-before-restore(-\d+)?\.db$/i)].filter(Boolean));
    const prune = (re, n) => fs.readdirSync(dir).filter(f => re.test(f) && f !== mine && !wayBack.has(f)).sort().reverse().slice(Math.max(0, n - (re.test(mine) && !wayBack.has(mine) ? 1 : 0)))
      .forEach(f => fs.unlinkSync(path.join(dir, f)));
    prune(/^classradar-\d{4}-\d{2}-\d{2}\.db$/, keep);
    prune(TAGGED, 10);
    // Tagged copies also expire by age, like the nightly ones, so erased data does not live on in them.
    const maxAgeMs = keep * 86400000;
    fs.readdirSync(dir).filter(f => TAGGED.test(f) && f !== mine).forEach(f => {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > maxAgeMs) fs.unlinkSync(p);
    });
    return file;
  }
  S.backup = backup;

  // Timer: once a minute, check what is due today (Prague time). Every job has its own error handling,
  // so one failing job never stops the others.
  S.startJobs = () => {
    let lastBackupTry = 0;
    const job = (name, fn) => { try { fn(); } catch (e) { console.error(`[jobs] ${name} failed:`, e); } };
    const tick = () => {
      const now = U.praguePartsNow();
      job('reminders', () => {
        const { reminderHour } = S.schoolInfo();
        if (now.hour >= reminderHour && db.setting('lastReminder') !== now.date) {
          db.setSetting('lastReminder', now.date);
          const n = sendReminders(now.date);
          console.log(`[jobs] reminders sent to ${n} users`);
        }
      });
      // The day counts as backed up only after the copy is really written; a failed one is tried again every hour
      // and the owner sees it in the app (Škola) and in `admin stats`.
      if (now.hour >= config.backupHour && db.setting('lastBackup') !== now.date && Date.now() - lastBackupTry > 3600000) {
        lastBackupTry = Date.now();
        try {
          const f = backup();
          db.setSetting('lastBackup', now.date);
          if (f) { db.setSetting('lastBackupOk', new Date().toISOString()); db.setSetting('lastBackupError', null); console.log(`[jobs] backup written: ${path.basename(f)}`); }
        } catch (e) {
          db.setSetting('lastBackupError', `${new Date().toISOString()} ${String(e.message).slice(0, 200)}`);
          console.error('[jobs] BACKUP FAILED, will try again in an hour:', e.message);
        }
      }
      job('cleanup', () => {
        db.run("DELETE FROM sessions WHERE created_at < datetime('now', '-200 days')");
        db.run('DELETE FROM push_subs WHERE session_hash IS NOT NULL AND session_hash NOT IN (SELECT token_hash FROM sessions)');
        db.run("DELETE FROM links WHERE expires_at < datetime('now', '-30 days')");
        db.run("DELETE FROM notifications WHERE at < datetime('now', '-120 days')");
        // Copies of the database kept by `classradar.sh restore` expire like backups do.
        for (const f of fs.readdirSync(config.dataDir)) {
          if (!/^classradar\.db\.before-restore/.test(f)) continue;
          const p = path.join(config.dataDir, f);
          if (Date.now() - fs.statSync(p).mtimeMs > config.backupKeep * 86400000) fs.unlinkSync(p);
        }
      });
      // Accounts whose owner asked for deletion more than 14 days ago are erased now (a few per minute at most).
      for (const u of db.all("SELECT id, role FROM users WHERE delete_requested_at IS NOT NULL AND delete_requested_at < datetime('now', '-14 days') LIMIT 5")) {
        job('erase ' + u.id, () => {
          // The school must never end up without an owner: the last one is kept and the request is cancelled.
          if (u.role === 'owner' && !db.get("SELECT 1 FROM users WHERE role = 'owner' AND disabled = 0 AND delete_requested_at IS NULL AND id != ?", u.id)) {
            db.run('UPDATE users SET delete_requested_at = NULL WHERE id = ?', u.id);
            S.audit(null, { target: u.id, text: 'žádost o smazání zrušena: je to poslední hlavní správce' });
            console.log(`[jobs] account ${u.id} is the last owner, its deletion request was cancelled`);
            return;
          }
          S.eraseUser(u.id);
          console.log(`[jobs] erased account ${u.id} after the 14-day grace period`);
        });
      }
      // Self-registered accounts whose address was never confirmed are removed after a week, so a mistyped or
      // someone else's address does not stay taken.
      if (S.mailOn) {
        for (const u of db.all(`SELECT id FROM users WHERE role = 'student' AND email_unverified = 1 AND delete_requested_at IS NULL AND email NOT LIKE 'deleted-%@invalid'
            AND created_at < datetime('now', '-7 days') AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id) LIMIT 20`)) {
          job('unverified ' + u.id, () => { S.eraseUser(u.id); console.log(`[jobs] removed account ${u.id}: e-mail not confirmed within 7 days`); });
        }
      }
      job('statistics', () => { if (S.rollupStats) S.rollupStats(now.date); });
    };
    // Do not fire reminders for a day that already passed the hour when the server starts for the first time.
    const now = U.praguePartsNow();
    if (db.setting('lastReminder') === null && now.hour >= S.schoolInfo().reminderHour) db.setSetting('lastReminder', now.date);
    setTimeout(tick, 5000);
    return setInterval(tick, 60000);
  };
}

module.exports = { register, userEvents };
