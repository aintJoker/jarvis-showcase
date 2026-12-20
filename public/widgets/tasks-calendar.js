// Today's all-day calendar events, listed at the top of the task card under "FROM CALENDAR · TODAY".
// Ticking one of your own starts a short countdown (with UNDO), then Claude deletes it from Google
// Calendar through the same checked run as the Claude card's red Delete key (claude-actions.js).
// Invitations, holidays and events without a Google id can't be deleted: ticking just hides them for today.
import { state, save, today } from "../core/store.js";
import { el } from "../core/dom.js";
import { onCalendar } from "../core/calendar-feed.js";
import { runAction } from "./claude-actions.js";

const COUNTDOWN_S = 5;
const DONE_SHOW_MS = 1600;  // how long "✓ removed" stays before the row fades out
const ERROR_SHOW_MS = 7000;
const CAL_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

// Title + start, not the Google id: the id only appears once the helper is new enough, and a key that
// changes between helper versions brought ticked events back
const keyOf = e => `${e.title}|${e.start}`;

export function mountCalendarTasks(box) {
  let events = [];
  let busy = 0; // rows counting down or deleting: don't rebuild under them

  // Ticked-off events stay hidden for the rest of the day (a deleted one can take a while to leave the feed)
  const hidden = () => {
    if (state.calHidden?.day !== today()) state.calHidden = { day: today(), keys: [] };
    return state.calHidden;
  };
  const hide = e => { const h = hidden(); state.calHidden = { ...h, keys: [...h.keys, keyOf(e)] }; save(); };

  function render() {
    if (busy) return;
    const now = Date.now(), gone = new Set(hidden().keys);
    const todays = events.filter(e => e.allDay && Date.parse(e.start) <= now && Date.parse(e.end) > now && !gone.has(keyOf(e)));
    box.hidden = !todays.length;
    const ul = el("ul");
    for (const e of todays) ul.append(row(e));
    box.replaceChildren(el("div", "lbl", "FROM CALENDAR · TODAY"), ul);
  }

  function row(e) {
    const deletable = e.mine && e.eventId;
    const li = el("li", "task cal" + (deletable ? "" : " other"));
    const r = el("div", "row"), check = el("input"), nameBox = el("div", "namebox"), icon = el("span", "cal-ico");
    check.type = "checkbox";
    check.title = deletable ? "Done: remove it from your calendar" : "Hide it for today";
    nameBox.append(el("div", "name", e.title), el("div", "when", !("mine" in e) ? "ALL DAY"
      : !deletable ? "ALL DAY · NOT YOURS, HIDES FOR TODAY"
      : e.recurring ? "ALL DAY · REPEATS · ONLY TODAY IS REMOVED" : "ALL DAY"));
    icon.innerHTML = CAL_ICON;
    icon.title = "From your calendar";
    r.append(check, nameBox, icon);
    li.append(r);
    check.onchange = () => {
      if (!check.checked) return;
      // A helper from before tick-to-delete sends no ownership info: don't pretend, say what's needed
      if (!("mine" in e)) return fail(li, check, null, "CAN'T DELETE YET · RESTART JARVIS FROM THE TRAY");
      li.classList.add("done");
      if (!deletable) return finish(li, () => hide(e), "HIDDEN FOR TODAY", "no");
      if (!state.claude?.allow?.delete) return finish(li, () => hide(e), "DELETE IS OFF IN SETTINGS · HIDDEN FOR TODAY", "no");
      countdown(li, check, e);
    };
    return li;
  }

  function countdown(li, check, e) {
    busy++;
    li.classList.add("removing");
    const bar = el("div", "pending"), text = el("span"), undo = el("button", "undo", "UNDO");
    undo.type = "button";
    let left = COUNTDOWN_S;
    const show = () => { text.textContent = `REMOVING FROM CALENDAR IN ${left}`; };
    show();
    bar.append(text, undo);
    li.append(bar);
    const timer = setInterval(async () => {
      if (--left > 0) return show();
      clearInterval(timer);
      undo.remove();
      text.textContent = "DELETING…";
      check.disabled = true;
      const result = await runAction({ action: { kind: "delete-event", eventId: e.eventId, calendarId: e.calendarId, title: e.title, start: e.start, end: e.end, recurring: e.recurring } });
      busy--;
      if (result.ok) return finish(li, () => hide(e), "✓ REMOVED FROM YOUR CALENDAR", "ok", bar);
      fail(li, check, bar, result.note.toUpperCase());
    }, 1000);
    undo.onclick = () => {
      clearInterval(timer);
      busy--;
      bar.remove();
      check.checked = false;
      li.classList.remove("done", "removing");
      render();
    };
  }

  // Not deleted: put the row back as it was, with the reason for a while
  function fail(li, check, bar, message) {
    busy++;
    bar = bar || li.appendChild(el("div", "pending"));
    bar.replaceChildren(el("span", "no", "✗ " + message));
    check.disabled = false;
    check.checked = false;
    li.classList.remove("done", "removing");
    setTimeout(() => { busy--; bar.remove(); render(); }, ERROR_SHOW_MS);
  }

  // Shows a closing line on the row, then hides it (the fade is CSS)
  function finish(li, after, message, cls, bar = el("div", "pending")) {
    busy++;
    bar.replaceChildren(el("span", cls, message));
    if (!bar.isConnected) li.append(bar);
    setTimeout(() => li.classList.add("gone"), DONE_SHOW_MS);
    setTimeout(() => { busy--; after(); render(); }, DONE_SHOW_MS + 500);
  }

  onCalendar(data => { events = data?.events || []; render(); });
}
