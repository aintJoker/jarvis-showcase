// "Tell me after" (public/core/routine-news.js): which routine receipts get a Core line and a toast
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { newsFor } from "../public/core/routine-news.js";

const NOW = Date.parse("2026-12-20T19:30:00");
const r = (id, routine, status = "done", ago = 60000) => ({ id, routine, status, at: NOW - ago, text: "x" });

test("only fresh, done receipts of the week plan and the inbox, once", () => {
  const receipts = [r("a", "weekplan"), r("b", "inbox"), r("c", "downloads"), r("d", "inbox", "failed"), r("e", "inbox", "done", 7 * 3600 * 1000)];
  assert.deepEqual(newsFor(receipts, [], NOW).map(x => x.id), ["a", "b"]);
  assert.deepEqual(newsFor(receipts, ["a"], NOW).map(x => x.id), ["b"]);
});
