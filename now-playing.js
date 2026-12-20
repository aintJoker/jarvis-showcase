// What Spotify is playing, for /api/now-playing. Keeps one PowerShell (now-playing.ps1) running
// while the app is asking, instead of paying PowerShell's start-up time on every request.
const { spawn } = require("child_process");
const path = require("path");
const readline = require("readline");

const SCRIPT = path.join(__dirname, "now-playing.ps1");
const IDLE_STOP_MS = 60 * 1000; // stop the reader a minute after the app last asked (window closed)

let child = null, latest = { running: false }, lastAsked = 0;

function ensureReader() {
  if (child) return;
  child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  readline.createInterface({ input: child.stdout }).on("line", line => {
    try { latest = JSON.parse(line); } catch { /* ignore a partial or odd line */ }
  });
  child.on("exit", () => { child = null; latest = { running: false }; });
  child.on("error", () => { child = null; latest = { running: false }; }); // couldn't start: the bar stays hidden, the helper lives on
  child.stdin.on("error", () => {}); // writing after it died is harmless
}

function getNowPlaying() {
  lastAsked = Date.now();
  ensureReader();
  return latest;
}

function control(command) {
  if (!["toggle", "next", "prev", "play", "pause", "volumeup", "volumedown", "mute"].includes(command)) return false;
  ensureReader();
  child.stdin.write(command + "\n");
  return true;
}

setInterval(() => { if (child && Date.now() - lastAsked > IDLE_STOP_MS) child.kill(); }, 15 * 1000).unref();
process.on("exit", () => child?.kill());

module.exports = { getNowPlaying, control };
