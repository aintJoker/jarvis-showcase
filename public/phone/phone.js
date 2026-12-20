// The phone page: the pairing screen, then Today from /phone/api/today. Tasks can be ticked, swiped left to delete
// (into RECENTLY DELETED until the day ends, option A of drafts/phone-step2-draft.html); the bar sorts what you type into
// a task, the shopping list or the notes pad (sorter.js, option A of drafts/phone-shopping-draft.html);
// 💊 doses can be ticked; the workout shows today's moves with how-to cards (figures.js, exercises.js). Every tap names a task by its id and goes through the PC's command layer (/phone/api/do).
// All text from the calendar and tasks is set with textContent: it's outside text.
import { sortInput, LEARN_MAX_CHARS, KINDS } from "/phone/sorter.js";
import { EXERCISES, findExercise } from "/phone/exercises.js";
import { figure, viewer } from "/phone/figures.js";
import { setupReps } from "/phone/reps.js";
import { renderNags, setupNagLinks } from "/phone/nags.js";
import { setupDaily } from "/phone/daily.js";
import { renderCheckin, renderPromise, setupCheckinLinks } from "/phone/checkin.js";
import { renderDiet, setupDietLinks } from "/phone/diet.js";

const REFRESH_MS = 60 * 1000;      // while the page is on screen
const AFTER_TAP_MS = 1200;         // the dashboard sends its new task list about this soon after a change
const TOAST_MS = 3500, UNDO_TOAST_MS = 10000;
const CLEAR_MS = 7000;             // a ticked task leaves the list after this, like on the PC (core/task-done.js)
const SWIPE_OPEN = -110, SWIPE_MIN = 8;
const NICKS = ["Sir", "Dude", "Bro", "Coolguy", "Meatbag"];
const MEDICINE = "💊", WORKOUT = "🏃";
const WEATHER = [ // Open-Meteo weather codes → a word or two
  [0, "clear"], [3, "cloudy"], [48, "fog"], [57, "drizzle"], [67, "rain"], [77, "snow"], [82, "showers"], [86, "snow showers"], [99, "thunder"],
];

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const hm = d => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayKey = d => d.toLocaleDateString("sv-SE");
const post = (url, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });

let timer = null, soon = null, last = null, binOpen = false, drainTimer = null;
// task id → { at, task, index }: ticked here, so it stays (draining) for CLEAR_MS like on the PC, even after the PC's
// fresh list has already left it out
const ticked = new Map();

function setLamp(text, mode) {
  const lamp = $("lamp");
  lamp.textContent = text;
  lamp.className = "ph-lamp" + (mode ? " " + mode : "");
}

function show(view) {
  $("pair").hidden = view !== "pair";
  $("today").hidden = view !== "today";
  $("bar").hidden = view !== "today";
}

// ---- toast with UNDO ----
let toastTimer = null;
// alts: [{ label, fn }] — the bar's "wrong guess?" buttons
function toast(text, undo, alts = []) {
  const t = $("toast"), b = $("toastUndo");
  $("toastText").textContent = text;
  $("toastAlts").replaceChildren(...alts.map(({ label, fn }) => {
    const alt = el("button", null, label);
    alt.type = "button";
    alt.onclick = () => { t.classList.remove("show"); fn(); };
    return alt;
  }));
  b.hidden = !undo;
  b.onclick = () => { t.classList.remove("show"); undo?.(); };
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), undo ? UNDO_TOAST_MS : TOAST_MS);
}

// ---- talking to the PC ----
// One tap → one command on the PC. Resolves to the PC's answer, or shows why it didn't happen and resolves null.
async function act(body) {
  try {
    const r = await post("/phone/api/do", body);
    if (r.status === 401) { showPair("This phone was removed on the PC. Pair it again."); return null; }
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) { toast(answer.error || "The PC refused that."); return null; }
    if (answer.status === "queued") { toast(answer.note); return answer; }
    if (answer.status !== "done") { toast(answer.note || "That didn't work."); return null; }
    return answer;
  } catch { setLamp("PC OFFLINE", "bad"); toast("Can't reach the PC."); return null; }
  finally { refreshSoon(); }
}
function refreshSoon() { clearTimeout(soon); soon = setTimeout(refresh, AFTER_TAP_MS); }

// ---- pairing ----
function showPair(error) {
  show("pair");
  setLamp("NOT PAIRED", "bad");
  // Safari and the Home Screen app keep separate cookies on iPhone, so pair where you'll use it
  $("installTip").hidden = !(navigator.standalone === false && /iPhone|iPad/.test(navigator.userAgent));
  $("pairError").hidden = !error;
  $("pairError").textContent = error || "";
}

$("pairForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const r = await post("/phone/api/pair", { code: $("code").value, name: $("name").value });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) return showPair(answer.error || "That didn't work.");
    start();
  } catch { showPair("Can't reach the PC. Is Tailscale on?"); }
});

$("unpair").addEventListener("click", async () => {
  if (!confirm("Forget this phone? You'll need a new code from the PC to pair it again.")) return;
  await post("/phone/api/unpair", {}).catch(() => {});
  location.reload();
});

