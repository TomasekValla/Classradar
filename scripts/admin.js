'use strict';
// Classradar command line tool for the server operator. Run inside the container:
//   docker compose exec classradar node scripts/admin.js <command> [options]
// Commands are listed in `help`.
const fs = require('node:fs');
process.umask(0o077); // files this tool writes (database, backups) are readable only by the app user
const path = require('node:path');
const { loadConfig, createApp } = require('../server/main');
const U = require('../server/util');

function out(s = '') { process.stdout.write(s + '\n'); }
function die(s) { process.stderr.write(s + '\n'); process.exit(1); }

const HELP = `Classradar admin tool

  create-owner --email E --name N      new account with full rights, prints a setup link
                                       (for an existing account: --enable if it is switched off,
                                        --cancel-deletion if it asked to be deleted)
  people [--all]                       who has which role (owners, school admins, teachers, class admins)
  set-role --email E --role R          owner | school_admin | teacher | student (the only way to change owners;
                                       same --enable / --cancel-deletion as above)
  reset-link --email E                 one-time link to set a new password
                                       (--cancel-deletion if the account asked to be deleted)
  add-classes --names "1.A,2.A"        create classes
  add-holidays-2026                    Czech holidays for the 2026/27 school year
  backup [--tag T]                     write a backup now (backups/, expires like the nightly ones)
  stats                                counts of users, classes, entries, and the last nightly backup
  mail-test --to E                     send a test e-mail (checks the "mail" settings and the SMTP password)
  send-reminders                       send today's evening reminders now (the server then skips them today)
  revoke-sessions                      log everyone out, cancel open links and calendar addresses (after a restore)
  delete-user --email E --yes          remove a person's personal data (right to erasure)

 Trying the app with made-up people (never on a database with real accounts):
  seed-demo [--domain D] [--logins F] [--print] [--with-owner] [--delete-logins]
                                       16 classes, test accounts on @D (default classradar.test, must be a domain
                                       nobody can own: .test .example .invalid), sample class 3.B. Off localhost
                                       the passwords must have 12+ characters and the demo owner needs --with-owner.
  wipe-demo [--yes]                    without --yes: lists what would go. With --yes: removes the accounts seed-demo
                                       made, their entries in the demo class and its sample timetable.`;

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
// Options each command understands. Anything else is refused before the database is even opened, so a typo
// can never run something else than the operator meant.
const OPTIONS = {
  'create-owner': ['email', 'name', 'enable', 'cancel-deletion'], people: ['all'], 'set-role': ['email', 'role', 'enable', 'cancel-deletion'],
  'reset-link': ['email', 'cancel-deletion'], 'add-classes': ['names'], 'add-holidays-2026': [], backup: ['tag'], stats: [], 'send-reminders': [],
  'revoke-sessions': [], 'delete-user': ['email', 'yes'], 'seed-demo': ['domain', 'logins', 'print', 'with-owner', 'delete-logins', 'real-domain'],
  'wipe-demo': ['yes'], 'mail-test': ['to'], help: []
};
if (!Object.hasOwn(OPTIONS, cmd)) die(`Unknown command "${cmd}". Nothing was changed. Run: node scripts/admin.js help`);
for (const a of args.slice(1)) {
  if (a.startsWith('--') && !OPTIONS[cmd].includes(a.slice(2))) die(`Unknown option ${a} for ${cmd}. Nothing was changed. Run: node scripts/admin.js help`);
}
if (new Set(args.filter(a => a.startsWith('--'))).size !== args.filter(a => a.startsWith('--')).length) die('An option is given twice. Nothing was changed.');
// Options that take a value must have one (checked now, before anything is opened).
const VALUED = ['email', 'name', 'role', 'names', 'tag', 'domain', 'logins', 'to'];
args.forEach((a, i) => {
  if (a.startsWith('--') && VALUED.includes(a.slice(2)) && (args[i + 1] === undefined || args[i + 1].startsWith('--'))) die(`${a} needs a value. Nothing was changed.`);
});
const opt = name => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args[i + 1]; };
const flag = name => args.includes('--' + name);
if (cmd === 'help') { out(HELP); process.exit(0); }

let config, S;
try { config = loadConfig(); S = createApp(config).S; }
catch (e) { die('Classradar cannot open its data: ' + e.message); }
const db = S.db;

// Owners who can really act: not switched off and not waiting to be deleted.
const activeOwners = exceptId => db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND disabled = 0 AND delete_requested_at IS NULL AND id != ?", exceptId || 0).n;
// An account that is switched off or asked to be deleted is touched only when the operator says so.
function checkState(u) {
  if (u.disabled && !flag('enable')) die(`${u.email} is switched off. Add --enable if you really want to switch it on again.`);
  if (u.delete_requested_at && !flag('cancel-deletion')) die(`${u.email} asked for its account to be deleted (${u.delete_requested_at} UTC, erased 14 days later). Add --cancel-deletion to keep the account.`);
}

