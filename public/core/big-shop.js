// The monthly big shop (option C of drafts/big-shop-draft.html): which day it is and what's on the list. Shared by the
// page (core/big-shop-list.js puts the list on the shopping list) and the helper (big-shop-booking.js books the time and
// sends the top-up pings), so both pick the same day. No imports, no DOM.
// The list below is an example: a month of basics, rounded up to what shops sell.
// Fresh things only get a week here; the rest of the month they come as top-ups.
export const GROUPS = ["FROZEN", "DRY", "FRIDGE", "FRUIT", "ONLINE"];
export const BIG_LIST = [
  ["Frozen vegetables · 4 kg", "FROZEN"], ["Frozen berries · 2 kg", "FROZEN"], ["Fish fillets · 2 kg", "FROZEN"],
  ["Pasta · 3 kg", "DRY"], ["Rice · 3 kg", "DRY"], ["Muesli · 2 kg", "DRY"], ["Tinned tomatoes · 10", "DRY"],
  ["Butter · 1 kg", "FRIDGE"],
];
export const TOPUP_LIST = [["Milk · 6 l", "FRIDGE"], ["Bread · 2", "FRIDGE"], ["Apples · 7", "FRUIT"]];
export const WHEY = ["Protein powder · 2 kg (online)", "ONLINE"];
const WHEY_DAYS = 54;            // 2 kg at one scoop a day
const WHEY_WARN_DAYS = 7;        // on the list and pinged this long before it runs out
export const TOPUP_EVERY = 7;           // days after the big shop: 7, 14, 21
export const TOPUPS = 3;
const LAST_SHOP_DATE = 12;              // no free day by the 12th: the first day that isn't a shift

const DAY = 864e5;
const pad = n => String(n).padStart(2, "0");
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = k => new Date(k + "T12:00:00");
export const addDays = (k, n) => key(new Date(+at(k) + n * DAY));
export const monthOf = k => k.slice(0, 7);
export const nextMonth = m => { const d = at(m + "-01"); d.setMonth(d.getMonth() + 1); return key(d).slice(0, 7); };
const inWeek = (k, weeks) => (weeks || []).some(w => w.start <= k && k < w.end);

// Easter Sunday (the Gregorian computus), for the Norwegian holidays when the shops are shut
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return key(new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1, 12));
}
export function shopsShut(k) {
  if (at(k).getDay() === 0 || ["01-01", "05-01", "05-17", "12-25", "12-26"].includes(k.slice(5))) return true;
  const e = easter(+k.slice(0, 4));
  return [-3, -2, 1, 39, 50].some(n => addDays(e, n) === k);
}

// The big shop's day in a month ("2027-01"): the first day that's free (not a shift, not the day home from one) and
// the shops are open; else the first open day that isn't a shift; else the first open day
export function shopDay(month, weeks = []) {
  const days = Array.from({ length: LAST_SHOP_DATE }, (_, i) => `${month}-${pad(i + 1)}`).filter(k => !shopsShut(k));
  return days.find(k => !inWeek(k, weeks) && !inWeek(addDays(k, -1), weeks)) || days.find(k => !inWeek(k, weeks)) || days[0];
}

// The coming big shop: this month's if it's today or later, else next month's
export function nextShopDay(today, weeks = []) {
  const d = shopDay(monthOf(today), weeks);
  return d >= today ? d : shopDay(nextMonth(monthOf(today)), weeks);
}

// When the whey runs out, from the day it was last bought
export const wheyDue = boughtDay => (boughtDay ? addDays(boughtDay, WHEY_DAYS - WHEY_WARN_DAYS) : null);
