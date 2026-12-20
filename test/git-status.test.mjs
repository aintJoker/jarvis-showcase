// The git lamp's rules (git-status.js): parsing porcelain output, the colours, and what the phone may see
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { parseStatus, lamp, createGitStatus } = createRequire(import.meta.url)("../git-status.js");

const HOUR = 3600e3, DAY = 24 * HOUR, NOW = Date.parse("2026-12-17T12:00:00Z");

test("parses the branch line, ahead/behind and file codes", () => {
  const s = parseStatus("## main...origin/main [ahead 2, behind 1]\n M server.js\n?? drafts/x.html\nR  old.js -> new.js\n");
  assert.equal(s.branch, "main");
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.deepEqual(s.files, [[" M", "server.js"], ["??", "drafts/x.html"], ["R ", "new.js"]]);
});

test("green when clean, pushed and recent", () => {
  assert.equal(lamp({ last: NOW - 2 * HOUR }, NOW).level, "ok");
});

test("amber for waiting files, unpushed commits or two quiet days", () => {
  assert.equal(lamp({ files: [[" M", "a"]], dirtySince: NOW - HOUR, last: NOW - HOUR }, NOW).level, "warn");
  assert.equal(lamp({ ahead: 2, last: NOW - HOUR }, NOW).short, "↑2");
  assert.equal(lamp({ last: NOW - 3 * DAY }, NOW).level, "warn");
});

test("red after a day of waiting files or five quiet days, and only then a nag", () => {
  const waited = lamp({ files: [[" M", "a"], ["??", "b"]], dirtySince: NOW - 27 * HOUR, last: NOW - 30 * HOUR }, NOW);
  assert.equal(waited.level, "hot");
  assert.match(waited.say, /27 hours, Meatbag/);
  assert.equal(lamp({ last: NOW - 6 * DAY }, NOW).nag, true);
  assert.equal(lamp({ files: [[" M", "a"]], dirtySince: NOW - HOUR, last: NOW - HOUR }, NOW).nag, false);
});

test("the phone gets no file names or commit message, and git is read once a minute", async () => {
  let calls = 0;
  const run = async args => { calls++; return args[0] === "status" ? "## main\n M secret-plan.js\n" : `${Math.floor((NOW - HOUR) / 1000)}\tfeat: private thing`; };
  const g = createGitStatus({ cwd: "C:/nowhere", run, now: () => NOW });
  const phone = await g.phoneView();
  assert.deepEqual(Object.keys(phone).sort(), ["last", "level", "line", "nag", "say"]);
  assert.doesNotMatch(JSON.stringify(phone), /secret-plan|private thing/);
  await g.view();
  assert.equal(calls, 2);
});

test("no git: an error, and nothing for the phone", async () => {
  const g = createGitStatus({ run: async () => null });
  assert.ok((await g.view()).error);
  assert.equal(await g.phoneView(), null);
});
