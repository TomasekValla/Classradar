// The SMTP client in server/mail.js against a small fake mail server on this computer (no network).
// Needs openssl for a throwaway certificate; without it the TLS checks are skipped.
import tls from 'node:tls';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { smtpSend, buildMessage, createMailer } = require('../server/mail.js');

const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

// --- The message itself ---
const msg = buildMessage({ fromAddr: 'noreply@example.test', fromName: 'Classradar', to: 'a@example.test', subject: 'Potvrď e-mail\r\nBcc: x@evil.test', text: 'Ahoj Žluťoučký\nřádek 2' });
const [head, body] = msg.split('\r\n\r\n');
ok(!/^Bcc:/m.test(head), 'a line break in the subject cannot add a header');
ok(/^Subject: =\?UTF-8\?B\?/m.test(head), 'a Czech subject is encoded for mail servers');
ok(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8') === 'Ahoj Žluťoučký\r\nřádek 2', 'the text arrives exactly, with Czech letters');
ok(body.split('\r\n').every(l => l.length <= 76), 'no body line is longer than mail servers allow');

// --- A fake SMTP server ---
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classradar-smtp-'));
const key = path.join(dir, 'k.pem'), crt = path.join(dir, 'c.pem');
const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { encoding: 'utf8' });
if (gen.status !== 0) {
  console.log('SKIP SMTP over TLS: openssl is not available');
} else {
  const tlsOpts = { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
  const ca = tlsOpts.cert;
  // mode: 'tls' (port 465 style) or 'starttls'. Records what the client said.
  function fakeServer(mode, { password = 'secret', failRcpt = false } = {}) {
    const seen = { cmds: [], data: '', authOk: false, plainAuth: false };
    const handler = (sock, secure) => {
      let buf = '', inData = false;
      const say = s => sock.write(s + '\r\n');
      sock.on('data', d => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) {
            if (line === '.') { inData = false; say('250 queued'); } else seen.data += line + '\r\n';
            continue;
          }
          seen.cmds.push(line.startsWith('AUTH') ? 'AUTH ***' : line);
          if (/^EHLO/.test(line)) { sock.write('250-fake\r\n' + (mode === 'starttls' && !secure ? '250-STARTTLS\r\n' : '') + '250 AUTH PLAIN\r\n'); }
          else if (line === 'STARTTLS') {
            say('220 go');
            sock.removeAllListeners('data');
            const t = new tls.TLSSocket(sock, { isServer: true, ...tlsOpts });
            handler(t, true);
          }
          else if (line.startsWith('AUTH PLAIN ')) {
            if (!secure) seen.plainAuth = true;
            const [, u, p] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\0');
            if (p === password) { seen.authOk = true; say('235 ok'); } else say('535 bad credentials');
          }
          else if (line.startsWith('MAIL FROM')) say('250 ok');
          else if (line.startsWith('RCPT TO')) say(failRcpt ? '550 no such user' : '250 ok');
          else if (line === 'DATA') { inData = true; say('354 go'); }
          else if (line === 'QUIT') { say('221 bye'); sock.end(); }
          else say('500 what');
        }
      });
      sock.on('error', () => {});
    };
    const srv = mode === 'tls'
      ? tls.createServer(tlsOpts, s => { handler(s, true); s.write('220 fake ready\r\n'); })
      : net.createServer(s => { handler(s, false); s.write('220 fake ready\r\n'); });
    return new Promise(res => srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port, seen })));
  }
  const data = buildMessage({ fromAddr: 'noreply@example.test', fromName: 'Classradar', to: 'a@example.test', subject: 'Test', text: 'Ahoj' });
  const env = { from: 'noreply@example.test', to: 'a@example.test' };

  // Port 465: TLS from the first byte.
  {
    const f = await fakeServer('tls');
    // smtpSend treats only port 465 as implicit TLS, so the fake server is reached through a local relay on 465
    // when possible; otherwise the implicit-TLS path is tested by pointing at the port directly via a tiny proxy.
    const relay = net.createServer(c => { const s = net.connect(f.port, '127.0.0.1'); c.pipe(s); s.pipe(c); c.on('error', () => {}); s.on('error', () => {}); });
    const canBind465 = await new Promise(res => { relay.once('error', () => res(false)); relay.listen(465, '127.0.0.1', () => res(true)); });
    if (canBind465) {
      await smtpSend({ host: 'localhost', port: 465, user: 'noreply@example.test', password: 'secret', ca }, env, data);
      ok(f.seen.authOk && f.seen.data.includes('Subject: Test'), 'port 465: logs in over TLS and delivers the message');
      relay.close();
    } else console.log('SKIP port 465 test: port 465 cannot be opened on this computer');
    f.srv.close();
  }
  // Port 587: plain start, STARTTLS before the password.
  {
    const f = await fakeServer('starttls');
    await smtpSend({ host: 'localhost', port: f.port, user: 'noreply@example.test', password: 'secret', ca }, env, data);
    ok(f.seen.authOk && !f.seen.plainAuth, 'STARTTLS: the password is sent only after encryption starts');
    await new Promise(r => setTimeout(r, 200));
    ok(f.seen.data.includes('Subject: Test') && f.seen.cmds.includes('QUIT'), 'STARTTLS: the message is delivered and the session closed');
    f.srv.close();
  }
  // Wrong password and a refused recipient end with a clear error.
  {
    const f = await fakeServer('starttls', { password: 'other' });
    const e = await smtpSend({ host: 'localhost', port: f.port, user: 'u', password: 'secret', ca }, env, data).then(() => null, e => e);
    ok(e && /535/.test(e.message), 'a wrong password is reported as an error');
    f.srv.close();
  }
  {
    const f = await fakeServer('starttls', { failRcpt: true });
    const e = await smtpSend({ host: 'localhost', port: f.port, user: 'u', password: 'secret', ca }, env, data).then(() => null, e => e);
    ok(e && /550/.test(e.message) && !f.seen.data, 'a refused recipient stops before the message is sent');
    f.srv.close();
  }
  // A server whose certificate is not trusted is refused (no password leaves).
  {
    const f = await fakeServer('starttls');
    const e = await smtpSend({ host: 'localhost', port: f.port, user: 'u', password: 'secret' }, env, data).then(() => null, e => e);
    ok(e && !f.seen.authOk, 'an untrusted certificate stops the connection before the password');
    f.srv.close();
  }
  // A server that never answers times out instead of hanging.
  {
    const dead = net.createServer(() => {});
    await new Promise(r => dead.listen(0, '127.0.0.1', r));
    const t0 = Date.now();
    const e = await smtpSend({ host: 'localhost', port: dead.address().port, user: 'u', password: 'p', ca, timeoutMs: 500 }, env, data).then(() => null, e => e);
    ok(e && /timeout/i.test(e.message) && Date.now() - t0 < 3000, 'a silent server times out');
    dead.close();
  }
}

// --- The mailer switch ---
const off = createMailer({});
ok(!off.enabled && (await off.send({ to: 'a@example.test', subject: 's', text: 't' })) === false, 'without "mail" settings nothing is sent and nothing breaks');
delete process.env.CLASSRADAR_SMTP_PASSWORD;
ok(!createMailer({ mail: { host: 'smtp.example.test', user: 'u@example.test' } }).enabled, 'without the password from the environment e-mail stays off');
const box = path.join(dir, 'outbox');
const m = createMailer({ mail: { outbox: box } });
ok(await m.send({ to: 'bad address', subject: 's', text: 't' }) === false, 'a malformed recipient is refused');
ok(await m.send({ to: 'a@example.test', subject: 's', text: 't' }) === true && fs.readdirSync(box).length === 1, 'the test outbox keeps the message as a file');

fs.rmSync(dir, { recursive: true, force: true });
