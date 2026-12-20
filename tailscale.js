// Asks the Tailscale app on this PC two read-only questions for the PHONE settings: what this PC's ts.net name is,
// and whether `tailscale serve` already passes https to the phone's door. It never changes Tailscale's setup:
// turning serve on is the user's own command (shown in settings).
const { execFile } = require("child_process");
const fs = require("fs");

// Tests point this at nothing, so they never run the real Tailscale
const EXE = process.env.FOCUS_TIMER_TAILSCALE_EXE ?? "C:\\Program Files\\Tailscale\\tailscale.exe";
const TIMEOUT_MS = 5000;
const CACHE_MS = 30 * 1000;

let cache = null;

function run(args) {
  return new Promise(resolve => {
    execFile(EXE, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

// From `tailscale status --json`: Self.DNSName ("jarvis-pc.tail1234.ts.net.") and BackendState ("Running")
function parseStatus(text) {
  try {
    const s = JSON.parse(text);
    const host = String(s?.Self?.DNSName || "").replace(/\.$/, "");
    return { running: s?.BackendState === "Running", host: /^[a-z0-9.-]+\.ts\.net$/i.test(host) ? host.toLowerCase() : null };
  } catch { return { running: false, host: null }; }
}

// `tailscale serve status --json` names the local address each https path goes to; any mention of the door's port counts
const servesPort = (text, port) => typeof text === "string" && new RegExp(`(127\\.0\\.0\\.1|localhost):${port}\\b`).test(text);

async function status(port, force) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS && cache.port === port) return cache.data;
  let data;
  if (!EXE || !fs.existsSync(EXE)) data = { installed: false, running: false, host: null, serving: false };
  else {
    const [st, serve] = await Promise.all([run(["status", "--json"]), run(["serve", "status", "--json"])]);
    data = { installed: true, ...(st ? parseStatus(st) : { running: false, host: null }), serving: servesPort(serve, port) };
  }
  cache = { at: Date.now(), port, data };
  return data;
}

module.exports = { status };
