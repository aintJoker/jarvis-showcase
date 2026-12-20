// Web Push from the helper to a paired phone, with Node's own crypto (no packages):
//   - the message is encrypted for that one phone (RFC 8291, "aes128gcm" from RFC 8188), so Apple's push service carries it
//     but can't read it;
//   - the helper proves who it is with a VAPID key pair (RFC 8292), made once and kept in %LOCALAPPDATA%\FocusTimer.
// Pushes go only to the browser makers' push services (PUSH_HOSTS): a subscription is something the phone sends us, and
// without the list a paired phone could make the PC post to any address it likes.
const crypto = require("crypto");
const fs = require("fs");
const { writeJsonAtomic } = require("./paths");
const path = require("path");

const RECORD_SIZE = 4096;
const KEY_LENGTH = 65;              // an uncompressed P-256 public key: 0x04 + x + y
const AUTH_LENGTH = 16;
const JWT_LIFE_S = 12 * 3600;       // RFC 8292 allows up to 24 h
const DEFAULT_TTL_S = 30 * 60;      // a reminder that arrives hours late is worse than none
const SEND_TIMEOUT_MS = 15000;
const MAX_PAYLOAD = 3000;           // push services take about 4 KB once encrypted
const SUBJECT = "mailto:jarvis@example.com"; // RFC 8292's contact; deliberately not the user's address
const PUSH_HOSTS = [/^([a-z0-9-]+\.)*push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

const b64 = buf => Buffer.from(buf).toString("base64url");
const unb64 = text => Buffer.from(String(text), "base64url");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// Is this a push service address we'll post to? https, default port, a known host, and nothing odd in it
function pushEndpointOk(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 1024) return false;
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOSTS.some(re => re.test(u.hostname));
}

// The phone's keys from PushSubscription.toJSON(): a P-256 public key and a 16-byte secret
function subscriptionKeysOk(keys) {
  if (!keys || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return false;
  const p = unb64(keys.p256dh), a = unb64(keys.auth);
  if (p.length !== KEY_LENGTH || p[0] !== 4 || a.length !== AUTH_LENGTH) return false;
  const probe = crypto.createECDH("prime256v1");
  probe.generateKeys(); // computeSecret needs a key of our own; it throws if the phone's point isn't on the curve
  try { probe.computeSecret(p); return true; } catch { return false; }
}

// RFC 8291 section 3.4. salt and serverKey (a 32-byte private key) are only passed in by the tests, to match the RFC's example.
function encrypt(plaintext, { p256dh, auth }, { salt = crypto.randomBytes(16), serverKey } = {}) {
  const uaPublic = unb64(p256dh), authSecret = unb64(auth);
  const ecdh = crypto.createECDH("prime256v1");
  if (serverKey) ecdh.setPrivateKey(serverKey); else ecdh.generateKeys(); // a fresh key pair for every message
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  // One record, so it's the last one: the plaintext ends with the 0x02 delimiter and no padding
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  return { body: Buffer.concat([header, asPublic, body]), cek, nonce };
}

// The helper's VAPID key pair: made on first use, then read back. Only the public half ever leaves the PC.
// readOnly (a test copy sharing the real data folder): use the real keys if they exist, else keep new ones in memory only.
function loadVapidKeys(dataDir, readOnly = false) {
  const file = path.join(dataDir, "push-keys.json");
  try {
    const k = JSON.parse(fs.readFileSync(file, "utf8"));
    if (unb64(k.publicKey).length === KEY_LENGTH && unb64(k.privateKey).length === 32) return k;
  } catch { /* none yet, or broken: make new ones (phones then subscribe again) */ }
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const keys = { publicKey: b64(ecdh.getPublicKey()), privateKey: b64(ecdh.getPrivateKey()) };
  if (readOnly) return keys;
  writeJsonAtomic(file, keys);
  return keys;
}

function vapidAuthorization(endpoint, keys, nowMs = Date.now()) {
  const pub = unb64(keys.publicKey);
  const key = crypto.createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: keys.privateKey },
  });
  const part = obj => b64(JSON.stringify(obj));
  const data = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + JWT_LIFE_S, sub: SUBJECT })}`;
  const signature = crypto.sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" }); // JWT wants r || s, not DER
  return `vapid t=${data}.${b64(signature)}, k=${keys.publicKey}`;
}

// → { ok, status, gone }: gone means the phone dropped this subscription (404/410), so forget it
async function sendPush(subscription, message, keys, { ttl = DEFAULT_TTL_S, urgency = "normal", fetchFn = fetch } = {}) {
  if (!pushEndpointOk(subscription?.endpoint)) return { ok: false, status: 0, error: "Not a push service address" };
  if (!subscriptionKeysOk(subscription.keys)) return { ok: false, status: 0, error: "Bad subscription keys" };
  const text = JSON.stringify(message);
  if (Buffer.byteLength(text) > MAX_PAYLOAD) return { ok: false, status: 0, error: "Message too long" };
  const { body } = encrypt(text, subscription.keys);
  try {
    const r = await fetchFn(subscription.endpoint, {
      method: "POST",
      redirect: "error", // a push service never redirects; following one could lead anywhere
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      headers: {
        Authorization: vapidAuthorization(subscription.endpoint, keys),
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
        TTL: String(ttl), Urgency: urgency,
      },
      body,
    });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === "TimeoutError" ? "timed out" : e.message };
  }
}

module.exports = { encrypt, loadVapidKeys, vapidAuthorization, sendPush, pushEndpointOk, subscriptionKeysOk };