// ---- the bar: Jarvis sorts it (sorter.js: what you taught it, then a word list), and a wrong guess is one tap ----
const PLACES = {
  task: { add: text => ({ action: "add", name: text }), undo: id => ({ action: "task.unadd", id }), label: "TASK", said: "✓ Task" },
  shop: { add: text => ({ action: "shop.add", name: text }), undo: id => ({ action: "shop.remove", id }), label: "SHOP", said: "🛒 Shopping" },
  note: { add: text => ({ action: "note.add", text }), undo: id => ({ action: "note.remove", id }), label: "NOTE", said: "✎ Notes" },
  bday: { add: text => ({ action: "person.add", text }), said: "🎂 Birthday" }, // no ref back, so no undo or moves: fix it on the PC
  idea: { add: text => ({ action: "person.idea", text }), said: "🎁 Gift idea" },
};

async function put(kind, text, raw, why) {
  const answer = await act(PLACES[kind].add(text));
  if (answer?.status !== "done") return;
  const ref = answer.ref;
  const undo = ref ? () => act(PLACES[kind].undo(ref)) : null;
  // Wrong place? Take it back, put it where you meant, and learn the word you typed (short ones only)
  const alts = KINDS.filter(k => k !== kind).map(k => ({
    label: PLACES[k].label,
    fn: async () => {
      if (ref) await act(PLACES[kind].undo(ref));
      if (raw.length <= LEARN_MAX_CHARS) act({ action: `learn.${k}`, name: raw });
      put(k, k === "note" || k === kind ? text : raw, raw, "learned");
    },
  }));
  toast(`${PLACES[kind].said}: ${text}${why ? ` (${why})` : ""}`, undo, ref ? alts : []);
}

$("bar").addEventListener("submit", e => {
  e.preventDefault();
  const raw = $("say").value.trim();
  if (!raw) return;
  $("say").value = "";
  showSend();
  $("say").focus(); // a tap on ➤ would otherwise close the keyboard before the next item
  const { kind, text, why } = sortInput(raw, last?.learned || {});
  put(kind, text, raw, why);
});

// The mic key turns into ➤ SEND while there's text, and back into the (not yet working) mic when the field is empty.
function showSend() {
  const btn = $("act"), ready = $("say").value.trim() !== "";
  btn.classList.toggle("send", ready);
  btn.type = ready ? "submit" : "button";
  btn.disabled = !ready;
  btn.textContent = ready ? "➤" : "●";
  btn.setAttribute("aria-label", ready ? "Send" : "Talk (coming later)");
}
$("say").addEventListener("input", showSend);

// ---- the shopping list: tick = bought (gone after CLEAR_MS, like a task), swipe left to take it off ----
const bought = new Map(); // id → { at, item, index }
function shopRow(item) {
  const wrap = el("div", "ph-swipe");
  const del = el("button", "ph-behind", "REMOVE");
  del.type = "button";
  del.onclick = () => removeShop(item);
  const row = el("div", "ph-row");
  const doneAt = bought.get(item.id)?.at;
  if (doneAt) row.classList.add("done");
  row.append(el("span", "ph-x", item.name));
  const tick = el("button", "ph-tick" + (doneAt ? " on" : ""));
  tick.type = "button";
  tick.setAttribute("aria-label", doneAt ? "Not bought" : "Bought");
  tick.onclick = () => (doneAt ? unbuy(item) : buy(item));
  row.append(tick);
  if (doneAt) {
    const drain = el("div", "ph-drain");
    drain.style.animationDuration = CLEAR_MS + "ms";
    drain.style.animationDelay = -(Date.now() - doneAt) + "ms";
    row.append(drain);
  }
  swipeable(row);
  wrap.append(del, row);
  return wrap;
}
async function buy(item) {
  bought.set(item.id, { at: Date.now(), item, index: (last?.shopping || []).findIndex(x => x.id === item.id) });
  render(last);
  const answer = await act({ action: "shop.tick", id: item.id });
  if (!answer) { bought.delete(item.id); render(last); return; }
  toast(`Bought: ${item.name}`, () => unbuy(item));
}
async function unbuy(item) {
  bought.delete(item.id);
  render(last);
  await act({ action: "shop.untick", id: item.id });
}
async function removeShop(item) {
  if (last?.shopping) last.shopping = last.shopping.filter(x => x.id !== item.id);
  render(last);
  const answer = await act({ action: "shop.remove", id: item.id });
  if (answer?.status === "done") toast(`Took ${item.name} off the list`, () => act({ action: "shop.add", name: item.name }));
}
function renderShop(data) {
  for (const [id, { at: when }] of bought) if (Date.now() - when > CLEAR_MS) bought.delete(id);
  const items = Array.isArray(data.shopping) ? [...data.shopping] : [];
  for (const { item, index } of bought.values()) {
    if (!items.some(x => x.id === item.id)) items.splice(index < 0 ? items.length : Math.min(index, items.length), 0, item);
  }
  $("shopCard").hidden = !items.length && !storeMode;
  $("storeBtn").textContent = storeMode ? "DONE SHOPPING" : "AT THE STORE";
  renderDue(data);
  // The big shop's things come in groups, by where they are in the shop (core/big-shop.js); yours stay on top
  const order = ["", "FROZEN", "DRY", "FRIDGE", "FRUIT", "ONLINE"], groupOf = i => (order.includes(i.group) ? i.group : "");
  const boxes = order.map(g => [g, items.filter(i => groupOf(i) === g)]).filter(([, list]) => list.length).flatMap(([g, list]) => {
    const box = el("div", "well");
    box.append(...list.map(shopRow));
    return g ? [el("div", "ph-grp", g), box] : [box];
  });
  $("shop").replaceChildren(...boxes);
  const open = items.filter(i => !bought.has(i.id)).length;
  $("shopCount").textContent = open ? `${open} TO BUY` : "";
  if (bought.size) { clearTimeout(boughtTimer); boughtTimer = setTimeout(() => render(last), CLEAR_MS); }
}
let boughtTimer = null;

