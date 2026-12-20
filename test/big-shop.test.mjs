// The monthly big shop: the day (public/core/big-shop.js), the list it puts on the shopping list (big-shop-list.js)
// and the helper's booking and pings (big-shop-booking.js). A stand-in replaces Claude, so nothing reaches Google.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { shopDay, nextShopDay, shopsShut, BIG_LIST, TOPUP_LIST, WHEY, wheyDue } = await import("../public/core/big-shop.js");
const { checkBigShop } = await import("../public/core/big-shop-list.js");
const { setBought } = await import("../public/core/shopping.js");
const { state } = await import("../public/core/store.js");
const require = createRequire(import.meta.url);
const { createBigShopBooking, pingsFor, WORDS, MARK, ready } = require("../big-shop-booking.js");
await ready;

const WEEKS = [{ start: "2026-12-28", end: "2027-01-04" }]; // nights to 4 Jan; 4 Jan is the day home
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-bigshop-")), "big-shop.json");
const reset = () => { state.shopping = []; state.bigShop = undefined; state.shiftWeeks = []; };

test("the day: the first free day the shops are open, not a shift and not the day home from one", () => {
  assert.equal(shopDay("2027-01", []), "2027-01-02", "1 Jan is shut");
  assert.equal(shopDay("2027-01", WEEKS), "2027-01-05");
  assert.equal(shopDay("2027-08", []), "2027-08-02", "1 Aug 2027 is a Sunday");
  assert.ok(shopsShut("2027-03-26") && shopsShut("2027-03-29") && shopsShut("2027-05-17"), "Easter and 17 May");
  assert.equal(nextShopDay("2027-01-02", []), "2027-01-02");
  assert.equal(nextShopDay("2027-01-03", []), "2027-02-01");
  assert.equal(shopDay("2027-01", [{ start: "2026-12-30", end: "2027-01-20" }]), "2027-01-02", "no free day by the 12th: the first open one");
});

test("the evening before, the month's food goes on the list once, with its groups; not when it's too late or off", () => {
  reset();
  assert.equal(checkBigShop("2026-12-31"), 0, "two days before: nothing");
  assert.equal(checkBigShop("2027-01-01"), BIG_LIST.length + TOPUP_LIST.length);
  assert.deepEqual(state.shopping[0], { ...state.shopping[0], name: BIG_LIST[0][0], group: "FROZEN", from: "bigshop" });
  assert.equal(checkBigShop("2027-01-02"), 0, "once a month");
  reset();
  state.shopping = [{ id: 1, name: BIG_LIST[0][0], done: false }];
  assert.equal(checkBigShop("2027-01-02"), BIG_LIST.length + TOPUP_LIST.length - 1, "already on the list: not twice");
  reset();
  assert.equal(checkBigShop("2027-01-05"), 0, "three days late: missed, next month");
  reset();
  state.bigShop = { off: true };
  assert.equal(checkBigShop("2027-01-01"), 0, "switched off");
});

test("fresh things again 7, 14 and 21 days after", () => {
  reset();
  checkBigShop("2027-01-01");
  state.shopping = [];
  assert.equal(checkBigShop("2027-01-08"), TOPUP_LIST.length, "the day before the first top-up");
  assert.equal(checkBigShop("2027-01-09"), 0, "once");
  assert.equal(checkBigShop("2027-01-16"), 0, "only fresh things still open aren't added again");
  state.shopping = [];
  assert.equal(checkBigShop("2027-01-23"), TOPUP_LIST.length);
});

test("the whey: on the list a week before it runs out; ticking it bought starts the clock again", () => {
  reset();
  checkBigShop("2026-12-18");
  assert.equal(state.bigShop.wheyAt, "2026-12-18", "the first run: just bought");
  assert.equal(wheyDue("2026-12-18"), "2027-02-03");
  state.shopping = [];
  checkBigShop("2027-02-03");
  const whey = state.shopping.find(i => i.name === WHEY[0]);
  assert.equal(whey.group, "ONLINE");
  setBought(whey.id, true);
  checkBigShop("2027-02-05");
  assert.equal(state.bigShop.wheyAt, "2027-02-05");
  setBought(whey.id, false);
  assert.equal(state.shopping.find(i => i.id === whey.id).group, "ONLINE", "unticking keeps the group");
});

test("the booking: a week ahead, once, an hour in the first free slot, only once the dashboard has sent its weeks", async () => {
  const file = tmp(); let now = new Date("2026-12-25T12:00:00"), weeks = null;
  const events = [{ title: "Gym", start: new Date("2027-01-02T11:00:00").toISOString(), end: new Date("2027-01-02T12:30:00").toISOString(), allDay: false }];
  const mk = () => createBigShopBooking({ file, getWeeks: () => weeks, getEvents: async () => events, now: () => now });
  const b = mk();
  assert.deepEqual(await b.routine.plan(), [], "no weeks yet");
  weeks = [];
  assert.deepEqual(await b.routine.plan(), [], "more than a week ahead");
  now = new Date("2026-12-26T12:00:00");
  const [a] = await b.routine.plan();
  assert.deepEqual(a.data.blocks, [{ day: "2027-01-02", summary: `${MARK} Big shop`, startTime: "2027-01-02T12:30:00", endTime: "2027-01-02T13:30:00" }]);
  assert.match(a.text, /Sat 2 Jan, 12:30/);
  assert.deepEqual(await b.routine.plan(), [], "once");
  assert.deepEqual(await mk().routine.plan(), [], "remembered across restarts");
});

test("apply and undo go through the calendar writer with the 🛒 mark", async () => {
  let wrote = null, undone = null;
  const b = createBigShopBooking({ file: tmp(), getWeeks: () => [], getEvents: async () => [],
    write: async (blocks, log, run, opts) => { wrote = opts; return { ok: true, ids: ["e1"] }; },
    undo: async (ids, log, run, opts) => { undone = [ids, opts.mark]; return { ok: true }; } });
  const r = await b.routine.apply({ blocks: [] });
  assert.equal(wrote.label, "big shop");
  await b.routine.undo(r.undo);
  assert.deepEqual(undone, [["e1"], MARK]);
});

test("pings: the shop's morning, each top-up day and the whey, once each, never while asleep or at work", async () => {
  assert.deepEqual(pingsFor("2027-01-02", [], null), ["shop"]);
  assert.deepEqual(pingsFor("2027-01-23", [], "2027-01-23"), ["topup", "whey"]);
  assert.deepEqual(pingsFor("2027-01-10", [], null), []);
  let now = new Date("2027-01-02T09:00:00"); const sent = [];
  const b = createBigShopBooking({ file: tmp(), getWeeks: () => [], getEvents: async () => [], now: () => now });
  const snap = { bigShop: { wheyDue: null }, shift: { phase: "AWAKE", weeks: [] } };
  const push = m => sent.push(m.body);
  await b.tick({ snapshot: snap, push });
  assert.equal(sent.length, 0, "before 10:00");
  now = new Date("2027-01-02T10:30:00");
  await b.tick({ snapshot: { ...snap, shift: { phase: "ASLEEP", weeks: [] } }, push });
  await b.tick({ snapshot: { ...snap, bigShop: null }, push });
  assert.equal(sent.length, 0, "asleep, or the list switched off");
  await b.tick({ snapshot: snap, push });
  await b.tick({ snapshot: snap, push });
  assert.deepEqual(sent, [WORDS.shop], "once, and only the fixed words");
});
