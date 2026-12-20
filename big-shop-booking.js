// The monthly big shop's helper side (option C of drafts/big-shop-draft.html). Two jobs:
//   - A routine (routines.js, starts off like every routine): a week before the month's big shop it books "🛒 Big shop"
//     in Google Calendar, an hour in the first free slot of the day. The day is picked by public/core/big-shop.js from
//     the work weeks, the same rule the page uses to put the list on the shopping list the evening before. The booking
//     goes through week-plan.js's writer: Claude gets only create_event, every create is checked against the block, and
//     UNDO only deletes the ids this made, after checking the title still starts with 🛒.
//   - Pings on the phone, while the list is switched on (the page says so in its snapshot): the big shop's morning,
//     each top-up day (7, 14, 21 days after) and when the whey is about to run out. Only the fixed WORDS go out.
// A test copy never writes and never pushes (server.js).
const fs = require("fs");
const { localDay, writeJsonAtomic } = require("./paths");
const { freeSlot, keyAt, claudeWrite, claudeUndo } = require("./week-plan");

const MARK = "🛒";
const OPTS = { mark: MARK, description: "Booked by Jarvis (monthly big shop). UNDO in the dashboard's LOG card takes it out.", label: "big shop" };
const BOOK_AHEAD_DAYS = 7;
const SHOP_MIN = 60, SHOP_FROM_H = 11, SHOP_TO_H = 19;   // an hour between 11 and 19 (shops shut around 21–22)
const EVERY_MS = 30 * 60 * 1000;
const PING_FROM_H = { shop: 10, topup: 12, whey: 12 };
const QUIET_PHASES = new Set(["ASLEEP", "NAP", "AT WORK"]); // public/core/shift.js
const KEEP_DAYS = 60;
const WORDS = {
  shop: "Big shop day. The list is on your phone, sorted by aisle. Go, Meatbag.",
  topup: "Top-up day: the fresh things are on the list, Bro.",
  whey: "Protein powder runs out in about a week, Dude. Order more.",
};

let shop = null; // public/core/big-shop.js, loaded once (an ES module)
const ready = import("./public/core/big-shop.js").then(m => { shop = m; });
const prettyDay = (day, min) => `${new Date(day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${keyAt(day, min).slice(11, 16)}`;

// What to ping today ("shop" | "topup" | "whey"), by the day's key, or [] — pure, for the tests
function pingsFor(today, weeks, wheyDue) {
  const out = [];
  for (const m of [shop.monthOf(shop.addDays(today, -28)), shop.monthOf(today)]) {
    const day = shop.shopDay(m, weeks);
    if (day === today) out.push("shop");
    for (let k = 1; k <= shop.TOPUPS; k++) if (shop.addDays(day, k * shop.TOPUP_EVERY) === today) out.push("topup");
  }
  if (wheyDue === today) out.push("whey");
  return [...new Set(out)];
}

// getWeeks() → the work weeks from the dashboard's snapshot, or null before it has sent one. getEvents(from, to) → events.
function createBigShopBooking({ file, getWeeks, getEvents, log = () => {}, now = () => new Date(), write = claudeWrite, undo = claudeUndo, readOnly = false }) {
  let data = { booked: {}, sent: {} };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* first month */ }
  const persist = () => { if (!readOnly) writeJsonAtomic(file, data); };

  async function plan() {
    await ready;
    const weeks = getWeeks();
    if (!weeks) return []; // the dashboard hasn't said yet
    const today = localDay(now()), day = shop.nextShopDay(today, weeks), month = shop.monthOf(day);
    if (data.booked[month] || today < shop.addDays(day, -BOOK_AHEAD_DAYS)) return [];
    const events = (await getEvents(day, shop.addDays(day, 1))).filter(e => !e.allDay && localDay(new Date(e.start)) === day);
    data.booked = { ...data.booked, [month]: day };
    persist();
    const m = freeSlot(day, SHOP_FROM_H * 60, SHOP_TO_H * 60, events, SHOP_MIN);
    if (m === null) { log(`big shop: no free hour on ${day}`); return []; }
    const block = { day, summary: `${MARK} Big shop`, startTime: keyAt(day, m), endTime: keyAt(day, m + SHOP_MIN) };
    return [{ key: `bigshop-${day}`, text: `Big shop ${prettyDay(day, m)} in your calendar. The list lands on your phone the evening before.`, data: { blocks: [block] } }];
  }

  async function apply({ blocks }) {
    const r = await write(blocks, log, undefined, OPTS);
    return r.ok ? { ok: true, undo: { ids: r.ids } } : { ok: false, error: r.error };
  }

  // The phone pings: once each, while awake
  async function tick({ snapshot, push }) {
    await ready;
    if (!snapshot?.bigShop) return; // the list is off (or no snapshot yet)
    const t = now(), today = localDay(t), weeks = snapshot.shift?.weeks || [];
    if (QUIET_PHASES.has(snapshot.shift?.phase)) return;
    for (const kind of pingsFor(today, weeks, snapshot.bigShop.wheyDue)) {
      const key = `${kind}-${today}`;
      if (data.sent[key] || t.getHours() < PING_FROM_H[kind]) continue;
      const cutoff = shop.addDays(today, -KEEP_DAYS);
      data.sent = { ...Object.fromEntries(Object.entries(data.sent).filter(([k]) => k.slice(-10) >= cutoff)), [key]: true };
      persist();
      await push({ title: "Jarvis", tag: "bigshop", url: "/phone/", body: WORDS[kind] });
    }
  }

  return {
    tick,
    routine: { id: "bigshop", name: "Monthly big shop", everyMs: EVERY_MS, plan, apply, undo: ({ ids }) => undo(ids, log, undefined, OPTS),
      about: "A week before the month's big shop (your first free day of the month): an hour for it in Google Calendar. UNDO takes it out." },
  };
}

module.exports = { createBigShopBooking, pingsFor, WORDS, MARK, ready };
