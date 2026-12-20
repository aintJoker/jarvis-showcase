// The real helper as a separate process, on its own port, with a temp data folder and a stand-in for Cartesia.
// Nothing here reaches Claude, Google, Spotify or the real Cartesia, or touches the running dashboard.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 47396, CARTESIA_PORT = 47395;
const BASE = `http://127.0.0.1:${PORT}`;
const WINDOW_KEY = "ab".repeat(32); // what host/FocusTimer.ps1 would make and add to the page's requests
const FROM_WINDOW = { "X-Jarvis-Window": WINDOW_KEY };
const JSON_FROM_APP = { Origin: BASE, "Content-Type": "application/json", ...FROM_WINDOW };
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const STARTUP_TRIES = 50, STARTUP_WAIT_MS = 100;
const today = new Date().toLocaleDateString("sv-SE");

let helper, cartesia, dataDir;
const fake = { failing: false, speech: 0, lastAuth: null };

const post = (route, body, headers = JSON_FROM_APP) => fetch(BASE + route, { method: "POST", headers, body: JSON.stringify(body) });
const speak = text => post("/api/brief-voice", { day: today, text });
const get = (route, headers = FROM_WINDOW) => fetch(BASE + route, { headers });
const status = async () => (await get("/api/brief-voice/status")).json();

before(async () => {
  cartesia = http.createServer((req, res) => {
    fake.lastAuth = req.headers.authorization;
    if (req.url.startsWith("/voices")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [
        { id: "archie-us", name: "Archie", language: "en", country: "US" },
        { id: "archie-gb", name: "Archie - Narrator", language: "en", country: "GB" },
      ] }));
    }
    req.resume();
    req.on("end", () => {
      fake.speech++;
      if (fake.failing) { res.writeHead(503); return res.end(); }
      res.writeHead(200);
      res.end(Buffer.from(new Float32Array(100).buffer));
    });
  });
  await new Promise(resolve => cartesia.listen(CARTESIA_PORT, "127.0.0.1", resolve));

  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-api-test-"));
  helper = spawn(process.execPath, [SERVER], {
    stdio: "ignore",
    env: { ...process.env, LOCALAPPDATA: dataDir, FOCUS_TIMER_PORT: String(PORT), FOCUS_TIMER_WINDOW_KEY: WINDOW_KEY, FOCUS_TIMER_TEST_BACKUPS: "1", FOCUS_TIMER_CARTESIA_URL: `http://127.0.0.1:${CARTESIA_PORT}`, FOCUS_TIMER_CLAUDE_EXE: "jarvis-test-no-such-claude", FOCUS_TIMER_TRANSCRIPTS: path.join(dataDir, "transcripts") },
  });
  for (let i = 0; i < STARTUP_TRIES; i++) {
    try { if ((await fetch(BASE + "/api/ping")).ok) return; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, STARTUP_WAIT_MS));
  }
  throw new Error("The helper didn't start");
});

after(async () => {
  const exited = new Promise(resolve => helper.once("exit", resolve));
  await post("/api/quit", {}).catch(() => helper.kill());
  await exited;
  await new Promise(resolve => cartesia.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---- serving the app ----
test("the app's files are served with the right types", async () => {
  for (const [route, type] of [["/", "text/html"], ["/app.js", "text/javascript"], ["/core/api.js", "text/javascript"], ["/styles/base.css", "text/css"]]) {
    const r = await fetch(BASE + route);
    assert.equal(r.status, 200, route);
    assert.ok(r.headers.get("content-type").startsWith(type), route);
  }
});

test("the helper knows itself, and a calendar with no link says so", async () => {
  assert.deepEqual(await (await fetch(BASE + "/api/ping")).json(), { app: "focus-timer", window: false });
  assert.deepEqual(await (await get("/api/ping")).json(), { app: "focus-timer", window: true }, "the window can tell its own helper");
  assert.deepEqual(await (await get("/api/calendar")).json(), { configured: false });
});

test("nothing outside public/ can be read", async () => {
  for (const route of ["/..%2f..%2fserver.js", "/..%2fserver.js", "/%2e%2e/package.json", "/%zz", "/package.json", "/index.exe"]) {
    assert.equal((await fetch(BASE + route)).status, 404, route);
  }
});

test("an unknown route is 404, and the removed token-usage route stays gone", async () => {
  assert.equal((await get("/api/nope")).status, 404);
  assert.equal((await get("/api/claude-usage")).status, 404);
});

// ---- who may ask ----
test("a request addressed to another host name is refused (DNS rebinding)", async () => {
  const code = await new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: PORT, path: "/api/ping", headers: { Host: "evil.example" } }, r => { r.resume(); resolve(r.statusCode); }).on("error", reject);
  });
  assert.equal(code, 403);
});

