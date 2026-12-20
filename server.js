// Local helper for Jarvis Dashboard. Serves the app on 127.0.0.1 and reads your calendar's
// private iCal feed, so the page can show upcoming events (browsers block reading the
// feed directly from a page). Exits by itself after a while with no requests.
// First of all: take the window's key out of the environment before any module can start a program that inherits it
const { takeKeyFromEnv, createWindowGuard } = require("./window-key");
const WINDOW_KEY = takeKeyFromEnv();
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DATA_DIR, TEST_COPY, WRITES_BLOCKED, localDay } = require("./paths");
const { getLimits } = require("./claude-limits");
const { health: claudeHealth, REASONS: CLAUDE_REASONS } = require("./claude-runner");
const { getNowPlaying, control: controlPlayer } = require("./now-playing");
const claudeChat = require("./claude-chat");
const { getSystem } = require("./system-stats");
const weather = require("./weather");
const backup = require("./backup");
const { serveVoice, speechModelPresent } = require("./voice-files");
const { writeBrief } = require("./brief");
const trainer = require("./trainer");
const { splitTask } = require("./task-split");
const memory = require("./memory");
const cartesia = require("./cartesia");
const { startHealthWatch, takeAlerts, addNotice, getAlertSettings, setAlert } = require("./health-watch");
const { createCommandLayer } = require("./commands");
const { createPhoneDoor } = require("./phone-door");
const tailscale = require("./tailscale");
const { createMedsLog, isMedicine } = require("./phone-meds");
const { createPushStore } = require("./phone-push");
const { createReps } = require("./phone-reps");
const { createBirthdayPing } = require("./birthday-ping");
const { createNags, cleanNags, extraNags, NAG_ID } = require("./phone-nags");
const { createNudges } = require("./phone-nudges");
const { createDiet } = require("./phone-diet");
const { createDaily } = require("./daily");
const { createGitStatus } = require("./git-status");
const { parseProgram } = require("./workout-program");
const { createWorkoutReplies, isWorkout, claudeWrite: writeWorkoutAnswer, NOTICES: WORKOUT_NOTICES, FAILED: WORKOUT_FAILED } = require("./workout-reply");
const { createRoutines } = require("./routines");
const { createDownloadsSorter } = require("./downloads-sorter");
const { createBillRadar } = require("./bill-radar");
const { createWeekPlan } = require("./week-plan");
const { createInboxSort } = require("./inbox-sort");
const { createBigShopBooking } = require("./big-shop-booking");
const { createMoney } = require("./money");
const { stripInvisible } = require("./public/core/command-list.js");

const PORT = Number(process.env.FOCUS_TIMER_PORT) || 47321; // override only for testing next to a running copy
const ORIGIN = `http://127.0.0.1:${PORT}`;
// The phone's own door (phone-door.js), which Tailscale passes the iPhone to. A test copy opens one only when asked,
// so test helpers on neighbouring ports never fight over it.
const PHONE_PORT = process.env.FOCUS_TIMER_PHONE_PORT ? Number(process.env.FOCUS_TIMER_PHONE_PORT) : TEST_COPY ? null : 47322;
const CONFIG = path.join(DATA_DIR, "calendar.json");
const DAYS = 3;                       // today + next 2 days
const CACHE_MS = 2 * 60 * 1000;       // don't hit Google more than every 2 minutes
const RECUR_LOOKBACK_DAYS = 31;       // see eventsBetween: how far back repeating events are looked at in detail
const IDLE_EXIT_MS = 30 * 60 * 1000;  // quit after 30 min without the app asking for anything
const PUBLIC_DIR = path.join(__dirname, "public"); // the page: index.html, app.js, core/, widgets/, styles/
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
};
const STATIC = { "/build/icon.png": path.join(__dirname, "build/icon.png") };

// Maps a URL path to a file in public/ (or STATIC), refusing anything outside it
function staticFile(pathname) {
  if (STATIC[pathname]) return STATIC[pathname];
  let name;
  try { name = pathname === "/" ? "index.html" : decodeURIComponent(pathname); } catch { return null; } // bad %-escape: 404, not 500
  const file = path.join(PUBLIC_DIR, name);
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !TYPES[path.extname(file)]) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

// ---- log: why the helper started and stopped, so a dashboard that stopped updating can be explained ----
const LOG = path.join(DATA_DIR, "helper.log");
const LOG_MAX_BYTES = 200 * 1024; // then it starts over as helper.old.log
function log(message) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > LOG_MAX_BYTES) fs.renameSync(LOG, path.join(DATA_DIR, "helper.old.log"));
    fs.appendFileSync(LOG, `${new Date().toISOString()} [${PORT}] ${message}\n`);
  } catch { /* logging must never take the helper down */ }
}

let ICAL;
const loadIcal = async () => (ICAL ??= (await import("ical.js")).default);

// ---- config: the private iCal link(s) live only in this file on your PC ----
function readUrls() {
  try { return JSON.parse(fs.readFileSync(CONFIG, "utf8")).urls || []; } catch { return []; }
}
function writeUrls(urls) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify({ urls }, null, 2));
  cache = null;
}

// ---- iCal parsing: returns events overlapping [from, to), with recurrences expanded ----
async function eventsBetween(text, from, to) {
  const ICAL = await loadIcal();
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);

  const vevents = root.getAllSubcomponents("vevent");
  const masters = new Map(), singles = [], out = [];
  for (const v of vevents) {
    if (v.hasProperty("recurrence-id")) continue;
    const ev = new ICAL.Event(v);
    if (ev.isRecurring()) masters.set(ev.uid, ev); else singles.push(ev);
  }
  // Moved/edited/cancelled occurrences of a recurring event
  for (const v of vevents) {
    if (!v.hasProperty("recurrence-id")) continue;
    const master = masters.get(v.getFirstPropertyValue("uid"));
    if (master) master.relateException(v); else singles.push(new ICAL.Event(v));
  }

  const prop = (item, name) => String(item.component.getFirstPropertyValue(name) || "").toUpperCase();
  // A Google Calendar feed is named after its owner's address; events that address organises are the user's own
  const calName = String(root.getFirstPropertyValue("x-wr-calname") || "");
  const owner = /^[^\s@]+@[^\s@]+$/.test(calName) ? calName.toLowerCase() : null;
  const add = (item, start, end, recurrenceId) => {
    if (prop(item, "status") === "CANCELLED") return;
    const s = start.toJSDate(), e = end.toJSDate();
    if (!(e > from && s < to)) return;
    const organizer = String(item.component.getFirstPropertyValue("organizer") || "").replace(/^mailto:/i, "").toLowerCase();
    out.push({
      title: item.summary || "(No title)", location: item.location || "", start: s.toISOString(), end: e.toISOString(), allDay: start.isDate,
      busy: prop(item, "transp") !== "TRANSPARENT", // false for events set to "Show as: Free" (TRANSP:TRANSPARENT)
      ...googleIds(item.uid, recurrenceId, owner),
      mine: !!owner && (!organizer || organizer === owner),
      ...(owner && organizer && organizer !== owner ? { invited: true } : {}), // someone else's: the workout answer never touches it
      join: joinLink(item), // for the meeting heads-up's Join button
      // Only the workout event's description is read (today's moves, for the phone: workout-program.js); others stay in the calendar
      ...(isWorkout(item.summary) ? { program: parseProgram(item.description) } : {}),
    });
  };
  // One odd event (e.g. no start date) is skipped instead of failing the whole calendar
  const tryAdd = (title, fn) => { try { fn(); } catch (e) { log(`calendar: skipped an event: ${e.message}`); } }; // no title in the log
  for (const ev of singles) tryAdd(ev.summary, () => add(ev, ev.startDate, ev.endDate, ev.recurrenceId));
  // Occurrences that originally started this long before the window are passed over without working out
  // their details (the slow part, for a daily meeting that has repeated for years); only one moved by
  // more than this into the window would be missed
  const earliest = new Date(from.getTime() - RECUR_LOOKBACK_DAYS * 24 * 3600 * 1000);
  for (const ev of masters.values()) tryAdd(ev.summary, () => {
    const until = ev.component.getFirstPropertyValue("rrule")?.until;
    if (until && until.toJSDate() < earliest) return; // the series ended long ago
    const it = ev.iterator();
    for (let next, n = 0; (next = it.next()) && n < 50000; n++) {
      const t = next.toJSDate();
      if (t >= to) break;
      if (t < earliest) continue;
      const d = ev.getOccurrenceDetails(next);
      add(d.item, d.startDate, d.endDate, d.recurrenceId);
    }
  });
  return out;
}

