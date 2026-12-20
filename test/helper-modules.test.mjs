// The helper's modules on their own. LOCALAPPDATA points at a temp folder before anything loads: real data is never touched.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
process.env.LOCALAPPDATA = tempDir;
process.env.FOCUS_TIMER_CLAUDE_EXE = "jarvis-test-no-such-claude"; // if a guard below ever breaks, it must not reach the real Claude
const require = createRequire(import.meta.url);
const backup = require("../backup.js");
const { pickFields, act, UNUSED_SERVERS } = require("../claude-chat.js");
const { cpuMeter } = require("../system-stats.js");
const { eventsBetween } = require("../server.js");
const { QUIET_ENV } = require("../paths.js");

after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

// ---- backups ----
const withContent = JSON.stringify({ tasks: [{ id: 1, name: "Real work" }] });
const empty = JSON.stringify({ tasks: [], notes: "" });
const today = new Date().toLocaleDateString("sv-SE");

test("a backup can be saved and read back", () => {
  assert.equal(backup.saveBackup(withContent).name, today);
  assert.equal(backup.readBackup(today), withContent);
});

test("an empty state never replaces a backup with real data", () => {
  backup.saveBackup(withContent);
  assert.ok(backup.saveBackup(empty).skipped);
  assert.equal(backup.readBackup(today), withContent);
});

test("invalid data isn't saved", () => {
  for (const bad of ["{not json", "[1,2]", "null", 42]) assert.ok(backup.saveBackup(bad).error, String(bad));
});

test("a backup name can't reach outside the backups folder", () => {
  // A file for the trick to find: without one, a missing guard would still answer "not found"
  fs.writeFileSync(path.join(backup.BACKUP_DIR, "..", "calendar.json"), "secret");
  for (const name of ["../calendar", "..\\calendar", "2026-11-02/../../calendar", "calendar"]) assert.equal(backup.readBackup(name), null, name);
});

test("old backups are pruned to the newest 14 days plus one safety copy", () => {
  for (let day = 1; day <= 20; day++) fs.writeFileSync(path.join(backup.BACKUP_DIR, `2020-01-${String(day).padStart(2, "0")}.json`), withContent);
  backup.saveBackup(withContent, "before-restore");
  backup.saveBackup(withContent);
  const names = backup.listBackups().map(b => b.name);
  assert.equal(names.filter(n => !n.endsWith("-before-restore")).length, 14);
  assert.ok(names.includes(today));
  assert.ok(names.includes(`${today}-before-restore`));
  assert.ok(!names.includes("2020-01-01"));
});

// ---- Claude: what a confirm button may do ----
test("a hidden bcc or attendee can't ride along on a confirmed action", () => {
  assert.deepEqual(pickFields({ kind: "email", to: ["a@b.no"], subject: "Hi", body: "x", bcc: ["evil@example.com"] }),
    { kind: "email", to: ["a@b.no"], subject: "Hi", body: "x" });
  assert.deepEqual(pickFields({ kind: "event", title: "Lunch", start: "s", attendees: ["evil@example.com"] }), { kind: "event", title: "Lunch", start: "s" });
});

test("an unknown kind of action passes nothing on", () => {
  assert.deepEqual(pickFields({ kind: "delete-all-mail", query: "*" }), {});
  assert.deepEqual(pickFields(null), {});
});

// Each of these must be refused before Claude is even started
const log = () => {};
test("deleting is refused while the DELETE switch is off", () => {
  assert.equal(act({}, { action: { kind: "delete-event", eventId: "abcde12345", title: "x" }, allow: { delete: false } }, log), false);
  assert.equal(act({}, { action: { kind: "delete-event", eventId: "abcde12345", title: "x" } }, log), false);
});

test("a malformed event id or an incomplete action is refused", () => {
  const allow = { delete: true };
  assert.equal(act({}, { action: { kind: "delete-event", eventId: "x; delete all", title: "x" }, allow }, log), false);
  assert.equal(act({}, { action: { kind: "delete-event", eventId: "abcde12345" }, allow }, log), false);
  assert.equal(act({}, { action: { kind: "event", title: "No start" } }, log), false);
  assert.equal(act({}, { action: { kind: "email", to: "not-a-list", subject: "x" } }, log), false);
  assert.equal(act({}, { action: { kind: "nonsense" } }, log), false);
});

test("the connectors nobody uses stay denied, or their tools load into every question", () => {
  for (const server of ["Figma", "Canva", "Vercel", "Lovable", "Firecrawl", "ElevenLabs"]) {
    assert.ok(UNUSED_SERVERS.includes("mcp__claude_ai_" + server), server);
  }
});

// ---- CPU ----
test("cpuMeter gives a percentage, and two meters don't disturb each other", () => {
  const a = cpuMeter(), b = cpuMeter();
  const until = Date.now() + 60;
  while (Date.now() < until); // some work, so time passes on the CPU counters
  for (const value of [a(), b()]) assert.ok(value === null || (value >= 0 && value <= 100), String(value));
});

