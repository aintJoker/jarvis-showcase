// web-push.js: the encryption matches RFC 8291's worked example (Appendix A), a phone can decrypt it, the VAPID header is
// a valid ES256 JWT, and nothing is ever posted to an address that isn't a push service. No network: fetch is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { encrypt, loadVapidKeys, vapidAuthorization, sendPush, pushEndpointOk, subscriptionKeysOk } = require("../web-push.js");

// RFC 8291 Appendix A
const RFC = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  cek: "oIhVW04MRdy2XN9CiKLxTg",
  nonce: "4h_95klXJ5E_qnoN",
  header: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
};
const unb64 = s => Buffer.from(s, "base64url");

// What the phone does with it (RFC 8291 from the receiving side), written separately from encrypt()
function decrypt(body, uaPrivate, auth) {
  const salt = body.subarray(0, 16), idLen = body[20], asPublic = body.subarray(21, 21 + idLen), data = body.subarray(21 + idLen);
  const ua = crypto.createECDH("prime256v1"); ua.setPrivateKey(uaPrivate);
  const h = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
  const ikm = h(h(auth, ua.computeSecret(asPublic)), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = h(salt, ikm);
  const d = crypto.createDecipheriv("aes-128-gcm", h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  d.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  assert.equal(plain.at(-1), 2, "last record ends with the 0x02 delimiter");
  return plain.subarray(0, -1);
}

test("encryption matches RFC 8291's example: CEK, nonce and header", () => {
  const { body, cek, nonce } = encrypt(unb64(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: unb64(RFC.salt), serverKey: unb64(RFC.asPrivate) });
  assert.equal(cek.toString("base64url"), RFC.cek);
  assert.equal(nonce.toString("base64url"), RFC.nonce);
  assert.equal(body.subarray(0, 86).toString("base64url"), RFC.header);
  assert.equal(decrypt(body, unb64(RFC.uaPrivate), unb64(RFC.auth)).toString(), "When I grow up, I want to be a watermelon");
});

test("a fresh key and salt every time, and the phone can still read it", () => {
  const sub = { p256dh: RFC.uaPublic, auth: RFC.auth };
  const a = encrypt("Reps · 1 of 3", sub).body, b = encrypt("Reps · 1 of 3", sub).body;
  assert.notDeepEqual(a.subarray(0, 86), b.subarray(0, 86));
  assert.equal(decrypt(a, unb64(RFC.uaPrivate), unb64(RFC.auth)).toString(), "Reps · 1 of 3");
});

test("only push services' https addresses are accepted", () => {
  for (const ok of ["https://web.push.apple.com/QGuQyavXutnMH", "https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-db5p.notify.windows.com/w/?token=x"])
    assert.ok(pushEndpointOk(ok), ok);
  for (const bad of ["http://web.push.apple.com/x", "https://web.push.apple.com:8443/x", "https://evil.com/web.push.apple.com", "https://push.apple.com.evil.com/x",
    "https://user:pw@web.push.apple.com/x", "https://127.0.0.1/x", "https://localhost/x", "file:///C:/x", "nope", 42, "https://web.push.apple.com/" + "a".repeat(1100)])
    assert.equal(pushEndpointOk(bad), false, String(bad).slice(0, 60));
});

test("subscription keys must be a real P-256 point and a 16-byte secret", () => {
  assert.ok(subscriptionKeysOk({ p256dh: RFC.uaPublic, auth: RFC.auth }));
  assert.equal(subscriptionKeysOk({ p256dh: RFC.uaPublic, auth: "AAAA" }), false);
  assert.equal(subscriptionKeysOk({ p256dh: "BA" + "A".repeat(85), auth: RFC.auth }), false); // right length, not on the curve
  assert.equal(subscriptionKeysOk(null), false);
});

test("VAPID keys are made once and kept; the header is an ES256 JWT for the endpoint's origin", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-push-test-"));
  try {
    const keys = loadVapidKeys(dir);
    assert.deepEqual(loadVapidKeys(dir), keys);
    const now = Date.parse("2026-11-20T10:00:00Z");
    const header = vapidAuthorization("https://web.push.apple.com/abc", keys, now);
    const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, keys.publicKey);
    const [h, c, s] = jwt.split(".");
    const claims = JSON.parse(unb64(c));
    assert.equal(claims.aud, "https://web.push.apple.com");
    assert.equal(claims.exp, now / 1000 + 12 * 3600);
    assert.match(claims.sub, /^mailto:/);
    const pub = unb64(keys.publicKey);
    const key = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
    assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, unb64(s)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sendPush posts the encrypted body, reports gone subscriptions, and refuses other addresses without a request", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-push-test-"));
  try {
    const keys = loadVapidKeys(dir), calls = [];
    const fetchFn = async (url, opts) => { calls.push({ url, opts }); return { status: url.endsWith("gone") ? 410 : 201 }; };
    const sub = { endpoint: "https://web.push.apple.com/ok", keys: { p256dh: RFC.uaPublic, auth: RFC.auth } };
    const r = await sendPush(sub, { title: "Jarvis", body: "Reps · 1 of 3" }, keys, { fetchFn });
    assert.deepEqual(r, { ok: true, status: 201, gone: false });
    assert.equal(calls[0].opts.headers["Content-Encoding"], "aes128gcm");
    assert.equal(calls[0].opts.redirect, "error");
    assert.deepEqual(JSON.parse(decrypt(calls[0].opts.body, unb64(RFC.uaPrivate), unb64(RFC.auth))), { title: "Jarvis", body: "Reps · 1 of 3" });
    assert.equal((await sendPush({ ...sub, endpoint: "https://web.push.apple.com/gone" }, {}, keys, { fetchFn })).gone, true);
    const before = calls.length;
    assert.equal((await sendPush({ ...sub, endpoint: "https://evil.example/x" }, {}, keys, { fetchFn })).ok, false);
    assert.equal((await sendPush(sub, { body: "x".repeat(5000) }, keys, { fetchFn })).ok, false);
    assert.equal(calls.length, before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a read-only copy never writes a VAPID key file, but uses the real one if it's there", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-push-test-"));
  try {
    const temp = loadVapidKeys(dir, true);
    assert.equal(fs.existsSync(path.join(dir, "push-keys.json")), false);
    assert.match(temp.publicKey, /^B/);
    const real = loadVapidKeys(dir);
    assert.deepEqual(loadVapidKeys(dir, true), real);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