// A Teams / Meet / Zoom / Webex / Whereby link from the invite: Google keeps its Meet link in
// X-GOOGLE-CONFERENCE; the others are usually pasted into the location or the description
const JOIN_RE = /https:\/\/(?:[\w-]+\.)*(?:teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|zoom\.us|zoom\.com|webex\.com|whereby\.com)\/[^\s<>"'()[\]]*/i;
function joinLink(item) {
  for (const name of ["x-google-conference", "location", "description", "url"]) {
    const m = JOIN_RE.exec(String(item.component.getFirstPropertyValue(name) || ""));
    if (m) return m[0];
  }
  return "";
}

// Google Calendar's own ids, so the Claude card can delete an event: the iCal UID is "<id>@google.com",
// and one day of a repeating event is "<id>_20261103" (all-day) or "<id>_20261103T130000Z"
function googleIds(uid, recurrenceId, owner) {
  const m = /^([A-Za-z0-9_]+)@google\.com$/i.exec(String(uid || ""));
  if (!m) return {};
  let id = m[1];
  if (recurrenceId) {
    id += "_" + (recurrenceId.isDate
      ? recurrenceId.toString().replace(/-/g, "")
      : recurrenceId.toJSDate().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"));
  }
  return { eventId: id, calendarId: owner || "primary", recurring: !!recurrenceId };
}

// The calendar between two dates ("YYYY-MM-DD", the end exclusive), fetched fresh: for the Sunday week plan, which
// looks past the DAYS the dashboard shows. Throws if a calendar can't be read, so no plan is made around a blind spot.
async function calendarRange(fromKey, toKey) {
  const from = new Date(fromKey + "T00:00:00"), to = new Date(toKey + "T00:00:00"), events = [];
  for (const url of readUrls()) {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`calendar: HTTP ${r.status}`);
    events.push(...await eventsBetween(await r.text(), from, to));
  }
  return events;
}

let cache = null; // { at, data }
let pending = null; // a fetch in progress: the calendar, the timer and the tasks often ask at the same moment
function getCalendar(force) {
  if (!force && pending) return pending;
  const p = fetchCalendar(force).finally(() => { if (pending === p) pending = null; });
  pending = p;
  return p;
}
async function fetchCalendar(force) {
  const urls = readUrls();
  if (!urls.length) return { configured: false };
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.data;

  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + DAYS);
  const events = [], errors = [];
  await Promise.all(urls.map(async (url, i) => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(r.status === 404 ? "link not found (was it reset in Google Calendar?)" : `HTTP ${r.status}`);
      events.push(...await eventsBetween(await r.text(), from, to));
    } catch (e) {
      errors.push((urls.length > 1 ? `Calendar ${i + 1}: ` : "") + (e.name === "TimeoutError" ? "timed out" : e.message));
    }
  }));
  events.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  const data = { configured: true, events, errors, syncedAt: new Date().toISOString() };
  // Not cached if a link was changed while this was fetching: it would bring back the old calendar
  if (!errors.length && JSON.stringify(readUrls()) === JSON.stringify(urls)) cache = { at: Date.now(), data };
  return data;
}

// ---- quick links: open a website, folder or program the way double-clicking it would ----
// explorer.exe gets the target as a single argument (no shell), so nothing in it can run as a command.
function openTarget(target) {
  const t = String(target || "").trim();
  const isWeb = /^https?:\/\/[^\s"]+$/i.test(t);
  const isSpotify = /^spotify:[a-z]+(:[A-Za-z0-9]+)+$/.test(t); // a song/playlist the Claude card found
  // Network-share paths (\\host\share) are refused: just checking them would send Windows credentials to that host
  if (/^[\\/]{2}/.test(t)) return "Network-share paths aren't allowed: " + t;
  // Local paths must start with a drive letter: \\?\UNC\... and similar forms reach a share too
  if (!isWeb && !isSpotify && !(/^[A-Za-z]:[\\/]/.test(t) && fs.existsSync(t))) return "Not a web address or an existing file or folder: " + t;
  spawn("explorer.exe", [t], { detached: true, stdio: "ignore" }).unref();
  return null;
}

// ---- HTTP ----
const json = (res, body, status = 200) =>
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));

const MAX_BODY_CHARS = 60000;            // room for a Claude question plus the tasks and notes sent with it
const MAX_BACKUP_CHARS = 5 * 1024 * 1024; // a backup is all saved data, including the Claude chat
const MAX_COMMAND_CHARS = 4096;          // a command is a name and one short text
const MAX_MEMORY_CHARS = 1024 * 1024;    // a memory sync: today's tasks, the notes pad, the brief, the pins
function readBody(req, max = MAX_BODY_CHARS) {
  return new Promise((resolve, reject) => {
    // Decode at the end: a chunk can end in the middle of a multi-byte letter (æ, ø, å)
    const chunks = [];
    let size = 0;
    req.on("data", c => { chunks.push(c); size += c.length; if (size > max) { reject(new Error("Too large")); req.destroy(); } });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    // The page went away mid-upload: settle instead of leaving the handler waiting for good
    req.on("aborted", () => reject(new Error("Request aborted")));
    req.on("error", reject);
  });
}