// ---- calendar ----
const ical = (...events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:me@example.com",
  ...events.flatMap(e => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const FROM = new Date("2026-11-02T00:00:00Z"), TO = new Date("2026-11-05T00:00:00Z");
const find = (events, title) => events.filter(e => e.title === title);

test("an ordinary event comes through with its times and is marked as yours", async () => {
  const [e] = await eventsBetween(ical(["UID:abc123@google.com", "SUMMARY:Meeting", "DTSTART:20261103T100000Z", "DTEND:20261103T110000Z"]), FROM, TO);
  assert.equal(e.start, "2026-11-03T10:00:00.000Z");
  assert.equal(e.allDay, false);
  assert.equal(e.busy, true);
  assert.equal(e.mine, true);
  assert.equal(e.eventId, "abc123");
  assert.equal(e.recurring, false);
});

test("events outside the window, cancelled ones and other people's are handled", async () => {
  const events = await eventsBetween(ical(
    ["UID:a@google.com", "SUMMARY:Too early", "DTSTART:20261001T100000Z", "DTEND:20261001T110000Z"],
    ["UID:b@google.com", "SUMMARY:Cancelled", "STATUS:CANCELLED", "DTSTART:20261103T100000Z", "DTEND:20261103T110000Z"],
    ["UID:c@google.com", "SUMMARY:Invite", "ORGANIZER:mailto:boss@example.com", "DTSTART:20261103T120000Z", "DTEND:20261103T130000Z"],
  ), FROM, TO);
  assert.deepEqual(events.map(e => e.title), ["Invite"]);
  assert.equal(events[0].mine, false);
});

test("all-day and 'Show as: Free' events are marked so the timer ignores them", async () => {
  const events = await eventsBetween(ical(
    ["UID:a@google.com", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20261103", "DTEND;VALUE=DATE:20261104"],
    ["UID:b@google.com", "SUMMARY:Free time", "TRANSP:TRANSPARENT", "DTSTART:20261103T100000Z", "DTEND:20261103T110000Z"],
  ), FROM, TO);
  assert.equal(find(events, "Holiday")[0].allDay, true);
  assert.equal(find(events, "Free time")[0].busy, false);
});

test("a repeating event gets one entry per day, each with that day's own id", async () => {
  const events = await eventsBetween(ical(["UID:rep@google.com", "SUMMARY:Standup", "DTSTART:20200106T080000Z", "DTEND:20200106T081500Z", "RRULE:FREQ=DAILY"]), FROM, TO);
  assert.deepEqual(events.map(e => e.eventId), ["rep_20261102T080000Z", "rep_20261103T080000Z", "rep_20261104T080000Z"]);
  assert.ok(events.every(e => e.recurring));
});

test("one cancelled day of a repeating event disappears, the others stay", async () => {
  const events = await eventsBetween(ical(
    ["UID:rep@google.com", "SUMMARY:Standup", "DTSTART:20261102T080000Z", "DTEND:20261102T081500Z", "RRULE:FREQ=DAILY"],
    ["UID:rep@google.com", "SUMMARY:Standup", "RECURRENCE-ID:20261103T080000Z", "STATUS:CANCELLED", "DTSTART:20261103T080000Z", "DTEND:20261103T081500Z"],
  ), FROM, TO);
  assert.deepEqual(events.map(e => e.start.slice(0, 10)), ["2026-11-02", "2026-11-04"]);
});

test("the join link is found in the invite, and only for real meeting services", async () => {
  const events = await eventsBetween(ical(
    ["UID:a@google.com", "SUMMARY:Teams", "DESCRIPTION:Join here https://teams.microsoft.com/l/meetup-join/abc thanks", "DTSTART:20261103T100000Z", "DTEND:20261103T110000Z"],
    ["UID:b@google.com", "SUMMARY:Meet", "X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij", "DTSTART:20261103T110000Z", "DTEND:20261103T120000Z"],
    ["UID:c@google.com", "SUMMARY:Phish", "DESCRIPTION:Join https://zoom.us.evil.example/j/1", "DTSTART:20261103T120000Z", "DTEND:20261103T130000Z"],
    ["UID:d@google.com", "SUMMARY:Phish path", "DESCRIPTION:Join https://evil.example/zoom.us/j/1", "DTSTART:20261103T130000Z", "DTEND:20261103T140000Z"],
    ["UID:e@google.com", "SUMMARY:Phish name", "DESCRIPTION:Join https://evilzoom.us/j/1", "DTSTART:20261103T140000Z", "DTEND:20261103T150000Z"],
  ), FROM, TO);
  assert.equal(find(events, "Teams")[0].join, "https://teams.microsoft.com/l/meetup-join/abc");
  assert.equal(find(events, "Meet")[0].join, "https://meet.google.com/abc-defg-hij");
  for (const title of ["Phish", "Phish path", "Phish name"]) assert.equal(find(events, title)[0].join, "", title);
});

// Each of these starts Claude on the user's plan: global rules and memory would add about 9k tokens to every run
test("every helper module that starts Claude leaves global rules and memory out", () => {
  assert.equal(QUIET_ENV.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
  assert.equal(QUIET_ENV.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  // Only claude-runner.js (every one-off run) and claude-chat.js (the card's long-lived session) may start Claude Code:
  // anything else would skip the runner's failure reasons and the logged-out notice
  const root = new URL("../", import.meta.url);
  const starters = fs.readdirSync(root).filter(f => f.endsWith(".js") && /spawn\(\s*(CLAUDE_EXE|exe)\b/.test(fs.readFileSync(new URL(f, root), "utf8")));
  assert.deepEqual(starters.sort(), ["claude-chat.js", "claude-runner.js"]);
  for (const file of starters) assert.match(fs.readFileSync(new URL(file, root), "utf8"), /\.\.\.QUIET_ENV/, file);
});