// ---- shopping mode (drafts/phone-more-draft.html, A): AT THE STORE leaves only the list, big, and asks about the usual
// items that are due (Teach Jarvis's ASK routines, core/teach.js) ----
let storeMode = false;
const answeredDue = new Set();
$("storeBtn").addEventListener("click", () => {
  storeMode = !storeMode;
  document.body.classList.toggle("ph-store", storeMode);
  scrollTo(0, 0);
  if (last) render(last);
});
function renderDue(data) {
  for (const n of answeredDue) if (!(data.shopDue || []).includes(n)) answeredDue.delete(n); // due again next time
  const names = storeMode ? (data.shopDue || []).filter(n => !answeredDue.has(n)) : [];
  $("shopDue").replaceChildren(...names.map(name => {
    const box = el("div", "well ph-due"), keys = el("div", "ph-mkeys");
    const answer = action => async () => {
      keys.querySelectorAll("button").forEach(b => { b.disabled = true; });
      const a = await act({ action, name });
      if (!a) return keys.querySelectorAll("button").forEach(b => { b.disabled = false; }); // failed: ask again
      answeredDue.add(name);
      toast(a.note);
      refresh();
    };
    keys.append(button(`ADD ${name.toUpperCase()}`, "btn", answer("teach.add")), button("NOT TODAY", "btn ghost", answer("teach.skip")));
    box.append(el("p", "ph-mtext", `You usually buy ${name} about now. Add it, Bro?`), keys);
    return box;
  }));
}

// ---- money glance (drafts/phone-more-draft.html, C): only when ⚙ → private → money on the phone is ON on the PC ----
function renderMoney(data) {
  const m = data.money;
  $("moneyCard").hidden = !m;
  if (!m) return;
  $("moneyTotal").textContent = `${m.total} kr / month · ${m.count} subscription${m.count === 1 ? "" : "s"}`;
  $("moneyNext").hidden = !m.next;
  if (m.next) $("moneyNext").textContent = `Next yearly: ${m.next.name} renews in ${m.next.daysLeft} days.`;
}

// ---- the secret shelf: double-tap TASKS, like on the PC. Fetched only when opened, never kept in today's data,
// and locked again after SHELF_OPEN_MS or as soon as the app goes to the background ----
const DOUBLE_TAP_MS = 400;
const SHELF_OPEN_MS = 2 * 60 * 1000;
let shelfOpen = false, shelfTimer = null, lastTitleTap = 0;
const shelfTicked = new Set();

$("tasksTitle").addEventListener("click", () => {
  const now = Date.now();
  if (now - lastTitleTap < DOUBLE_TAP_MS) { lastTitleTap = 0; shelfOpen ? closeShelf() : openShelf(); }
  else lastTitleTap = now;
});
async function openShelf() {
  shelfOpen = true;
  clearTimeout(shelfTimer);
  shelfTimer = setTimeout(closeShelf, SHELF_OPEN_MS);
  await loadShelf();
}
function closeShelf() {
  shelfOpen = false;
  clearTimeout(shelfTimer);
  shelfTicked.clear();
  $("shelf").hidden = true;
  $("shelf").replaceChildren(); // nothing secret left in the page while it's shut
}
async function loadShelf() {
  if (!shelfOpen) return;
  try {
    const r = await fetch("/phone/api/secret", { credentials: "same-origin", cache: "no-store" });
    if (r.status === 401) return showPair("This phone was removed on the PC. Pair it again.");
    if (!r.ok) throw new Error();
    if (shelfOpen) renderShelf((await r.json()).tasks || []);
  } catch { toast("Couldn't open the shelf."); }
}
function renderShelf(list) {
  const box = $("shelf");
  const head = el("div", "ph-shelf-head");
  const lock = el("button", null, "LOCK");
  lock.type = "button";
  lock.onclick = closeShelf;
  head.append(el("span", null, `SECRET · ${list.length}`), lock);
  const well = el("div", "well");
  fill(well, list.map(t => {
    const row = el("div", "ph-row" + (shelfTicked.has(t.id) ? " done" : ""));
    const tick = el("button", "ph-tick" + (shelfTicked.has(t.id) ? " on" : ""));
    tick.type = "button";
    tick.setAttribute("aria-label", shelfTicked.has(t.id) ? "Untick" : "Tick off");
    tick.onclick = () => tickSecret(t, list);
    row.append(el("span", "ph-x", t.name), tick);
    return row;
  }), "No secret tasks. 🔒 on a task on the PC puts it here.");
  box.replaceChildren(head, well);
  box.hidden = false;
}
async function tickSecret(t, list) {
  const undo = shelfTicked.has(t.id);
  undo ? shelfTicked.delete(t.id) : shelfTicked.add(t.id);
  renderShelf(list);
  const answer = await act({ action: undo ? "untick" : "tick", id: t.id });
  if (!answer) { undo ? shelfTicked.add(t.id) : shelfTicked.delete(t.id); renderShelf(list); return; }
  if (!undo) toast("Ticked a secret task", () => tickSecret(t, list)); // the toast never says which
}

