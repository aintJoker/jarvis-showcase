// The phone's door: a second, small listener (127.0.0.1:47322) that Tailscale passes the iPhone's requests to
// (`tailscale serve --bg 47322` gives https://<pc>.<tailnet>.ts.net). It knows only the phone's own routes, so the
// dashboard's (Claude, open links, lock the PC…) don't exist through it, whatever the phone sends.
//   GET  /phone/…               the phone page from public/phone/ (no key: it has to show the pairing screen)
//   GET  /phone/api/me          is this phone paired?
//   GET  /phone/api/today       today's calendar, weather and open tasks (paired phones only)
//   GET  /phone/api/secret      the secret tasks, for the hidden shelf (paired phones only, on request)
//   POST /phone/api/pair        {code, name}: a one-time code from the dashboard's settings → a device key cookie
//   POST /phone/api/unpair      this phone forgets itself
//   POST /phone/api/do          {action, id | name | text}: tasks, shopping, notes and learned words (through the command layer)
//   POST /phone/api/med         {title, start, taken}: tick a 💊 dose (phone-meds.js)
//   POST /phone/api/workout     {answer, energy?, start}: the workout buttons → the 🏃 event's title (workout-reply.js)
//   POST /phone/api/workout/cancel {start}: UNDO while that answer is still waiting
//   GET  /phone/api/reps        the reps session's settings, today's count and the push key (phone-reps.js)
//   POST /phone/api/reps/done   a reps session finished
//   POST /phone/api/push/subscribe   PushSubscription.toJSON(): notifications on for this phone (phone-push.js)
//   POST /phone/api/push/unsubscribe notifications off for this phone
//   POST /phone/api/nag/snooze  {id, reason}: an hour's peace from one nag, for a reason from a fixed list (phone-nags.js)
//   POST /phone/api/nag/proof   {word}: checks today's codeword (proof of done; only the dashboard shows the word)
//   POST /phone/api/nag/bill    {id}: DONE on a bill nag marks that bill paid (bill-radar.js)
//   POST /phone/api/diet        {meal, done} | {water} | {kg}: the Diet card's ticks, water and weigh-in (phone-diet.js)
//   GET  /phone/api/daily       today's Daily page, or Monday's Week page (daily.js); written on the first ask of the day
// The device key is an HttpOnly cookie, so the page's own script never sees it; only its hash is kept on disk.
const crypto = require("crypto");
const fs = require("fs");
const { writeJsonAtomic } = require("./paths");
const path = require("path");
const { stripInvisible } = require("./public/core/command-list.js");

