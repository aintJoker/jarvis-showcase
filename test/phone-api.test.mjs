// The real helper with its phone door: the dashboard starts a pairing (window key), the phone pairs through its own
// port and sees the tasks the page sent. Temp data folder; Tailscale, Claude and the calendar are never reached.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 47392, PHONE_PORT = 47393;
const BASE = `http://127.0.0.1:${PORT}`;
const WINDOW_KEY = "cd".repeat(32);
const FROM_WINDOW = { "X-Jarvis-Window": WINDOW_KEY };
const JSON_FROM_APP = { Origin: BASE, "Content-Type": "application/json", ...FROM_WINDOW };
const TS_HOST = "jarvis-pc.tail1234.ts.net";
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));

let helper, dataDir;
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

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-phone-api-"));
  helper = spawn(process.execPath, [SERVER], {
    stdio: "ignore",
    env: { ...process.env, LOCALAPPDATA: dataDir, FOCUS_TIMER_PORT: String(PORT), FOCUS_TIMER_PHONE_PORT: String(PHONE_PORT),
      FOCUS_TIMER_WINDOW_KEY: WINDOW_KEY, FOCUS_TIMER_TEST_BACKUPS: "1", FOCUS_TIMER_TAILSCALE_EXE: "",
      FOCUS_TIMER_CLAUDE_EXE: "jarvis-test-no-such-claude", FOCUS_TIMER_TRANSCRIPTS: path.join(dataDir, "transcripts") },
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/api/ping")).ok && (await phone("GET", "/phone/")).status === 200) return; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("The helper didn't start");
});

after(async () => {
  const exited = new Promise(resolve => helper.once("exit", resolve));
  await post("/api/quit", {}).catch(() => helper.kill());
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the phone's status and pairing are the window's alone", async () => {
  assert.equal((await fetch(BASE + "/api/phone/status")).status, 403, "no window key");
  assert.equal((await post("/api/phone/pair/start", {}, { Origin: BASE, "Content-Type": "application/json" })).status, 403);
  const s = await (await fetch(BASE + "/api/phone/status", { headers: FROM_WINDOW })).json();
  assert.equal(s.door, true);
  assert.equal(s.port, PHONE_PORT);
  assert.deepEqual(s.tailscale, { installed: false, running: false, host: null, serving: false });
});

test("the phone door has none of the dashboard's routes", async () => {
  for (const route of ["/api/calendar", "/api/ping", "/api/phone/status", "/index.html"]) {
    assert.equal((await phone("GET", route, FROM_WINDOW)).status, 404, route);
  }
  // Pairing can't be started from the phone, even with the window's key
  const r = await phone("POST", "/api/phone/pair/start", { ...FROM_WINDOW, Origin: `https://${TS_HOST}`, "Content-Type": "application/json" }, {});
  assert.equal(r.status, 404);
});

test("a phone paired from the dashboard sees the tasks the page sent", async () => {
  const minute = [{ kind: "task", id: "1", text: "Ring the dentist" }, { kind: "evil", text: "<script>" }, { kind: "learn", id: "../x", text: "What is git stash?", answer: "x".repeat(900) }, { kind: "bday", id: "7", text: "Mamma in 19 days", gift: "yes" }];
  assert.equal((await post("/api/phone/snapshot", { tasks: [{ id: "1", name: "Ring the dentist" }, { id: "2", name: "  Kjøp​ melk  " }, { id: "x", name: "bad id" }], shift: { label: "Off day", phase: "DAY OFF" }, minute, urges: { count: 3.7, swapped: -2 } })).status, 200);
  const { code } = await (await post("/api/phone/pair/start", {})).json();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const paired = await phone("POST", "/phone/api/pair", { Origin: `https://${TS_HOST}`, "Content-Type": "application/json" }, { code: code.toLowerCase(), name: "iPhone" });
  assert.equal(paired.status, 200);
  const cookie = String(paired.headers["set-cookie"]).split(";")[0];
  const today = (await phone("GET", "/phone/api/today", { Cookie: cookie })).json();
  assert.deepEqual(today.tasks, [{ id: "1", name: "Ring the dentist" }, { id: "2", name: "Kjøp melk" }], "invisible characters, extra spaces and bad ids are gone");
  assert.deepEqual(today.shift, { label: "Off day", phase: "DAY OFF" });
  assert.deepEqual(today.minute.map(m => [m.kind, m.id, m.answer.length, m.gift]), [["task", "1", 0, false], ["learn", "", 400, false], ["bday", "7", 0, false]], "unknown kinds dropped, ids digits only, answers capped, gift only when true");
  assert.deepEqual(today.urges, { count: 3, swapped: 0 });
  assert.deepEqual(today.calendar, { configured: false, errors: [] });
  const s = await (await fetch(BASE + "/api/phone/status", { headers: FROM_WINDOW })).json();
  assert.equal(s.devices.length, 1);
  assert.equal(s.devices[0].name, "iPhone");
  assert.equal((await (await post("/api/phone/revoke", { id: s.devices[0].id })).json()).ok, true);
  assert.equal((await phone("GET", "/phone/api/today", { Cookie: cookie })).status, 401, "removed on the PC: locked out at once");
});

