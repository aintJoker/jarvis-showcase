// End-of-day wrap-up: the "☾ WRAP UP" chip in the timer card's heading opens a summary under the timer —
// today's focus sessions, focus time and tasks done, what's still open (it comes along tomorrow unless marked DELETE),
// and how tomorrow starts (from the calendar feed). Done tasks come from today's log, since ticked tasks leave the
// list on their own (core/task-done.js). FINISH DAY deletes the marked tasks; ASK CLAUDE sends the day to the
// Claude card for a short summary. Today's 💊 doses show with what the phone logged as taken.
import { state, save, onChange } from "../core/store.js";
import { shownTasks, shownDone } from "../core/secret-tasks.js";
import { el, hm, dayKey } from "../core/dom.js";
import { onCalendar } from "../core/calendar-feed.js";
import { rememberWrapUp } from "../core/memory-sync.js";
import { urgesToday } from "../core/scroll-check.js";
import { checkinForPhone, oneThing } from "../core/anchors.js";

const MEDICINE = "💊"; // calendar events starting with this are doses (the phone logs them: phone-meds.js)
const RESULT_SHOW_MS = 2500; // how long "✓ 3 cleared…" stays before the wrap-up closes
const MOON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.2A6 6 0 1 0 13.8 10 4.8 4.8 0 0 1 10.5 2.2z" fill="currentColor"/></svg>`;