test("a POST needs the app's own origin and a JSON content type", async () => {
  assert.equal((await post("/api/open", { target: "https://example.com" }, { "Content-Type": "application/json" })).status, 403);
  assert.equal((await post("/api/quit", {}, { Origin: "https://evil.example", "Content-Type": "application/json" })).status, 403);
  assert.equal((await post("/api/open", { target: "https://example.com" }, { Origin: BASE, "Content-Type": "text/plain" })).status, 403);
});

// ---- the window's key (window-key.js): any program can send the app's Origin, only the window has the key ----
test("a forged Origin without the window's key is refused, before anything happens", async () => {
  const forged = { Origin: BASE, "Content-Type": "application/json" };
  for (const [route, body] of [["/api/quit", {}], ["/api/memory/search", { query: "dent" }], ["/api/memory/forget", { all: true }],
    ["/api/claude/act", { action: {} }], ["/api/open", { target: "https://example.com" }], ["/api/lock-pc", {}],
    ["/api/calendar/urls", { urls: "https://example.com/a.ics" }], ["/api/brief-voice/key", { key: "test-key-1234" }]]) {
    assert.equal((await post(route, body, forged)).status, 403, route);
    assert.equal((await post(route, body, { ...forged, "X-Jarvis-Window": "cd".repeat(32) })).status, 403, `${route}, wrong key`);
  }
  assert.equal((await get("/api/ping")).status, 200, "and the helper is still up");
});

test("the page's private reads need the window's key too", async () => {
  for (const route of ["/api/calendar", "/api/backups", `/api/backups/${today}`, "/api/trainer/notes", "/api/alerts", "/api/now-playing", "/api/commands/stream", "/api/nope"]) {
    assert.equal((await fetch(BASE + route)).status, 403, route);
    assert.equal((await get(route, { "X-Jarvis-Window": WINDOW_KEY.slice(0, -2) })).status, 403, `${route}, wrong key`);
  }
  assert.equal((await fetch(BASE + "/api/ping")).status, 200, "the ping stays open, so the window can find its helper");
  assert.equal((await fetch(BASE + "/")).status, 200, "and so do the app's files");
});

test("bad request bodies get a 400, not a crash", async () => {
  for (const body of ["{nope", "[1,2]", "null"]) {
    assert.equal((await fetch(BASE + "/api/brief", { method: "POST", headers: JSON_FROM_APP, body })).status, 400, body);
  }
  assert.equal((await post("/api/brief", { facts: "", nicknames: ["Meatbag"] })).status, 400);
  assert.equal((await post("/api/brief", { facts: "Today: Monday", nicknames: ["Ola"] })).status, 400); // only the allowed nicknames
  assert.equal((await fetch(BASE + "/api/ping")).status, 200);
});

// ---- /api/open: anything allowed here runs on the PC, so only the refusals are tried ----
test("/api/open refuses shares, commands and files that don't exist", async () => {
  for (const target of ["\\\\host\\share", "//host/share", "\\\\?\\UNC\\host\\share", "calc & whoami", "C:\\no\\such\\file.exe", "javascript:alert(1)", "file:///C:/Windows", "spotify:track:abc; calc", ""]) {
    assert.equal((await post("/api/open", { target })).status, 400, target);
  }
});

test("a network share is refused by its own rule, before Windows could be made to look at it", async () => {
  const r = await post("/api/open", { target: "\\\\host\\share" });
  assert.match((await r.json()).error, /Network-share/); // just checking such a path would send Windows credentials to that host
});

test("a calendar link must be https", async () => {
  assert.equal((await post("/api/calendar/urls", { urls: "http://example.com/a.ics" })).status, 400);
});

// ---- backups ----
test("backups work through the API, and a bad name is refused", async () => {
  const data = JSON.stringify({ tasks: [{ id: 1, name: "Saved" }] });
  assert.equal((await post("/api/backup", { data })).status, 200);
  assert.ok((await (await get("/api/backups")).json()).some(b => b.name === today));
  assert.equal((await (await get(`/api/backups/${today}`)).json()).data, data);
  assert.equal((await get("/api/backups/..%2f..%2fcalendar")).status, 404);
});

// ---- Jarvis memory ----
test("memory: the page syncs today, searches it and forgets a day; other websites can't", async () => {
  const entries = [{ kind: "task", ref: "task:1", day: today, title: "Ring the dentist" }, { kind: "decision", ref: "decision:x", day: today, title: "Forged" }];
  const synced = await (await post("/api/memory/sync", { entries, replace: [{ kind: "task", day: today }] })).json();
  assert.equal(synced.ok, true);
  assert.equal(synced.stats.byKind.task, 1);
  assert.equal(synced.stats.byKind.decision, 0, "the page can't write the helper's kinds");
  const found = await (await post("/api/memory/search", { query: "dent" })).json();
  assert.deepEqual(found.results.map(r => r.title), ["Ring the dentist"]);
  assert.equal((await post("/api/memory/search", { query: "dent" }, { Origin: "https://evil.example", "Content-Type": "application/json" })).status, 403);
  assert.equal((await post("/api/memory/forget", {})).status, 400, "forget needs a day or all");
  assert.equal((await (await post("/api/memory/forget", { day: today })).json()).removed, 1);
});