// reset = the account may be held by somebody else than the person it is meant for (a demo address anyone
// could have registered, a second run of seed-demo): every earlier access is cancelled first.
function ensureUser(email, name, role, password, reset = false) {
  email = email.toLowerCase();
  let u = db.get('SELECT * FROM users WHERE email = ?', email);
  const hash = password ? U.hashPassword(password) : null;
  if (u) {
    checkState(u);
    if (reset) S.resetCredentials(u.id, { keepMemberships: true });
    db.run('UPDATE users SET name = ?, role = ?, pass_hash = COALESCE(?, pass_hash), disabled = 0, delete_requested_at = NULL WHERE id = ?', name, role, hash, u.id);
  } else {
    const id = Number(db.run('INSERT INTO users(email, name, role, pass_hash, cal_token) VALUES(?, ?, ?, ?, ?)', email, name, role, hash, U.token(18)).lastInsertRowid);
    u = { id };
  }
  return db.get('SELECT * FROM users WHERE id = ?', u.id);
}

function addClasses(list) {
  let n = 0;
  for (const name of list) {
    if (!name || db.get('SELECT 1 FROM classes WHERE name = ?', name)) continue;
    S.createClass(name); n++;
  }
  return n;
}

function setMember(userId, classId, role, status = 'approved') {
  db.run(`INSERT INTO memberships(user_id, class_id, role, status, decided_at) VALUES(?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, class_id) DO UPDATE SET role = excluded.role, status = excluded.status`, userId, classId, role, status);
}

const DEFAULT_HOLIDAYS_2026 = [
  ['2026-10-28', '2026-10-30', 'Státní svátek a podzimní prázdniny'],
  ['2026-11-17', '2026-11-17', 'Den boje za svobodu a demokracii'],
  ['2026-12-23', '2027-01-03', 'Vánoční prázdniny'],
  ['2027-01-29', '2027-01-29', 'Pololetní prázdniny'],
  ['2027-03-25', '2027-03-29', 'Velikonoce'],
  ['2027-07-01', '2027-08-31', 'Letní prázdniny']
];

function nextSchoolDays(n) {
  const days = [];
  let d = U.todayPrague();
  while (days.length < n) {
    d = U.addDays(d, 1);
    if (U.weekday(d) <= 5 && !db.get('SELECT 1 FROM holidays WHERE ? BETWEEN date_from AND date_to', d)) days.push(d);
  }
  return days;
}

