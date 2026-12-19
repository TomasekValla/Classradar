'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

// Schema version history: bump SCHEMA_VERSION and add a step to MIGRATIONS for every change.
const MIGRATIONS = [
  // 1: initial schema
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    pass_hash TEXT,
    role TEXT NOT NULL DEFAULT 'student',          -- owner | school_admin | teacher | student
    disabled INTEGER NOT NULL DEFAULT 0,
    cal_token TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE links (                              -- one-time password reset / account setup links
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,                              -- reset | setup
    created_by INTEGER REFERENCES users(id),
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE TABLE classes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    sort INTEGER NOT NULL DEFAULT 0,
    auto_reject INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE memberships (
    user_id INTEGER NOT NULL REFERENCES users(id),
    class_id INTEGER NOT NULL REFERENCES classes(id),
    role TEXT NOT NULL DEFAULT 'member',             -- admin | deputy | member
    status TEXT NOT NULL DEFAULT 'pending',          -- pending | approved | rejected | removed
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    decided_by INTEGER REFERENCES users(id),
    decided_at TEXT,
    PRIMARY KEY (user_id, class_id)
  );
  CREATE INDEX memberships_class ON memberships(class_id, status);

  CREATE TABLE subjects (
    class_id INTEGER NOT NULL REFERENCES classes(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (class_id, code)
  );

  CREATE TABLE groups (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    code TEXT NOT NULL,
    subject TEXT,
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE user_groups (
    user_id INTEGER NOT NULL REFERENCES users(id),
    group_id INTEGER NOT NULL REFERENCES groups(id),
    PRIMARY KEY (user_id, group_id)
  );

  CREATE TABLE timetable (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    day INTEGER NOT NULL,                            -- 1 = Monday .. 5 = Friday
    hour INTEGER NOT NULL,                           -- lesson number, 0..10
    subject TEXT NOT NULL,
    group_id INTEGER REFERENCES groups(id),
    teacher_id INTEGER REFERENCES users(id),
    teacher_name TEXT NOT NULL DEFAULT '',
    parity TEXT NOT NULL DEFAULT 'all'               -- all | odd | even
  );
  CREATE INDEX timetable_class ON timetable(class_id);

  CREATE TABLE class_teachers (                      -- teachers the class allows to see its entries
    class_id INTEGER NOT NULL REFERENCES classes(id),
    teacher_id INTEGER NOT NULL REFERENCES users(id),
    allowed_by INTEGER REFERENCES users(id),
    allowed_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (class_id, teacher_id)
  );

  CREATE TABLE series (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    kind TEXT NOT NULL,
    every INTEGER NOT NULL DEFAULT 1,                -- 1 = every week, 2 = every other week
    until TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Everything is an event: tests, homework, presentations, make-up sessions, tips.
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    kind TEXT NOT NULL,                              -- test | homework | presentation | makeup | tip | other
    size TEXT NOT NULL DEFAULT 'normal',             -- small | normal | big (tests only)
    subject TEXT NOT NULL,
    group_id INTEGER REFERENCES groups(id),
    date TEXT NOT NULL,
    hour INTEGER,
    topic TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',           -- active | cancelled | deleted
    series_id INTEGER REFERENCES series(id),
    hidden INTEGER NOT NULL DEFAULT 0,               -- hidden from teachers (in the app only)
    teacher_confirmed INTEGER REFERENCES users(id),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    disputed_notified INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX events_class_date ON events(class_id, date);
  CREATE INDEX events_series ON events(series_id);

  CREATE TABLE votes (
    event_id INTEGER NOT NULL REFERENCES events(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    value INTEGER NOT NULL,                          -- 1 = yes, -1 = no
    at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (event_id, user_id)
  );

  CREATE TABLE participants (                        -- presenters, make-up session sign-ups
    event_id INTEGER NOT NULL REFERENCES events(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY (event_id, user_id)
  );

  CREATE TABLE event_log (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id),
    user_id INTEGER REFERENCES users(id),
    at TEXT NOT NULL DEFAULT (datetime('now')),
    text TEXT NOT NULL,
    before TEXT,                                     -- JSON snapshot for undo
    after TEXT,
    undoable INTEGER NOT NULL DEFAULT 0,
    undone INTEGER NOT NULL DEFAULT 0,
    batch TEXT                                       -- changes made together are undone together
  );
  CREATE INDEX event_log_event ON event_log(event_id);
  CREATE INDEX event_log_batch ON event_log(batch);

  CREATE TABLE oral_notes (                          -- per lesson: volunteers, "no examining today", notes
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    date TEXT NOT NULL,
    hour INTEGER NOT NULL,
    subject TEXT NOT NULL,
    kind TEXT NOT NULL,                              -- volunteer | noexam | note
    text TEXT NOT NULL DEFAULT '',
    user_id INTEGER NOT NULL REFERENCES users(id),
    at TEXT NOT NULL DEFAULT (datetime('now')),
    removed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX oral_class_date ON oral_notes(class_id, date);

  CREATE TABLE holidays (
    id INTEGER PRIMARY KEY,
    date_from TEXT NOT NULL,
    date_to TEXT NOT NULL,
    name TEXT NOT NULL
  );

  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    at TEXT NOT NULL DEFAULT (datetime('now')),
    text TEXT NOT NULL,
    link TEXT NOT NULL DEFAULT '',
    read INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX notifications_user ON notifications(user_id, read);

  CREATE TABLE push_subs (
    endpoint TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 2: last login, and a log of every administrative change (who changed what for whom)
  `
  ALTER TABLE users ADD COLUMN last_login TEXT;
  CREATE TABLE admin_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    actor_id INTEGER REFERENCES users(id),           -- NULL = server command line
    target_id INTEGER REFERENCES users(id),
    class_id INTEGER REFERENCES classes(id),
    text TEXT NOT NULL
  );
  CREATE INDEX admin_log_target ON admin_log(target_id);
  `,
  // 3: account deletion with a 14-day grace period, consent, anonymous usage statistics, subject teachers
  `
  ALTER TABLE users ADD COLUMN delete_requested_at TEXT;
  ALTER TABLE users ADD COLUMN consent_stats INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE subjects ADD COLUMN teacher_id INTEGER REFERENCES users(id);
  -- Raw usage is kept only until the nightly roll-up (at most two days), then only daily totals remain.
  CREATE TABLE usage_raw (
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0,
    os TEXT NOT NULL DEFAULT '',
    browser TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, date)
  );
  CREATE TABLE stats_daily (date TEXT PRIMARY KEY, seconds INTEGER NOT NULL, users INTEGER NOT NULL);
  CREATE TABLE stats_client (date TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, users INTEGER NOT NULL, PRIMARY KEY (date, kind, name));
  `,
  // 4: grouped notifications ("Jan, Jana and 5 others confirm..."): one row per person and topic, updated in place
  `
  ALTER TABLE notifications ADD COLUMN ref TEXT;
  ALTER TABLE notifications ADD COLUMN actors TEXT;
  ALTER TABLE notifications ADD COLUMN pushed_at TEXT;
  CREATE UNIQUE INDEX notifications_ref ON notifications(user_id, ref) WHERE ref IS NOT NULL;
  `,
  // 5: every name an account ever had, so erasing a person can also clean lines written under an older name
  `
  CREATE TABLE user_names (user_id INTEGER NOT NULL, name TEXT NOT NULL, PRIMARY KEY (user_id, name));
  INSERT OR IGNORE INTO user_names(user_id, name) SELECT id, name FROM users WHERE email NOT LIKE 'deleted-%@invalid';
  INSERT OR IGNORE INTO user_names(user_id, name)
    SELECT target_id, substr(text, instr(text, '„') + 1, instr(text, '“') - instr(text, '„') - 1) FROM admin_log
    WHERE target_id IS NOT NULL AND text LIKE 'mění si jméno z „%“ na „%“' AND instr(text, '“') > instr(text, '„') + 3
      AND target_id IN (SELECT id FROM users WHERE email NOT LIKE 'deleted-%@invalid');
  CREATE TRIGGER users_name_new AFTER INSERT ON users BEGIN
    INSERT OR IGNORE INTO user_names(user_id, name) VALUES (new.id, new.name);
  END;
  CREATE TRIGGER users_name_change AFTER UPDATE OF name ON users BEGIN
    INSERT OR IGNORE INTO user_names(user_id, name) VALUES (new.id, new.name);
  END;
  `,
  // 6: who a notification is about (ids, so erasing a person finds them without guessing from names), which
  //    history row an "undo" line quotes, when an account decided about statistics (asked per account, not per
  //    browser; usage counted under the older rule is dropped), indexes for the per-day counters
  `
  ALTER TABLE notifications ADD COLUMN actor_ids TEXT;
  ALTER TABLE event_log ADD COLUMN ref_log INTEGER;
  ALTER TABLE users ADD COLUMN consent_at TEXT;
  UPDATE users SET consent_stats = 0;
  DELETE FROM usage_raw;
  DELETE FROM stats_client;
  DELETE FROM stats_daily;
  CREATE INDEX events_creator ON events(created_by, created_at);
  CREATE INDEX oral_user_at ON oral_notes(user_id, at);
  CREATE INDEX event_log_user ON event_log(user_id);
  CREATE INDEX event_log_ref ON event_log(ref_log) WHERE ref_log IS NOT NULL;
  `,
  // 7: which login session turned on push notifications on a device, so logging out (or out of other devices,
  //    or an expired session) also stops the notifications on that device
  `
  ALTER TABLE push_subs ADD COLUMN session_hash TEXT;
  CREATE INDEX push_subs_session ON push_subs(session_hash);
  `,
  // 8: e-mail verification. Only a student who registers while e-mail sending is on starts unverified; every other
  //    account (existing ones, ones made by admins or on the server) counts as verified. The class chosen at
  //    registration (want_class) gets the request once the address is confirmed.
  `
  ALTER TABLE users ADD COLUMN email_unverified INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN want_class INTEGER;
  `,
  // 9: being let into a class (by any admin, any way) counts as a confirmed address for good, so such an account
  //    is never taken for an abandoned registration and cleaned up after leaving the class.
  `
  UPDATE users SET email_unverified = 0, want_class = NULL
    WHERE email_unverified = 1 AND id IN (SELECT user_id FROM memberships WHERE status = 'approved');
  CREATE TRIGGER memberships_vouch_ins AFTER INSERT ON memberships WHEN new.status = 'approved' BEGIN
    UPDATE users SET email_unverified = 0, want_class = NULL WHERE id = new.user_id AND email_unverified = 1;
  END;
  CREATE TRIGGER memberships_vouch_upd AFTER UPDATE OF status ON memberships WHEN new.status = 'approved' BEGIN
    UPDATE users SET email_unverified = 0, want_class = NULL WHERE id = new.user_id AND email_unverified = 1;
  END;
  `,
  // 10: which beta notice ('closed' or 'open') the account has confirmed; asked again when the stage changes.
  `
  ALTER TABLE users ADD COLUMN beta_ack TEXT;
  `,
  // 11: which version of the risk notice and terms of use the account accepted, and when. Accepting includes
  //     the statement that the person is 18 or older, or that a legal guardian agrees.
  `
  ALTER TABLE users ADD COLUMN terms_ver TEXT;
  ALTER TABLE users ADD COLUMN terms_at TEXT;
  `
];

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'classradar.db'));
  // secure_delete overwrites the content of deleted rows instead of leaving the old bytes in freed pages,
  // so an erased name or e-mail does not linger in the database file (right to erasure).
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;');
  const v = db.prepare('PRAGMA user_version').get().user_version;
  // A database upgraded by a newer version has tables and rules this version does not know. Refuse to touch it.
  if (v > MIGRATIONS.length) {
    db.close();
    throw new Error(`The database was upgraded by a newer Classradar (schema ${v}, this version knows ${MIGRATIONS.length}). ` +
      'Update Classradar again, or restore the backup written before that update (see UPDATING.md).');
  }
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return wrap(db);
}

// Small convenience layer with cached prepared statements.
function wrap(db) {
  const cache = new Map();
  // Prepared statements are cached; the cache is capped so no input can make it grow without end.
  const st = sql => {
    let s = cache.get(sql);
    if (!s) { if (cache.size >= 500) cache.delete(cache.keys().next().value); s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  return {
    raw: db,
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    exec: sql => db.exec(sql),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },
    setting(key, fallback = null) { const r = st('SELECT value FROM settings WHERE key = ?').get(key); return r ? JSON.parse(r.value) : fallback; },
    setSetting(key, value) { st('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); }
  };
}

module.exports = { open };
