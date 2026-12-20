// The window's key: proof that a request to the helper came from the dashboard window, not from another program.
// The Origin header stops websites, but any program can send any Origin (curl -H "Origin: ..."). So the window
// (host/FocusTimer.ps1) makes a random key each time it starts, hands it to the helper it starts in an environment
// variable set only for that process, and adds it as a header to the page's requests (WebView2's WebResourceRequested).
// Page JavaScript never sees it and it's never written to disk.
const crypto = require("crypto");

const WINDOW_HEADER = "x-jarvis-window";      // Node gives header names in lower case
const ENV_NAME = "FOCUS_TIMER_WINDOW_KEY";
const KEY_RE = /^[0-9a-f]{64}$/;               // 32 random bytes as hex, like the command key
const FAILED_LOG_MS = 60 * 1000;               // log refusals at most once a minute (a stray tab polls)

const sha256 = text => crypto.createHash("sha256").update(String(text)).digest();

// Reads the key and removes it from the environment, so nothing the helper starts (claude -p, now-playing.ps1) inherits it.
// Call before anything is spawned.
function takeKeyFromEnv(env = process.env) {
  const raw = env[ENV_NAME];
  delete env[ENV_NAME];
  return raw;
}

// key: the window's key (or nothing). testCopy: started by hand on another port to test in the browser pane.
//   key set              -> page requests must carry it
//   no key, test copy    -> Origin only, as before (the browser pane can't add headers)
//   no key, real port    -> every page request is refused: started by something other than the window, which
//                           notices on its next ping and replaces this helper with one it started itself
function createWindowGuard({ key, testCopy, log = () => {}, now = Date.now }) {
  const keyHash = KEY_RE.test(String(key || "")) ? sha256(key) : null;
  const mode = keyHash ? "key" : testCopy ? "origin-only" : "locked";
  let lastFailedLog = -Infinity;

  // Whether this request carries the window's key (constant-time, on hashes so the lengths always match)
  function matches(headers) {
    const sent = headers[WINDOW_HEADER];
    return !!keyHash && typeof sent === "string" && crypto.timingSafeEqual(sha256(sent), keyHash);
  }

  function allows(headers) {
    if (mode === "origin-only") return true;
    if (matches(headers)) return true;
    if (now() - lastFailedLog >= FAILED_LOG_MS) {
      lastFailedLog = now();
      log(mode === "locked" ? "refused a page request: no window key (start the dashboard from its shortcut or the tray's Restart)"
                            : "refused a page request without the window's key");
    }
    return false;
  }

  const describe = () => ({
    key: "window key set: page requests need it",
    "origin-only": "no window key (test copy): page requests checked by Origin only",
    locked: "no window key: page requests are refused until the window starts the helper",
  })[mode];

  return { mode, matches, allows, describe };
}

module.exports = { WINDOW_HEADER, ENV_NAME, takeKeyFromEnv, createWindowGuard };
