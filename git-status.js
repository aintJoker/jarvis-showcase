// The git lamp (option A + C's nag of drafts/git-lamp-draft.html): is this repo's work safe in git?
// Reads `git status --porcelain=v1 -b` (stable, made for programs) and `git log -1`, at most once a minute, and turns
// them into a lamp: red when changed files have waited over a day or nothing was committed for 5 days, amber when
// anything waits (files, unpushed commits) or the last commit is 2+ days old, green otherwise.
// The rail shows it all (public/core/rail.js); the phone only gets counts and the line, never file names (phoneView).
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const REPO = __dirname;
const CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
const MAX_FILES = 12;           // the card lists this many, then "+N more"
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const RED_WAIT_MS = DAY, RED_DAYS = 5, AMBER_DAYS = 2;

const git = (args, cwd) => new Promise(resolve =>
  execFile("git", args, { cwd, timeout: TIMEOUT_MS, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));

// "## main...origin/main [ahead 2, behind 1]" and " M file" lines → { branch, ahead, behind, files: [[code, path]] }
function parseStatus(text) {
  const lines = String(text).split("\n").filter(Boolean);
  const head = lines[0]?.startsWith("## ") ? lines.shift().slice(3) : "";
  const num = word => Number((head.match(new RegExp(`${word} (\\d+)`)) || [])[1] || 0);
  const files = lines.map(l => [l.slice(0, 2), l.slice(3).replace(/^"|"$/g, "").split(" -> ").pop()]);
  return { branch: head.split("...")[0].replace(/^No commits yet on /, ""), ahead: num("ahead"), behind: num("behind"), files };
}

// The lamp from the facts: pure, so the rules can be tested
function lamp({ files = [], dirtySince = null, last = null, ahead = 0 }, now = Date.now()) {
  const days = last ? Math.floor((now - last) / DAY) : 0, waited = files.length && dirtySince ? now - dirtySince : 0;
  const n = files.length, s = n === 1 ? "" : "s";
  const level = waited > RED_WAIT_MS || days >= RED_DAYS ? "hot" : n || ahead || days >= AMBER_DAYS ? "warn" : "ok";
  const short = n ? "+" + n : ahead ? "↑" + ahead : days + "d";
  const say =
    waited > RED_WAIT_MS ? `${n} file${s} waited ${Math.floor(waited / HOUR)} hours, Meatbag. One crash and they're gone.` :
    days >= RED_DAYS ? `${days} days without a commit, Bro. The code isn't going to write itself.` :
    n ? `${n} file${s} not committed yet, Coolguy. Fine for now.` :
    ahead ? `${ahead} commit${ahead === 1 ? "" : "s"} only live on this PC, Sir. Push them to GitHub.` :
    days >= AMBER_DAYS ? `${days} days quiet, Dude. Build something.` :
    "All committed and pushed. Look at you, a real developer.";
  const line = n ? `Git: ${n} file${s} waiting` : ahead ? `Git: ${ahead} commit${ahead === 1 ? "" : "s"} not pushed` : days >= AMBER_DAYS ? `Git: ${days} days quiet` : "Git: all safe";
  return { level, short, say, line, days, nag: level === "hot" };
}

// When the oldest waiting change was made: the oldest modified time among the changed paths (a deleted file has none)
function oldestChange(files, cwd) {
  const times = files.map(([, f]) => { try { return fs.statSync(path.join(cwd, f)).mtimeMs; } catch { return null; } }).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

function createGitStatus({ cwd = REPO, run = git, now = Date.now } = {}) {
  let cached = null, at = 0, pending = null;

  async function read() {
    const [status, log] = await Promise.all([run(["status", "--porcelain=v1", "-b"], cwd), run(["log", "-1", "--format=%ct%x09%s"], cwd)]);
    if (status == null) return { error: "Git not found or not a repo" };
    const s = parseStatus(status), [ct, ...msg] = String(log || "").trim().split("\t");
    const facts = { ...s, last: Number(ct) * 1000 || null, message: msg.join("\t"), dirtySince: oldestChange(s.files, cwd) };
    return { ...facts, files: s.files.slice(0, MAX_FILES), more: Math.max(0, s.files.length - MAX_FILES), count: s.files.length,
      ...lamp(facts, now()), at: now() };
  }

  // The full view for the dashboard; a fresh read at most once a minute, and one at a time
  async function view() {
    if (cached && now() - at < CACHE_MS) return cached;
    pending ??= read().then(v => { cached = v; at = now(); return v; }).finally(() => { pending = null; });
    return pending;
  }

  // What the phone may see: the lamp, counts and the last commit's age, no file names or commit message
  async function phoneView() {
    const v = await view();
    return v.error ? null : { level: v.level, line: v.line, say: v.say, nag: v.nag, last: v.last };
  }

  return { view, phoneView };
}

module.exports = { createGitStatus, parseStatus, lamp };
