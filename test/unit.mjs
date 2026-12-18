// Checks that need no running server: address grouping, config loading, opening the database,
// backups and the nightly statistics roll-up. Uses its own folder in the system temp directory.
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const U = require('../server/util.js');
const DB = require('../server/db.js');
const { loadConfig, createApp } = require('../server/main.js');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const throws = (fn, re, m) => { try { fn(); ok(false, m + ' (did not fail)'); } catch (e) { ok(re.test(e.message), m + ': ' + e.message.slice(0, 90)); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'classradar-unit-'));
for (const k of ['PORT', 'HOST', 'CLASSRADAR_DATA', 'CLASSRADAR_BACKUPS']) delete process.env[k];

// --- Addresses: IPv6 is counted by its /64 network ---
ok(U.clientNet('203.0.113.7') === '203.0.113.7' && U.clientNet('::ffff:203.0.113.7') === '203.0.113.7', 'IPv4 addresses stay as they are');
ok(U.clientNet('2001:db8:1:2::1') === U.clientNet('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), 'two addresses of one IPv6 /64 count as one visitor');
ok(U.clientNet('2001:db8:1:2::1') !== U.clientNet('2001:db8:1:3::1'), 'different /64 networks are different visitors');

// --- Config: typos must not turn into something dangerous ---
const cfgFile = path.join(tmp, 'config.json');
const load = text => { fs.writeFileSync(cfgFile, text); process.env.CLASSRADAR_CONFIG = cfgFile; return loadConfig(); };
ok(load('﻿{"publicUrl":"https://x.example"}').publicUrl === 'https://x.example', 'a config file saved with a byte-order mark is read');
const odd = load('{"backupKeep":"14 days","backupHour":"3 am","limits":{"writesPerMinute":"lots"}}');
ok(odd.backupKeep === 14 && odd.backupHour === 3 && odd.limits.writesPerMinute === 90, 'non-numbers fall back to the defaults');
const low = load('{"backupKeep":0.4,"backupHour":24}');
ok(low.backupKeep >= 1 && low.backupHour === 23, 'numbers out of range are clamped (never "keep 0 backups")');
throws(() => load('{"publicUrl": '), /not valid JSON/, 'broken JSON gives a readable message');
fs.rmSync(cfgFile); fs.mkdirSync(cfgFile);
throws(() => { process.env.CLASSRADAR_CONFIG = cfgFile; loadConfig(); }, /is a folder/, 'config.json that is a folder gives a readable message');
fs.rmdirSync(cfgFile);

// --- Database: a newer schema is refused instead of being opened by older code ---
const dataDir = path.join(tmp, 'data'), backupDir = path.join(tmp, 'backups');
DB.open(dataDir).raw.close();
{ const d = new DatabaseSync(path.join(dataDir, 'classradar.db')); const v = d.prepare('PRAGMA user_version').get().user_version; d.exec(`PRAGMA user_version = ${v + 5}`); d.close();
  throws(() => DB.open(dataDir), /newer Classradar/, 'a database upgraded by a newer version is refused');
  const d2 = new DatabaseSync(path.join(dataDir, 'classradar.db')); d2.exec(`PRAGMA user_version = ${v}`); d2.close(); }

// --- Backups ---
const config = load(JSON.stringify({ publicUrl: 'http://localhost:1', dataDir, backupDir, backupKeep: 2, push: false }));
const { S } = createApp(config);
fs.mkdirSync(backupDir, { recursive: true });
for (const d of ['2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04']) fs.writeFileSync(path.join(backupDir, `classradar-${d}.db`), 'old');
fs.writeFileSync(path.join(backupDir, 'classradar-2020-01-05.db.partial'), 'half');
fs.writeFileSync(path.join(backupDir, 'my-own-notes.txt'), 'keep me');
const first = S.backup();
let files = fs.readdirSync(backupDir).sort();
ok(fs.existsSync(first) && fs.statSync(first).size > 1000, 'a nightly backup is written');
ok(files.filter(f => /^classradar-\d{4}-\d\d-\d\d\.db$/.test(f)).length === 2 && files.includes('classradar-2020-01-04.db'), 'only the newest backupKeep nightly copies stay, the new one among them: ' + files.join(', '));
ok(!files.some(f => f.endsWith('.partial')) && files.includes('my-own-notes.txt'), 'leftovers of a failed backup are removed, other files are not touched');
const t1 = S.backup('manual'), t2 = S.backup('manual');
ok(t1 !== t2 && fs.existsSync(t1) && fs.existsSync(t2), 'tagged backups never overwrite each other');
config.backupKeep = 1;
const again = S.backup();
ok(fs.existsSync(again), 'with backupKeep 1 the backup just written is still there');
config.backupKeep = 2;

// --- Statistics roll-up: only days with at least 5 people, only device families of at least 5 people ---
const db = S.db;
const row = (user, date, os_, browser) => db.run('INSERT INTO usage_raw(user_id, date, seconds, os, browser) VALUES(?, ?, 600, ?, ?)', user, date, os_, browser);
for (let i = 1; i <= 4; i++) row(i, '2026-03-02', 'Windows', 'Chrome');                       // a quiet day: 4 people
for (let i = 1; i <= 5; i++) row(i, '2026-03-03', 'Windows', i <= 5 ? 'Chrome' : 'Firefox');  // 5 x Windows
row(6, '2026-03-03', 'Linux', 'Vivaldi');                                                    // one person with a rare setup
S.rollupStats('2026-03-10');
const daily = db.all('SELECT * FROM stats_daily ORDER BY date');
const client = db.all('SELECT kind, name, users FROM stats_client ORDER BY kind, name');
ok(daily.length === 1 && daily[0].date === '2026-03-03' && daily[0].users === 6, 'a day with fewer than 5 people is not counted at all');
ok(client.length === 2 && client.every(c => c.users >= 5) && !client.some(c => /Linux|Vivaldi|Jiný/.test(c.name)), 'a device family used by one person appears nowhere: ' + JSON.stringify(client));
ok(db.get('SELECT COUNT(*) AS n FROM usage_raw').n === 0, 'the per-person rows are gone after the roll-up');

S.db.raw.close();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
