// claude-runner.js: the one way the helper runs `claude -p`, why a run failed, and the health that tells the user once
// when Claude Code stops working (the login that expired on 19 Nov 2026 went unseen for three days).
// A small Node script stands in for Claude Code, so nothing here reaches a real account.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-runner-test-"));
process.env.LOCALAPPDATA = tempDir;
process.env.FOCUS_TIMER_CLAUDE_EXE = "jarvis-test-no-such-claude";
const require = createRequire(import.meta.url);
const { runClaude, classify, createClaudeHealth, health, REASONS } = require("../claude-runner.js");
const { claudeWrite, FAILED } = require("../workout-reply.js");
after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

// The stand-in: what it prints is picked by the first argument after the script
const fake = path.join(tempDir, "fake-claude.js");
fs.writeFileSync(fake, `
const mode = process.argv[2];
const line = o => process.stdout.write(JSON.stringify(o) + "\\n");
if (mode === "json-ok") process.stdout.write(JSON.stringify({ result: "Good morning, Meatbag.", is_error: false }));
if (mode === "json-login") { process.stdout.write(JSON.stringify({ result: "Failed to authenticate: OAuth session expired and could not be refreshed", is_error: true })); process.exitCode = 1; }
if (mode === "stderr-login") { process.stderr.write("Error: not logged in. Please run /login"); process.exitCode = 1; }
if (mode === "stream-ok") { line({ type: "system", subtype: "init", tools: [] }); line({ type: "rate_limit_event", rate_limit_info: { x: 1 } }); line({ type: "result", result: "ok", is_error: false }); }
if (mode === "hang") setTimeout(() => {}, 60000);
`);
const run = (mode, extra = {}) => runClaude({ label: "test", exe: process.execPath, args: [fake, mode, ...(extra.stream ? ["--output-format", "stream-json"] : [])], report: false, ...extra });

// ---- why a run failed ----
test("the real expired-login text is a login problem", () => {
  assert.equal(classify({ result: "Failed to authenticate: OAuth session expired and could not be refreshed", isError: true }), "login");
  assert.equal(classify({ stderr: "Invalid API key · Please run /login" }), "login");
});
test("a usage limit, a missing program and a timeout each get their own code", () => {
  assert.equal(classify({ result: "Claude AI usage limit reached|1763900000", isError: true }), "limit");
  assert.equal(classify({ spawnError: true, stderr: "spawn ENOENT" }), "start");
  assert.equal(classify({ timedOut: true }), "timeout");
});
test("a good answer that happens to mention logging in is still a good answer", () => {
  assert.equal(classify({ result: "Remember to log in to the dentist's site. Run /login there.", gotAnswer: true }), null);
});
test("no answer and no known cause is 'other'", () => assert.equal(classify({ isError: true, result: "Something broke" }), "other"));

// ---- running ----
test("a json answer comes back as text", async () => {
  const r = await run("json-ok");
  assert.equal(r.ok, true);
  assert.equal(r.text, "Good morning, Meatbag.");
  assert.equal(r.code, null);
});
test("an expired login in the answer comes back as 'login' with words that say how to fix it", async () => {
  const r = await run("json-login");
  assert.equal(r.ok, false);
  assert.equal(r.code, "login");
  assert.equal(r.reason, REASONS.login);
});
test("a login error only on stderr is found too", async () => {
  const r = await run("stderr-login");
  assert.equal(r.code, "login");
});
test("stream-json lines are handed over as they come, and the result is read", async () => {
  const seen = [];
  const r = await run("stream-ok", { stream: true, onLine: m => seen.push(m.type) });
  assert.equal(r.ok, true);
  assert.equal(r.text, "ok");
  assert.deepEqual(seen, ["system", "rate_limit_event", "result"]);
  assert.equal(r.lines.length, 3);
});
test("a run that hangs is stopped and says so", async () => {
  const r = await run("hang", { timeoutMs: 300 });
  assert.equal(r.code, "timeout");
});
test("a Claude Code that isn't there is 'start', not a crash", async () => {
  const r = await runClaude({ label: "test", args: ["-p", "x", "--output-format", "json"], exe: path.join(tempDir, "no-such.exe"), report: false });
  assert.equal(r.code, "start");
});
test("runs report to the shared health", async () => {
  await runClaude({ label: "test", exe: process.execPath, args: [fake, "json-login"] });
  assert.equal(health.status().code, "login");
  await runClaude({ label: "test", exe: process.execPath, args: [fake, "json-ok"] });
  assert.equal(health.status().ok, true);
});

// ---- health ----
test("a logout is told once, however many runs fail, and the fix is told once", () => {
  const h = createClaudeHealth(), told = [];
  h.onChange(e => told.push(e));
  h.report("brief", null);
  h.report("brief", "login");
  h.report("trainer", "login");
  h.report("card", "login");
  assert.deepEqual(told, [{ kind: "down", code: "login" }]);
  assert.equal(h.status().reason, REASONS.login);
  h.report("card", null);
  h.report("brief", null);
  assert.deepEqual(told, [{ kind: "down", code: "login" }, { kind: "back" }]);
});
test("a usage limit or a slow answer is noted but nobody is woken up for it", () => {
  const h = createClaudeHealth(), told = [];
  h.onChange(e => told.push(e));
  h.report("card", "limit");
  h.report("brief", "timeout");
  h.report("brief", null);
  assert.deepEqual(told, []);
});
test("health remembers since when Claude has been down", () => {
  let t = 1000;
  const h = createClaudeHealth({ now: () => t });
  h.report("brief", "login");
  t = 5000;
  h.report("trainer", "login");
  assert.equal(h.status().since, 1000);
  assert.equal(h.status().failedBy, "trainer");
});

// ---- the workout save on top of it ----
test("the workout save turns the runner's login into its own 'login' reason", async () => {
  const r = await claudeWrite({ eventId: "e1", calendarId: "primary", title: "🏃 Workout · ✗ Skipped" }, () => {},
    async () => ({ ok: false, code: "login", reason: REASONS.login, lines: [] }));
  assert.deepEqual(r, { ok: false, code: "login", error: FAILED.login });
});
test("a workout save that timed out still says so", async () => {
  const r = await claudeWrite({ eventId: "e1", calendarId: "primary", title: "🏃 Workout · ✗ Skipped" }, () => {},
    async () => ({ ok: false, code: "timeout", lines: [] }));
  assert.deepEqual(r, { ok: false, code: "other", error: "Saving took too long" });
});
