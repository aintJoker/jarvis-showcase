// The phone's door (phone-door.js) on its own throwaway server: pairing, the device key, and that nothing but the
// phone's own routes can be reached through it. Temp folder only; no Tailscale, no real helper.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createPhoneDoor, normalizeCode, allowedHost, PAIR_MS, MAX_TRIES } = require("../phone-door.js");

const TS_HOST = "jarvis-pc.tail1234.ts.net";
let dir, door, server, base, clock;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-phone-test-"));
  clock = { t: Date.parse("2026-11-11T12:00:00Z") };
  door = createPhoneDoor({ dataDir: dir, port: 0, now: () => clock.t, getToday: async () => ({ tasks: ["Ring the dentist"] }) });
  server = http.createServer((req, res) => door.handle(req, res));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  door.setPort(server.address().port); // the Host and Origin it expects follow the real port
});
afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Through Tailscale the Host is the PC's ts.net name, and the iPhone's Origin is https on it
const asPhone = (extra = {}) => ({ Host: TS_HOST, Origin: `https://${TS_HOST}`, "Content-Type": "application/json", ...extra });
// fetch() won't let us set Host, so plain http.request it is
function call(method, route, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + route, { method, headers }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const cookieOf = r => String(r.headers["set-cookie"] || "").split(";")[0];
async function pairedCookie(name = "iPhone") {
  const { code } = door.startPairing();
  const r = await call("POST", "/phone/api/pair", asPhone(), { code, name });
  assert.equal(r.status, 200, r.text);
  return cookieOf(r);
}

test("codes are read forgivingly: case, dash and spaces don't matter", () => {
  assert.equal(normalizeCode(" abcd-efgh "), "ABCDEFGH");
  assert.equal(normalizeCode("ab cd ef gh"), "ABCDEFGH");
  assert.equal(normalizeCode(42), "");
});

test("only the PC's own address and a ts.net name are accepted as Host", () => {
  assert.ok(allowedHost(TS_HOST, 47322));
  assert.ok(allowedHost("127.0.0.1:47322", 47322));
  assert.ok(!allowedHost("127.0.0.1:47321", 47322), "the dashboard's port is not the phone's");
  assert.ok(!allowedHost("evil.example", 47322));
  assert.ok(!allowedHost("ts.net.evil.example", 47322));
  assert.ok(!allowedHost(undefined, 47322));
});

test("a wrong Host is refused before anything else", async () => {
  assert.equal((await call("GET", "/phone/", { Host: "evil.example" })).status, 403);
});

test("the page itself is served without a key, with a strict content policy", async () => {
  const r = await call("GET", "/phone/", { Host: TS_HOST });
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"], /text\/html/);
  assert.match(r.headers["content-security-policy"], /default-src 'self'/);
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  const manifest = await call("GET", "/phone/manifest.webmanifest", { Host: TS_HOST });
  assert.equal(manifest.status, 200);
  assert.equal((await call("GET", "/", { Host: TS_HOST })).status, 302, "the bare address leads to /phone/");
});

test("the dashboard's routes and files don't exist through this door", async () => {
  const cookie = await pairedCookie();
  for (const route of ["/api/calendar", "/api/open", "/app.js", "/index.html", "/phone/../server.js", "/phone/%2e%2e/server.js", "/phone/api/../../api/calendar"]) {
    const r = await call("GET", route, { Host: TS_HOST, Cookie: cookie });
    assert.ok(r.status === 404 || r.status === 400, `${route} gave ${r.status}`);
  }
  assert.equal((await call("POST", "/api/lock-pc", asPhone({ Cookie: cookie }), {})).status, 404);
});

test("today's data needs a paired phone", async () => {
  assert.equal((await call("GET", "/phone/api/today", { Host: TS_HOST })).status, 401);
  assert.equal((await call("GET", "/phone/api/today", { Host: TS_HOST, Cookie: "jp=" + "ab".repeat(32) })).status, 401, "a made-up key");
  const cookie = await pairedCookie();
  const r = await call("GET", "/phone/api/today", { Host: TS_HOST, Cookie: cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json(), { tasks: ["Ring the dentist"] });
  assert.equal(r.headers["cache-control"], "no-store");
});

test("pairing gives a cookie the page's script can't read, sent only over https to /phone", async () => {
  const { code } = door.startPairing();
  const r = await call("POST", "/phone/api/pair", asPhone(), { code, name: "iPhone" });
  const set = String(r.headers["set-cookie"]);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  assert.match(set, /Secure/);
  assert.match(set, /Path=\/phone/);
  assert.doesNotMatch(r.text, new RegExp(cookieOf(r).slice(3)), "the key isn't in the body");
  const saved = fs.readFileSync(path.join(dir, "phone-devices.json"), "utf8");
  assert.doesNotMatch(saved, new RegExp(cookieOf(r).slice(3)), "only a hash of the key is saved");
});

test("a code works once", async () => {
  const { code } = door.startPairing();
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code, name: "A" })).status, 200);
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code, name: "B" })).status, 401);
});

