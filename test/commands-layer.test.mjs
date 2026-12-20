// The helper's command queue with a fake clock and fake streams: nothing here touches the network.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { createCommandLayer } = createRequire(import.meta.url)("../commands.js");
const MIN = 60 * 1000;

let dir, keyFile, clock, logged, layer;

// Stands in for a response: remembers what was written and whether it was ended
function fakeStream() {
  const stream = { chunks: [], ended: false, writableEnded: false, destroyed: false };
  stream.writeHead = () => stream;
  stream.write = text => { stream.chunks.push(text); return true; };
  stream.end = text => { if (text) stream.chunks.push(text); stream.ended = stream.writableEnded = true; };
  stream.events = type => stream.chunks
    .filter(c => c.startsWith(`event: ${type}\n`))
    .map(c => JSON.parse(c.split("\n")[1].slice("data: ".length)));
  return stream;
}
const fakeRequest = () => { const on = {}; return { on: (name, fn) => { on[name] = fn; }, fire: name => on[name]?.() }; };
const attach = () => { const res = fakeStream(), req = fakeRequest(); layer.attach(req, res); res.req = req; return res; };
const add = name => layer.submit({ command: "task.add", args: { name } });
const report = (id, status, note) => layer.report(id, { status, note });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-cmd-test-"));
  keyFile = path.join(dir, "sub", "command-key.txt");
  clock = 1_000_000;
  logged = [];
  layer = createCommandLayer({ keyFile, now: () => clock, log: m => logged.push(m), keepaliveMs: 0 });
  layer.ensureKey();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

// ---- the key ----
test("the key is 32 random bytes, and a restart keeps it", () => {
  const key = fs.readFileSync(keyFile, "utf8");
  assert.match(key, /^[0-9a-f]{64}$/);
  const again = createCommandLayer({ keyFile });
  again.ensureKey();
  assert.equal(fs.readFileSync(keyFile, "utf8"), key);
  assert.equal(again.authorized(`Bearer ${key}`), true);
});

test("a damaged key file is replaced", () => {
  fs.writeFileSync(keyFile, "half a ke");
  const again = createCommandLayer({ keyFile });
  again.ensureKey();
  assert.match(fs.readFileSync(keyFile, "utf8"), /^[0-9a-f]{64}$/);
});

test("a key file with a stray line break, from opening it in Notepad, is kept", () => {
  const key = fs.readFileSync(keyFile, "utf8");
  fs.writeFileSync(keyFile, `${key}\r\n`);
  const again = createCommandLayer({ keyFile });
  again.ensureKey();
  assert.equal(fs.readFileSync(keyFile, "utf8").trim(), key);
  assert.equal(again.authorized("Bearer " + key), true);
});

test("only the exact key in a Bearer header is accepted", () => {
  const key = fs.readFileSync(keyFile, "utf8");
  assert.equal(layer.authorized(`Bearer ${key}`), true);
  for (const bad of [undefined, "", "Bearer", "Bearer ", key, `Basic ${key}`, `Bearer ${key}x`, `Bearer ${key.slice(1)}`, `Bearer ${"0".repeat(64)}`, `Bearer ${key} ${key}`]) {
    assert.equal(layer.authorized(bad), false, String(bad).slice(0, 12));
  }
});

test("before the key exists nothing is authorized", () => {
  const fresh = createCommandLayer({ keyFile: path.join(dir, "none.txt") });
  assert.equal(fresh.authorized("Bearer undefined"), false);
  assert.equal(fresh.authorized("Bearer "), false);
});

test("failed logins are logged at most once a minute, without what was sent", () => {
  logged.length = 0; // making the key is logged too
  layer.noteFailedAuth(); layer.noteFailedAuth(); layer.noteFailedAuth();
  assert.equal(logged.length, 1);
  clock += MIN + 1;
  layer.noteFailedAuth();
  assert.equal(logged.length, 2);
});

// ---- what gets queued ----
test("a good command is queued, then delivered to the stream without a tier", () => {
  const r = add("Hello");
  assert.equal(r.code, 202);
  assert.equal(r.body.status, "queued");
  const res = attach();
  const [sent] = res.events("command");
  assert.deepEqual(sent, { id: r.body.id, name: "task.add", args: { name: "Hello" }, source: "CODE" });
  assert.equal(layer.status(r.body.id).status, "delivered");
});

test("with a stream open a command goes out at once, and only once", () => {
  const res = attach();
  add("One");
  assert.equal(res.events("command").length, 1);
  add("Two");
  assert.equal(res.events("command").length, 2);
  assert.deepEqual(res.events("command").map(c => c.args.name), ["One", "Two"]);
});

test("a caller can't choose the source or the tier", () => {
  const res = attach();
  const r = layer.submit({ command: "task.remove", args: { name: "x" }, tier: "safe", source: "VOICE" });
  assert.equal(r.code, 202);
  assert.deepEqual(res.events("command")[0].source, "CODE");
  assert.equal(res.events("command")[0].tier, undefined);
});