// A request body that must be a JSON object; anything else is the caller's mistake (400), not ours
// A Claude run's answer as an HTTP status: already running, the page's mistake, Claude failed, or fine
const claudeStatus = r => r.error === "busy" ? 409 : r.bad ? 400 : r.error ? 502 : 200;
const badRequest = message => Object.assign(new Error(message), { status: 400 });
async function readJson(req, max) {
  let value;
  try { value = JSON.parse(await readBody(req, max)); } catch (e) { throw badRequest(e.message === "Too large" ? "Too large" : "Not valid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw badRequest("Expected a JSON object");
  return value;
}

// Commands from other programs on this PC (commands.js, jarvis-cmd.js). They carry the key instead of the page's
// Origin, and a browser never sends one of these on purpose: any Origin at all means a website is involved.
const commands = createCommandLayer({ keyFile: path.join(DATA_DIR, "command-key.txt"), log });
const COMMAND_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const COMMAND_STATUS = new RegExp(`^/api/commands/(${COMMAND_ID})$`);
const COMMAND_RESULT = new RegExp(`^/api/commands/(${COMMAND_ID})/result$`);

// The page (and its workers, which take the policy of their own script) runs only its own code: no inline script or
// style="", nothing from other sites. 'wasm-unsafe-eval' lets the voice and speech workers compile their WebAssembly,
// nothing more (no eval). If something new needs more, add it here, narrowly.
const PAGE_CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// The page's /api routes also need the window's key (window-key.js): the Origin alone can be sent by any program
const windowGuard = createWindowGuard({ key: WINDOW_KEY, testCopy: TEST_COPY, log });

// Refused without reading the body: close the connection rather than wait for the rest of it
const rejectCommand = (res, error, status) => {
  res.setHeader("Connection", "close");
  json(res, { error }, status);
};

async function handleCommand(req, res) {
  if (req.headers.origin !== undefined) return rejectCommand(res, "Not from a website", 403);
  // The key or a card session's token comes first, before a single byte of the body is read
  const card = claudeChat.cardSession(req.headers.authorization);
  if (!card && !commands.authorized(req.headers.authorization)) {
    commands.noteFailedAuth();
    return rejectCommand(res, "Wrong or missing key", 401);
  }
  if (!String(req.headers["content-type"]).startsWith("application/json")) return rejectCommand(res, "Must be JSON", 415);
  if (Number(req.headers["content-length"]) > MAX_COMMAND_CHARS) return rejectCommand(res, "Too large", 413);
  const { code, body } = commands.submit(await readJson(req, MAX_COMMAND_CHARS), card);
  json(res, body, code);
}

function handleCommandStatus(req, res, id) {
  if (!claudeChat.cardSession(req.headers.authorization) && !commands.authorized(req.headers.authorization)) {
    commands.noteFailedAuth();
    return json(res, { error: "Wrong or missing key" }, 401);
  }
  const status = commands.status(id);
  if (status) json(res, status); else json(res, { error: "No such command" }, 404);
}

// The Claude card's recall tool (jarvis-mcp.js): its session's token, only while answering and only when the card's
// Memory chip is on. Read-only: no route lets the tool change memory. A pin in the answer is outside text.
async function handleRecall(req, res) {
  if (req.headers.origin !== undefined) return rejectCommand(res, "Not from a website", 403);
  const card = claudeChat.cardSession(req.headers.authorization);
  if (!card?.memory) return rejectCommand(res, "Wrong or missing token", 401);
  if (!String(req.headers["content-type"]).startsWith("application/json")) return rejectCommand(res, "Must be JSON", 415);
  const result = memory.recall(await readJson(req, MAX_COMMAND_CHARS));
  if (result.outside) claudeChat.sawOutsideText(card);
  json(res, { text: result.text });
}

// ---- the phone (phone-door.js): what a paired phone sees, and the dashboard's controls for pairing ----
// Open tasks live in the window's localStorage, so the page sends them (secret ones never) and they're kept only here,
// in memory: a restarted helper shows "not sent yet" until the page sends them again.
const MAX_PHONE_TASKS = 50, MAX_PHONE_TEXT = 200;
const PHONE_WAIT_MS = Number(process.env.FOCUS_TIMER_PHONE_WAIT_MS) || 6000; // how long a tap waits for the dashboard's answer
const PHONE_POLL_MS = 100;
const TASK_ID = /^[0-9]{1,16}$/;
const FINISHED = new Set(["done", "failed", "cancelled", "refused", "expired"]);
let phoneSnapshot = null;
const phoneText = (s, max = MAX_PHONE_TEXT) => stripInvisible(String(s ?? "")).replace(/\s+/g, " ").trim().slice(0, max);
// [{id, name}] with digit ids and real names, or a 400: a half-understood list would show the phone the wrong tasks
function phoneTaskList(list, what) {
  if (!Array.isArray(list) || list.length > MAX_PHONE_TASKS) throw badRequest(`${what} must be a list of at most ${MAX_PHONE_TASKS}`);
  return list.map(t => ({ id: String(t?.id ?? ""), name: phoneText(t?.name) })).filter(t => TASK_ID.test(t.id) && t.name);
}
// The shopping list, with where each thing is in the shop (core/big-shop.js GROUPS: a short capital word, shown as text)
const SHOP_GROUP = /^[A-Z]{2,10}$/;
function phoneShopList(list) {
  const groups = new Map((Array.isArray(list) ? list : []).filter(t => SHOP_GROUP.test(String(t?.group))).map(t => [String(t.id), t.group]));
  return phoneTaskList(list, "shopping").map(t => (groups.has(t.id) ? { ...t, group: groups.get(t.id) } : t));
}
// The promise (public/core/promise.js): its name (the one thing, never secret), deadline, status and the 14-day strip
const PROMISE_STATUS = new Set(["open", "due", "kept", "late", "broken"]), STRIP_MARKS = new Set(["", "k", "l", "b"]);
function phonePromise(p) {
  if (!p || typeof p !== "object") return null;
  const strip = (Array.isArray(p.strip) ? p.strip.slice(0, 14) : []).map(x => (STRIP_MARKS.has(x) ? x : ""));
  const by = stamp(p.by), name = phoneText(p.name, 80);
  return { strip, ...(by && name && PROMISE_STATUS.has(p.status) && { name, by, extended: p.extended === true, status: p.status }) };
}
// The phone bar's learned words: { word: "task" | "shop" | "note" }, short lowercase keys only
const MAX_LEARNED = 300, LEARN_MAX_CHARS = 40, LEARN_KINDS = new Set(["task", "shop", "note"]);
function phoneLearned(map) {
  if (!map || typeof map !== "object" || Array.isArray(map)) return {};
  return Object.fromEntries(Object.entries(map).slice(-MAX_LEARNED).map(([k, v]) => [phoneText(k, LEARN_MAX_CHARS + 1).toLowerCase(), v])
    .filter(([k, v]) => k && k.length <= LEARN_MAX_CHARS && LEARN_KINDS.has(v)));
}
// Your minute (phone-snapshot.js): at most 4 known kinds, text only, digit ids; and today's scroll-check counts
const MINUTE_KINDS = new Set(["bday", "task", "learn"]);
const phoneMinute = list => (Array.isArray(list) ? list.slice(0, 4) : []).map(m => ({ kind: MINUTE_KINDS.has(m?.kind) ? m.kind : "",
  id: TASK_ID.test(String(m?.id ?? "")) ? String(m.id) : "", text: phoneText(m?.text, 200), answer: phoneText(m?.answer, 400), gift: m?.gift === true,
  ...(m?.kind === "task" && m.step && phoneText(m.step.name) && { step: { name: phoneText(m.step.name), done: count(m.step.done), of: count(m.step.of) } }),
  ...(m?.kind === "bday" && { ping: m.ping === true, tel: /^\+?[0-9]{3,15}$/.test(String(m.tel ?? "")) ? m.tel : "" }) }))
  .filter(m => m.kind && m.text);
const count = n => Math.min(999, Math.max(0, Math.trunc(Number(n)) || 0));
const stamp = n => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : null);
// The anchor check-ins (core/checkin.js): today's two windows, which are done, and the one thing (a task id)
function phoneCheckin(c) {
  if (!c || typeof c !== "object") return null;
  const out = { day: /^\d{4}-\d{2}-\d{2}$/.test(String(c.day)) ? c.day : "", morning: c.morning === true, evening: c.evening === true,
    one: TASK_ID.test(String(c.one ?? "")) ? String(c.one) : "", doneToday: count(c.doneToday), streak: count(c.streak) };
  for (const k of ["amFrom", "amTo", "pmFrom", "pmTo"]) out[k] = stamp(c[k]);
  return out.day && out.amFrom ? out : null;
}
// The work weeks from the calendar ({ start, end } dates), so the helper changes day by the same rule as the page
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const phoneWeeks = w => (Array.isArray(w) ? w.slice(0, 12).filter(x => x && DATE.test(x.start) && DATE.test(x.end)).map(x => ({ start: x.start, end: x.end })) : undefined);
// The week plan's steps (week-plan.js): the next step of each open, non-secret task, oldest first, short text only
const MAX_PLAN_STEPS = 14;
const planSteps = list => (Array.isArray(list) ? list.slice(0, MAX_PLAN_STEPS) : []).map(x => ({ task: phoneText(x?.task, 80), step: phoneText(x?.step, 80) }))
  .filter(x => x.task);
function setPhoneSnapshot(body) {
  const shift = body.shift && typeof body.shift === "object" ? { label: phoneText(body.shift.label, 40), phase: phoneText(body.shift.phase, 20), ...(stamp(body.shift.sleep) && { wake: stamp(body.shift.wake), sleep: stamp(body.shift.sleep) }), weeks: phoneWeeks(body.shift.weeks) } : null;
  phoneSnapshot = { tasks: phoneTaskList(body.tasks, "tasks"), bin: phoneTaskList(body.bin ?? [], "bin"), secret: phoneTaskList(body.secret ?? [], "secret"), shopping: phoneShopList(body.shopping ?? []), nags: cleanNags(body.nags), learned: phoneLearned(body.learned), shift,
    minute: phoneMinute(body.minute), shopDue: (Array.isArray(body.shopDue) ? body.shopDue.slice(0, 3) : []).map(n => phoneText(n, 60)).filter(Boolean), urges: { count: count(body.urges?.count), swapped: count(body.urges?.swapped) },
    atPC: body.atPC === true, checkin: phoneCheckin(body.checkin), planSteps: planSteps(body.planSteps), promise: phonePromise(body.promise), bigShop: body.bigShop && DATE.test(String(body.bigShop.wheyDue)) ? { wheyDue: body.bigShop.wheyDue } : null, at: new Date().toISOString() };
}

// A tap on the phone becomes a command from PHONE (only this code can say so) and waits a moment for the dashboard
const PHONE_ACTIONS = {
  add: ["task.add", "name"], tick: ["task.tick", "id"], untick: ["task.untick", "id"], bin: ["task.bin", "id"], restore: ["task.restore", "id"],
  "task.unadd": ["task.unadd", "id"], "shop.add": ["shop.add", "name"], "shop.tick": ["shop.tick", "id"], "shop.untick": ["shop.untick", "id"], "shop.remove": ["shop.remove", "id"],
  "note.add": ["note.add", "text"], "note.remove": ["note.remove", "id"],
  "learn.task": ["learn.task", "name"], "learn.shop": ["learn.shop", "name"], "learn.note": ["learn.note", "name"],
  "person.add": ["person.add", "text"], "person.idea": ["person.idea", "text"], "person.gift": ["person.gift", "id"], urge: ["urge.log", "choice"],
  "teach.add": ["teach.add", "name"], "teach.skip": ["teach.skip", "name"],
  nag: ["task.nag", "id"], unnag: ["task.unnag", "id"], "day.one": ["day.one", "id"], step: ["task.step", "id"], "day.checkin": ["day.checkin", "choice"], "promise.by": ["promise.by", "choice"], "promise.answer": ["promise.answer", "choice"],
};
async function phoneAct(body) {
  const action = Object.hasOwn(PHONE_ACTIONS, body.action) ? PHONE_ACTIONS[body.action] : null;
  if (!action) return { status: 400, body: { error: "Unknown action" } };
  const [command, arg] = action;
  const sent = commands.submitFromPhone({ command, args: { [arg]: typeof body[arg] === "string" ? body[arg] : "" } });
  if (sent.code !== 202) return { status: sent.code, body: sent.body };
  for (const until = Date.now() + PHONE_WAIT_MS; Date.now() < until;) {
    const s = commands.status(sent.body.id);
    if (s && FINISHED.has(s.status)) return { status: 200, body: { status: s.status, note: s.note, ...(s.ref ? { ref: s.ref } : {}) } };
    await new Promise(resolve => setTimeout(resolve, PHONE_POLL_MS));
  }
  return { status: 200, body: { status: "queued", note: "The dashboard isn't open on the PC. Nothing happened; try again when it is." } };
}

// Medicine ticks (phone-meds.js), checked against the calendar the helper has right now
const medsLog = createMedsLog({ file: path.join(DATA_DIR, "meds-log.json"), readOnly: WRITES_BLOCKED });
// The workout buttons: energy + Done / Bad day / Skip go into the 🏃 event's title after an UNDO delay (workout-reply.js)
const workoutReplies = createWorkoutReplies({ file: path.join(DATA_DIR, "workout-log.json"), write: w => writeWorkoutAnswer(w, log), log, notify: workoutNotice, readOnly: WRITES_BLOCKED });
const WORKOUT_RETRY_TICK_MS = 60 * 1000;
// A save that failed, then got through or was given up: a tray notice on the PC and a push to the phones, so it can't
// pass unseen again. Only the fixed words in workout-reply.js (NOTICES, FAILED) go out.
function workoutNotice({ kind, code }) {
  const n = WORKOUT_NOTICES[kind];
  if (!n || WRITES_BLOCKED) return; // a test copy sharing the real data folder must never push
  const text = kind === "failed" ? `${WORKOUT_FAILED[code] || WORKOUT_FAILED.other}. ${n.body}` : n.body;
  addNotice(n.title, text);
  if (pushStore.count()) pushStore.sendAll({ title: n.title, body: text, tag: "workout", url: "/phone/" })
    .then(reached => log(`workout answer: notice "${kind}" reached ${reached} phone(s)`))
    .catch(e => log(`workout answer: notice failed: ${e.message}`));
}
// Claude Code stopped working (logged out, or it can't be started) or works again: claude-runner.js says so once per
// change, and it goes out as a tray notice and a phone push, so a dead login can't sit unseen for days again
// (19-22 Nov 2026). Fixed words only (REASONS in claude-runner.js).
const CLAUDE_NOTICES = {
  down: code => ({ title: "Jarvis can't use Claude", body: `${CLAUDE_REASONS[code] || CLAUDE_REASONS.other}.` }),
  back: () => ({ title: "Claude works again", body: "The brief, the card and the workout saves are back." }),
};
claudeHealth.onChange(({ kind, code }) => {
  const make = CLAUDE_NOTICES[kind];
  if (!make || WRITES_BLOCKED) return; // a test copy sharing the real data folder must never push
  const n = make(code);
  log(`claude: ${kind}${code ? ` (${code})` : ""}`);
  addNotice(n.title, n.body);
  if (pushStore.count()) pushStore.sendAll({ title: n.title, body: n.body, tag: "claude", url: "/phone/" })
    .then(reached => log(`claude: notice "${kind}" reached ${reached} phone(s)`))
    .catch(e => log(`claude: notice failed: ${e.message}`));
});
async function workoutRetryTick() {
  if (WRITES_BLOCKED) return;
  const cal = await getCalendar().catch(() => null);
  const loaded = cal?.configured && !cal.errors?.length; // a feed that failed must not look like "the workout is gone"
  await workoutReplies.retryTick(loaded ? cal.events : null);
}
async function phoneWorkout(body) {
  const cal = await getCalendar().catch(() => ({ events: [] }));
  const result = workoutReplies.answer({ answer: body.answer, energy: body.energy, start: body.start }, cal.events || []);
  return { status: result.ok ? 200 : 400, body: result };
}
const phoneWorkoutCancel = async body => { const r = workoutReplies.cancel({ start: body.start }); return { status: r.ok ? 200 : 409, body: r }; };
async function phoneMed(body) {
  const cal = await getCalendar().catch(() => ({ events: [] }));
  const result = medsLog.set(body, cal.events || []);
  return { status: result.ok ? 200 : 400, body: result };
}
// Meeting links in a location often carry a passcode; the phone only needs the place
const LINK_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const withoutLinks = text => String(text || "").replace(LINK_RE, "").replace(/\s+/g, " ").trim();
async function phoneToday() {
  const [cal, w] = await Promise.all([getCalendar().catch(() => ({ configured: true, errors: ["failed"] })), weather.getWeather().catch(() => null)]);
  return {
    // Only what the page shows: no event ids, organiser or meeting links
    events: (cal.events || []).map(e => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: withoutLinks(e.location), ...(isMedicine(e) ? { taken: medsLog.takenAt(e) } : {}), ...(e.program ? { program: e.program } : {}), ...(isWorkout(e.title) ? { reply: workoutReplies.today(e) } : {}) })),
    calendar: { configured: cal.configured !== false, errors: (cal.errors || []).length ? ["The calendar didn't load"] : [] },
    weather: w && !w.error ? { temp: w.temp, code: w.code, high: w.high, low: w.low } : null, // no place name
    tasks: phoneSnapshot ? phoneSnapshot.tasks : null, bin: phoneSnapshot?.bin || [], shopping: phoneSnapshot ? phoneSnapshot.shopping : null, learned: phoneSnapshot?.learned || {}, tasksAt: phoneSnapshot?.at || null, shift: phoneSnapshot?.shift || null,
    minute: phoneSnapshot?.minute || [], urges: phoneSnapshot?.urges || { count: 0, swapped: 0 }, shopDue: phoneSnapshot?.shopDue || [],
    nags: { list: [...(phoneSnapshot?.nags || []), ...nagExtras(cal)], ...nagLadder.view() }, // tasks' ids and start times (names are in tasks); 💊 and bills with theirs
    checkin: phoneSnapshot?.checkin || null,
    promise: phoneSnapshot?.promise || null,
    diet: diet.view(new Date(), phoneSnapshot?.shift || null),
    money: money.glance(), // null unless ⚙ → private → money on the phone is ON
  };
}
// The private reps reminder (phone-reps.js) and the pushes that carry it (phone-push.js → web-push.js): only fixed
// codewords leave the PC, encrypted for the phone. Settings and counts stay in the helper's files, never in the page's state.
const pushStore = createPushStore({ dataDir: DATA_DIR, log, readOnly: WRITES_BLOCKED });
const repsReminder = createReps({ dataDir: DATA_DIR, log, readOnly: WRITES_BLOCKED });
const REPS_TICK_MS = 60 * 1000;
const phoneReps = async device => ({ status: 200, body: { ...repsReminder.view(), push: { key: pushStore.publicKey(), on: pushStore.has(device.id) } } });
const phoneRepsDone = async () => ({ status: 200, body: { ok: true, done: repsReminder.markDone() } });
const phonePushOn = async (body, device) => { const r = pushStore.subscribe(device.id, body); return { status: r.ok ? 200 : 400, body: r }; };
const phonePushOff = async (body, device) => { pushStore.remove(device.id); return { status: 200, body: { ok: true } }; };
// Routines (routines.js): the Downloads sorter and the bill radar. A test copy only sorts a Downloads folder it's given.
const DOWNLOADS = process.env.FOCUS_TIMER_DOWNLOADS || (TEST_COPY ? null : path.join(os.homedir(), "Downloads"));
const ROUTINES_TICK_MS = 60 * 1000;
// The Sunday week plan (week-plan.js) plans from the dashboard's latest snapshot: the next step of each open task
const weekPlan = createWeekPlan({ file: path.join(DATA_DIR, "weekplan.json"), log, readOnly: WRITES_BLOCKED, getEvents: calendarRange,
  getInput: () => phoneSnapshot && { steps: phoneSnapshot.planSteps || [], weeks: phoneSnapshot.shift?.weeks || [] } });