function seedDemo(loginsFile) {
  const domain = String(opt('domain') || 'classradar.test').toLowerCase().replace(/^@/, '');
  const suffix = '@' + domain;
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.publicUrl);

  // ---- Every check comes first. Nothing is written until all of them passed. ----
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) die('Refusing: --domain must be a domain name, e.g. classradar.test');
  // Demo accounts belong on a domain nobody can own, so they can never be mixed up with real people
  // (wipe-demo later removes them). .test, .example, .invalid and .localhost are reserved for exactly this.
  if (!/\.(test|example|invalid|localhost)$/.test(domain) && !flag('real-domain')) {
    die(`Refusing: "${domain}" could be a real domain. Use a reserved one such as classradar.test.\nIf this domain is yours and only made-up accounts will ever use it, add --real-domain.`);
  }
  if ((config.allowedEmailDomains || []).some(d => String(d).toLowerCase().replace(/^@/, '') === domain)) {
    die('Refusing: the demo domain is your real school domain. Use a domain nobody owns, e.g. classradar.test.');
  }
  // Accounts on the demo domain that this command did not create were registered by somebody. They are never
  // taken over (they would keep their login and get the demo role) and never counted as demo data.
  const mine = new Set(db.setting('demoUserIds', []) || []);
  const onDomain = db.all('SELECT id, email, disabled, delete_requested_at FROM users WHERE substr(email, -?) = ?', suffix.length, suffix);
  const foreign = onDomain.filter(u => !mine.has(u.id));
  if (foreign.length) {
    die(`Refusing: ${foreign.length} account(s) on @${domain} exist that seed-demo did not create (${foreign.slice(0, 3).map(u => u.email).join(', ')}${foreign.length > 3 ? ', ...' : ''}).\nSomebody registered them. Use another demo domain, or remove them first with delete-user.`);
  }
  if (onDomain.some(u => u.disabled || u.delete_requested_at)) die('Refusing: a demo account is switched off or waiting for deletion. Run wipe-demo --yes first, then seed-demo again.');
  const real = db.get("SELECT COUNT(*) AS n FROM users WHERE substr(email, -?) != ? AND role != 'owner' AND email NOT LIKE 'deleted-%@invalid'", suffix.length, suffix).n;
  if (real > 0) die(`Refusing: ${real} real account(s) exist. seed-demo is only for a fresh installation.`);
  const demoContent = db.get("SELECT COUNT(*) AS n FROM events e JOIN classes c ON c.id = e.class_id JOIN users u ON u.id = e.created_by WHERE c.name = '3.B' AND substr(u.email, -?) != ?", suffix.length, suffix).n;
  if (demoContent > 0) die('Refusing: class 3.B already has entries of real accounts.');
  let logins = {};
  if (loginsFile) {
    if (!fs.existsSync(loginsFile)) die('Logins file not found: ' + loginsFile);
    try { logins = JSON.parse(fs.readFileSync(loginsFile, 'utf8').replace(/^﻿/, '')); }
    catch (e) { die('The logins file is not valid JSON: ' + e.message); }
    if (!logins || typeof logins !== 'object' || Array.isArray(logins)) die('The logins file must be a JSON object, e.g. { "owner": "a long password", "school": "..." }');
    for (const [k, v] of Object.entries(logins)) {
      if (typeof v !== 'string' || v.length < 8) die(`Demo password for "${k}" must be text of at least 8 characters.`);
      if (!local && v.length < 12) die(`Demo password for "${k}" is too weak for a server reachable from outside (min 12 characters). Use generated passwords.`);
    }
  }
  if (!local && !flag('with-owner')) out('Note: off localhost the demo owner account is created only with --with-owner.');

  // ---- From here on everything is one transaction: all of it happens, or none. ----
  return db.tx(() => {
  db.setSetting('demoDomain', domain);
  const classes = ['1.A', '2.A', '3.A', '4.A', '1.B', '2.B', '3.B', '4.B', '1.C', '2.C', '3.C', '4.C', '5.C', '6.C', '7.C', '8.C'];
  out(`Classes added: ${addClasses(classes)}`);
  if (!db.get('SELECT 1 FROM holidays')) {
    DEFAULT_HOLIDAYS_2026.forEach(h => db.run('INSERT INTO holidays(date_from, date_to, name) VALUES(?, ?, ?)', ...h));
    out('Holidays for 2026/27 added (check them with the school).');
  }
  const pw = key => logins[key] || U.token(12);
  const accounts = [
    ...(local || flag('with-owner') ? [['owner', 'spravce', 'Hlavní Správce', 'owner']] : []),
    ['school', 'skola', 'Školní Admin', 'school_admin'],
    ['teacher', 'ucitel', 'Marie Učitelová', 'teacher'],
    ['teacher2', 'ucitel2', 'Karel Dějepisný', 'teacher'],
    ['classAdmin', 'predseda', 'Jan Novák', 'student'],
    ['deputy', 'zastupce', 'Jana Nováková', 'student'],
    ['student', 'student', 'Petr Svetr', 'student'],
    ['student2', 'student2', 'Prokop Dveře', 'student'],
    ['pending', 'cekatel', 'Anna Malá', 'student']
  ];
  const made = {};
  const report = [];
  for (const [key, local, name, role] of accounts) {
    const password = pw(key);
    made[key] = ensureUser(`${local}@${domain}`, name, role, password, true);
    report.push({ key, email: `${local}@${domain}`, name, role, password });
  }
  // Classmates without a login, so votes and names look real.
  const extra = ['Marek Dlouhý', 'Eliška Krátká', 'Tereza Veselá', 'Ondřej Smutný', 'Lucie Rychlá', 'Adam Pomalý', 'Klára Horká', 'Vojtěch Studený'];
  const extraUsers = extra.map((n, i) => ensureUser(`spoluzak${i + 1}@${domain}`, n, 'student', null, true));

  const cls = db.get("SELECT * FROM classes WHERE name = '3.B'");
  const cid = cls.id;
  db.setSetting('demoClassId', cid);
  setMember(made.classAdmin.id, cid, 'admin');
  setMember(made.deputy.id, cid, 'deputy');
  setMember(made.student.id, cid, 'member');
  setMember(made.student2.id, cid, 'member');
  setMember(made.pending.id, cid, 'member', 'pending');
  extraUsers.forEach(u => setMember(u.id, cid, 'member'));
  db.run('INSERT OR IGNORE INTO class_teachers(class_id, teacher_id, allowed_by) VALUES(?, ?, ?)', cid, made.teacher.id, made.classAdmin.id);

  // Demo class content is rebuilt from scratch every time.
  wipeClassContent(cid);
  const gid = {};
  for (const [code, subject] of [['ANJ1', 'ANJ'], ['ANJ2', 'ANJ'], ['FRJ', 'FRJ'], ['NEJ', 'NEJ']]) {
    gid[code] = Number(db.run('INSERT INTO groups(class_id, code, subject) VALUES(?, ?, ?)', cid, code, subject).lastInsertRowid);
  }
  const T = [
    ['FRJ/NEJ', 'M', 'ČJ', 'D', 'TV', 'TV'],
    ['ANJ', 'F', 'M', 'CH', 'ČJ', 'INF'],
    ['M', 'ZSV', 'FRJ/NEJ', 'BI', 'ZE', 'ČJ'],
    ['ČJ', 'M', 'ANJ', 'F', 'D', 'CH'],
    ['ZE', 'M', 'F', 'BI', 'ANJ', 'HV']
  ];
  const teacherOf = { M: 'Marie Učitelová', D: 'Karel Dějepisný' };
  T.forEach((row, di) => row.forEach((code, hi) => {
    const add = (subject, g) => db.run('INSERT INTO timetable(class_id, day, hour, subject, group_id, teacher_id, teacher_name, parity) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      cid, di + 1, hi + 1, subject, g || null, subject === 'M' ? made.teacher.id : subject === 'D' ? made.teacher2.id : null, teacherOf[subject] ? '' : '', 'all');
    if (code === 'ANJ') { add('ANJ', gid.ANJ1); add('ANJ', gid.ANJ2); }
    else if (code === 'FRJ/NEJ') { add('FRJ', gid.FRJ); add('NEJ', gid.NEJ); }
    else add(code);
  }));
  // Who teaches what (teachers see their subjects highlighted, others in grey).
  db.run("UPDATE subjects SET teacher_id = ? WHERE class_id = ? AND code IN ('M', 'F')", made.teacher.id, cid);
  db.run("UPDATE subjects SET teacher_id = ? WHERE class_id = ? AND code = 'D'", made.teacher2.id, cid);
  // Odd-week only lesson to show the every/odd/even feature.
  db.run("INSERT INTO timetable(class_id, day, hour, subject, parity) VALUES(?, 5, 7, 'INF', 'odd')", cid);

  [gid.ANJ1, gid.FRJ].forEach(g => db.run('INSERT OR IGNORE INTO user_groups(user_id, group_id) VALUES(?, ?)', made.student.id, g));
  [gid.ANJ1, gid.NEJ].forEach(g => db.run('INSERT OR IGNORE INTO user_groups(user_id, group_id) VALUES(?, ?)', made.classAdmin.id, g));
  [gid.ANJ2, gid.FRJ].forEach(g => db.run('INSERT OR IGNORE INTO user_groups(user_id, group_id) VALUES(?, ?)', made.deputy.id, g));
  [gid.ANJ2, gid.NEJ].forEach(g => db.run('INSERT OR IGNORE INTO user_groups(user_id, group_id) VALUES(?, ?)', made.student2.id, g));

  const days = nextSchoolDays(10);
  const hourOf = (d, subject) => { const s = db.get('SELECT hour FROM timetable WHERE class_id = ? AND day = ? AND subject = ? ORDER BY hour', cid, U.weekday(d), subject); return s ? s.hour : null; };
  const findDay = (subject, from = 0) => days.slice(from).find(d => hourOf(d, subject) !== null) || days[from];
  const ev = (o) => {
    const d = o.date;
    const id = Number(db.run(`INSERT INTO events(class_id, kind, size, subject, group_id, date, hour, topic, note, status, hidden, teacher_confirmed, created_by, series_id)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, cid, o.kind, o.size || 'normal', o.subject, o.group || null, d, o.hour ?? hourOf(d, o.subject),
      o.topic || '', o.note || '', o.status || 'active', o.hidden ? 1 : 0, o.teacher ? made.teacher.id : null, o.by.id, o.series || null).lastInsertRowid);
    db.run("INSERT INTO event_log(event_id, user_id, at, text) VALUES(?, ?, datetime('now', '-2 days'), ?)", id, o.by.id, `${o.by.name} vytváří ${o.word}`);
    (o.yes || []).forEach(u => db.run('INSERT OR IGNORE INTO votes(event_id, user_id, value) VALUES(?, ?, 1)', id, u.id));
    (o.no || []).forEach(u => db.run('INSERT OR IGNORE INTO votes(event_id, user_id, value) VALUES(?, ?, -1)', id, u.id));
    (o.participants || []).forEach(u => db.run('INSERT OR IGNORE INTO participants(event_id, user_id) VALUES(?, ?)', id, u.id));
    (o.log || []).forEach(t => db.run('INSERT INTO event_log(event_id, user_id, text) VALUES(?, ?, ?)', id, o.by.id, t));
    return id;
  };
  const all = [made.classAdmin, made.deputy, made.student, made.student2, ...extraUsers];
  made.owner = made.owner || null;
  ev({ kind: 'test', size: 'big', subject: 'M', date: findDay('M'), topic: 'Kvadratické nerovnice', note: 'Čtvrtletní práce, 45 minut.', by: made.classAdmin, word: 'test', yes: all.slice(0, 10), teacher: true, log: ['Marie Učitelová (vyučující) potvrzuje'] });
  ev({ kind: 'test', size: 'small', subject: 'ANJ', group: gid.ANJ1, date: findDay('ANJ'), topic: 'Unit 4, slovíčka', by: made.student, word: 'test', yes: [made.student, made.classAdmin] });
  ev({ kind: 'test', subject: 'ANJ', group: gid.ANJ2, date: findDay('ANJ'), topic: 'Present perfect', by: made.deputy, word: 'test', yes: [made.deputy, made.student2, extraUsers[0]] });
  ev({ kind: 'presentation', subject: 'D', date: findDay('D', 1), topic: 'Třicetiletá válka', by: made.deputy, word: 'prezentaci', yes: [made.deputy, made.student], participants: [made.deputy, made.student] });
  ev({ kind: 'homework', subject: 'F', date: findDay('F', 2), topic: 'Protokol z laboratorního cvičení', by: made.classAdmin, word: 'úkol', yes: all.slice(0, 6) });
  ev({ kind: 'makeup', subject: 'ČJ', date: findDay('ČJ', 3), hour: 7, topic: 'Hromadné dopisování testů', note: 'Učebna 204 po vyučování.', by: made.deputy, word: 'dopisování', yes: [made.deputy], participants: [made.deputy, extraUsers[2]] });
  ev({ kind: 'test', subject: 'CH', date: findDay('CH', 2), topic: 'Redoxní reakce', by: extraUsers[1], word: 'test', yes: [extraUsers[1]], no: [made.student, made.student2, extraUsers[3], extraUsers[4]] });
  ev({ kind: 'test', subject: 'BI', date: findDay('BI', 4), topic: 'Genetika', by: made.classAdmin, word: 'test', status: 'cancelled', yes: [made.classAdmin], log: ['Jan Novák ruší test'] });
  ev({ kind: 'test', subject: 'ZSV', date: findDay('ZSV', 0), topic: 'Ústava', by: made.student2, word: 'test', hidden: true, yes: [made.student2, made.classAdmin] });
  // Tip series: maths "maybe test" every Thursday-like day of maths, four weeks.
  const tipDay = findDay('M', 3);
  const sid = Number(db.run('INSERT INTO series(class_id, kind, every, until, created_by) VALUES(?, ?, 1, ?, ?)', cid, 'tip', U.addDays(tipDay, 21), made.student.id).lastInsertRowid);
  for (let w = 0; w < 4; w++) {
    ev({ kind: 'tip', subject: 'M', date: U.addDays(tipDay, 7 * w), topic: 'Píšeme skoro každý týden', by: made.student, word: 'pravidelný tip', yes: [made.student, made.student2], series: sid });
  }
  // Oral examination notes for the next maths lesson.
  const md = findDay('M');
  db.run("INSERT INTO oral_notes(class_id, date, hour, subject, kind, text, user_id) VALUES(?, ?, ?, 'M', 'volunteer', '', ?)", cid, md, hourOf(md, 'M'), made.student2.id);
  db.run("INSERT INTO oral_notes(class_id, date, hour, subject, kind, text, user_id) VALUES(?, ?, ?, 'ČJ', 'noexam', 'Paní profesorka říkala, že tento týden nezkouší.', ?)", cid, findDay('ČJ'), hourOf(findDay('ČJ'), 'ČJ'), made.deputy.id);

  // The list of accounts this command made: wipe-demo removes exactly these and nothing else.
  db.setSetting('demoUserIds', [...Object.values(made), ...extraUsers].map(u => u.id));
  // Demo accounts are "already onboarded": they have accepted the current notice/terms (and the pilot stage),
  // so they behave like real users who signed in long ago and are not stopped by the consent gate.
  db.run("UPDATE users SET terms_ver = ?, terms_at = datetime('now'), beta_ack = ? WHERE substr(email, -?) = ?",
    U.TERMS_VERSION, config.beta || null, suffix.length, suffix);
  out('Demo class 3.B filled.');
  return report;
  });
}

function wipeClassContent(cid) {
  db.run('DELETE FROM votes WHERE event_id IN (SELECT id FROM events WHERE class_id = ?)', cid);
  db.run('DELETE FROM participants WHERE event_id IN (SELECT id FROM events WHERE class_id = ?)', cid);
  db.run('DELETE FROM event_log WHERE event_id IN (SELECT id FROM events WHERE class_id = ?)', cid);
  db.run('DELETE FROM events WHERE class_id = ?', cid);
  db.run('DELETE FROM series WHERE class_id = ?', cid);
  db.run('DELETE FROM oral_notes WHERE class_id = ?', cid);
  db.run('DELETE FROM timetable WHERE class_id = ?', cid);
  db.run('DELETE FROM user_groups WHERE group_id IN (SELECT id FROM groups WHERE class_id = ?)', cid);
  db.run('DELETE FROM groups WHERE class_id = ?', cid);
}

function demoUserIds() {
  // The accounts seed-demo created, by id. Nothing is ever picked by its e-mail address alone...
  const stored = db.setting('demoUserIds');
  if (Array.isArray(stored)) return stored.filter(id => db.get('SELECT 1 FROM users WHERE id = ?', id));
  // ...except demo data made by an older version, which kept no list: those are found by the demo domain,
  // and an owner is taken only if it is the demo owner address itself.
  const domain = db.setting('demoDomain');
  if (!domain) return [];
  const suffix = '@' + String(domain).toLowerCase();
  return db.all('SELECT id, email, role FROM users WHERE substr(email, -?) = ?', suffix.length, suffix)
    .filter(u => u.role !== 'owner' || u.email === 'spravce' + suffix).map(u => u.id);
}

function wipeDemo(ids) {
  const domain = db.setting('demoDomain');
  const cid = db.setting('demoClassId');
  const idList = JSON.stringify(ids);
  const inIds = 'IN (SELECT value FROM json_each(?))';
  let events = 0, orphaned = [], kept = 0;
  db.tx(() => {
    // Entries the demo accounts made in the demo class go away with everything attached to them. Entries they
    // made in other classes (a demo teacher can add a test anywhere) stay for those classes, without an author.
    const ev = JSON.stringify(cid ? db.all(`SELECT id FROM events WHERE class_id = ? AND created_by ${inIds}`, cid, idList).map(e => e.id) : []);
    events = JSON.parse(ev).length;
    kept = db.get(`SELECT COUNT(*) AS n FROM events WHERE created_by ${inIds} AND id NOT ${inIds}`, idList, ev).n;
    for (const t of ['votes', 'participants', 'event_log']) db.run(`DELETE FROM ${t} WHERE event_id ${inIds}`, ev);
    db.run(`DELETE FROM events WHERE id ${inIds}`, ev);
    db.run(`DELETE FROM series WHERE created_by ${inIds} AND id NOT IN (SELECT series_id FROM events WHERE series_id IS NOT NULL)`, idList);
    // The sample timetable and groups of the demo class, unless real people already use that class.
    const realMembers = cid ? db.get(`SELECT COUNT(*) AS n FROM memberships WHERE class_id = ? AND status IN ('approved','pending') AND user_id NOT ${inIds}`, cid, idList).n : 0;
    if (realMembers) out(`Class timetable and groups kept: ${realMembers} real member(s) use that class.`);
    if (cid && !realMembers) {
      db.run('DELETE FROM timetable WHERE class_id = ?', cid);
      db.run('DELETE FROM user_groups WHERE group_id IN (SELECT id FROM groups WHERE class_id = ?)', cid);
      db.run('UPDATE events SET group_id = NULL WHERE group_id IN (SELECT id FROM groups WHERE class_id = ?)', cid);
      db.run('DELETE FROM groups WHERE class_id = ?', cid);
    }
    // Real classes whose only class admin was a demo account: the operator has to name a new one.
    orphaned = db.all(`SELECT DISTINCT c.name FROM memberships m JOIN classes c ON c.id = m.class_id
      WHERE m.user_id ${inIds} AND m.role = 'admin' AND m.status = 'approved'
        AND EXISTS (SELECT 1 FROM memberships r WHERE r.class_id = m.class_id AND r.status = 'approved' AND r.user_id NOT ${inIds})
        AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.class_id = m.class_id AND x.role = 'admin' AND x.status = 'approved' AND x.user_id NOT ${inIds})`,
      idList, idList, idList).map(x => x.name);
    // The demo accounts themselves. Their own lines in entries of real people lose the name, like after delete-user.
    db.run(`UPDATE event_log SET text = 'Ukázkový účet' || substr(text, length(u.name) + 1) FROM users u
      WHERE u.id = event_log.user_id AND event_log.user_id ${inIds} AND substr(event_log.text, 1, length(u.name)) = u.name`, idList);
    db.run(`DELETE FROM notifications WHERE actor_ids IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(notifications.actor_ids) a WHERE a.value ${inIds})`, idList);
    // Whatever still points at these accounts is unlinked or removed. The references are read from the database
    // itself, so a column added by a later version can never make this command fail half-way.
    for (const t of db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'users'")) {
      const cols = db.all(`PRAGMA table_info("${t.name}")`);
      for (const fk of db.all(`PRAGMA foreign_key_list("${t.name}")`)) {
        if (fk.table !== 'users') continue;
        const col = cols.find(c => c.name === fk.from);
        if (col && (col.notnull || col.pk)) db.run(`DELETE FROM "${t.name}" WHERE "${fk.from}" ${inIds}`, idList);
        else db.run(`UPDATE "${t.name}" SET "${fk.from}" = NULL WHERE "${fk.from}" ${inIds}`, idList);
      }
    }
    for (const t of ['user_names', 'usage_raw']) db.run(`DELETE FROM ${t} WHERE user_id ${inIds}`, idList);
    db.run(`DELETE FROM users WHERE id ${inIds}`, idList);
    const broken = db.all('PRAGMA foreign_key_check');
    if (broken.length) throw new Error('Refusing to finish: ' + broken.length + ' row(s) would point to removed accounts (' + [...new Set(broken.map(b => b.table))].join(', ') + '). Nothing was changed.');
    db.setSetting('demoDomain', null);
    db.setSetting('demoClassId', null);
    db.setSetting('demoUserIds', null);
  });
  out(`Removed ${ids.length} demo accounts${domain ? ' (@' + domain + ')' : ''}, ${events} entries they created in the demo class, and its sample timetable and groups.`);
  if (kept) out(`${kept} entries a demo account added to other classes were kept for those classes, without an author.`);
  if (orphaned.length) out(`Note: these classes had only a demo account as class admin and now have none: ${orphaned.join(', ')}. Name a new one in Škola > Lidé a role.`);
  out('Real accounts, their entries, classes, holidays and settings were kept.');
}

async function main() {
  switch (cmd) {
    case 'create-owner': {
      const email = opt('email'), name = opt('name');
      if (!email || !name) die('Usage: create-owner --email you@school.cz --name "Your Name"');
      const before = db.get('SELECT * FROM users WHERE email = ?', U.email(email));
      if (before) checkState(before);
      let link;
      db.tx(() => {
        // An existing account may be held by anybody: its old password, sessions and links are cancelled.
        const u = ensureUser(U.email(email), U.personName(name), 'owner', null, !!before);
        S.audit(null, { target: u.id, text: 'zakládá účet hlavního správce' });
        link = S.makeLink(u.id, 'setup', null, 72);
      });
      out(`Owner account ready: ${U.email(email)}${before ? ' (existing account: its old password and sessions were cancelled)' : ''}`);
      out(`Open this link within 72 hours to set the password:\n${link}`);
      break;
    }
    case 'people': {
      // Everyone with a role above student, plus class admins and deputies. --all lists every account.
      const all = flag('all');
      const rows = db.all(`SELECT u.id, u.email, u.name, u.role, u.disabled, u.delete_requested_at AS del, u.pass_hash IS NOT NULL AS pw, u.last_login,
          (SELECT group_concat(c.name || ':' || m.role, ' ') FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = u.id AND m.status = 'approved') AS cls
        FROM users u ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'school_admin' THEN 1 WHEN 'teacher' THEN 2 ELSE 3 END, u.name`);
      for (const r of rows) {
        const classRoles = (r.cls || '').split(' ').filter(x => x && !x.endsWith(':member'));
        if (!all && r.role === 'student' && !classRoles.length) continue;
        out(`${r.role.padEnd(13)} ${r.email.padEnd(40)} ${r.name.padEnd(24)} ${r.disabled ? 'DISABLED ' : ''}${r.del ? 'ASKED-FOR-DELETION ' : ''}${r.pw ? '' : 'NO-PASSWORD '}${classRoles.join(' ')}`);
      }
      break;
    }
    case 'set-role': {
      // The only way to add, hand over or remove an owner. Also a rescue when nobody can log in.
      const email = opt('email'), role = opt('role');
      const roles = ['owner', 'school_admin', 'teacher', 'student'];
      if (!email || !roles.includes(role)) die(`Usage: set-role --email E --role ${roles.join('|')}`);
      const u = db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
      if (!u) die('No account with that email. Use create-owner to create a new owner account.');
      if (u.role === role) { out(`${u.email} already is ${role}.`); break; }
      checkState(u);
      if (u.role === 'owner' && activeOwners(u.id) < 1) {
        die('This is the last owner who can act (others are switched off or asked for deletion). Make someone else owner first (set-role --email OTHER --role owner).');
      }
      if ((role === 'teacher' || role === 'school_admin') && db.get("SELECT 1 FROM memberships WHERE user_id = ? AND status = 'approved'", u.id)) {
        die('This account is a member of a class; teachers and school admins cannot be class members. Remove it from its classes first.');
      }
      const raise = u.role === 'student' && role !== 'student';
      let link = null;
      db.tx(() => {
        db.run('UPDATE users SET role = ?, disabled = 0, delete_requested_at = NULL WHERE id = ?', role, u.id);
        if (u.role === 'teacher') db.run('DELETE FROM class_teachers WHERE teacher_id = ?', u.id);
        if (raise) { S.resetCredentials(u.id, { keepMemberships: role === 'owner' }); link = S.makeLink(u.id, 'setup', null, 72); }
        S.audit(null, { target: u.id, text: `mění roli: ${u.role} na ${role}${raise ? ' (původní heslo a přihlášení zrušeny)' : ''}` });
      });
      out(`${u.email}: ${u.role} -> ${role}`);
      if (link) out(`It was a self-registered account, so its old password and sessions were cancelled. Setup link (72 h), give it only to the real person:\n${link}`);
      break;
    }
    case 'reset-link': {
      const email = opt('email');
      const u = email && db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
      if (!u) die('No account with that email.');
      if (u.disabled) die(`${u.email} is switched off, a link would not work. Switch it on first (Škola > Lidé a role, or set-role ... --enable).`);
      if (u.delete_requested_at) {
        if (!flag('cancel-deletion')) die(`${u.email} asked for its account to be deleted (${u.delete_requested_at} UTC). A link would not work. Add --cancel-deletion only if the person asked you to keep the account.`);
        db.run('UPDATE users SET delete_requested_at = NULL WHERE id = ?', u.id);
        S.audit(null, { target: u.id, text: 'ruší žádost o smazání účtu (server)' });
      }
      S.audit(null, { target: u.id, text: 'vytváří odkaz na heslo (server)' });
      out(S.makeLink(u.id, u.pass_hash ? 'reset' : 'setup', null, 72));
      break;
    }
    case 'add-classes': {
      const list = (opt('names') || '').split(',').map(s => s.trim()).filter(Boolean);
      if (!list.length) die('Usage: add-classes --names "1.A,2.A,3.A"');
      out(`Classes added: ${addClasses(list)}`);
      break;
    }
    case 'add-holidays-2026': {
      DEFAULT_HOLIDAYS_2026.forEach(h => { if (!db.get('SELECT 1 FROM holidays WHERE date_from = ?', h[0])) db.run('INSERT INTO holidays(date_from, date_to, name) VALUES(?, ?, ?)', ...h); });
      out('Done. Add your district\'s spring holidays in the app (Škola > Prázdniny).');
      break;
    }
    case 'seed-demo': {
      const file = opt('logins');
      const report = seedDemo(file);
      if (file && flag('delete-logins')) fs.unlinkSync(file);
      if (flag('print')) report.forEach(r => out(`${r.role.padEnd(12)} ${r.email.padEnd(40)} ${r.password}`));
      else out(`Test accounts ready (${report.length}). Passwords: ${file ? 'from the logins file' : 'random ones were set (no --logins file given): use reset-link, or run again with --print'}.`);
      break;
    }
    case 'wipe-demo': {
      const ids = demoUserIds();
      if (!ids.length) die('There is no demo data here (seed-demo was not run on this database).');
      const who = db.all('SELECT email, role FROM users WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', JSON.stringify(ids));
      // The school must keep an owner who can act.
      if (activeOwners(0) > 0 && !db.get(`SELECT 1 FROM users WHERE role = 'owner' AND disabled = 0 AND delete_requested_at IS NULL AND id NOT IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))) {
        die('Refusing: the only owner is a demo account. Create your real owner first: create-owner --email you@school.cz --name "Your Name"');
      }
      if (!flag('yes')) {
        out(`This would remove ${who.length} demo accounts, the entries they created in the demo class and its sample timetable:`);
        who.forEach(u => out(`  ${u.role.padEnd(13)} ${u.email}`));
        die('Nothing was changed. Run again with --yes to do it.');
      }
      const b = S.backup('before-wipe-demo');
      if (!b) die('Refusing: backups are turned off in config.json, so there would be no way back.');
      out(`Backup written: ${b}`);
      wipeDemo(ids);
      break;
    }
    case 'revoke-sessions': {
      // After restoring a backup: everything that would let an old login in again is cancelled.
      const n = db.run('DELETE FROM sessions').changes;
      db.run("UPDATE links SET used_at = datetime('now') WHERE used_at IS NULL");
      db.run('UPDATE users SET cal_token = NULL');
      out(`Removed ${n} sessions, cancelled open password links and private calendar addresses (people add the new address from Nastavení).`);
      break;
    }
    case 'delete-user': {
      const email = opt('email');
      const u = email && db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
      if (!u) die('No account with that email.');
      if (u.role === 'owner' && activeOwners(u.id) < 1) die('This is the last owner who can act. Make someone else owner first.');
      if (!flag('yes')) die(`This removes the personal data of ${u.name} <${u.email}> for good (name, e-mail, access, votes). Entries they wrote stay without their name. Run again with --yes.`);
      const b = S.backup('before-delete-user');
      S.eraseUser(u.id);
      out(b ? `Done. A backup from just before is in ${b}; delete it too if the data must be gone everywhere.` : 'Done. No backup was written (backups are turned off in config.json).');
      break;
    }
    case 'backup': {
      const f = S.backup(opt('tag') || 'manual');
      if (!f) die('No backup was written: backups are turned off in config.json ("backupDir": null).');
      out(`Backup written: ${f}`);
      break;
    }
    case 'send-reminders': {
      const today = U.todayPrague();
      const n = S.sendReminders(today);
      await S.lastPushes;                       // phone notifications really leave before this tool exits
      db.setSetting('lastReminder', today);      // the running server does not send the same ones again tonight
      out(`Reminders sent to ${n} users. The server will not repeat them today.`);
      break;
    }
    case 'mail-test': {
      if (!S.mail.enabled) die(config.mail ? 'E-mail is off: CLASSRADAR_SMTP_PASSWORD is empty (put it in .env next to docker-compose.yml).' : 'E-mail is off: config.json has no "mail" section (see INSTALLATION.md).');
      const to = opt('to');
      if (!to || !/^[^\s@]+@[^\s@]+$/.test(to)) die('--to needs an e-mail address.');
      const ok = await S.mail.send({ to, subject: 'Classradar: zkušební e-mail', text: 'Posílání e-mailů z Classradaru funguje.' });
      if (!ok) die(`Sending failed: ${S.mail.stats.lastError || 'unknown error'}`);
      out(`Test e-mail sent to ${to}. If it does not arrive within a few minutes, check the spam folder.`);
      break;
    }
    case 'stats': {
      const n = t => db.get(`SELECT COUNT(*) AS n FROM ${t}`).n;
      out(`users ${n('users')}, classes ${n('classes')}, events ${n('events')}, memberships ${n('memberships')}`);
      const okAt = db.setting('lastBackupOk'), err = db.setting('lastBackupError');
      out(!config.backupDir ? 'backups: turned off in config.json' : `last nightly backup: ${okAt || 'none yet'}${err ? '   LAST ERROR: ' + err : ''}`);
      break;
    }
  }
}

main().then(() => { try { db.raw.close(); } catch {} process.exit(0); },
  e => { try { db.raw.close(); } catch {} die(`${cmd} failed, nothing was changed: ${e && e.message ? e.message : e}`); });