test("unknown commands and bad args are 400, tell the page, and queue nothing", () => {
  const res = attach();
  for (const body of [{ command: "open.file" }, { command: "__proto__" }, { command: "constructor" }, { command: "task.add", args: { name: 1 } }, {}]) {
    const r = layer.submit(body);
    assert.equal(r.code, 400, JSON.stringify(body));
    assert.equal(r.body.id, undefined);
  }
  assert.equal(res.events("command").length, 0);
  assert.equal(res.events("refused").length, 5);
});

test("what a refusal shows the page is cleaned and short", () => {
  const res = attach();
  layer.submit({ command: "x\u202E\n".repeat(100) });
  const [refused] = res.events("refused");
  assert.ok(refused.name.length <= 60);
  assert.ok(!/[\u202E\n]/.test(refused.name));
  assert.equal(refused.source, "CODE");
  layer.submit({ command: { evil: true } });
  assert.equal(typeof res.events("refused")[1].name, "string");
});

test("the log gets command names, never the text", () => {
  attach();
  add("my secret dentist appointment");
  layer.submit({ command: "my secret other thing" });
  const all = logged.join("\n");
  assert.ok(all.includes("task.add"));
  assert.ok(!all.includes("secret"));
  assert.ok(!all.includes(fs.readFileSync(keyFile, "utf8")));
});

// ---- limits ----
test("at most 20 commands wait for the page", () => {
  for (let i = 0; i < 20; i++) assert.equal(add("t" + i).code, 202);
  const r = add("one too many");
  assert.equal(r.code, 429);
  assert.equal(r.body.id, undefined);
});

test("at most 30 commands a minute, refused ones count too", () => {
  attach();
  for (let i = 0; i < 15; i++) assert.equal(add("t" + i).code, 202);
  for (let i = 0; i < 15; i++) assert.equal(layer.submit({ command: "nope" }).code, 400);
  assert.equal(add("over").code, 429);
  assert.equal(layer.submit({ command: "nope" }).code, 429);
  clock += MIN + 1;
  assert.equal(add("next minute").code, 202);
});

test("the records can't grow without end, and live ones survive", () => {
  attach();
  const first = add("first").body.id;
  report(first, "done");
  for (let i = 0; i < 400; i++) {
    clock += 3000; // stays under the rate limit, inside the 10 minutes a finished record is kept
    const { id } = add("t" + i).body;
    report(id, "done");
  }
  assert.ok(layer.size() <= 200, String(layer.size()));
  const live = add("live").body.id;
  assert.equal(layer.status(live).status, "delivered");
});

// ---- nothing runs late ----
test("a command nobody picked up in 2 minutes expires and is never delivered", () => {
  const { id } = add("stale").body;
  clock += 2 * MIN + 1;
  const res = attach();
  assert.equal(res.events("command").length, 0);
  assert.equal(layer.status(id).status, "expired");
});

test("one picked up just in time is still delivered", () => {
  add("fresh");
  clock += 2 * MIN - 1;
  assert.equal(attach().events("command").length, 1);
});

test("delivered with no answer expires after 30 s", () => {
  attach();
  const { id } = add("x").body;
  clock += 29 * 1000;
  assert.equal(layer.status(id).status, "delivered");
  clock += 2 * 1000;
  assert.equal(layer.status(id).status, "expired");
});

test("an ask waits 10 minutes for a click, then expires", () => {
  attach();
  const { id } = layer.submit({ command: "task.remove", args: { name: "x" } }).body;
  assert.equal(report(id, "waiting").code, 200);
  clock += 10 * MIN - 1;
  assert.equal(layer.status(id).status, "waiting");
  clock += 2;
  assert.equal(layer.status(id).status, "expired");
});

test("finished records are forgotten after 10 minutes", () => {
  attach();
  const { id } = add("x").body;
  report(id, "done", "Added");
  assert.deepEqual(layer.status(id), { status: "done", note: "Added" });
  clock += 10 * MIN + 1;
  assert.equal(layer.status(id), null);
});

// ---- results from the page ----
test("a result is only taken for a command the page actually got", () => {
  const { id } = add("not delivered").body;
  assert.equal(report(id, "done").code, 409);
  assert.equal(layer.status(id).status, "queued");
  assert.equal(report("no-such-id", "done").code, 404);
  assert.equal(report("__proto__", "done").code, 404);
});

test("only known statuses are taken, and the note is cleaned and capped", () => {
  attach();
  const { id } = add("x").body;
  for (const bad of ["queued", "delivered", "expired", "approved", "", 5, undefined, "__proto__"]) {
    assert.equal(report(id, bad).code, 400, String(bad));
  }
  assert.equal(report(id, "done", "n\u202Eo\nte" + "x".repeat(1000)).code, 200);
  const { note } = layer.status(id);
  assert.ok(note.length <= 200);
  assert.ok(!/[\u202E\n]/.test(note));
});

