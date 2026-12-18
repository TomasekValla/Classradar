'use strict';
// Web Push without dependencies: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291).
// Payloads are end-to-end encrypted; the browser vendor's push service only sees ciphertext.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const b64u = buf => Buffer.from(buf).toString('base64url');
const unb64u = s => Buffer.from(s, 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function loadKeys(dataDir) {
  const file = path.join(dataDir, 'vapid.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  return jwk;
}

function makePush(dataDir, subject) {
  const jwk = loadKeys(dataDir);
  const privateKey = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const publicRaw = Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]);
  const publicKey = b64u(publicRaw);

  function vapidHeader(endpoint) {
    const aud = new URL(endpoint).origin;
    const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const payload = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
    const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return `vapid t=${header}.${payload}.${b64u(sig)}, k=${publicKey}`;
  }

  function encrypt(sub, plaintext) {
    const uaPublic = unb64u(sub.p256dh);
    const authSecret = unb64u(sub.auth);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const asPublic = ecdh.getPublicKey();
    const secret = ecdh.computeSecret(uaPublic);
    const prkKey = hmac(authSecret, secret);
    const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
    const salt = crypto.randomBytes(16);
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
    const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
    return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
  }

  // Returns 'ok', 'gone' (subscription expired, delete it) or 'error'.
  async function send(sub, message) {
    try {
      const res = await fetch(sub.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidHeader(sub.endpoint),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '43200',
          Urgency: 'normal'
        },
        body: encrypt(sub, JSON.stringify(message)),
        redirect: 'manual',
        signal: AbortSignal.timeout(10000)
      });
      if (res.status === 404 || res.status === 410) return 'gone';
      return res.ok ? 'ok' : 'error';
    } catch { return 'error'; }
  }

  return { publicKey, send };
}

module.exports = { makePush };
