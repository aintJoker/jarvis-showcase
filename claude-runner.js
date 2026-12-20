// One way to run `claude -p` for the whole helper, and one place that knows whether Claude works.
// Before this, brief.js, trainer.js, claude-limits.js and workout-reply.js each started Claude Code their own way and
// each failed in its own words ("Claude didn't write a brief", null, nothing at all). When Claude Code's login expired
// on 19 Nov 2026, all of them failed quietly for three days. Now:
//   - runClaude() starts the process, reads its answer (json or stream-json), stops it after a timeout, and says WHY a
//     run failed with one of the codes in REASONS (login, limit, start, timeout, other).
//   - health keeps the last outcome. When Claude goes from working to logged out (or can't be started) it calls the
//     notifier once (server.js: tray notice + phone push), and once more when it works again. Fixed words only.
// claude-chat.js keeps its own long-lived session (it streams to the card), but reports its turns here too.
const { spawn } = require("child_process");
const fs = require("fs");
const readline = require("readline");
const { CLAUDE_EXE, CLAUDE_WORK_DIR: WORK_DIR, QUIET_ENV } = require("./paths");

const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
const EXIT_GRACE_MS = 2000; // after Claude exits, how long to wait for the last of its output
const STDERR_KEEP = 2000;

// Why a run failed, in words the user can act on. Shown on the cards, in notices and pushes.
const REASONS = {
  login: "Claude Code is logged out on the PC. Run claude, then /login",
  limit: "Claude's usage limit is reached. It works again after the reset",
  start: "Claude Code couldn't be started on the PC",
  timeout: "Claude took too long and was stopped",
  other: "Claude didn't answer",
};
const AUTH_FAILED = /authenticat|oauth|[/]login|logged out|not logged in|invalid api key/i;
const LIMIT_HIT = /usage limit|rate limit|limit reached|limit will reset/i;
// Only these tell the user: a missed limit or a slow answer fixes itself, a login doesn't
const LOUD = new Set(["login", "start"]);

// The code for a finished run. Pure, so it can be tested with the real error texts.
function classify({ result = "", stderr = "", isError = false, gotAnswer = false, spawnError = false, timedOut = false } = {}) {
  if (spawnError) return "start";
  const said = `${result}\n${stderr}`;
  if (AUTH_FAILED.test(said) && (isError || !gotAnswer)) return "login";
  if (LIMIT_HIT.test(said) && (isError || !gotAnswer)) return "limit";
  if (timedOut) return "timeout";
  return isError || !gotAnswer ? "other" : null;
}

// ---- health ----
// report(label, code): code null = the run worked. onChange gets { kind: "down", code } or { kind: "back" }.
function createClaudeHealth({ now = Date.now } = {}) {
  let state = { ok: true, code: null, since: null, lastOkAt: null, lastFailAt: null, failedBy: null };
  let notify = () => {};
  function report(label, code) {
    const at = now();
    if (!code) {
      const wasDown = !state.ok && LOUD.has(state.code);
      state = { ...state, ok: true, code: null, since: null, lastOkAt: at, failedBy: null };
      if (wasDown) notify({ kind: "back" });
      return;
    }
    const wasLoudDown = !state.ok && state.code === code;
    state = { ...state, ok: false, code, since: wasLoudDown ? state.since : at, lastFailAt: at, failedBy: label };
    if (LOUD.has(code) && !wasLoudDown) notify({ kind: "down", code });
  }
  return {
    report,
    status: () => ({ ...state, reason: state.code ? REASONS[state.code] : null }),
    onChange: fn => { notify = typeof fn === "function" ? fn : () => {}; },
  };
}
const health = createClaudeHealth();

// ---- running ----
// args: claude's arguments (must include --output-format json or stream-json). label: who is asking (for the log and
// health). onLine(message): every stream-json message as it comes. Resolves, never rejects:
//   { ok, text, lines, isError, code, reason, exit }
// ok means Claude answered without an error; whether the answer is any good is the caller's call.
function runClaude({ label, args, log = () => {}, timeoutMs = DEFAULT_TIMEOUT_MS, env = {}, onLine, exe = CLAUDE_EXE, report = true }) {
  const stream = args.includes("stream-json");
  return new Promise(resolve => {
    try { fs.mkdirSync(WORK_DIR, { recursive: true }); } catch { /* spawn reports it */ }
    let child;
    const end = ({ text = "", isError = false, gotAnswer = false, spawnError = false, timedOut = false, exit = null, stderr = "", lines = [] }) => {
      const code = classify({ result: text, stderr, isError, gotAnswer, spawnError, timedOut });
      // Only stderr: the answer may quote mail or calendar text, which never goes in the log
      if (code) log(`${label}: Claude failed (${code}${exit !== null ? `, exit ${exit}` : ""})${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : ""}`);
      if (report) health.report(label, code);
      resolve({ ok: !code, text, lines, isError, code, reason: code ? REASONS[code] : null, exit });
    };
    try {
      child = spawn(exe, args, { cwd: WORK_DIR, env: { ...process.env, ...QUIET_ENV, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return end({ spawnError: true, stderr: e.message });
    }
    let out = "", stderr = "", finished = false, timedOut = false, exitCode = null;
    const lines = [];
    let result = null; // { text, isError } from the answer
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const finish = r => { if (finished) return; finished = true; clearTimeout(timer); end(r); };

    if (stream) {
      readline.createInterface({ input: child.stdout }).on("line", line => {
        let m;
        try { m = JSON.parse(line); } catch { return; }
        if (!m || typeof m !== "object") return;
        lines.push(m);
        if (m.type === "result") result = { text: String(m.result || ""), isError: !!m.is_error };
        try { onLine?.(m); } catch (e) { log(`${label}: ${e.message}`); }
      });
    } else {
      child.stdout.on("data", d => { out += d; });
    }
    child.stderr.on("data", d => { stderr = (stderr + d).slice(-STDERR_KEEP); });
    child.on("error", e => finish({ spawnError: true, stderr: e.message }));
    // "close", not "exit": a process can exit with its answer still in the pipe, and half an answer isn't JSON.
    // The grace timer is for the rare case where something else keeps the pipe open and "close" never comes.
    const done = () => {
      if (finished) return;
      if (!stream) {
        try { const j = JSON.parse(out); result = { text: String(j.result || ""), isError: !!j.is_error }; } catch { /* failed or killed */ }
      }
      finish({ text: result?.text || "", isError: !!result?.isError, gotAnswer: !!result?.text && !result?.isError, timedOut, exit: exitCode, stderr, lines });
    };
    child.on("close", done);
    child.on("exit", code => { exitCode = code; setTimeout(done, EXIT_GRACE_MS); });
  });
}

module.exports = { runClaude, classify, createClaudeHealth, health, REASONS, AUTH_FAILED };