// The monthly big shop (big-shop-booking.js): books its hour in the calendar, and pings top-ups on the phone
const bigShop = createBigShopBooking({ file: path.join(DATA_DIR, "big-shop.json"), log, readOnly: WRITES_BLOCKED, getEvents: calendarRange,
  getWeeks: () => phoneSnapshot && (phoneSnapshot.shift?.weeks || []) });
const inboxSort = createInboxSort({ file: path.join(DATA_DIR, "inbox-sort.json"), log, readOnly: WRITES_BLOCKED });
const billRadar = createBillRadar({ file: path.join(DATA_DIR, "bills.json"), billsDir: DOWNLOADS && path.join(DOWNLOADS, "Bills"), log, notify: billNotice, readOnly: WRITES_BLOCKED });
const routines = createRoutines({ file: path.join(DATA_DIR, "routines.json"), log, readOnly: WRITES_BLOCKED,
  routines: [DOWNLOADS && createDownloadsSorter({ folder: DOWNLOADS }), billRadar.routine, weekPlan.routine, inboxSort.routine, bigShop.routine].filter(Boolean) });
// Money (money.js): the bank's statements in Downloads\Bank, read here and never sent anywhere
const money = createMoney({ bankDir: DOWNLOADS && path.join(DOWNLOADS, "Bank"), downloads: DOWNLOADS, labelsFile: path.join(DATA_DIR, "money-labels.json"), phoneFile: path.join(DATA_DIR, "money-phone.json"), readOnly: WRITES_BLOCKED });
function billNotice(title, body) {
  addNotice(title, body);
  if (pushStore.count()) pushStore.sendAll({ title, body, tag: "bills", url: "/phone/" }).catch(e => log(`bills: push failed: ${e.message}`));
}
async function repsTick() {
  // A test copy sharing the real data folder sees the real subscriptions but can't save "already sent": it must never push
  if (WRITES_BLOCKED || !repsReminder.settings().on || !pushStore.count()) return; // nobody to tell: don't use up today's times
  const cal = await getCalendar().catch(() => ({ events: [] }));
  await repsReminder.tick({ snapshot: phoneSnapshot, events: cal.events || [], push: message => pushStore.sendAll(message) });
}

