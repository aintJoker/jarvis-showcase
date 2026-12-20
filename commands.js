// The helper's side of the command layer: holds the key, queues commands from other programs (jarvis-cmd.js) and
// hands them to the page over one open stream. Tasks and the timer live in the page, so commands run there.
// Approval is a click in the page, on purpose: this file has no way to approve anything, so a program with the
// key can't OK its own request. The page checks everything again (public/core/commands.js).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { checkCommand, commandInfo, cardCommands, phoneCommands, cleanText } = require("./public/core/command-list.js");

const KEY_BYTES = 32;
const KEY_FORMAT = /^[0-9a-f]{64}$/;
const QUEUED_MS = 2 * 60 * 1000;     // nobody picked it up: never run a stale command when the window comes back
const DELIVERED_MS = 30 * 1000;      // the page got it but never answered
const WAITING_MS = 10 * 60 * 1000;   // an ask waiting for a click
const FINISHED_MS = 10 * 60 * 1000;  // how long the answer can be asked for
const MAX_QUEUED = 20;
const MAX_RECORDS = 200;
const RATE_LIMIT = 30, RATE_WINDOW_MS = 60 * 1000;
const FAILED_AUTH_LOG_MS = 60 * 1000;
const KEEPALIVE_MS = 30 * 1000;
const REFUSED_NAME_MAX = 60;
const NOTE_MAX = 200;
const SOURCE = "CODE"; // anyone with the key is a program on this PC; the caller doesn't get to say otherwise
const CARD_SOURCE = "CLAUDE";
const PHONE_SOURCE = "PHONE"; // only submitFromPhone sets it, for a paired phone (phone-door.js)
const PHONE_QUEUED_MS = 15 * 1000; // a tap is for now: one the dashboard never picked up mustn't run later by surprise
const PHONE_RATE_LIMIT = 15;
const REF_FORMAT = /^[0-9]{1,16}$/;

// What the page may report. "approved" is deliberately not one of them.
const RESULT_STATES = new Set(["waiting", "done", "failed", "cancelled", "refused"]);
const FINISHED_STATES = new Set(["done", "failed", "cancelled", "refused", "expired"]);
const LIFETIMES = { queued: QUEUED_MS, delivered: DELIVERED_MS, waiting: WAITING_MS };
const EXPIRED_NOTES = { queued: "The dashboard wasn't open to take it", delivered: "The dashboard didn't answer", waiting: "Nobody pressed OK in time" };

const sha256 = text => crypto.createHash("sha256").update(text).digest();
const isValidKey = text => KEY_FORMAT.test(text);

