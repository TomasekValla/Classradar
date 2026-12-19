// Runs every test file against a fresh local server with demo data.
//   node test/run.mjs            all groups
//   node test/run.mjs notify     only the groups that contain the named file(s)
// Each group gets its own empty database in the system temp folder (removed afterwards) and its own server
// on port 8099, so the tests never touch real data and rate limits start from zero.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const PORT = 8099;
const GROUPS = [
  { files: ['unit', 'smtp'], server: false },
  { files: ['flow', 'security', 'security2', 'security3'], limits: { writesPerMinute: 5000, writesPerDay: 100000, readsPerMinute: 20000, statsCacheSeconds: 0 } },
  { files: ['notify'], limits: { writesPerMinute: 5000 } },
  { files: ['security4'], limits: { statsCacheSeconds: 0 } },   // otherwise the default limits, as a school would run it
  { files: ['security5', 'pending', 'sessions', 'audit7', 'oral', 'assets', 'ownerclass'], limits: { writesPerMinute: 5000, writesPerDay: 100000, statsCacheSeconds: 0 } },
  { files: ['terms'], beta: 'closed', limits: { writesPerMinute: 5000, writesPerDay: 100000, statsCacheSeconds: 0 } },   // pilot on, so a fresh account is pending until it accepts
  { files: ['limits'], limits: { writesPerMinute: 40, readsPerMinute: 120, registrationsPerHour: 12 } },
  { files: ['cli'], limits: {} },
  { files: ['mail'], mail: true, limits: { writesPerMinute: 5000, statsCacheSeconds: 0 } }
];
const only = process.argv.slice(2);
let failed = 0;

const health = async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok; } catch { return false; } };

for (const g of GROUPS) {
  if (only.length && !g.files.some(f => only.includes(f))) continue;
  if (g.server === false) {   // files that start no server and use their own temporary folder
    for (const f of g.files) {
      if (only.length && !only.includes(f)) continue;
      console.log(`
=== ${f} ===`);
      if (spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', `test/${f}.mjs`], { cwd: root, stdio: 'inherit' }).status !== 0) failed++;
    }
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classradar-test-'));
  const cfg = path.join(dir, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({
    port: PORT, host: '127.0.0.1', publicUrl: `http://localhost:${PORT}`, dataDir: path.join(dir, 'data'),
    backupDir: path.join(dir, 'backups'), push: false, limits: g.limits,
    ...(g.mail ? { mail: { outbox: path.join(dir, 'outbox') } } : {}),
    ...(g.beta ? { beta: g.beta } : {})
  }));
  const env = { ...process.env, CLASSRADAR_CONFIG: cfg, CLASSRADAR_TEST_CONFIG: cfg, CLASSRADAR_TEST_OUTBOX: path.join(dir, 'outbox') };
  delete env.PORT; delete env.HOST; delete env.CLASSRADAR_DATA; delete env.CLASSRADAR_BACKUPS;
  if (await health()) { console.error(`Port ${PORT} is already in use. Stop the other server first.`); process.exit(2); }
  const seed = spawnSync(process.execPath, ['scripts/admin.js', 'seed-demo', '--domain', 'classradar.test', '--logins', 'test/dev-logins.json'], { cwd: root, env, encoding: 'utf8' });
  if (seed.status !== 0) { console.error(seed.stdout, seed.stderr); process.exit(2); }
  const log = fs.openSync(path.join(dir, 'server.log'), 'w');
  const server = spawn(process.execPath, ['server/main.js'], { cwd: root, env, stdio: ['ignore', log, log] });
  try {
    for (let i = 0; i < 100 && !(await health()); i++) await new Promise(r => setTimeout(r, 100));
    if (!(await health())) throw new Error('server did not start:\n' + fs.readFileSync(path.join(dir, 'server.log'), 'utf8'));
    for (const f of g.files) {
      if (only.length && !only.includes(f) && g.files.length === 1) continue;
      console.log(`\n=== ${f} ===`);
      const r = spawnSync(process.execPath, [`test/${f}.mjs`], { cwd: root, env, stdio: 'inherit' });
      if (r.status !== 0) failed++;
    }
    const errors = fs.readFileSync(path.join(dir, 'server.log'), 'utf8').split('\n').filter(l => /Error|\[handler\]|\[jobs\] [A-Z]/.test(l));
    if (errors.length) { failed++; console.log('FAIL server log has errors:\n' + errors.slice(0, 20).join('\n')); }
  } finally {
    server.kill();
    await new Promise(r => server.once('exit', r));
    fs.closeSync(log);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('could not remove ' + dir + ': ' + e.message); }
  }
}
console.log(failed ? `\n${failed} test file(s) FAILED` : '\nAll test files passed');
process.exit(failed ? 1 : 0);
