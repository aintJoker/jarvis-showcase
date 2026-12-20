// The big shop's list (option C of drafts/big-shop-draft.html): the evening before the month's big shop (core/big-shop.js
// picks the day, the helper books it in the calendar), Jarvis puts the month's food on the shopping
// list, sorted by where it is in the shop; then a week of fresh things again 7, 14 and 21 days after.
// The whey goes on when the last bag is about to run out (54 days after a whey item was ticked bought).
// Things already on the list aren't added twice, and nothing is added after the day (missed it: next month).
// ⚙ → ROUTINES → Big shop list turns it off. state.bigShop: { off, added: { month }, topups: { day }, wheyAt, wheyListed }.
// No DOM here, so it can be tested under Node.
import { state, save, onChange, tallyDay } from "./store.js";
import { addItem } from "./shopping.js";
import { BIG_LIST, TOPUP_LIST, WHEY, TOPUPS, TOPUP_EVERY, shopDay, nextShopDay, monthOf, nextMonth, addDays, wheyDue } from "./big-shop.js";
import { addSetting } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, toggle, hint } from "./settings-ui.js";

const CHECK_MS = 30 * 60 * 1000;
const LATE_DAYS = 2;      // the PC was off: still add it up to this many days after
const bs = () => state.bigShop || {};
const setBs = change => { state.bigShop = { ...bs(), ...change }; save(); };

function put(list) {
  let n = 0;
  for (const [name, group] of list) {
    if (state.shopping.some(i => !i.done && i.name === name)) continue;
    try { addItem(name, { group, from: "bigshop" }); n++; } catch { /* full: the rest wait */ }
  }
  return n;
}
const within = (today, day) => today >= addDays(day, -1) && today <= addDays(day, LATE_DAYS);

// What's due today; returns how many things went on the list
export function checkBigShop(today = tallyDay()) {
  if (bs().off) return 0;
  // A whey item ticked bought: the clock starts again. The first run starts it, since the whey was just bought.
  const whey = state.shopping.find(i => i.done && i.name === WHEY[0]);
  if (!bs().wheyAt || (whey && bs().wheyAt !== today && bs().wheyListed === bs().wheyAt)) setBs({ wheyAt: today });
  let n = 0;
  for (const m of [monthOf(today), nextMonth(monthOf(today))]) {
    const day = shopDay(m, state.shiftWeeks);
    if (!bs().added?.[m] && within(today, day)) { n += put([...BIG_LIST, ...TOPUP_LIST]); setBs({ added: { ...bs().added, [m]: true } }); }
    for (let k = 1; k <= TOPUPS; k++) {
      const t = addDays(day, k * TOPUP_EVERY);
      if (bs().added?.[m] && !bs().topups?.[t] && within(today, t)) { n += put(TOPUP_LIST); setBs({ topups: { ...bs().topups, [t]: true } }); }
    }
  }
  if (today >= wheyDue(bs().wheyAt) && bs().wheyListed !== bs().wheyAt) { n += put([WHEY]); setBs({ wheyListed: bs().wheyAt }); }
  return n;
}

export function setupBigShop() {
  checkBigShop();
  let busy = false;
  onChange(() => { if (busy) return; busy = true; try { checkBigShop(); } finally { busy = false; } }); // a whey tick, a new shift week
  setInterval(checkBigShop, CHECK_MS);
  addSetting("routines", () => [
    row("Big shop list", toggle(!bs().off, on => { setBs({ off: !on }); refreshSettings("routines"); })),
    hint(`The evening before the month's big shop (${nextBig()}), the month's food goes on the shopping list; fresh things again every week.`),
  ]);
}
const nextBig = () => new Date(nextShopDay(tallyDay(), state.shiftWeeks) + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