const minutes = m => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}` : `${m} min`);

export function mountWrapUp(card) {
  let open = false, events = [], marked = new Set(), result = null;

  const chip = el("button", "wu-chip");
  chip.type = "button";
  chip.title = "End-of-day wrap-up";
  chip.innerHTML = MOON;
  chip.append("WRAP UP");
  card.querySelector(".h-actions").prepend(chip);
  const panel = el("div", "wrap");
  panel.hidden = true;
  card.append(panel); // makeCollapsible (core/collapse.js) moves it into the card body after mount

  chip.onclick = e => { e.stopPropagation(); setOpen(!open); }; // the heading also folds the card
  function setOpen(on) {
    open = on;
    if (on) { marked = new Set(); result = null; loadDoses(); }
    render();
  }

  // Today's 💊 calendar events and which ones the phone logged as taken (phone-meds.js, GET /api/meds/today)
  let doses = [];
  async function loadDoses() {
    try {
      const r = await fetch("/api/meds/today");
      doses = r.ok ? (await r.json()).doses || [] : [];
    } catch { doses = []; }
    if (open) render();
  }
  function medicine() {
    const key = dayKey(new Date());
    return events.filter(e => String(e.title || "").trim().startsWith(MEDICINE) && !e.allDay && dayKey(new Date(e.start)) === key)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      .map(e => ({ e, taken: doses.find(d => d.title === e.title && d.start === e.start)?.takenAt || null }));
  }

  function tomorrow() {
    const day = new Date(); day.setDate(day.getDate() + 1);
    const key = dayKey(day);
    const list = events.filter(e => dayKey(new Date(e.start)) === key).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const timed = list.filter(e => !e.allDay), allDay = list.filter(e => e.allDay);
    if (!timed.length && !allDay.length) return [null, "Nothing in the calendar"];
    if (!timed.length) return [null, allDay.map(e => e.title).join(" · ") + " (all day)"];
    const first = timed[0], next = timed[1];
    return [hm(new Date(first.start)), first.title + (next ? ` · next at ${hm(new Date(next.start))}` : " · then free")];
  }

  function finishDay() {
    const gone = new Set(state.tasks.filter(t => !t.done && marked.has(t.id)).map(t => t.id));
    state.tasks = state.tasks.filter(t => !gone.has(t.id));
    if (gone.has(state.activeId)) state.activeId = state.tasks.find(t => !t.done)?.id ?? null;
    result = `✓ ${shownDone().length} done · ${shownTasks().filter(t => !t.done).length} for tomorrow · ${gone.size} deleted`;
    save();
    rememberWrapUp({ sessions: state.done, minutes: state.focusMin || 0, done: shownDone().map(t => t.name), open: shownTasks().filter(t => !t.done).map(t => t.name) }); // secret tasks stay out of memory
    setTimeout(() => { if (result) setOpen(false); }, RESULT_SHOW_MS);
  }

  function askClaude() {
    const done = shownDone().map(t => t.name), open = shownTasks().filter(t => !t.done && !marked.has(t.id)).map(t => t.name);
    const [time, first] = tomorrow();
    const text = `Write my end-of-day wrap-up in 3 short lines (what I got done, what's left, how tomorrow starts). ` +
      `Today: ${state.done} focus sessions (${state.focusMin || 0} min). Done: ${done.join("; ") || "nothing ticked off"}. ` +
      `Still open: ${open.join("; ") || "nothing"}. Tomorrow starts with: ${time ? time + " " : ""}${first}.` +
      (medicine().length ? ` Medicine: ${medicine().filter(m => m.taken).length} of ${medicine().length} doses logged.` : "");
    window.dispatchEvent(new CustomEvent("claude:ask", { detail: text }));
  }

  function render() {
    chip.classList.toggle("on", open);
    panel.hidden = !open;
    if (!open) return;
    const done = shownDone(), still = shownTasks().filter(t => !t.done); // the wrap-up is often read with someone around
    const now = new Date();
    const title = el("div", "t");
    title.append(el("span", null, "☾ WRAP UP · " + now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).toUpperCase()), el("span", null, hm(now)));
    const stats = el("div", "stats");
    for (const [value, label] of [[state.done, "SESSIONS"], [minutes(state.focusMin || 0), "FOCUS"], [done.length, "TASKS DONE"]]) {
      const box = el("div"); box.append(el("b", null, String(value)), el("small", null, label)); stats.append(box);
    }
    const doneList = el("ul");
    for (const t of done) doneList.append(el("li", "done", t.name));
    if (!done.length) doneList.append(el("li", "none", "Nothing ticked off yet"));
    const openList = el("ul");
    for (const t of still) {
      const isMarked = marked.has(t.id), li = el("li", isMarked ? "gone" : null, t.name), b = el("button", "carry", isMarked ? "UNDO" : "DELETE");
      b.type = "button";
      b.title = isMarked ? "Deleted when you finish the day (click to keep it)" : "Delete it when you finish the day. Otherwise it's still here tomorrow";
      b.onclick = () => { isMarked ? marked.delete(t.id) : marked.add(t.id); render(); };
      li.append(b);
      openList.append(li);
    }
    if (!still.length) openList.append(el("li", "none", "All clear"));
    const [time, first] = tomorrow(), tmr = el("div", "tomorrow");
    if (time) tmr.append(el("b", null, time), " ");
    tmr.append(first);
    const acts = el("div", "acts");
    const finish = el("button", "btn finish", result || "Finish day"), ask = el("button", "btn ghost", "Ask Claude"), close = el("button", "btn ghost", "Close");
    finish.disabled = !!result;
    finish.title = "Deletes the tasks you marked. The rest stay for tomorrow";
    ask.title = "Claude writes a 3-line summary in the Claude card";
    finish.onclick = finishDay;
    ask.onclick = askClaude;
    close.onclick = () => setOpen(false);
    result ? acts.append(finish) : acts.append(finish, ask, close); // the result line needs the whole row
    const meds = medicine(), medParts = [];
    if (meds.length) {
      const list = el("ul", "meds");
      for (const { e, taken } of meds) {
        const li = el("li", taken ? "done" : "none", `${hm(new Date(e.start))}  ${e.title.replace(MEDICINE, "").trim()}`);
        li.append(el("span", "when", taken ? `taken ${hm(new Date(taken))}` : "not logged"));
        list.append(li);
      }
      medParts.push(el("div", "lbl", `MEDICINE · ${meds.filter(m => m.taken).length} / ${meds.length} LOGGED`), list);
    }
    const urges = urgesToday(), urgeParts = urges.count ? [el("div", "lbl", `SCROLL CHECK · ${urges.count} URGE${urges.count > 1 ? "S" : ""} · ${urges.swapped} SWAPPED FOR A MINUTE`)] : [];
    // The evening check-in on the phone does this job too: if it's done, FINISH DAY is optional (core/anchors.js)
    const c = checkinForPhone(), one = oneThing();
    const checkParts = c?.evening ? [el("div", "lbl", `CHECKED IN ON THE PHONE ✓${one ? " · ONE THING: " + one.name.toUpperCase() : ""}`)] : [];
    panel.replaceChildren(title, stats, ...checkParts, ...medParts, ...urgeParts, el("div", "lbl", "DONE TODAY"), doneList,
      el("div", "lbl", still.length ? "STILL OPEN · COMES ALONG TOMORROW" : "STILL OPEN"), openList,
      el("div", "lbl", "TOMORROW STARTS WITH"), tmr, acts);
  }

  onChange(() => { if (open) render(); });
  onCalendar(d => { events = d?.events || []; if (open) render(); });
}