test("a code runs out after five minutes", async () => {
  const { code } = door.startPairing();
  clock.t += PAIR_MS + 1;
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code })).status, 401);
});

test("too many wrong codes kill the code, so it can't be guessed", async () => {
  const { code } = door.startPairing();
  for (let i = 0; i < MAX_TRIES; i++) assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code: "WRONGWRO" })).status, 401);
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code })).status, 401, "even the right code is dead now");
});

test("no pairing started means nothing can pair", async () => {
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code: "ABCDEFGH" })).status, 401);
});

test("POSTs need JSON from the phone's own https origin", async () => {
  const { code } = door.startPairing();
  assert.equal((await call("POST", "/phone/api/pair", asPhone({ Origin: "https://evil.example" }), { code })).status, 403);
  assert.equal((await call("POST", "/phone/api/pair", asPhone({ Origin: `http://${TS_HOST}` }), { code })).status, 403, "plain http isn't the phone's origin");
  assert.equal((await call("POST", "/phone/api/pair", asPhone({ "Content-Type": "text/plain" }), { code })).status, 403);
  const noOrigin = { Host: TS_HOST, "Content-Type": "application/json" };
  assert.equal((await call("POST", "/phone/api/pair", noOrigin, { code })).status, 403);
});

test("a removed phone is locked out, and a phone can forget itself", async () => {
  const one = await pairedCookie("one"), two = await pairedCookie("two");
  const [first] = door.devices();
  assert.equal(door.devices().length, 2);
  assert.equal(first.hash, undefined, "the list never carries the hash");
  assert.ok(door.revoke(first.id));
  assert.equal((await call("GET", "/phone/api/today", { Host: TS_HOST, Cookie: one })).status, 401);
  assert.equal((await call("POST", "/phone/api/unpair", asPhone({ Cookie: two }), {})).status, 200);
  assert.equal((await call("GET", "/phone/api/today", { Host: TS_HOST, Cookie: two })).status, 401);
  assert.equal(door.devices().length, 0);
});

test("me says whether this phone is paired", async () => {
  assert.deepEqual((await call("GET", "/phone/api/me", { Host: TS_HOST })).json(), { paired: false });
  const cookie = await pairedCookie("Coolguy's iPhone");
  assert.deepEqual((await call("GET", "/phone/api/me", { Host: TS_HOST, Cookie: cookie })).json(), { paired: true, name: "Coolguy's iPhone" });
});

test("there's a limit on how many phones can be paired", async () => {
  for (let i = 0; i < 5; i++) await pairedCookie("p" + i);
  const { code } = door.startPairing();
  assert.equal((await call("POST", "/phone/api/pair", asPhone(), { code })).status, 409);
});

test("device names are cleaned and kept short", async () => {
  await pairedCookie("<b>x</b>​" + "y".repeat(200));
  const [d] = door.devices();
  assert.ok(d.name.length <= 40);
  assert.doesNotMatch(d.name, /[<>​]/);
});

test("devices survive a restart of the helper", async () => {
  const cookie = await pairedCookie();
  const again = createPhoneDoor({ dataDir: dir, port: server.address().port, now: () => clock.t, getToday: async () => ({ ok: 1 }) });
  const s2 = http.createServer((req, res) => again.handle(req, res));
  await new Promise(resolve => s2.listen(0, "127.0.0.1", resolve));
  again.setPort(s2.address().port);
  const r = await new Promise(resolve => http.get(`http://127.0.0.1:${s2.address().port}/phone/api/today`, { headers: { Host: TS_HOST, Cookie: cookie } }, resolve));
  r.resume();
  assert.equal(r.statusCode, 200);
  await new Promise(resolve => s2.close(resolve));
});