// The nag ladder (phone-nags.js): a 🔔 task pushes fixed, ever ruder words until it's ticked; a snooze needs a reason
const nagLadder = createNags({ dataDir: DATA_DIR, log, readOnly: WRITES_BLOCKED });
const phoneNagSnooze = async body => { const r = nagLadder.snooze({ id: String(body.id ?? ""), reason: String(body.reason ?? "") }); return { status: r.ok ? 200 : 400, body: r }; };
// The helper's own nags: 💊 doses not ticked 30 min after their time, unpaid bills due within 3 days
const nagExtras = cal => extraNags({ events: cal.events || [], takenAt: e => medsLog.takenAt(e), bills: billRadar.view().bills, settings: nagLadder.settings() });
async function nagTick() {
  if (WRITES_BLOCKED || !pushStore.count()) return; // a test copy sharing the real data folder must never push
  const cal = await getCalendar().catch(() => ({ events: [] }));
  await nagLadder.tick({ snapshot: phoneSnapshot, events: cal.events || [], extra: nagExtras(cal), push: message => pushStore.sendAll(message) });
}
// Proof of done: today's codeword, which only the dashboard's Daily card shows
const phoneNagProof = async body => (nagLadder.checkWord(body.word) ? { status: 200, body: { ok: true } } : { status: 400, body: { ok: false, error: "Wrong word (5 tries a day). It's on the Daily card on the PC." } });
// DONE on a bill nag marks the bill paid (UNDO: untick PAID on the BILLS card). Only an id the ladder made, only a bill.
async function phoneNagBill(body) {
  const id = String(body.id ?? "");
  if (!NAG_ID.test(id) || !id.startsWith("b-")) return { status: 400, body: { error: "Not a bill" } };
  const r = billRadar.set(id.slice(2), { paid: true });
  return { status: r.ok ? 200 : 400, body: r };
}

