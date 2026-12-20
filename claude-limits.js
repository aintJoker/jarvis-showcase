// Your real Claude plan limits: how much of the 5-hour and the weekly limit is used, and when each
// resets. Claude Code reports them as "rate_limit_event" lines in its stream-json output. Every
// Claude card answer brings a fresh reading for free (claude-chat.js calls record()); when the
// reading is older than CHECK_MS, a tiny Haiku request ("ok", no tools, nothing saved) fetches one.
const fs = require("fs");
const path = require("path");
const { runClaude, health } = require("./claude-runner");
const { DATA_DIR } = require("./paths");

const SAVED = path.join(DATA_DIR, "claude-limits.json"); // so a restart doesn't need a check straight away
const CHECK_MS = 15 * 60 * 1000;
const CHECK_TIMEOUT_MS = 60 * 1000;
const RETRY_MS = 5 * 60 * 1000; // between two checks, whatever they found: a check that still leaves the
                                // reading stale (e.g. no 5-hour window in it) must not start another one at every poll

let latest = null;   // { five: { used, resetsAt }, week: { used, resetsAt }, at }
let checking = false; // a check is running
let checkedAt = 0;
try { latest = JSON.parse(fs.readFileSync(SAVED, "utf8")); } catch { /* none yet */ }

const windowOf = w => (w && Number.isFinite(w.utilization) && Number.isFinite(w.resetsAt) ? { used: w.utilization, resetsAt: w.resetsAt * 1000 } : null);

// One rate_limit_info object from Claude Code
function record(info) {
  const wins = info?.unifiedWindows;
  if (!wins) return;
  const five = windowOf(wins.five_hour), week = windowOf(wins.seven_day);
  if (!five && !week) return;
  latest = { five: five || latest?.five || null, week: week || latest?.week || null, at: Date.now() };
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(SAVED, JSON.stringify(latest)); } catch { /* keep it in memory */ }
}

function check(log) {
  if (checking) return;
  const args = ["-p", "Reply with just: ok", "--output-format", "stream-json", "--verbose", "--model", "haiku",
    "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"];
  checking = true;
  checkedAt = Date.now();
  // Through claude-runner.js, so this regular little check is also what notices a logged-out Claude Code
  // when nothing else has asked Claude anything for a while
  runClaude({ label: "limit check", args, log: log || (() => {}), timeoutMs: CHECK_TIMEOUT_MS,
    onLine: m => { if (m.type === "rate_limit_event") record(m.rate_limit_info); } })
    .finally(() => { checking = false; });
}

// GET /api/claude-limits: the latest reading; starts a check in the background if it's old
function getLimits(log) {
  const now = Date.now();
  const stale = !latest || now - latest.at > CHECK_MS || (latest.five && now > latest.five.resetsAt);
  if (stale && now - checkedAt > RETRY_MS) check(log);
  return { ...(latest || {}), checking: !!checking, claude: health.status() }; // claude: is Claude Code working (claude-runner.js)
}

module.exports = { record, getLimits };