test("once this PC's ts.net name is known, other ts.net names are refused", async () => {
  assert.ok(allowedHost(TS_HOST, 47322, TS_HOST));
  assert.ok(allowedHost(TS_HOST + ":443", 47322, TS_HOST));
  assert.ok(!allowedHost("other-pc.tail1234.ts.net", 47322, TS_HOST));
  assert.ok(allowedHost("127.0.0.1:47322", 47322, TS_HOST), "testing on the PC still works");
  const strict = createPhoneDoor({ dataDir: dir, port: 0, knownHost: () => TS_HOST, getToday: async () => ({}) });
  const s = http.createServer((req, res) => strict.handle(req, res));
  await new Promise(resolve => s.listen(0, "127.0.0.1", resolve));
  strict.setPort(s.address().port);
  const get = host => new Promise(resolve => http.get(`http://127.0.0.1:${s.address().port}/phone/`, { headers: { Host: host } }, r => { r.resume(); resolve(r.statusCode); }));
  assert.equal(await get(TS_HOST), 200);
  assert.equal(await get("other-pc.tail1234.ts.net"), 403);
  await new Promise(resolve => s.close(resolve));
});

test("the bar's sorter is served to the phone as the same file the PC uses", async () => {
  const r = await call("GET", "/phone/sorter.js", { Host: TS_HOST });
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"], /javascript/);
  assert.equal(r.text, fs.readFileSync(new URL("../public/core/sorter.js", import.meta.url), "utf8"));
  assert.equal((await call("GET", "/phone/shopping.js", { Host: TS_HOST })).status, 404, "nothing else from core/");
});

// A door with the reps reminder's hooks: each records which phone called it
async function doorWithReps() {
  await new Promise(resolve => server.close(resolve));
  const seen = { revoked: [], calls: [] };
  const hook = name => async (body, device) => { seen.calls.push({ name, body, device: device?.id }); return { status: 200, body: { ok: true, name } }; };
  door = createPhoneDoor({ dataDir: dir, port: 0, now: () => clock.t, getToday: async () => ({}),
    reps: async device => ({ status: 200, body: { title: "Reps · 1 of 3", device: device.id } }),
    repsDone: hook("done"), pushSubscribe: hook("subscribe"), pushUnsubscribe: hook("unsubscribe"), onRevoke: id => seen.revoked.push(id) });
  server = http.createServer((req, res) => door.handle(req, res));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  door.setPort(server.address().port);
  return seen;
}

test("the reps and push routes need a paired phone and get told which phone it is", async () => {
  const seen = await doorWithReps();
  assert.equal((await call("GET", "/phone/api/reps", { Host: TS_HOST })).status, 401);
  for (const route of ["/phone/api/reps/done", "/phone/api/push/subscribe", "/phone/api/push/unsubscribe"]) {
    assert.equal((await call("POST", route, asPhone(), {})).status, 401, route);
    assert.equal((await call("POST", route, { Host: TS_HOST, Origin: "https://evil.example", "Content-Type": "application/json" }, {})).status, 403, route);
  }
  assert.equal(seen.calls.length, 0, "nothing reached the hooks unpaired");
  const cookie = await pairedCookie();
  const id = door.devices()[0].id;
  const r = await call("GET", "/phone/api/reps", { Host: TS_HOST, Cookie: cookie });
  assert.deepEqual(r.json(), { title: "Reps · 1 of 3", device: id });
  await call("POST", "/phone/api/push/subscribe", asPhone({ Cookie: cookie }), { endpoint: "https://web.push.apple.com/x" });
  assert.deepEqual(seen.calls.at(-1), { name: "subscribe", body: { endpoint: "https://web.push.apple.com/x" }, device: id });
  assert.equal((await call("POST", "/phone/api/unpair", asPhone({ Cookie: cookie }), {})).status, 200);
  assert.deepEqual(seen.revoked, [id], "forgetting the phone drops its subscription too");
});

test("the service worker and the reps screen are served; nothing else new", async () => {
  for (const f of ["/phone/sw.js", "/phone/reps.js"]) {
    const r = await call("GET", f, { Host: TS_HOST });
    assert.equal(r.status, 200, f);
    assert.match(r.headers["content-type"], /javascript/);
  }
  assert.equal((await call("GET", "/phone/push-keys.json", { Host: TS_HOST })).status, 404);
});
