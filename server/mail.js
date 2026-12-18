'use strict';
// Sending e-mail over SMTP with no dependencies (node:tls). Used for e-mail verification, forgotten passwords and
// teacher setup links. Any SMTP service works: a free mailbox (e.g. smtp.seznam.cz:465), Brevo, Cloudflare, a school
// server. The password is never in config.json: it comes from the environment (CLASSRADAR_SMTP_PASSWORD, set in .env).
//
// config.json "mail": { "host", "port" (465 = TLS from the start, 587 = STARTTLS), "user", "from" (default: user),
// "fromName" (default "Classradar") }. For development and tests, "outbox": "<folder>" writes every message there
// as a JSON file instead of sending it.
const tls = require('node:tls');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const encodeWord = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
const wrap76 = b64 => b64.replace(/.{1,76}/g, '$&\r\n');

function buildMessage({ fromAddr, fromName, to, subject, text }) {
  const domain = fromAddr.split('@')[1] || 'localhost';
  const headers = [
    `From: ${encodeWord(clean(fromName))} <${fromAddr}>`,
    `To: <${to}>`,
    `Subject: ${encodeWord(clean(subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated'
  ];
  // Base64 lines never start with a dot, so no dot-stuffing is needed before the final "."
  return headers.join('\r\n') + '\r\n\r\n' + wrap76(Buffer.from(String(text).replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64'));
}

// One SMTP conversation. Every reply is checked; any unexpected code ends it with an error.
function smtpSend({ host, port, user, password, ca, timeoutMs = 20000 }, envelope, data) {
  return new Promise((resolve, reject) => {
    let sock, buf = '', waiter = null, done = false;
    const finish = err => {
      if (done) return; done = true; clearTimeout(timer);
      try { sock && sock.destroy(); } catch {}
      err ? reject(err) : resolve();
    };
    const timer = setTimeout(() => finish(new Error('SMTP timeout')), timeoutMs);
    const onData = chunk => {
      buf += chunk.toString('utf8');
      if (buf.length > 64 * 1024) return finish(new Error('SMTP reply too long'));
      // A reply is complete when a line has the form "NNN text" (not "NNN-text").
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
          const reply = lines.slice(0, i + 1).join('\n');
          buf = lines.slice(i + 1).join('\r\n');
          const w = waiter; waiter = null;
          if (w) w(reply);
          return;
        }
      }
    };
    const expect = (codes) => new Promise((res, rej) => {
      waiter = reply => (codes.includes(reply.slice(0, 3)) ? res(reply) : rej(new Error('SMTP: ' + reply.split('\n').pop().slice(0, 200))));
    });
    const cmd = (line, codes) => { const p = expect(codes); sock.write(line + '\r\n'); return p; };
    const attach = s => { sock = s; s.on('data', onData); s.on('error', e => finish(e)); s.on('close', () => finish(new Error('SMTP connection closed'))); };
    const tlsOpts = { host, servername: host, minVersion: 'TLSv1.2', ...(ca ? { ca } : {}) };
    (async () => {
      let greeting;
      if (Number(port) === 465) {
        greeting = expect(['220']);
        attach(tls.connect({ ...tlsOpts, port: 465 }));
        await greeting;
      } else {
        greeting = expect(['220']);
        attach(net.connect({ host, port: Number(port) }));
        await greeting;
        await cmd('EHLO classradar', ['250']);
        // Never send the password unencrypted: STARTTLS is required.
        await cmd('STARTTLS', ['220']);
        buf = '';
        const plain = sock; plain.removeAllListeners('data'); plain.removeAllListeners('close'); plain.removeAllListeners('error');
        await new Promise((res, rej) => { const t = tls.connect({ ...tlsOpts, socket: plain }, res); t.on('error', rej); attach(t); });
      }
      await cmd('EHLO classradar', ['250']);
      await cmd('AUTH PLAIN ' + Buffer.from(`\0${user}\0${password}`, 'utf8').toString('base64'), ['235']);
      await cmd(`MAIL FROM:<${envelope.from}>`, ['250']);
      await cmd(`RCPT TO:<${envelope.to}>`, ['250', '251']);
      await cmd('DATA', ['354']);
      await cmd(data + '\r\n.', ['250']);
      // Accepted. Say goodbye politely; the message is already delivered, so the reply is not awaited.
      done = true; clearTimeout(timer);
      const s = sock;
      s.removeAllListeners('close'); s.removeAllListeners('error'); s.on('error', () => {});
      s.end('QUIT\r\n');
      setTimeout(() => { try { s.destroy(); } catch {} }, 2000).unref();
      resolve();
    })().catch(finish);
  });
}

function createMailer(config, { ca } = {}) {
  const m = config.mail && typeof config.mail === 'object' ? config.mail : {};
  const password = process.env.CLASSRADAR_SMTP_PASSWORD || '';
  const outbox = m.outbox ? path.resolve(m.outbox) : null;
  const smtp = !!(m.host && m.user && password);
  const fromAddr = clean(m.from || m.user || 'classradar@localhost');
  const fromName = clean(m.fromName || 'Classradar');
  const enabled = !!(outbox || smtp);
  // Messages go out one by one, so a burst never opens many connections; the queue is bounded.
  let chain = Promise.resolve(), queued = 0;
  const stats = { sent: 0, failed: 0, lastError: null };

  function send({ to, subject, text }) {
    if (!enabled) return Promise.resolve(false);
    to = clean(to);
    if (!/^[^\s@<>]+@[^\s@<>]+$/.test(to)) return Promise.resolve(false);
    if (queued >= 200) { console.error('[mail] queue full, message dropped'); return Promise.resolve(false); }
    queued++;
    const job = chain.then(async () => {
      try {
        if (outbox) {
          fs.mkdirSync(outbox, { recursive: true });
          fs.writeFileSync(path.join(outbox, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify({ to, subject, text }));
        } else {
          await smtpSend({ host: m.host, port: m.port || 465, user: m.user, password, ca }, { from: fromAddr, to }, buildMessage({ fromAddr, fromName, to, subject, text }));
        }
        stats.sent++;
        return true;
      } catch (e) {
        stats.failed++; stats.lastError = e.message;
        console.error('[mail] sending failed:', String(e.message).replace(/[^\s<>@]+@[^\s<>]+/g, '<address>'));   // never logs addresses or the text
        return false;
      } finally { queued--; }
    });
    chain = job.catch(() => {});
    return job;
  }
  return { enabled, send, stats };
}

module.exports = { createMailer, buildMessage, smtpSend };