// Bedtime guard, leave-on-time and the check-in pushes (phone-nudges.js): fixed words, once each
const nudges = createNudges({ dataDir: DATA_DIR, log, readOnly: WRITES_BLOCKED });
async function nudgeTick() {
  if (WRITES_BLOCKED || !pushStore.count()) return;
  const cal = await getCalendar().catch(() => ({ events: [] }));
  const events = (cal.events || []).map(e => ({ title: e.title, start: e.start, allDay: e.allDay, location: withoutLinks(e.location) }));
  await nudges.tick({ snapshot: phoneSnapshot, events, push: message => pushStore.sendAll(message) });
}

// The Diet card and the water nag (phone-diet.js): ticks, water and weigh-ins from the phone; the nag has no off switch
const diet = createDiet({ file: path.join(DATA_DIR, "diet.json"), log, readOnly: WRITES_BLOCKED });
const phoneDiet = async body => { const r = diet.set(body, new Date(), phoneSnapshot?.shift || null); return { status: r.ok ? 200 : 400, body: r }; };
async function waterTick() {
  if (WRITES_BLOCKED || !pushStore.count()) return;
  await diet.tick({ snapshot: phoneSnapshot, push: message => pushStore.sendAll(message) });
  await bigShop.tick({ snapshot: phoneSnapshot, push: message => pushStore.sendAll(message) });
}

// The Daily and Week pages (daily.js), in place of the Jarvis mails: the facts are the helper's own, Claude only adds words
const dailyPages = createDaily({ file: path.join(DATA_DIR, "daily.json"), log, readOnly: WRITES_BLOCKED });
const dailyFacts = async () => ({ shift: phoneSnapshot?.shift || null, tasks: (phoneSnapshot?.tasks || []).map(t => t.name),
  events: (await getCalendar().catch(() => ({ events: [] }))).events || [], history: workoutReplies.history() });
// Not before the dashboard has sent its tasks and shift (a helper just restarted): the page would say "nothing today"
const dailyPage = page => (phoneSnapshot ? dailyPages.get(page, dailyFacts) : { writing: true });
const gitStatus = createGitStatus();
// The Daily page plus the git lamp's line and nag (counts only, no file names): the phone can't commit, but it can remind
const phoneDaily = async page => ({ status: 200, body: { ...dailyPage(page), git: await gitStatus.phoneView().catch(() => null) } });

// The birthday morning push (birthday-ping.js): fixed words, never the name
const birthdayPing = createBirthdayPing({ file: path.join(DATA_DIR, "birthday-ping.json"), log, readOnly: WRITES_BLOCKED });
const birthdayTick = () => (WRITES_BLOCKED || !pushStore.count() ? null : birthdayPing.tick({ snapshot: phoneSnapshot, push: message => pushStore.sendAll(message) }));

let knownTsHost = null; // this PC's ts.net name: once known, the phone's door answers to that name only
const phoneDoor = PHONE_PORT ? createPhoneDoor({ dataDir: DATA_DIR, port: PHONE_PORT, getToday: phoneToday, getSecret: async () => ({ tasks: phoneSnapshot?.secret || [] }), act: phoneAct, med: phoneMed, workout: phoneWorkout, workoutCancel: phoneWorkoutCancel,
  reps: phoneReps, repsDone: phoneRepsDone, pushSubscribe: phonePushOn, pushUnsubscribe: phonePushOff, nagSnooze: phoneNagSnooze, nagProof: phoneNagProof, nagBill: phoneNagBill, diet: phoneDiet, daily: phoneDaily, onRevoke: id => pushStore.remove(id), knownHost: () => knownTsHost, log }) : null;
async function phoneStatus(force) {
  if (!phoneDoor) return { door: false };
  const ts = await tailscale.status(PHONE_PORT, force);
  if (ts.host) knownTsHost = ts.host;
  return {
    door: true, port: PHONE_PORT, devices: phoneDoor.devices().map(d => ({ ...d, push: pushStore.has(d.id) })), pairing: phoneDoor.pairingOpen(), tailscale: ts,
    reps: { ...repsReminder.settings(), done: repsReminder.today() }, // shown only in the private settings
    nags: nagLadder.settings(),
    nudges: nudges.settings(),
  };
}