// ---- today ----
const at = s => new Date(s);
// All-day events start at local midnight, which is the day before in UTC: compare local dates, never the ISO text
const onDay = (e, key) => e.allDay ? dayKey(at(e.start)) <= key && key < dayKey(at(e.end)) : dayKey(at(e.start)) === key;
const kindOf = e => { const t = String(e.title ?? "").trim(); return t.startsWith(MEDICINE) ? "meds" : t.startsWith(WORKOUT) ? "work" : "other"; };

function eventRow(e, now) {
  const row = el("div", "ph-row");
  const start = at(e.start), end = at(e.end);
  if (!e.allDay && end <= now) row.classList.add("past");
  if (!e.allDay && start <= now && now < end) row.classList.add("now");
  row.append(el("span", "ph-t", e.allDay ? "ALL DAY" : hm(start)));
  const x = el("span", "ph-x", e.title);
  const detail = [e.allDay ? "" : `${hm(start)}–${hm(end)}`, e.location].filter(Boolean).join(" · ");
  if (detail) x.append(el("small", null, detail));
  row.append(x);
  return row;
}

// A dose with a ✓: one line per dose in the PC's medicine log. The calendar itself isn't changed.
function medRow(e, now) {
  const row = eventRow(e, now);
  row.classList.remove("past");
  const x = row.querySelector(".ph-x");
  const note = el("small", e.taken ? "ph-taken" : null, e.taken ? `Taken ${hm(at(e.taken))}` : "Not taken yet");
  const detail = x.querySelector("small"); // the dose's taken line replaces its time span
  if (detail) detail.replaceWith(note); else x.append(note);
  row.classList.toggle("done", !!e.taken);
  const tick = el("button", "ph-tick" + (e.taken ? " on" : ""));
  tick.type = "button";
  tick.setAttribute("aria-label", e.taken ? "Not taken after all" : "Taken");
  tick.onclick = () => setTaken(e, !e.taken);
  row.append(tick);
  return row;
}
async function setTaken(e, taken) {
  const before = e.taken;
  e.taken = taken ? new Date().toISOString() : null;
  render(last);
  try {
    const r = await post("/phone/api/med", { title: e.title, start: e.start, taken });
    if (!r.ok) throw new Error();
    if (taken) toast(`Logged: ${e.title.replace(MEDICINE, "").trim().split(" +")[0]} at ${hm(new Date())}`, () => setTaken(e, false));
  } catch { e.taken = before; render(last); toast("Couldn't log it on the PC."); }
}

// ---- today's workout: the program the morning routine wrote into the 🏃 event (workout-program.js on the PC). Each
// move that's one of the 30 gets its figure and an arrow that opens its card: how, why, an easier version. ----
function renderProgram(program) {
  $("workSub").hidden = !program.title;
  $("workSub").textContent = program.title || "";
  const moves = (program.moves || []).map(m => ({ ...m, key: findExercise(m) }));
  const known = moves.filter(m => m.key);
  const box = el("div", "well");
  if (program.warmup) { const p = el("div", "ph-part", "WARM-UP"); p.append(el("small", null, program.warmup)); box.append(p); }
  box.append(el("div", "ph-part", program.rest ? "MOVES · " + program.rest.replace(/\.$/, "").toUpperCase() : "MOVES"));
  for (const m of moves) {
    const row = el("button", "ph-move");
    row.type = "button";
    if (m.key) row.append(figure(m.key));
    const x = el("span", "ph-x", m.name);
    x.append(el("small", null, m.reps));
    row.append(x);
    if (m.key) {
      row.append(el("span", "ph-arrow"));
      row.setAttribute("aria-label", `${m.name}, ${m.reps}: how to do it`);
      row.onclick = () => openMove(known, known.indexOf(m));
    } else row.disabled = true; // not one of the 30: no card to show
    box.append(row);
  }
  if (program.cooldown) { const p = el("div", "ph-part", "COOL-DOWN"); p.append(el("small", null, program.cooldown)); box.append(p); }
  $("work").replaceChildren(box);
  $("workBad").hidden = !program.badDay;
  $("workBad").replaceChildren(el("b", null, "Bad day "), program.badDay.replace(/^\(([^)]*)\):?\s*/, "($1): "));
}