test("a finished command can't be changed afterwards", () => {
  attach();
  const { id } = add("x").body;
  report(id, "failed", "No");
  assert.equal(report(id, "done", "Yes").code, 409);
  assert.deepEqual(layer.status(id), { status: "failed", note: "No" });
});

test("there's no way to approve an ask from the helper", () => {
  attach();
  const { id } = layer.submit({ command: "task.remove", args: { name: "x" } }).body;
  report(id, "waiting");
  assert.equal(report(id, "approved").code, 400);
  assert.equal(layer.approve, undefined);
  assert.equal(layer.status(id).status, "waiting");
});

// ---- streams ----
test("only the newest stream gets commands, and the old one is told and closed", () => {
  const old = attach(), fresh = attach();
  assert.equal(old.ended, true);
  assert.equal(old.chunks.filter(c => c.startsWith("event: replaced")).length, 1);
  add("x");
  assert.equal(old.events("command").length, 0);
  assert.equal(fresh.events("command").length, 1);
});

test("an old stream closing doesn't cut off the new one", () => {
  const old = attach(), fresh = attach();
  old.req.fire("close");
  add("x");
  assert.equal(fresh.events("command").length, 1);
});

test("with the stream gone, commands wait for the next one", () => {
  const res = attach();
  res.req.fire("close");
  const { id } = add("x").body;
  assert.equal(layer.status(id).status, "queued");
  assert.equal(res.events("command").length, 0);
  assert.equal(attach().events("command").length, 1);
});

test("the stream rule stops other websites, not the app", () => {
  const ORIGIN = "http://127.0.0.1:47321";
  const allowed = headers => layer.streamAllowed(headers, ORIGIN);
  assert.equal(allowed({}), true);
  assert.equal(allowed({ "sec-fetch-site": "same-origin" }), true);
  assert.equal(allowed({ origin: ORIGIN, "sec-fetch-site": "same-origin" }), true);
  assert.equal(allowed({ origin: "https://evil.example" }), false);
  assert.equal(allowed({ origin: "null" }), false);
  assert.equal(allowed({ "sec-fetch-site": "cross-site" }), false);
  assert.equal(allowed({ "sec-fetch-site": "same-site" }), false);
  assert.equal(allowed({ "sec-fetch-site": "none" }), false);
});

// ---- the phone (phone-door.js passes a paired phone's taps in through submitFromPhone) ----
test("a paired phone's command is marked PHONE, and only the helper can mark it so", () => {
  const res = attach();
  assert.equal(layer.submitFromPhone({ command: "task.tick", args: { id: "17" } }).code, 202);
  assert.equal(res.events("command")[0].source, "PHONE");
  layer.submit({ command: "task.add", args: { name: "x" }, source: "PHONE" });
  assert.equal(res.events("command")[1].source, "CODE", "a program with the key can't pass for the phone");
});

test("the phone may only use its own commands", () => {
  for (const command of ["task.remove", "pc.lock", "link.open", "volume.up", "music.next"]) {
    assert.equal(layer.submitFromPhone({ command, args: command === "task.remove" || command === "link.open" ? { name: "x" } : {} }).code, 400, command);
  }
  for (const [command, args] of [["task.add", { name: "Milk" }], ["task.tick", { id: "1" }], ["task.untick", { id: "1" }], ["task.bin", { id: "1" }], ["task.restore", { id: "1" }]]) {
    assert.equal(layer.submitFromPhone({ command, args }).code, 202, command);
  }
});

test("the page can hand back a task id with its answer, and nothing else in that field", () => {
  attach();
  const { id } = add("Milk").body;
  layer.report(id, { status: "done", note: "Added", ref: "1731234567890" });
  assert.equal(layer.status(id).ref, "1731234567890");
  const other = add("Bread").body.id;
  layer.report(other, { status: "done", note: "Added", ref: "<script>" });
  assert.equal(layer.status(other).ref, undefined);
});

test("naming a task by id is for the phone only", () => {
  for (const command of ["task.tick", "task.untick", "task.bin", "task.restore"]) {
    assert.equal(layer.submit({ command, args: { id: "1" } }).code, 400, command);
  }
});

test("a phone tap the dashboard never picked up runs out after 15 seconds, not 2 minutes", () => {
  const { id } = layer.submitFromPhone({ command: "task.bin", args: { id: "5" } }).body;
  clock += 16 * 1000;
  assert.equal(layer.status(id).status, "expired");
  const res = attach();
  assert.equal(res.events("command").length, 0, "nothing stale goes out when the window opens");
});

test("the phone has its own rate limit, so it can't starve everything else", () => {
  let refused = 0;
  for (let i = 0; i < 20; i++) if (layer.submitFromPhone({ command: "task.add", args: { name: "p" + i } }).code === 429) refused++;
  assert.equal(refused, 5);
  assert.equal(add("still fine").code, 202);
});
