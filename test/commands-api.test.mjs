// The real helper and the real command line on their own port with a temp data folder: the command layer's
// security rules as a website or another program would meet them.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 47394;
const BASE = `http://127.0.0.1:${PORT}`;
const APP = { Origin: BASE, "Content-Type": "application/json" };
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const CLI = fileURLToPath(new URL("../jarvis-cmd.js", import.meta.url));
const STARTUP_TRIES = 50, STARTUP_WAIT_MS = 100, STREAM_CLOSE_MS = 60;
const SECRET_TEXT = "secret dentist text";

let helper, dataDir, key, env;

const send = (body, headers = {}) => fetch(BASE + "/api/commands", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const statusOf = (id, auth = `Bearer ${key}`) => fetch(`${BASE}/api/commands/${id}`, { headers: auth ? { Authorization: auth } : {} });
const report = (id, body, headers = APP) => fetch(`${BASE}/api/commands/${id}/result`, { method: "POST", headers, body: JSON.stringify(body) });
const helperLog = () => fs.readFileSync(path.join(dataDir, "FocusTimer", "helper.log"), "utf8");

// A raw request, for headers fetch won't send as asked
function raw(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, agent: false, ...options }, res => { res.resume(); resolve(res); req.destroy(); });
    req.on("error", reject);
    req.end(body);
  });
}

// What the page does: holds the stream open and collects its events
async function openStream() {
  const control = new AbortController();
  const response = await fetch(BASE + "/api/commands/stream", { signal: control.signal });
  const stream = { response, events: [], close: async () => { control.abort(); await new Promise(resolve => setTimeout(resolve, STREAM_CLOSE_MS)); } };
  (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const type = block.match(/^event: (.+)$/m)?.[1], data = block.match(/^data: (.+)$/m)?.[1];
          if (type) stream.events.push({ type, data: data ? JSON.parse(data) : null });
        }
      }
    } catch { /* closed by the test */ }
  })();
  return stream;
}
const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for " + what);
};
const commandById = (stream, id) => until(() => stream.events.find(e => e.type === "command" && e.data.id === id)?.data, "the command");

function runCli(args) {
  return new Promise(resolve => {
    execFile(process.execPath, [CLI, ...args], { env, timeout: 15000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout + stderr }));
  });
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-commands-test-"));
  env = { ...process.env, LOCALAPPDATA: dataDir, FOCUS_TIMER_PORT: String(PORT), FOCUS_TIMER_CLAUDE_EXE: "jarvis-test-no-such-claude" };
  helper = spawn(process.execPath, [SERVER], { stdio: "ignore", env });
  for (let i = 0; i < STARTUP_TRIES; i++) {
    try { if ((await fetch(BASE + "/api/ping")).ok) break; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, STARTUP_WAIT_MS));
  }
  key = fs.readFileSync(path.join(dataDir, "FocusTimer", "command-key.txt"), "utf8");
});