// ---- the workout answer: pick an energy (only here on the phone), then Done / Bad day sends both; Skip needs none.
// The PC writes it into the 🏃 event's title a few seconds later (workout-reply.js), so UNDO can still stop it. No mail. ----
const ANSWER_LABEL = { done: "Done", bad: "Bad day", skip: "Skipped" };
const SAVED_AFTER_MS = 25 * 1000; // the delay plus Claude saving it: look again then
const pickedEnergy = new Map();   // workout start → the energy last tapped (only sent with a result)
let answerNote = "";              // a hint under the buttons until the next tap ("energy first")
function renderAnswer(event) {
  const box = $("workAnswer");
  box.replaceChildren();
  if (!event) return;
  const reply = event.reply || {}, pending = reply.pending;
  const chosen = pending?.answer || reply.answer;
  const energy = pickedEnergy.get(event.start) ?? pending?.energy ?? reply.energy;
  const en = el("div", "ph-energy first");
  en.append(el("span", null, "ENERGY"));
  for (let n = 1; n <= 5; n++) {
    const b = el("button", energy === n ? "on" : null, String(n));
    b.type = "button";
    b.setAttribute("aria-label", `Energy ${n} of 5`);
    b.onclick = () => { pickedEnergy.set(event.start, n); answerNote = ""; renderAnswer(event); };
    en.append(b);
  }
  const btns = el("div", "ph-abtns");
  for (const [answer, label, ghost] of [["done", "Done", false], ["bad", "Bad day: 10 min", true], ["skip", "Skip", true]]) {
    const b = el("button", "btn" + (ghost ? " ghost" : "") + (chosen === answer ? " chosen" : ""), label);
    b.type = "button";
    b.onclick = () => sendAnswer(event, answer, energy);
    btns.append(b);
  }
  box.append(en, btns);
  const changed = reply.savedAt && !pending && reply.answer !== "skip" && pickedEnergy.has(event.start) && pickedEnergy.get(event.start) !== reply.energy;
  const state = el("p", "ph-astate" + (pending || answerNote || changed ? "" : reply.error ? " bad" : reply.savedAt ? " ok" : ""));
  if (pending) {
    state.textContent = "Saving to your calendar…";
    const undo = el("button", null, "UNDO");
    undo.type = "button";
    undo.onclick = () => cancelAnswer(event);
    state.append(undo);
  } else if (answerNote) state.textContent = answerNote;
  else if (changed) state.textContent = "Energy changed. Tap your result again to save it.";
  else if (reply.error) state.textContent = `Not saved: ${reply.error}.` + (reply.retryAt ? ` Trying again at ${hm(at(reply.retryAt))}.` : "");
  else if (reply.savedAt) state.textContent = `✓ ${[ANSWER_LABEL[reply.answer], reply.energy && `energy ${reply.energy}`].filter(Boolean).join(" · ")} · in your calendar ${hm(at(reply.savedAt))}. Tomorrow's mail counts it.`;
  else state.textContent = "Pick your energy, then tap Done. No mail, Dude.";
  box.append(state);
}
async function sendAnswer(event, answer, energy) {
  if (answer !== "skip" && !energy) { answerNote = "Energy first, Meatbag. How did it feel, 1 to 5?"; return renderAnswer(event); }
  answerNote = "";
  try {
    const r = await post("/phone/api/workout", { answer, ...(answer === "skip" ? {} : { energy }), start: event.start });
    if (r.status === 401) return showPair("This phone was removed on the PC. Pair it again.");
    const reply = await r.json().catch(() => ({}));
    if (!r.ok) return toast(reply.error || "The PC refused that.");
    if (reply.same) return toast("Already in your calendar.");
    const what = [ANSWER_LABEL[answer].toLowerCase(), answer !== "skip" && `energy ${energy}`].filter(Boolean).join(", ");
    toast(`Saving “${what}” to your calendar`, () => cancelAnswer(event));
    refreshSoon();
    setTimeout(refresh, SAVED_AFTER_MS);
  } catch { toast("Can't reach the PC."); }
}
async function cancelAnswer(event) {
  try {
    const r = await post("/phone/api/workout/cancel", { start: event.start });
    toast(r.ok ? "Not saved." : "Too late: it's already saved.");
  } catch { toast("Can't reach the PC."); }
  refreshSoon();
}

function openMove(list, i) {
  const m = list[i], info = EXERCISES[m.key], sheet = $("sheet");
  const grab = el("div", "ph-grab");
  grab.onclick = closeMove;
  const how = el("ol");
  info.how.forEach(step => how.append(el("li", null, step)));
  const nav = el("div", "ph-nav");
  const prev = el("button", "btn ghost", "‹ Prev"), close = el("button", "btn ghost", "Close"), next = el("button", "btn ghost", "Next ›");
  for (const b of [prev, close, next]) b.type = "button";
  prev.disabled = i === 0;
  next.disabled = i === list.length - 1;
  prev.onclick = () => openMove(list, i - 1);
  next.onclick = () => openMove(list, i + 1);
  close.onclick = closeMove;
  nav.append(prev, close, next);
  sheet.replaceChildren(grab, viewer(m.key), el("h3", null, info.name), el("div", "ph-today", `TODAY: ${m.reps}`),
    el("div", "ph-lbl", "HOW"), how, el("div", "ph-lbl", "WHY IT HELPS"), el("p", "ph-body", info.why),
    el("div", "ph-lbl", "EASIER"), el("p", "ph-easy", info.easy), nav);
  sheet.scrollTop = 0;
  sheet.classList.add("open");
  $("dim").classList.add("on");
}
function closeMove() {
  $("sheet").classList.remove("open");
  $("dim").classList.remove("on");
  setTimeout(() => { if (!$("sheet").classList.contains("open")) $("sheet").replaceChildren(); }, 400); // let it slide away first
}
$("dim").addEventListener("click", closeMove);
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMove(); });