test("a bad task list from the page is refused, not half-saved", async () => {
  assert.equal((await post("/api/phone/snapshot", { tasks: "Ring the dentist" })).status, 400);
  assert.equal((await post("/api/phone/snapshot", { tasks: Array(51).fill("x") })).status, 400);
});

test("secret tasks never ride along with today; only the shelf's own route has them", async () => {
  await post("/api/phone/snapshot", { tasks: [{ id: "1", name: "Open" }], secret: [{ id: "2", name: "Buy gift for Mum" }] });
  const { code } = await (await post("/api/phone/pair/start", {})).json();
  const paired = await phone("POST", "/phone/api/pair", { Origin: `https://${TS_HOST}`, "Content-Type": "application/json" }, { code, name: "iPhone" });
  const cookie = String(paired.headers["set-cookie"]).split(";")[0];
  const today = (await phone("GET", "/phone/api/today", { Cookie: cookie })).json();
  assert.ok(!JSON.stringify(today).includes("Buy gift"));
  assert.equal((await phone("GET", "/phone/api/secret")).status, 401, "not without a paired phone");
  const shelf = (await phone("GET", "/phone/api/secret", { Cookie: cookie })).json();
  assert.deepEqual(shelf.tasks, [{ id: "2", name: "Buy gift for Mum" }]);
});

test("the shopping list keeps each big shop item's group (a short capital word); anything else is dropped", async () => {
  await post("/api/phone/snapshot", { tasks: [], shopping: [{ id: "1", name: "Oats · 2 kg", group: "DRY" }, { id: "2", name: "Melk", group: "<b>x</b>" }, { id: "3", name: "Kaffe" }] });
  const { code } = await (await post("/api/phone/pair/start", {})).json();
  const paired = await phone("POST", "/phone/api/pair", { Origin: `https://${TS_HOST}`, "Content-Type": "application/json" }, { code, name: "iPhone" });
  const cookie = String(paired.headers["set-cookie"]).split(";")[0];
  const today = (await phone("GET", "/phone/api/today", { Cookie: cookie })).json();
  assert.deepEqual(today.shopping, [{ id: "1", name: "Oats · 2 kg", group: "DRY" }, { id: "2", name: "Melk" }, { id: "3", name: "Kaffe" }]);
  await post("/api/phone/snapshot", { tasks: [], promise: { name: "Pick one", by: 1766070000000, status: "due", extended: "yes", strip: ["k", "x", "b"] } });
  const p = (await phone("GET", "/phone/api/today", { Cookie: cookie })).json().promise;
  assert.deepEqual(p, { strip: ["k", "", "b"], name: "Pick one", by: 1766070000000, extended: false, status: "due" }, "the promise: cleaned, unknown marks dropped");
});

test("the wrap-up can read today's medicine log, and only the window can", async () => {
  assert.equal((await fetch(BASE + "/api/meds/today")).status, 403);
  const r = await fetch(BASE + "/api/meds/today", { headers: FROM_WINDOW });
  assert.deepEqual(await r.json(), { doses: [] });
});
