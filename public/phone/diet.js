// The Diet card (option A of drafts/phone-diet-draft.html): four meals a day, ticked as you eat; protein and kcal
// fill up; a morning weigh-in with this week's average against last week's. The helper (phone-diet.js) keeps the ticks
// per waking day and nags about water every hour (nothing to log).
const MEALS = [ // an example menu: put your own plan here
  { id: "breakfast", name: "Breakfast", g: 20, kcal: 400, what: "Yoghurt with muesli and berries, and a slice of bread with cheese." },
  { id: "midday", name: "Midday", g: 20, kcal: 450, what: "A wrap with chicken and salad." },
  { id: "dinner", name: "Dinner", g: 40, kcal: 650, what: "Fish, potatoes and vegetables." },
  { id: "evening", name: "Evening", g: 15, kcal: 250, what: "Fruit and a glass of milk." },
];
const GOAL_G = MEALS.reduce((t, m) => t + m.g, 0), GOAL_KCAL = MEALS.reduce((t, m) => t + m.kcal, 0);
const PACE_FAST = -1.2, PACE_SLOW = -0.5; // kg a week, from the plan's "Pace and adjusting"

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const open = new Set(); // meals unfolded to show what's in them; only on this screen
let diet = null, toast = () => {};

async function send(body) {
  try {
    const r = await fetch("/phone/api/diet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok || !answer.ok) { toast(answer.error || "The PC refused that."); return; }
    diet = answer.diet;
  } catch { toast("Can't reach the PC."); }
  draw();
}

function mealRow(m) {
  const done = diet.done.includes(m.id);
  const row = el("div", "d-meal" + (done ? " done" : "") + (open.has(m.id) ? " open" : ""));
  const tick = el("button", "d-tick", done ? "✓" : "");
  tick.type = "button";
  tick.setAttribute("aria-label", (done ? "Untick " : "Tick ") + m.name);
  tick.onclick = () => send({ meal: m.id, done: !done });
  const x = el("button", "d-x");
  x.type = "button";
  x.append(el("b", null, m.name), el("small", null, open.has(m.id) ? "tap to fold" : "tap for what's in it"), el("span", "d-what", m.what));
  x.onclick = () => { open.has(m.id) ? open.delete(m.id) : open.add(m.id); draw(); };
  const n = el("div", "d-num");
  n.append(`${m.g} g`, el("br"), `${m.kcal} kcal`);
  row.append(tick, x, n);
  return row;
}

function trendLine() {
  const t = diet.trend, p = el("p", "d-trend");
  if (!t) { p.textContent = "Weigh in each morning: after the toilet, before food."; return p; }
  p.append(`7-DAY AVG ${t.avg.toFixed(1)} KG`);
  if (t.prev == null) { p.append(" · trend from next week"); return p; }
  const diff = Math.round((t.avg - t.prev) * 10) / 10, ok = diff <= PACE_SLOW && diff >= PACE_FAST;
  p.append(" · ", el("b", ok ? null : "warn", `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${Math.abs(diff).toFixed(1)} KG`), " vs last week",
    ok ? " · on pace" : diff < PACE_FAST ? " · too fast, a 2nd crispbread with the shake" : " · slow, drop the porridge sugar");
  return p;
}

function weighRow() {
  const wrap = el("div"), r = el("form", "d-row d-weigh");
  const input = el("input", "ph-input");
  input.inputMode = "decimal";
  input.placeholder = diet.weighs.find(w => w.day === diet.day) ? `${diet.weighs.find(w => w.day === diet.day).kg} kg` : "kg";
  input.setAttribute("aria-label", "This morning's weight in kg");
  const save = el("button", "btn ghost", "SAVE");
  r.onsubmit = e => {
    e.preventDefault();
    const kg = parseFloat(input.value.replace(",", "."));
    if (!(kg >= 40 && kg <= 250)) { input.value = ""; input.placeholder = "40–250"; return; }
    send({ kg });
  };
  r.append(el("span", "d-label", "WEIGH-IN"), input, save);
  wrap.append(r, trendLine());
  const list = diet.weighs.slice(-7);
  if (list.length > 1) {
    const spark = el("div", "d-spark"), kgs = list.map(w => w.kg), lo = Math.min(...kgs) - 0.5, hi = Math.max(...kgs);
    for (const w of list) {
      const bar = el("i");
      bar.style.height = 20 + (w.kg - lo) / Math.max(0.1, hi - lo) * 80 + "%";
      spark.append(bar);
    }
    wrap.append(spark);
  }
  return wrap;
}

function draw() {
  const card = $("dietCard");
  card.hidden = !diet;
  if (!diet) return;
  const eaten = MEALS.filter(m => diet.done.includes(m.id)), g = eaten.reduce((t, m) => t + m.g, 0), kcal = eaten.reduce((t, m) => t + m.kcal, 0);
  $("dietCount").textContent = `${g} / ${GOAL_G} G`;
  const bar = el("div", "d-bar"), fill = el("i");
  fill.style.width = Math.min(100, g / GOAL_G * 100) + "%";
  bar.append(fill);
  const sum = el("div", "d-sum"), k = el("span");
  k.append(el("b", null, String(kcal)), ` / ${GOAL_KCAL} KCAL`);
  sum.append(el("span", null, g < GOAL_G ? `${GOAL_G - g} G PROTEIN TO GO` : "PROTEIN DONE ✓"), k);
  const well = el("div", "well");
  well.append(...MEALS.map(mealRow));
  // Keep the weigh-in box if it's being typed in: a refresh every minute mustn't eat the number
  const typing = document.activeElement?.closest?.("#diet .d-weigh");
  if (typing) { $("diet").querySelector(".d-meals")?.replaceChildren(bar, sum, well); return; }
  const meals = el("div", "d-meals");
  meals.append(bar, sum, well);
  $("diet").replaceChildren(meals, weighRow());
}

export function renderDiet(data, helpers) {
  toast = helpers.toast;
  diet = data.diet || null;
  draw();
}

// The water push opens /phone/#diet
export function setupDietLinks() {
  const go = () => { $("dietCard").scrollIntoView({ behavior: "smooth", block: "start" }); if (location.hash === "#diet") history.replaceState(null, "", "/phone/"); };
  if (location.hash === "#diet") setTimeout(go, 300);
  addEventListener("hashchange", () => { if (location.hash === "#diet") go(); });
  navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open === "diet") go(); });
}