// A task row you can tick, or swipe left to show DELETE
function taskRow(t) {
  const wrap = el("div", "ph-swipe");
  const del = el("button", "ph-behind", "DELETE");
  del.type = "button";
  del.onclick = () => binTask(t);
  const row = el("div", "ph-row");
  const doneAt = ticked.get(t.id)?.at;
  if (doneAt) row.classList.add("done");
  row.append(el("span", "ph-x", t.name));
  if (!doneAt && last?.nags?.on !== false) row.append(bellButton(t));
  const tick = el("button", "ph-tick" + (doneAt ? " on" : ""));
  tick.type = "button";
  tick.setAttribute("aria-label", doneAt ? "Untick" : "Tick off");
  tick.onclick = () => (doneAt ? untickTask(t) : tickTask(t));
  row.append(tick);
  if (doneAt) {
    const drain = el("div", "ph-drain");
    drain.style.animationDuration = CLEAR_MS + "ms";
    drain.style.animationDelay = -(Date.now() - doneAt) + "ms"; // a redraw carries on where it was
    row.append(drain);
  }
  swipeable(row);
  wrap.append(del, row);
  return wrap;
}

// 🔔 starts the nag ladder on this task now (task.nag on the PC); lit, it stops it. The PC must be on: nags live there.
function bellButton(t) {
  const on = (last?.nags?.list || []).some(n => n.id === t.id);
  const b = el("button", "ph-bell" + (on ? " on" : ""), "🔔");
  b.type = "button";
  b.setAttribute("aria-label", on ? "Stop nagging" : "Nag me about it");
  b.onclick = async e => {
    e.stopPropagation();
    b.disabled = true;
    const a = await act({ action: on ? "unnag" : "nag", id: t.id });
    if (a) { toast(on ? `Stopped nagging: ${t.name}` : `Nagging until it's done: ${t.name}`); } else b.disabled = false;
  };
  return b;
}

async function tickTask(t) {
  ticked.set(t.id, { at: Date.now(), task: t, index: (last?.tasks || []).findIndex(x => x.id === t.id) });
  render(last);
  const answer = await act({ action: "tick", id: t.id });
  if (!answer) { ticked.delete(t.id); render(last); return; }
  toast(`Ticked: ${t.name}`, () => untickTask(t));
}
async function untickTask(t) {
  ticked.delete(t.id);
  render(last);
  await act({ action: "untick", id: t.id });
}
async function binTask(t) {
  if (last?.tasks) last.tasks = last.tasks.filter(x => x.id !== t.id);
  last.bin = [t, ...(last.bin || [])];
  render(last);
  const answer = await act({ action: "bin", id: t.id });
  if (answer?.status === "done") toast(`Deleted: ${t.name}`, () => restoreTask(t));
}
async function restoreTask(t) {
  last.bin = (last.bin || []).filter(x => x.id !== t.id);
  render(last);
  const answer = await act({ action: "restore", id: t.id });
  if (answer?.status === "done") toast(`Restored: ${t.name}`);
}

// Drag left to show DELETE; let go past half of it and it stays open. Up and down still scroll (touch-action: pan-y).
function swipeable(row) {
  let startX = null, startY = 0, dx = 0, sideways = false;
  row.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    startX = e.clientX; startY = e.clientY; dx = 0; sideways = false;
    row.style.transition = "none";
  });
  row.addEventListener("pointermove", e => {
    if (startX == null) return;
    if (!sideways && Math.abs(e.clientX - startX) > SWIPE_MIN && Math.abs(e.clientX - startX) > Math.abs(e.clientY - startY)) {
      sideways = true;
      row.setPointerCapture(e.pointerId);
    }
    if (!sideways) return;
    dx = Math.min(0, Math.max(SWIPE_OPEN, e.clientX - startX));
    row.style.transform = `translateX(${dx}px)`;
  });
  const end = () => {
    if (startX == null) return;
    startX = null;
    row.style.transition = "";
    row.style.transform = sideways && dx < SWIPE_OPEN / 2 ? `translateX(${SWIPE_OPEN}px)` : "";
  };
  row.addEventListener("pointerup", end);
  row.addEventListener("pointercancel", end);
}

function fill(box, rows, empty) {
  box.replaceChildren(...(rows.length ? rows : [el("div", "ph-empty", empty)]));
}

function greeting(now, data) {
  const h = now.getHours();
  const part = h < 5 ? "Night" : h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
  const nick = NICKS[Math.floor(now / 864e5) % NICKS.length]; // a new one each day
  return `${part}, ${nick}.` + (data.shift?.label ? ` ${data.shift.label}.` : "");
}

function weatherText(w) {
  if (!w || w.error || w.temp == null) return "";
  const word = (WEATHER.find(([max]) => w.code <= max) || [0, ""])[1];
  return `Outside: ${Math.round(w.temp)}°, ${word}. Today ${Math.round(w.low)}° to ${Math.round(w.high)}°.`;
}