let lastSeen = Date.now();
const server = http.createServer(async (req, res) => {
  // Only answer requests addressed to us (blocks DNS-rebinding tricks from websites)
  if (req.headers.host !== `127.0.0.1:${PORT}`) return res.writeHead(403).end();
  lastSeen = Date.now();
  let url;
  try { url = new URL(req.url, ORIGIN); } catch { return res.writeHead(400).end(); } // a malformed target must not crash the helper
  try {
    const file = req.method === "GET" && !url.pathname.startsWith("/api/") && staticFile(url.pathname);
    if (file) {
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "no-cache", "Content-Security-Policy": PAGE_CSP }).end(fs.readFileSync(file));
    } else if (req.method === "GET" && url.pathname.startsWith("/voice/")) {
      // Jarvis's voice and hearing, downloaded once and kept on this PC (voice-files.js), each file checksum-pinned. Only
      // the app may ask (a website could otherwise start a big download), and only the window's key starts a download.
      if (!commands.streamAllowed(req.headers, ORIGIN)) return res.writeHead(403).end();
      if (!(await serveVoice(url.pathname, res, log, { mayDownload: windowGuard.allows(req.headers) }))) res.writeHead(404).end();
    } else if (req.method === "GET" && url.pathname === "/api/ping") {
      // Open to all, so the window can tell "down" from "up, but not started by me" (window: false) and replace it
      json(res, { app: "focus-timer", window: windowGuard.matches(req.headers) });
    } else if (req.method === "GET" && COMMAND_STATUS.test(url.pathname)) {
      handleCommandStatus(req, res, COMMAND_STATUS.exec(url.pathname)[1]); // these three have their own key or token
    } else if (req.method === "POST" && url.pathname === "/api/commands") {
      await handleCommand(req, res);
    } else if (req.method === "POST" && url.pathname === "/api/memory/recall") {
      await handleRecall(req, res);
    } else if (url.pathname.startsWith("/api/") && !windowGuard.allows(req.headers)) {
      // Everything else under /api is the page's, so it needs the window's key: reads too (calendar, backups,
      // the trainer's notes), since another program or Windows account could otherwise just ask
      rejectCommand(res, "Not from the dashboard window", 403);
    } else if (req.method === "GET" && url.pathname === "/api/voice-model") {
      json(res, { present: speechModelPresent() });
    } else if (req.method === "GET" && url.pathname === "/api/calendar") {
      json(res, await getCalendar(url.searchParams.has("force")));
    } else if (req.method === "GET" && url.pathname === "/api/claude-limits") {
      json(res, getLimits(log));
    } else if (req.method === "GET" && url.pathname === "/api/system") {
      json(res, getSystem());
    } else if (req.method === "GET" && url.pathname === "/api/alerts") {
      json(res, takeAlerts()); // the window shows these as tray notices
    } else if (req.method === "GET" && url.pathname === "/api/alerts/settings") {
      json(res, getAlertSettings());
    } else if (req.method === "GET" && url.pathname === "/api/backups") {
      json(res, backup.listBackups());
    } else if (req.method === "GET" && url.pathname.startsWith("/api/backups/")) {
      const data = backup.readBackup(decodeURIComponent(url.pathname.slice("/api/backups/".length)));
      if (data == null) json(res, { error: "No such backup" }, 404); else json(res, { data });
    } else if (req.method === "GET" && url.pathname === "/api/weather") {
      json(res, await weather.getWeather(url.searchParams.has("force")));
    } else if (req.method === "GET" && url.pathname === "/api/meds/today") {
      // The wrap-up's medicine line: today's doses from the log the phone writes (phone-meds.js)
      const today = localDay();
      json(res, { doses: medsLog.entries().filter(e => localDay(new Date(e.start)) === today) });
    } else if (req.method === "GET" && url.pathname === "/api/phone/status") {
      json(res, await phoneStatus(url.searchParams.has("force")));
    } else if (req.method === "GET" && url.pathname === "/api/phone/nags") {
      // Core's line: who's snoozed and why (the phone's snoozes live here), the 💊 and bill nags, and today's codeword for the Daily card
      const cal = await getCalendar().catch(() => ({ events: [] }));
      json(res, { ...nagLadder.view(), extra: nagExtras(cal), codeword: nagLadder.codeword(), nudges: nudges.settings() });
    } else if (req.method === "GET" && url.pathname === "/api/git") {
      json(res, await gitStatus.view()); // the rail's GIT lamp (git-status.js)
    } else if (req.method === "GET" && url.pathname === "/api/daily") {
      json(res, dailyPage(url.searchParams.get("page")));
    } else if (req.method === "GET" && url.pathname === "/api/routines") {
      json(res, { ...routines.view(), bills: billRadar.view() });
    } else if (req.method === "GET" && url.pathname === "/api/money") {
      json(res, money.view());
    } else if (req.method === "GET" && url.pathname === "/api/money/cash") {
      json(res, { months: money.cash() }); // only ⚙'s private section asks
    } else if (req.method === "GET" && url.pathname === "/api/money/phone") {
      json(res, { on: money.phone() });
    } else if (req.method === "POST" && url.pathname === "/api/money/phone") {
      const result = money.setPhone((await readJson(req)).on);
      json(res, result, result.ok ? 200 : 400);
    } else if (req.method === "POST" && (url.pathname === "/api/money/label" || url.pathname === "/api/money/import")) {
      const body = await readJson(req);
      const result = url.pathname.endsWith("label") ? money.label(body) : money.importStatements();
      json(res, result, result.ok ? 200 : 400);
    } else if (req.method === "GET" && url.pathname === "/api/brief-voice/status") {
      json(res, cartesia.getStatus());
    } else if (req.method === "GET" && url.pathname === "/api/trainer/notes") {
      json(res, { notes: await trainer.listNotes() }); // the interview trainer's notes (trainer.js)
    } else if (req.method === "GET" && url.pathname === "/api/now-playing") {
      json(res, getNowPlaying());
    } else if (req.method === "GET" && url.pathname === "/api/commands/stream") {
      // The page's line for receiving commands (core/commands.js)
      if (!commands.streamAllowed(req.headers, ORIGIN)) return res.writeHead(403).end();
      commands.attach(req, res);
    } else if (req.method === "POST" && url.pathname.startsWith("/api/") &&
               (req.headers.origin !== ORIGIN || !String(req.headers["content-type"]).startsWith("application/json"))) {
      // Only the app itself may change settings or open things, not other websites open in your browser
      res.writeHead(403).end();
    } else if (req.method === "POST" && COMMAND_RESULT.test(url.pathname)) {
      // The page says how a command went. There's no route to approve one: that's a click inside the page.
      const { code, body } = commands.report(COMMAND_RESULT.exec(url.pathname)[1], await readJson(req, MAX_COMMAND_CHARS));
      json(res, body, code);
    } else if (req.method === "POST" && (url.pathname === "/api/claude/ask" || url.pathname === "/api/claude/act")) {
      // Streams the answer as JSON lines; see claude-chat.js
      const body = await readJson(req);
      const started = url.pathname.endsWith("/ask") ? claudeChat.ask(res, body, log) : claudeChat.act(res, body, log);
      if (started === "busy") json(res, { error: "Claude is still answering the last question" }, 409);
      else if (!started) json(res, { error: "Nothing to ask, or the action is incomplete" }, 400);
    } else if (req.method === "POST" && url.pathname === "/api/brief") {
      // Claude writes today's spoken brief from the facts the page sends (brief.js)
      const result = await writeBrief(await readJson(req), log);
      json(res, result, claudeStatus(result));
    } else if (req.method === "POST" && (url.pathname === "/api/trainer/questions" || url.pathname === "/api/trainer/grade")) {
      // Claude writes interview questions or grades an answer (trainer.js)
      const body = await readJson(req);
      const result = url.pathname.endsWith("/grade") ? await trainer.gradeAnswer(body, log) : await trainer.writeQuestions(body, log);
      json(res, result, claudeStatus(result));
    } else if (req.method === "POST" && url.pathname === "/api/tasks/split") {
      // Claude writes a task's 15-minute steps, or splits one step (task-split.js); secret tasks are never sent
      const result = await splitTask(await readJson(req), log);
      json(res, result, claudeStatus(result));
    } else if (req.method === "POST" && url.pathname === "/api/brief-voice") {
      // One line of the brief in Cartesia's voice, as raw 32-bit samples; { fallback } means use Kokoro (cartesia.js)
      const result = await cartesia.speakLine(await readJson(req), log);
      if (result.file) {
        res.writeHead(200, { "Content-Type": "application/octet-stream", "X-Sample-Rate": result.rate, "X-Saved": result.saved ? "1" : "0", "Cache-Control": "no-store" }).end(fs.readFileSync(result.file));
      } else json(res, result, result.bad ? 400 : 409);
    } else if (req.method === "POST" && url.pathname === "/api/brief-voice/key") {
      // Saves or removes the Cartesia key, typed by the user in the settings panel. The answer never contains it.
      const result = await cartesia.setKey((await readJson(req)).key, log);
      json(res, result, result.bad ? 400 : result.error ? 502 : 200);
    } else if (req.method === "POST" && url.pathname === "/api/claude/warm") {
      // The card was opened: start Claude Code now so the first answer is quick (no tokens used)
      json(res, claudeChat.warmUp(await readJson(req), log));
    } else if (req.method === "POST" && url.pathname === "/api/alerts/settings") {
      // An alert switch in the settings panel: {kind: "cpu"|"ram"|"gpu"|"disk", on: bool}
      const { kind, on } = await readJson(req);
      const settings = setAlert(String(kind), !!on);
      json(res, settings || { error: "Unknown alert" }, settings ? 200 : 400);
    } else if (req.method === "POST" && url.pathname === "/api/backup") {
      // A test copy (FOCUS_TIMER_PORT set) shares the data folder; its page must not overwrite today's
      // real backup. FOCUS_TIMER_TEST_BACKUPS=1 allows it, for testing with LOCALAPPDATA pointed elsewhere.
      if (WRITES_BLOCKED) return json(res, { ok: true, skipped: "test copy" });
      const body = await readJson(req, MAX_BACKUP_CHARS);
      const result = backup.saveBackup(body.data, body.reason);
      json(res, result, result.error ? 400 : 200);
    } else if (req.method === "POST" && url.pathname === "/api/memory/sync") {
      // Jarvis memory (memory.js): what the page knows about today goes into memory.db
      const result = await memory.sync(await readJson(req, MAX_MEMORY_CHARS));
      json(res, result, result.error ? 413 : 200);
    } else if (req.method === "POST" && url.pathname === "/api/memory/search") {
      json(res, memory.search(await readJson(req)));
    } else if (req.method === "POST" && url.pathname === "/api/memory/stats") {
      json(res, memory.stats());
    } else if (req.method === "POST" && url.pathname === "/api/memory/forget") {
      const result = memory.forget(await readJson(req));
      json(res, result, result.error ? 400 : 200);
    } else if (req.method === "POST" && url.pathname.startsWith("/api/phone/")) {
      // The dashboard's side of the phone: only from the window (key + Origin checked above), never from the phone's door
      if (!phoneDoor) return json(res, { error: "The phone door is off on this copy" }, 404);
      const body = await readJson(req);
      if (url.pathname === "/api/phone/snapshot") { setPhoneSnapshot(body); return json(res, { ok: true, nags: nagLadder.view() }); }
      if (url.pathname === "/api/phone/nags") return json(res, nagLadder.setSettings(body));
      if (url.pathname === "/api/phone/nudges") return json(res, nudges.setSettings(body));
      if (url.pathname === "/api/phone/pair/start") return json(res, phoneDoor.startPairing());
      if (url.pathname === "/api/phone/pair/cancel") { phoneDoor.cancelPairing(); return json(res, { ok: true }); }
      if (url.pathname === "/api/phone/revoke") return json(res, { ok: phoneDoor.revoke(String(body.id)) });
      if (url.pathname === "/api/phone/reps") return json(res, repsReminder.setSettings(body));
      if (url.pathname === "/api/phone/push/test") {
        if (WRITES_BLOCKED) return json(res, { error: "A test copy doesn't send pushes to the real phone." }, 409);
        return json(res, { reached: await pushStore.sendAll(repsReminder.testMessage()) });
      }
      res.writeHead(404).end();
    } else if (req.method === "POST" && url.pathname.startsWith("/api/routines/")) {
      // ⚙ switches a routine's mode; the LOG card applies, skips or undoes one of its actions; BILLS adds and ticks bills
      const body = await readJson(req), id = String(body.id), what = url.pathname.slice("/api/routines/".length);
      const result = what === "mode" ? routines.setMode(id, String(body.mode))
        : what === "run" ? (await routines.tick(id), { ok: true })
        : ["apply", "skip", "undo"].includes(what) ? await routines.act(id, what)
        : what === "bill-add" ? billRadar.add(body, "manual")
        : what === "bill-set" ? billRadar.set(id, body) : null;
      if (!result) return res.writeHead(404).end();
      json(res, result, result.ok ? 200 : 400);
    } else if (req.method === "POST" && url.pathname === "/api/weather/place") {
      const result = await weather.setPlace((await readJson(req)).name);
      json(res, result, result.error && !result.temp ? 400 : 200);
    } else if (req.method === "POST" && url.pathname === "/api/quit") {
      // "Quit Jarvis Dashboard" in the window's tray menu
      json(res, { ok: true });
      log("quit from the tray menu");
      setTimeout(() => process.exit(0), 100);
    } else if (req.method === "POST" && url.pathname === "/api/now-playing") {
      const ok = controlPlayer((await readJson(req)).command);
      json(res, ok ? { ok } : { error: "Unknown command" }, ok ? 200 : 400);
    } else if (req.method === "POST" && url.pathname === "/api/open") {
      const error = openTarget((await readJson(req)).target);
      json(res, error ? { error } : { ok: true }, error ? 400 : 200);
    } else if (req.method === "POST" && url.pathname === "/api/lock-pc") {
      // Only the page gets here, and only after your click on pc.lock. A test copy must not lock the PC under whoever's testing.
      if (TEST_COPY) return json(res, { ok: true, skipped: "test copy" });
      spawn("rundll32.exe", ["user32.dll,LockWorkStation"], { detached: true, stdio: "ignore" }).unref();
      json(res, { ok: true });
    } else if (req.method === "POST" && url.pathname === "/api/calendar/urls") {
      const urls = String((await readJson(req)).urls || "").split(/\s+/).filter(Boolean);
      if (urls.some(u => !/^https:\/\/\S+$/i.test(u))) return json(res, { error: "Calendar links must start with https://" }, 400);
      writeUrls(urls);
      json(res, await getCalendar(true));
    } else {
      res.writeHead(404).end();
    }
  } catch (e) {
    if (!e.status) log(`request failed: ${req.method} ${url.pathname}: ${e.stack || e}`);
    if (!res.headersSent) json(res, { error: e.status ? e.message : "Something went wrong in the helper" }, e.status || 500);
    else res.end(); // mid-stream (Claude answers): just finish the response
  }
});