after(async () => {
  const exited = new Promise(resolve => helper.once("exit", resolve));
  await fetch(BASE + "/api/quit", { method: "POST", headers: APP, body: "{}" }).catch(() => helper.kill());
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---- who may send commands ----
test("no key, or a wrong one, is 401", async () => {
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ command: "task.add", args: { name: "x" } });
  assert.equal((await fetch(BASE + "/api/commands", { method: "POST", headers, body })).status, 401);
  assert.equal((await send({ command: "task.add", args: { name: "x" } }, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await send({ command: "task.add", args: { name: "x" } }, { Authorization: `Bearer ${"0".repeat(64)}` })).status, 401);
});

test("a website is refused even with the key, including the app's own origin", async () => {
  for (const origin of ["https://evil.example", BASE, "null"]) {
    assert.equal((await send({ command: "task.add", args: { name: "x" } }, { Origin: origin })).status, 403, origin);
  }
});

test("the page's Origin alone doesn't let anyone send commands", async () => {
  const r = await fetch(BASE + "/api/commands", { method: "POST", headers: APP, body: JSON.stringify({ command: "task.add", args: { name: "x" } }) });
  assert.equal(r.status, 403);
});

test("a browser's preflight gets no permission", async () => {
  const r = await fetch(BASE + "/api/commands", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("the key is checked before the body is read", async () => {
  // Claims a huge body and sends none: a helper reading first would sit waiting; this must answer at once
  const res = await raw({ method: "POST", path: "/api/commands", headers: { "Content-Type": "application/json", "Content-Length": "100000" } });
  assert.equal(res.statusCode, 401);
});

test("a form post can't carry a command", async () => {
  const r = await send("command=task.add", { "Content-Type": "application/x-www-form-urlencoded" });
  assert.ok(r.status === 415 || r.status === 400, String(r.status));
});

test("a wrong Host is refused before anything else", async () => {
  const res = await raw({ method: "POST", path: "/api/commands", headers: { Host: "evil.example", Authorization: `Bearer ${key}`, "Content-Type": "application/json" } }, "{}");
  assert.equal(res.statusCode, 403);
});

// ---- what may be sent ----
test("unknown commands, __proto__ and bad JSON are 400", async () => {
  for (const body of [{ command: "open.file", args: { path: "C:/x.exe" } }, { command: "__proto__" }, { command: "constructor" }, "not json", "[1]"]) {
    assert.equal((await send(body)).status, 400, JSON.stringify(body));
  }
});

test("an oversized body is refused", async () => {
  const r = await send({ command: "task.add", args: { name: "x".repeat(5000) } });
  assert.equal(r.status, 413);
});

test("a tier sent by the caller is ignored: the stream never carries one", async () => {
  const stream = await openStream();
  const r = await send({ command: "task.remove", args: { name: "x" }, tier: "safe" });
  assert.equal(r.status, 202);
  const cmd = await commandById(stream, (await r.json()).id);
  assert.equal(cmd.tier, undefined);
  await stream.close();
});

// ---- status and results ----
test("status needs the key", async () => {
  const { id } = await (await send({ command: "music.next" })).json();
  assert.equal((await statusOf(id, null)).status, 401);
  assert.equal((await statusOf(id, "Bearer nope")).status, 401);
  assert.equal((await statusOf(id)).status, 200);
  assert.equal((await statusOf("00000000-0000-4000-8000-000000000000")).status, 404);
});

test("a command runs the whole way: sent, delivered, answered", async () => {
  const stream = await openStream();
  const r = await send({ command: "task.add", args: { name: SECRET_TEXT } });
  assert.equal(r.status, 202);
  const { id, status } = await r.json();
  assert.equal(status, "queued");
  const cmd = await commandById(stream, id);
  assert.equal(cmd.args.name, SECRET_TEXT);
  assert.equal((await report(id, { status: "done", note: "Added" })).status, 200);
  assert.deepEqual(await (await statusOf(id)).json(), { status: "done", note: "Added" });
  await stream.close();
});

test("a result needs the app's Origin, a delivered id and a known status", async () => {
  const { id } = await (await send({ command: "music.next" })).json();
  assert.equal((await report(id, { status: "done" }, { "Content-Type": "application/json" })).status, 403, "no origin");
  assert.equal((await report(id, { status: "done" }, { ...APP, Origin: "https://evil.example" })).status, 403, "other site");
  assert.equal((await report(id, { status: "done" })).status, 409, "never delivered");
  assert.equal((await report("00000000-0000-4000-8000-000000000000", { status: "done" })).status, 404, "unknown id");
  const stream = await openStream();
  await commandById(stream, id);
  assert.equal((await report(id, { status: "approved" })).status, 400, "no such status");
  await stream.close();
});

test("the helper has no approve route", async () => {
  const { id } = await (await send({ command: "task.remove", args: { name: "x" } })).json();
  const approve = headers => fetch(`${BASE}/api/commands/${id}/approve`, { method: "POST", headers, body: "{}" });
  assert.equal((await approve(APP)).status, 404);
  assert.equal((await approve({ "Content-Type": "application/json", Authorization: `Bearer ${key}` })).status, 403);
});

// ---- the stream ----
test("another site can't take the stream", async () => {
  assert.equal((await raw({ path: "/api/commands/stream", headers: { Origin: "https://evil.example" } })).statusCode, 403);
  assert.equal((await raw({ path: "/api/commands/stream", headers: { "Sec-Fetch-Site": "cross-site" } })).statusCode, 403);
  assert.equal((await raw({ path: "/api/commands/stream", headers: { Origin: "http://localhost:47394" } })).statusCode, 403);
});

test("the stream has event-stream headers and isn't cached", async () => {
  const stream = await openStream();
  assert.match(stream.response.headers.get("content-type"), /text\/event-stream/);
  assert.equal(stream.response.headers.get("cache-control"), "no-store");
  assert.equal(stream.response.headers.get("access-control-allow-origin"), null);
  await stream.close();
});

test("a second stream takes over and the first is told", async () => {
  const first = await openStream();
  const second = await openStream();
  await until(() => first.events.some(e => e.type === "replaced"), "the replaced event");
  const { id } = await (await send({ command: "music.prev" })).json();
  await commandById(second, id);
  assert.equal(first.events.some(e => e.type === "command" && e.data.id === id), false);
  await second.close();
});

test("a refused command shows up in the page's log", async () => {
  const stream = await openStream();
  await send({ command: "open.link" });
  const refused = await until(() => stream.events.find(e => e.type === "refused")?.data, "the refusal");
  assert.equal(refused.name, "open.link");
  await stream.close();
});

// ---- the command line ----
test("the command line sends a command and reports the page's answer", async () => {
  const stream = await openStream();
  const run = runCli(["task.add", "From the command line æøå"]);
  const cmd = await until(() => stream.events.find(e => e.type === "command" && e.data.args.name?.startsWith("From the command"))?.data, "the command");
  assert.equal(cmd.args.name, "From the command line æøå");
  await report(cmd.id, { status: "done", note: "Task added" });
  const { code, out } = await run;
  assert.equal(code, 0);
  assert.match(out, /done/);
  assert.match(out, /Task added/);
  assert.ok(!out.includes(key));
  await stream.close();
});

test("the command line says when your OK is needed", async () => {
  const stream = await openStream();
  const run = runCli(["task.remove", "CLI ask"]);
  const cmd = await until(() => stream.events.find(e => e.type === "command" && e.data.args.name === "CLI ask")?.data, "the command");
  await report(cmd.id, { status: "waiting", note: "Waiting" });
  const { code, out } = await run;
  assert.equal(code, 0);
  assert.match(out, /waiting/);
  await stream.close();
});

test("the command line refuses what isn't on the list, without showing the key", async () => {
  const { code, out } = await runCli(["open.file", "C:/x.exe"]);
  assert.notEqual(code, 0);
  assert.ok(!out.includes(key));
});

test("the command line with no words lists the commands", async () => {
  const { code, out } = await runCli([]);
  assert.notEqual(code, 0);
  assert.match(out, /task\.add/);
  assert.ok(!out.includes(key));
});

// ---- nothing leaks ----
test("neither the key nor a command's text reaches helper.log or the file server", async () => {
  await send({ command: "task.add", args: { name: SECRET_TEXT } });
  await send({ command: "task.add", args: { name: "x" } }, { Authorization: "Bearer a-wrong-key-attempt" });
  const log = helperLog();
  assert.ok(!log.includes(key));
  assert.ok(!log.includes(SECRET_TEXT));
  assert.ok(!log.includes("a-wrong-key-attempt"));
  for (const route of ["/command-key.txt", "/../command-key.txt", "/..%2f..%2fcommand-key.txt"]) {
    assert.notEqual((await fetch(BASE + route)).status, 200, route);
  }
});

test("no answer ever contains the key", async () => {
  const answers = await Promise.all([
    send({ command: "music.next" }), send({ command: "nope" }), statusOf("00000000-0000-4000-8000-000000000000"),
    send({ command: "music.next" }, { Authorization: "Bearer nope" }),
  ]);
  for (const r of answers) assert.ok(!(await r.text()).includes(key));
});