test("memory: the recall route wants a card session's token and no Origin, and reads nothing without one", async () => {
  const bare = { "Content-Type": "application/json" };
  assert.equal((await post("/api/memory/recall", { query: "x" }, bare)).status, 401);
  assert.equal((await post("/api/memory/recall", { query: "x" }, { ...bare, Authorization: `Bearer ${"0".repeat(64)}` })).status, 401);
  assert.equal((await post("/api/memory/recall", { query: "x" }, JSON_FROM_APP)).status, 403, "the page itself can't use it either");
});

// ---- the voice's files ----
test("only the exact voice files on the list can be asked for", async () => {
  const website = await fetch(BASE + "/voice/hf/onnx-community/whisper-small/resolve/main/config.json", { headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(website.status, 403, "a website can't start a download");
  for (const route of ["/voice/hf/evil/model.onnx", "/voice/cdn/npm/evil@1.0.0/index.js", "/voice/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/../../secret"]) {
    assert.equal((await fetch(BASE + route)).status, 404, route);
  }
});

// ---- Cartesia: in order, since the key and the monthly count carry over from one test to the next ----
test("with no key, a line falls back to Kokoro without calling Cartesia", async () => {
  const r = await speak("Good morning, Meatbag.");
  assert.equal(r.status, 409);
  assert.equal((await r.json()).fallback, "no-key");
  assert.equal(fake.speech, 0);
});

test("a key is checked, saved, and never comes back in an answer", async () => {
  assert.equal((await post("/api/brief-voice/key", { key: "short" })).status, 400);
  const r = await post("/api/brief-voice/key", { key: "test-key-1234" });
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.doesNotMatch(text, /test-key/);
  assert.equal(JSON.parse(text).hasKey, true);
  assert.doesNotMatch(JSON.stringify(await status()), /test-key/);
  assert.equal(fake.lastAuth, "Bearer test-key-1234");
});

test("the British Archie is chosen", () => {
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "FocusTimer", "cartesia.json"), "utf8"));
  assert.equal(saved.voiceId, "archie-gb");
});

test("a line is made once and counted once; replays come from disk for free", async () => {
  const text = "Good morning, Meatbag.";
  const first = await speak(text);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("x-saved"), "0");
  assert.equal(first.headers.get("x-sample-rate"), "44100");
  assert.equal((await first.arrayBuffer()).byteLength, 400);
  const second = await speak(text);
  assert.equal(second.headers.get("x-saved"), "1");
  await second.arrayBuffer();
  assert.equal(fake.speech, 1);
  assert.equal((await status()).used, text.length);
});

test("two requests for the same new line at once share one generation", async () => {
  const before = fake.speech;
  const [a, b] = await Promise.all([speak("At the same time."), speak("At the same time.")]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  assert.equal(fake.speech, before + 1);
});

test("bad lines are refused", async () => {
  assert.equal((await post("/api/brief-voice", { day: "../../x", text: "Hi." })).status, 400);
  assert.equal((await speak("")).status, 400);
  assert.equal((await speak("x".repeat(551))).status, 400);
});

test("when Cartesia fails it falls back, and the failed line isn't counted or saved", async () => {
  const { used } = await status();
  fake.failing = true;
  const r = await speak("This one fails.");
  fake.failing = false;
  assert.equal(r.status, 409);
  assert.equal((await r.json()).fallback, "refused");
  assert.equal((await status()).used, used);
  assert.equal((await speak("This one fails.")).status, 200); // tried again next time, not remembered as broken
});

test("the monthly guard stops paid requests before the limit, but saved audio still plays", async () => {
  const saved = await speak("Good morning, Meatbag.");
  await saved.arrayBuffer();
  const usage = path.join(dataDir, "FocusTimer", "cartesia-usage.json");
  const original = fs.readFileSync(usage, "utf8");
  const { guard } = await status();
  fs.writeFileSync(usage, JSON.stringify({ ...JSON.parse(original), used: guard }));
  const before = fake.speech;
  const r = await speak("A brand new line.");
  assert.equal((await r.json()).fallback, "guard");
  assert.equal(fake.speech, before);
  assert.equal((await speak("Good morning, Meatbag.")).status, 200);
  fs.writeFileSync(usage, original);
});

test("removing the key stops the saved audio too, so Heart reads", async () => {
  assert.equal((await post("/api/brief-voice/key", { key: null })).status, 200);
  assert.equal((await status()).hasKey, false);
  const r = await speak("Good morning, Meatbag.");
  assert.equal(r.status, 409);
  assert.equal((await r.json()).fallback, "no-key");
});