if (require.main === module) {
  server.on("error", e => { log("could not start: " + e.message); console.error(e.message); process.exit(1); });
  server.listen(PORT, "127.0.0.1", () => { log(`started, pid ${process.pid}; ${windowGuard.describe()}`); console.log(`Jarvis Dashboard helper on ${ORIGIN}`); });
  if (phoneDoor) {
    // Its own listener, so the dashboard's routes can't be reached through it. Failing to open it (port taken) only
    // turns the phone off; the dashboard carries on.
    const phoneServer = http.createServer((req, res) => { lastSeen = Date.now(); phoneDoor.handle(req, res); });
    phoneServer.on("error", e => log(`phone door couldn't open on ${PHONE_PORT}: ${e.message}`));
    phoneServer.listen(PHONE_PORT, "127.0.0.1", () => log(`phone door on 127.0.0.1:${PHONE_PORT}`));
    phoneStatus(true).catch(() => {}); // learn this PC's ts.net name early
    setInterval(() => repsTick().catch(e => log(`reps: tick failed: ${e.message}`)), REPS_TICK_MS);
    setInterval(() => nagTick().catch(e => log(`nags: tick failed: ${e.message}`)), REPS_TICK_MS);
    setInterval(() => nudgeTick().catch(e => log(`nudges: tick failed: ${e.message}`)), REPS_TICK_MS);
    setInterval(() => waterTick().catch(e => log(`water: tick failed: ${e.message}`)), REPS_TICK_MS);
    setInterval(() => Promise.resolve(birthdayTick()).catch(e => log(`birthday: tick failed: ${e.message}`)), REPS_TICK_MS);
  }
  try { commands.ensureKey(); }
  catch (e) { log("commands are off, the key couldn't be set up: " + e.message); } // the rest of the dashboard still works
  startHealthWatch(log);
  if (!WRITES_BLOCKED) setInterval(() => { routines.tick().catch(e => log(`routines: ${e.message}`)); billRadar.dueTick(); }, ROUTINES_TICK_MS);
  setInterval(() => workoutRetryTick().catch(e => log(`workout answer: retry failed: ${e.message}`)), WORKOUT_RETRY_TICK_MS);
  setInterval(() => {
    if (Date.now() - lastSeen <= IDLE_EXIT_MS) return;
    log(`idle exit: no requests for ${Math.round((Date.now() - lastSeen) / 60000)} min`);
    process.exit(0);
  }, 60 * 1000);
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    process.on(event, e => { log(`crashed (${event}): ${e?.stack || e}`); process.exit(1); });
  }
}

module.exports = { eventsBetween };