const PAIR_MS = 5 * 60 * 1000;      // a pairing code lives this long
const MAX_TRIES = 5;                 // wrong codes before the code is thrown away (8 letters of 31: guessing is hopeless)
const MAX_DEVICES = 5;
const MAX_NAME = 40;
const MAX_BODY = 2048;
const COOKIE = "jp";
const COOKIE_MAX_AGE_S = 400 * 24 * 3600; // the longest browsers keep a cookie; pairing again after that is fine
const SEEN_WRITE_MS = 60 * 60 * 1000;     // "last seen" goes to disk at most once an hour per phone
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L: it's read off a screen and typed on a phone
const CODE_LENGTH = 8;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const ACTIONS = new Set(["/phone/api/do", "/phone/api/med", "/phone/api/workout", "/phone/api/workout/cancel", "/phone/api/reps/done", "/phone/api/push/subscribe", "/phone/api/push/unsubscribe", "/phone/api/nag/snooze", "/phone/api/nag/proof", "/phone/api/nag/bill", "/phone/api/diet"]); // a paired phone changing something
const PUBLIC_DIR = path.join(__dirname, "public", "phone");
const FILES = { // the only files this door serves; everything else is a 404
  "/phone/": path.join(PUBLIC_DIR, "index.html"),
  "/phone/phone.js": path.join(PUBLIC_DIR, "phone.js"),
  "/phone/reps.js": path.join(PUBLIC_DIR, "reps.js"),   // the reps session screen and the notifications switch
  "/phone/sw.js": path.join(PUBLIC_DIR, "sw.js"),
  "/phone/nags.js": path.join(PUBLIC_DIR, "nags.js"),   // the Nag card: DONE or SNOOZE with a reason
  "/phone/daily.js": path.join(PUBLIC_DIR, "daily.js"),
  "/phone/diet.js": path.join(PUBLIC_DIR, "diet.js"),     // the Diet card: the menu, ticks, water, weigh-in
  "/phone/checkin.js": path.join(PUBLIC_DIR, "checkin.js"), // the morning and evening check-in card // the Daily / Week card       // the service worker: shows the pushes, opens the page on a tap
  "/phone/sorter.js": path.join(__dirname, "public", "core", "sorter.js"), // the bar's sorting, the same file the PC uses
  "/phone/exercises.js": path.join(__dirname, "public", "core", "exercises.js"), // the 24 moves: how-to, why, front views
  "/phone/exercise-poses.js": path.join(__dirname, "public", "core", "exercise-poses.js"), // their side poses, from the mail
  "/phone/figures.js": path.join(PUBLIC_DIR, "figures.js"),
  "/phone/phone.css": path.join(PUBLIC_DIR, "phone.css"),
  "/phone/manifest.webmanifest": path.join(PUBLIC_DIR, "manifest.webmanifest"),
  "/phone/base.css": path.join(__dirname, "public", "styles", "base.css"),
  "/phone/icon.png": path.join(__dirname, "build", "icon.png"),
};
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".webmanifest": "application/manifest+json",
};
// No inline scripts, no outside anything, never inside someone else's frame
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

const sha256 = text => crypto.createHash("sha256").update(String(text)).digest("hex");
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const normalizeCode = code => (typeof code === "string" ? code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "");
const TS_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:443)?$/i;
// Tailscale keeps the phone's Host (the PC's ts.net name); 127.0.0.1 is for testing on the PC itself
// exact: this PC's own ts.net name once Tailscale has said it (tailscale.js); until then any ts.net name
const allowedHost = (host, port, exact) => typeof host === "string" && (host === `127.0.0.1:${port}` ||
  (TS_NAME.test(host) && (!exact || host.replace(/:443$/, "").toLowerCase() === exact)));