function renderBin(bin) {
  const box = $("bin");
  box.replaceChildren();
  if (!bin.length) return;
  const link = el("button", "ph-link ph-binlink", `RECENTLY DELETED (${bin.length}) ${binOpen ? "▴" : "▾"}`);
  link.type = "button";
  link.onclick = () => { binOpen = !binOpen; renderBin(bin); };
  box.append(link);
  if (!binOpen) return;
  const list = el("div", "well");
  for (const t of bin) {
    const row = el("div", "ph-row");
    const back = el("button", "ph-tick", "↺");
    back.type = "button";
    back.setAttribute("aria-label", "Restore " + t.name);
    back.onclick = () => restoreTask(t);
    row.append(el("span", "ph-x", t.name), back);
    list.append(row);
  }
  box.append(list, el("p", "ph-sub", "Emptied when your day ends. You can restore from the PC too."));
}

function render(data) {
  if (!data) return;
  const now = new Date(), key = dayKey(now);
  $("day").textContent = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).toUpperCase()
    + (data.shift?.phase ? " · " + data.shift.phase : "");
  $("hello").textContent = greeting(now, data);
  $("weather").textContent = weatherText(data.weather);

  const events = Array.isArray(data.events) ? data.events : [];
  const today = events.filter(e => onDay(e, key));
  const meds = today.filter(e => kindOf(e) === "meds"), work = today.filter(e => kindOf(e) === "work");
  $("medsCard").hidden = !meds.length;
  fill($("meds"), meds.map(e => medRow(e, now)), "");
  $("medsCount").textContent = meds.length ? `${meds.filter(e => e.taken).length} / ${meds.length}` : "";
  $("workCard").hidden = !work.length;
  renderAnswer(work.find(e => e.program) || work[0]);
  const program = work.find(e => e.program)?.program;
  if (program) renderProgram(program);
  else { $("workSub").hidden = true; $("workBad").hidden = true; fill($("work"), work.map(e => eventRow(e, now)), ""); }
  $("workTime").textContent = work[0] && !work[0].allDay ? `${hm(at(work[0].start))}–${hm(at(work[0].end))}` : "";
  const calendarNote = data.calendar?.configured === false ? "No calendar link set on the PC." : data.calendar?.errors?.length ? "The calendar didn't load on the PC." : "Nothing else today.";
  fill($("events"), today.filter(e => kindOf(e) === "other").map(e => eventRow(e, now)), calendarNote);

  // A task ticked here stays (draining) until CLEAR_MS, even if the PC's list already dropped it
  for (const [id, { at: when }] of ticked) if (Date.now() - when > CLEAR_MS) ticked.delete(id);
  const tasks = Array.isArray(data.tasks) ? [...data.tasks] : null;
  for (const { task, index } of ticked.values()) {
    if (tasks && !tasks.some(t => t.id === task.id)) tasks.splice(index < 0 ? tasks.length : Math.min(index, tasks.length), 0, task);
  }
  const box = el("div", "well");
  fill(box, (tasks || []).map(taskRow), tasks ? "No open tasks. Suspicious." : "The dashboard hasn't sent its tasks yet.");
  if (ticked.size) { clearTimeout(drainTimer); drainTimer = setTimeout(() => render(last), CLEAR_MS); } // take it away when its time is up
  $("tasks").replaceChildren(box);
  $("tasksAt").textContent = data.tasksAt ? "AS OF " + hm(at(data.tasksAt)) : "";
  renderBin(Array.isArray(data.bin) ? data.bin : []);
  renderShop(data);
  renderMoney(data);
  renderMinute(data);
  renderNags(data, { act, toast, refresh });
  renderCheckin(data, { act, toast });
  renderPromise(data, { act, toast });
  renderDiet(data, { toast });

  const soonRows = [];
  for (let i = 1; i <= 2; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i);
    const list = events.filter(e => onDay(e, dayKey(d)));
    if (!list.length) continue;
    soonRows.push(el("div", "ph-dayhead", d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }).toUpperCase()));
    soonRows.push(...list.map(e => eventRow(e, now)));
  }
  fill($("soon"), soonRows, "Nothing in the next two days.");
  $("synced").textContent = "UPDATED " + hm(now);
}

