// A phone tap the whole way round: phone door → command layer (as PHONE) → a stand-in dashboard page on the real
// command stream → its answer back to the phone. Plus the medicine route's checks. Temp data folder; Tailscale,
// Claude and the calendar are never reached.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 47390, PHONE_PORT = 47391;
const BASE = `http://127.0.0.1:${PORT}`;
const WINDOW_KEY = "ef".repeat(32);
const FROM_WINDOW = { "X-Jarvis-Window": WINDOW_KEY };
const JSON_FROM_APP = { Origin: BASE, "Content-Type": "application/json", ...FROM_WINDOW };
const TS_HOST = "jarvis-pc.tail1234.ts.net";
const FROM_PHONE = { Origin: `https://${TS_HOST}`, "Content-Type": "application/json" };
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));

let helper, dataDir, cookie, stream;
const seen = []; // commands the stand-in page received
let answer = cmd => ({ status: "done", note: `Did ${cmd.name}` });

const post = (route, body, headers = JSON_FROM_APP) => fetch(BASE + route, { method: "POST", headers, body: JSON.stringify(body) });
function phone(method, route, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${PHONE_PORT}${route}`, { method, headers: { Host: TS_HOST, ...headers } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, json: () => JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const tap = body => phone("POST", "/phone/api/do", { ...FROM_PHONE, Cookie: cookie }, body);

// The stand-in page: reads the command stream like core/commands.js and answers each command
function openStream() {
  return new Promise((resolve, reject) => {
    const req = http.get(BASE + "/api/commands/stream", { headers: FROM_WINDOW }, res => {
      let buffer = "";
      res.setEncoding("utf8");
      res.on("data", chunk => {
        buffer += chunk;
        let cut;
        while ((cut = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, cut); buffer = buffer.slice(cut + 2);
          const lines = block.split("\n");
          if (lines[0] !== "event: command") continue;
          const cmd = JSON.parse(lines[1].slice("data: ".length));
          seen.push(cmd);
          const reply = answer(cmd);
          if (reply) post(`/api/commands/${cmd.id}/result`, reply);
        }
      });
      resolve(req);
    });
    req.on("error", reject);
  });
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-phone-loop-"));
  helper = spawn(process.execPath, [SERVER], {
    stdio: "ignore",
    env: { ...process.env, LOCALAPPDATA: dataDir, FOCUS_TIMER_PORT: String(PORT), FOCUS_TIMER_PHONE_PORT: String(PHONE_PORT),
      FOCUS_TIMER_WINDOW_KEY: WINDOW_KEY, FOCUS_TIMER_TEST_BACKUPS: "1", FOCUS_TIMER_TAILSCALE_EXE: "", FOCUS_TIMER_PHONE_WAIT_MS: "800",
      FOCUS_TIMER_CLAUDE_EXE: "jarvis-test-no-such-claude", FOCUS_TIMER_TRANSCRIPTS: path.join(dataDir, "transcripts") },
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/api/ping")).ok && (await phone("GET", "/phone/")).status === 200) break; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const { code } = await (await post("/api/phone/pair/start", {})).json();
  const paired = await phone("POST", "/phone/api/pair", FROM_PHONE, { code, name: "iPhone" });
  cookie = String(paired.headers["set-cookie"]).split(";")[0];
});

after(async () => {
  stream?.destroy();
  const exited = new Promise(resolve => helper.once("exit", resolve));
  await post("/api/quit", {}).catch(() => helper.kill());
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("with the dashboard closed, a tap says so instead of hanging", async () => {
  const r = await tap({ action: "tick", id: "17" });
  assert.equal(r.status, 200);
  assert.equal(r.json().status, "queued");
});

test("a tap reaches the page as PHONE with the exact id, and the page's answer comes back", async () => {
  stream = await openStream();
  await new Promise(resolve => setTimeout(resolve, 200)); // the queued tick from the last test is delivered now
  seen.length = 0;
  const r = (await tap({ action: "tick", id: "1731234567890" })).json();
  assert.equal(r.status, "done");
  assert.equal(r.note, "Did task.tick");
  assert.deepEqual(seen.map(c => [c.name, c.args, c.source]), [["task.tick", { id: "1731234567890" }, "PHONE"]]);
});

test("adding hands back the new task's id, for UNDO", async () => {
  answer = cmd => ({ status: "done", note: "Added", ref: "1731234567999" });
  const r = (await tap({ action: "add", name: "Kjøp melk" })).json();
  assert.equal(r.ref, "1731234567999");
  answer = cmd => ({ status: "done", note: `Did ${cmd.name}` });
});

test("the phone can only do its five actions, with the right kind of argument", async () => {
  seen.length = 0;
  assert.equal((await tap({ action: "remove", name: "x" })).status, 400);
  assert.equal((await tap({ action: "__proto__" })).status, 400);
  assert.equal((await tap({ action: "tick", id: "1; rm" })).status, 400);
  assert.equal((await tap({ action: "tick", id: 17 })).status, 400, "an id must be text");
  assert.equal(seen.length, 0, "nothing reached the page");
});

test("taps need a paired phone and the phone page's origin", async () => {
  assert.equal((await phone("POST", "/phone/api/do", FROM_PHONE, { action: "tick", id: "1" })).status, 401);
  assert.equal((await phone("POST", "/phone/api/do", { ...FROM_PHONE, Origin: "https://evil.example", Cookie: cookie }, { action: "tick", id: "1" })).status, 403);
  assert.equal((await phone("POST", "/phone/api/med", FROM_PHONE, { title: "💊 x", start: "2026-11-11T07:00:00.000Z", taken: true })).status, 401);
});

test("a medicine tick for a dose that isn't in the calendar is refused", async () => {
  const r = await phone("POST", "/phone/api/med", { ...FROM_PHONE, Cookie: cookie }, { title: "💊 Made up", start: "2026-11-11T07:00:00.000Z", taken: true });
  assert.equal(r.status, 400);
  assert.ok(!fs.existsSync(path.join(dataDir, "FocusTimer", "meds-log.json")));
});

test("the workout buttons need a paired phone and a real workout in the calendar", async () => {
  const body = { answer: "done", start: "2026-11-11T09:00:00.000Z" };
  assert.equal((await phone("POST", "/phone/api/workout", FROM_PHONE, body)).status, 401);
  const r = await phone("POST", "/phone/api/workout", { ...FROM_PHONE, Cookie: cookie }, body);
  assert.equal(r.status, 400, "no calendar on this test helper, so no workout to answer");
  assert.equal((await phone("POST", "/phone/api/workout/cancel", { ...FROM_PHONE, Cookie: cookie }, body)).status, 409, "nothing is waiting");
});