function createCommandLayer({ keyFile, now = Date.now, log = () => {}, keepaliveMs = KEEPALIVE_MS }) {
  const records = new Map();
  let keyHash = null, stream = null, keepalive = null, attempts = [], lastFailedAuthLog = -Infinity;

  // Created once and then kept, so the command line keeps working across restarts. "wx" fails rather than
  // writing through something already at that path. The folder is only open to this user (see README).
  function ensureKey() {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    let key = null;
    try { key = fs.readFileSync(keyFile, "utf8").trim(); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (key !== null && !isValidKey(key)) { fs.rmSync(keyFile); key = null; }
    if (key === null) {
      key = crypto.randomBytes(KEY_BYTES).toString("hex");
      fs.writeFileSync(keyFile, key, { flag: "wx" });
      log("commands: made a new key");
    }
    keyHash = sha256(key);
  }

  // Hashing first gives both sides the same length, which timingSafeEqual needs, and hides the key's length
  function authorized(header) {
    if (!keyHash || typeof header !== "string") return false;
    const match = /^Bearer ([0-9a-f]{64})$/.exec(header);
    return !!match && crypto.timingSafeEqual(sha256(match[1]), keyHash);
  }

  function noteFailedAuth() {
    if (now() - lastFailedAuthLog < FAILED_AUTH_LOG_MS) return;
    lastFailedAuthLog = now();
    log("commands: refused a request without the right key");
  }

  function setState(record, state, note) {
    record.state = state;
    record.at = now();
    if (note !== undefined) record.note = note;
  }

  function sweep() {
    for (const [id, record] of records) {
      if (FINISHED_STATES.has(record.state)) {
        if (now() - record.at > FINISHED_MS) records.delete(id);
      } else if (now() - record.at > (record.state === "queued" && record.source === PHONE_SOURCE ? PHONE_QUEUED_MS : LIFETIMES[record.state])) {
        setState(record, "expired", EXPIRED_NOTES[record.state]);
      }
    }
  }

  // Oldest finished records go first; anything still live is kept. Returns false if there's no room at all.
  function makeRoom() {
    if (records.size < MAX_RECORDS) return true;
    for (const [id, record] of records) {
      if (FINISHED_STATES.has(record.state)) { records.delete(id); return true; }
    }
    return false;
  }

  const send = (type, data) => stream.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  const streamOpen = () => stream && !stream.writableEnded && !stream.destroyed;

  function deliver() {
    if (!streamOpen()) return;
    for (const record of records.values()) {
      if (record.state !== "queued") continue;
      // No tier in here: the page reads it from its own copy of the list
      // confirm can only make it stricter: the page turns a safe command into an ask, never the other way round
      send("command", { id: record.id, name: record.name, args: record.args, source: record.source, ...(record.confirm ? { confirm: true } : {}) });
      setState(record, "delivered");
    }
  }

  // The phone has its own bucket, so a stuck phone (or a stolen one) can't starve the Claude card and the CLI
  let phoneAttempts = [];
  function overRateLimit(phone) {
    const list = (phone ? phoneAttempts : attempts).filter(at => now() - at < RATE_WINDOW_MS);
    if (phone) phoneAttempts = list; else attempts = list;
    if (list.length >= (phone ? PHONE_RATE_LIMIT : RATE_LIMIT)) return true;
    list.push(now());
    return false;
  }

  // card: the Claude card's session asking (see claude-card-guard.js). tainted means its chat has read outside text.
  // phone: a paired phone's tap, passed in by phone-door.js through submitFromPhone. No HTTP route can set it.
  function submitAs(body, card, phone) {
    sweep();
    const source = phone ? PHONE_SOURCE : card ? CARD_SOURCE : SOURCE;
    if (overRateLimit(phone)) return { code: 429, body: { error: "Too many commands, try again in a minute" } };
    const allowed = phone ? phoneCommands() : card ? cardCommands() : null;
    // Commands that name a task by id are the phone's alone: anything else must name the task, so you see which
    const info = commandInfo(body?.command);
    const onList = allowed ? allowed.some(c => c.name === body?.command) : !info?.id && !info?.phoneOnly;
    const checked = onList ? checkCommand(body?.command, body?.args) : { ok: false, error: phone ? "The phone can't use that command" : card ? "The Claude card can't use that command" : "Only the phone can use that command" };
    if (!checked.ok) {
      log("commands: refused a command that isn't allowed");
      const name = typeof body?.command === "string" ? cleanText(body.command).slice(0, REFUSED_NAME_MAX) : "(not a name)";
      if (streamOpen()) send("refused", { name, source });
      return { code: 400, body: { error: checked.error } };
    }
    const queued = [...records.values()].filter(r => r.state === "queued").length;
    if (queued >= MAX_QUEUED || !makeRoom()) return { code: 429, body: { error: "Too many commands are waiting" } };

    const id = crypto.randomUUID();
    records.set(id, { id, name: checked.name, args: checked.args, source, confirm: !!card?.tainted, state: "queued", note: "", at: now() });
    log(`commands: ${checked.name} from ${source}`); // the name only: the text stays out of the log
    deliver();
    return { code: 202, body: { id, status: "queued" } };
  }
  const submit = (body, card = null) => submitAs(body, card, false);
  const submitFromPhone = body => submitAs(body, null, true);

  function status(id) {
    sweep();
    const record = records.get(id);
    return record ? { status: record.state, note: record.note, ...(record.ref ? { ref: record.ref } : {}) } : null;
  }

  // The page's answer. Only for something it was actually given, and a finished command stays finished.
  function report(id, body) {
    sweep();
    const record = records.get(id);
    if (!record) return { code: 404, body: { error: "No such command" } };
    if (record.state !== "delivered" && record.state !== "waiting") return { code: 409, body: { error: "That command isn't waiting for an answer" } };
    if (!RESULT_STATES.has(body?.status)) return { code: 400, body: { error: "Unknown status" } };
    setState(record, body.status, cleanText(body.note ?? "").slice(0, NOTE_MAX));
    if (typeof body.ref === "string" && REF_FORMAT.test(body.ref)) record.ref = body.ref; // a new task's id, so the phone can undo the add
    log(`commands: ${record.name} ${record.state}`);
    return { code: 200, body: { ok: true } };
  }

  // A cross-site page can still connect to a stream even though it can't read it, and connecting would take
  // delivery away from the real page, so only the app itself may open one
  function streamAllowed(headers, origin) {
    if (headers.origin !== undefined && headers.origin !== origin) return false;
    const site = headers["sec-fetch-site"];
    return site === undefined || site === "same-origin";
  }

  function attach(req, res) {
    // One page gets each command once. The old one is told, so it doesn't reconnect and take the stream back.
    if (streamOpen()) {
      send("replaced", {});
      stream.end();
    }
    clearInterval(keepalive);
    stream = res;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "Connection": "keep-alive" });
    res.write(": connected\n\n");
    if (keepaliveMs) {
      keepalive = setInterval(() => { if (streamOpen()) res.write(": still here\n\n"); }, keepaliveMs);
      keepalive.unref?.();
    }
    req.on("close", () => {
      if (stream !== res) return; // an older one going away mustn't cut off the current one
      stream = null;
      clearInterval(keepalive);
    });
    sweep(); // expired commands must not go out now
    deliver();
  }

  return { ensureKey, authorized, noteFailedAuth, submit, submitFromPhone, status, report, streamAllowed, attach, size: () => records.size };
}

module.exports = { createCommandLayer };