// ---- Your minute (option A of drafts/phone-instead-draft.html) + the scroll check (option C) ----
// One small thing from the PC instead of a feed: a birthday, the task to do now, today's LEARN question. NEXT steps
// through them. It's the first card (drafts/next-step-draft.html): a task with steps shows its next open step, and
// DONE ticks that step (task.step), so a big task moves in 15-minute pieces. The streak counts days with a check-in. "I'M ABOUT TO SCROLL" asks for a minute first; either answer is counted on the PC (urge.log).
const MINUTE_KIND = { bday: "PEOPLE", task: "TOP TASK", learn: "LEARN · 1 QUESTION" };
let minuteAt = 0, revealed = null, urgeOpen = false; // revealed: the item whose note is open
function button(label, cls, onClick) { const b = el("button", cls, label); b.type = "button"; b.onclick = onClick; return b; }
const itemKey = m => `${m.kind}|${m.id}|${m.text}`;
// CALL / TEXT open the phone's own dialler and Messages; the number is digits and + only (server.js checks it too)
const TEL = /^\+?[0-9]{3,15}$/;
function link(label, cls, href) {
  const a = el("a", cls, label);
  a.href = href;
  return a;
}
function renderMinute(data) {
  const items = Array.isArray(data.minute) ? data.minute : [];
  const u = data.urges || { count: 0, swapped: 0 };
  $("urges").textContent = u.count ? `${u.count} today · ${u.swapped} swapped` : "";
  $("urgeBtn").hidden = urgeOpen;
  const streak = data.checkin?.streak || 0;
  $("streak").hidden = !streak;
  $("streak").textContent = streak ? `🔥 ${streak} day${streak > 1 ? "s" : ""} with Jarvis in a row${data.checkin.morning || data.checkin.evening ? "" : " · check in today to keep it"}` : "";
  if (urgeOpen) return renderUrge(items);
  const m = items[minuteAt % (items.length || 1)];
  $("minuteKind").textContent = m ? MINUTE_KIND[m.kind] : "";
  if (!m) return $("minute").replaceChildren(el("p", "ph-text", "Nothing needs you right now. Go outside, Meatbag. The sky has great resolution."));
  const keys = el("div", "ph-mkeys");
  const step = m.kind === "task" && m.step;
  const body = step ? [el("p", "ph-sub", `${m.text} · ${step.done}/${step.of}`), el("p", "ph-mtext", `Next: ${step.name}`)] : [el("p", "ph-mtext", m.text)];
  if (m.kind === "learn") {
    if (revealed === itemKey(m)) body.push(el("p", "ph-manswer", m.answer), el("p", "ph-sub", "Say it out loud first, then compare. LEARN on the PC grades it."));
    else keys.append(button("SHOW THE NOTE", "btn", () => { revealed = itemKey(m); render(last); }));
  }
  if (step) keys.append(button("STEP DONE", "btn", async e => { e.target.disabled = true; const a = await act({ action: "step", id: m.id }); if (a) toast(a.note); else e.target.disabled = false; }));
  else if (m.kind === "task") keys.append(button("DONE", "btn", async () => { if (await act({ action: "tick", id: m.id })) toast(`✓ ${m.text}`); }));
  if (m.kind === "bday" && TEL.test(m.tel || "")) keys.append(link("CALL", "btn", `tel:${m.tel}`), link("TEXT", "btn ghost", `sms:${m.tel}`));
  if (m.kind === "bday" && m.gift) keys.append(button("GIFT TASK", "btn", async e => { e.target.disabled = true; const a = await act({ action: "person.gift", id: m.id }); if (a) toast(a.note); else e.target.disabled = false; }));
  if (items.length > 1) keys.append(button("NEXT", "btn ghost", () => { minuteAt++; render(last); }));
  $("minute").replaceChildren(...body, keys);
}
function renderUrge(items) {
  $("minuteKind").textContent = "SCROLL CHECK";
  const keys = el("div", "ph-mkeys");
  const answer = choice => async () => {
    keys.querySelectorAll("button").forEach(b => { b.disabled = true; }); // a double tap would count twice
    urgeOpen = false;
    const a = await act({ action: "urge", choice });
    if (a) toast(a.note);
    render(last);
  };
  keys.append(button(items.length ? "ONE MINUTE" : "OK, ONE MINUTE", "btn", answer("swap")), button("SCROLL ANYWAY", "btn ghost", answer("scroll")));
  $("minute").replaceChildren(el("p", "ph-mtext", "One minute of something else first, Meatbag? Then scroll all you like. Nothing is blocked."), keys);
}
$("urgeBtn").addEventListener("click", () => { if (!last) return; urgeOpen = true; render(last); });
// The night-shift break push opens /phone/#minute
const toMinute = () => { $("minuteCard").scrollIntoView({ behavior: "smooth", block: "start" }); history.replaceState(null, "", "/phone/"); };
if (location.hash === "#minute") setTimeout(toMinute, 300);
addEventListener("hashchange", () => { if (location.hash === "#minute") toMinute(); });

async function refresh() {
  try {
    const r = await fetch("/phone/api/today", { credentials: "same-origin", cache: "no-store" });
    if (r.status === 401) return showPair("This phone was removed on the PC. Pair it again.");
    if (!r.ok) throw new Error();
    last = await r.json();
    render(last);
    setLamp("PC ONLINE", "on");
  } catch { setLamp("PC OFFLINE", "bad"); }
}

function startTimer() {
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return closeShelf(); // the app went to the background: lock the shelf, like the PC's tray
  if (!$("today").hidden) refresh();
});

async function start() {
  try {
    const me = await (await fetch("/phone/api/me", { credentials: "same-origin", cache: "no-store" })).json();
    if (!me.paired) return showPair();
    show("today");
    await refresh();
    startTimer();
    setupReps(text => toast(text)); // the reps screen and the notifications switch (reps.js)
    setupNagLinks();
    setupCheckinLinks();
    setupDietLinks();
    setupDaily({ act });
  } catch { setLamp("PC OFFLINE", "bad"); show("pair"); $("pairError").hidden = false; $("pairError").textContent = "Can't reach the PC. Is Tailscale on, on both devices?"; }
}
start();