const originFor = host => (TS_NAME.test(host) ? `https://${host.replace(/:443$/, "")}` : `http://${host}`);
const cleanName = name => stripInvisible(String(name ?? "")).replace(/[<>`\\]/g, "") /* only ever shown as plain text; this is belt and braces */.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || "Phone";

function cookieToken(header) {
  for (const part of String(header || "").split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === COOKIE && TOKEN_RE.test(v || "")) return v;
  }
  return null;
}

// dataDir: where phone-devices.json lives. getToday(): what /phone/api/today answers. port: the door's own port.
// knownHost(): this PC's ts.net name, or null while it isn't known yet.
// act(body) / med(body): a paired phone's task tap and medicine tick → { status, body } (server.js)
const NOT_HERE = async () => ({ status: 404, body: { error: "Not available" } });
// reps(device) and repsDone / pushSubscribe / pushUnsubscribe(body, device): the reps reminder and its pushes.
// onRevoke(id): a phone was removed or forgot itself, so its push subscription goes too.
function createPhoneDoor({ dataDir, port, getToday, getSecret = async () => ({ tasks: [] }), act = NOT_HERE, med = NOT_HERE, workout = NOT_HERE, workoutCancel = NOT_HERE, reps = NOT_HERE, repsDone = NOT_HERE, pushSubscribe = NOT_HERE, pushUnsubscribe = NOT_HERE, nagSnooze = NOT_HERE, nagProof = NOT_HERE, nagBill = NOT_HERE, diet = NOT_HERE, daily = NOT_HERE, onRevoke = () => {}, knownHost = () => null, log = () => {}, now = Date.now }) {
  const file = path.join(dataDir, "phone-devices.json");
  let pairing = null; // { hash, expires, tries }: one code at a time, only in memory
  let devices = load();

  function load() {
    try {
      const list = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(list) ? list.filter(d => d && typeof d.id === "string" && TOKEN_RE.test(d.hash || "")) : [];
    } catch { return []; }
  }
  function persist() {
    writeJsonAtomic(file, devices);
  }
  const publicView = d => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen });
  function deviceFor(headers) {
    const token = cookieToken(headers.cookie);
    if (!token) return null;
    const hash = sha256(token);
    return devices.find(d => sameHash(d.hash, hash)) || null;
  }
  function noteSeen(d) {
    if (now() - (d.lastSeen || 0) < SEEN_WRITE_MS) return;
    d.lastSeen = now();
    try { persist(); } catch { /* only a timestamp */ }
  }

  // Called from the dashboard's settings (window-keyed). A new code replaces any earlier one.
  function startPairing() {
    let code = "";
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    pairing = { hash: sha256(code), expires: now() + PAIR_MS, tries: 0 };
    return { code: code.slice(0, 4) + "-" + code.slice(4), expiresAt: new Date(pairing.expires).toISOString() };
  }
  const cancelPairing = () => { pairing = null; };

  function pair(body, host) {
    const code = normalizeCode(body.code);
    if (!pairing || now() > pairing.expires) { pairing = null; return { status: 401, body: { error: "No pairing code is open. Start one in the dashboard's settings." } }; }
    if (!sameHash(sha256(code), pairing.hash)) {
      if (++pairing.tries >= MAX_TRIES) { pairing = null; log("phone: pairing code thrown away after too many wrong tries"); }
      return { status: 401, body: { error: "Wrong code." } };
    }
    pairing = null; // used up, right or wrong after this
    if (devices.length >= MAX_DEVICES) return { status: 409, body: { error: `${MAX_DEVICES} phones are paired already. Remove one in settings.` } };
    const token = crypto.randomBytes(32).toString("hex");
    const device = { id: crypto.randomUUID(), name: cleanName(body.name), hash: sha256(token), created: now(), lastSeen: now() };
    const before = devices;
    devices = [...devices, device];
    try { persist(); } catch (e) { devices = before; throw e; } // disk first: a phone paired only in memory would vanish on restart
    log(`phone: paired "${device.name}"`);
    const secure = TS_NAME.test(host) ? "; Secure" : ""; // plain http only when testing on the PC itself
    return { status: 200, body: { ok: true, name: device.name }, cookie: `${COOKIE}=${token}; Path=/phone; Max-Age=${COOKIE_MAX_AGE_S}; HttpOnly; SameSite=Strict${secure}` };
  }

  function revoke(id) {
    const before = devices.length;
    devices = devices.filter(d => d.id !== id);
    if (devices.length === before) return false;
    persist();
    try { onRevoke(id); } catch (e) { log(`phone: cleaning up after a removed phone failed: ${e.message}`); }
    return true;
  }

  const send = (res, status, body, extra = {}) =>
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extra }).end(JSON.stringify(body));

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on("data", c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error("Too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on("end", () => {
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
          resolve(v);
        } catch { reject(Object.assign(new Error("Not valid JSON"), { status: 400 })); }
      });
      req.on("aborted", () => reject(new Error("aborted")));
      req.on("error", reject);
    });
  }

  async function handle(req, res) {
    const host = req.headers.host;
    if (!allowedHost(host, port, knownHost())) return res.writeHead(403).end();
    // Exact paths only: no decoding, no joining, so ".." or %2e can never reach a file outside the list
    const pathname = String(req.url || "").split("?")[0];
    try {
      if (req.method === "GET" && (pathname === "/" || pathname === "/phone")) return res.writeHead(302, { Location: "/phone/" }).end();
      if (req.method === "GET" && FILES[pathname]) {
        const f = FILES[pathname];
        return res.writeHead(200, { "Content-Type": TYPES[path.extname(f)], "Cache-Control": "no-cache", ...SECURITY_HEADERS }).end(fs.readFileSync(f));
      }
      if (req.method === "GET" && pathname === "/phone/api/me") {
        const d = deviceFor(req.headers);
        return send(res, 200, d ? { paired: true, name: d.name } : { paired: false });
      }
      if (req.method === "GET" && pathname === "/phone/api/secret") {
        // The hidden shelf, only when a paired phone asks for it (double-tap TASKS), never with the rest of today
        const d = deviceFor(req.headers);
        if (!d) return send(res, 401, { error: "This phone isn't paired." });
        return send(res, 200, await getSecret());
      }
      if (req.method === "GET" && pathname === "/phone/api/reps") {
        const d = deviceFor(req.headers);
        if (!d) return send(res, 401, { error: "This phone isn't paired." });
        const result = await reps(publicView(d));
        return send(res, result.status, result.body);
      }
      if (req.method === "GET" && pathname === "/phone/api/daily") {
        const d = deviceFor(req.headers);
        if (!d) return send(res, 401, { error: "This phone isn't paired." });
        const result = await daily(new URLSearchParams(String(req.url).split("?")[1] || "").get("page"));
        return send(res, result.status, result.body);
      }
      if (req.method === "GET" && pathname === "/phone/api/today") {
        const d = deviceFor(req.headers);
        if (!d) return send(res, 401, { error: "This phone isn't paired." });
        noteSeen(d);
        return send(res, 200, await getToday());
      }
      if (req.method === "POST" && ACTIONS.has(pathname)) {
        // A paired phone's tap: same origin rule, and the device key before a byte of the body is read
        if (req.headers.origin !== originFor(host) || !String(req.headers["content-type"]).startsWith("application/json")) {
          res.setHeader("Connection", "close");
          return send(res, 403, { error: "Not from the phone page" });
        }
        const d = deviceFor(req.headers);
        if (!d) { res.setHeader("Connection", "close"); return send(res, 401, { error: "This phone isn't paired." }); }
        noteSeen(d);
        const handler = { "/phone/api/do": act, "/phone/api/med": med, "/phone/api/workout": workout, "/phone/api/workout/cancel": workoutCancel,
          "/phone/api/reps/done": repsDone, "/phone/api/push/subscribe": pushSubscribe, "/phone/api/push/unsubscribe": pushUnsubscribe, "/phone/api/nag/snooze": nagSnooze, "/phone/api/nag/proof": nagProof, "/phone/api/nag/bill": nagBill, "/phone/api/diet": diet }[pathname];
        const result = await handler(await readBody(req), publicView(d));
        return send(res, result.status, result.body);
      }
      if (req.method === "POST" && (pathname === "/phone/api/pair" || pathname === "/phone/api/unpair")) {
        // Same rule as the dashboard: JSON from the page's own origin, or nothing (stops other websites' forms)
        if (req.headers.origin !== originFor(host) || !String(req.headers["content-type"]).startsWith("application/json")) {
          res.setHeader("Connection", "close");
          return send(res, 403, { error: "Not from the phone page" });
        }
        if (pathname === "/phone/api/unpair") {
          const d = deviceFor(req.headers);
          if (d) revoke(d.id);
          return send(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=; Path=/phone; Max-Age=0; HttpOnly; SameSite=Strict` });
        }
        const result = pair(await readBody(req), host);
        return send(res, result.status, result.body, result.cookie ? { "Set-Cookie": result.cookie } : {});
      }
      res.writeHead(404).end();
    } catch (e) {
      if (!e.status) log(`phone: ${req.method} ${pathname} failed: ${e.stack || e}`);
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Something went wrong" });
    }
  }

  return {
    handle, startPairing, cancelPairing, revoke,
    devices: () => devices.map(publicView),
    pairingOpen: () => !!pairing && now() <= pairing.expires,
    setPort: p => { port = p; },
  };
}

module.exports = { createPhoneDoor, normalizeCode, allowedHost, PAIR_MS, MAX_TRIES };
