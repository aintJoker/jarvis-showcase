// Meeting heads-up: 2 minutes before a timed, busy calendar event a blue banner drops in at the top of the timer
// card, with Join (when the invite has a Teams/Meet/Zoom… link), Snooze (again when it starts) and ×. It stays
// until 5 minutes after the start. The window (host/presence.ps1) gets the same heads-up as "meeting|{json}" and
// shows it as a corner toast when you can't see the dashboard (hidden in the tray, minimized or covered by other
// windows); the toast's buttons come back as "meeting:join|<id>", "meeting:snooze|<id>", "meeting:dismiss|<id>".
// A running focus session pauses when a meeting starts, unless you dismissed its heads-up.
import { el, hm } from "../core/dom.js";
import { host, onHostCommand } from "../core/host.js";
import { onCalendar } from "../core/calendar-feed.js";

const LEAD_MS = 2 * 60 * 1000;   // heads-up this long before the start
const STAY_MS = 5 * 60 * 1000;   // and kept up this long after it
const START_GRACE_MS = 60 * 1000; // only pause the timer right at the start, not for a meeting that's long begun
const TICK_MS = 1000;
const MAX_WAIT_MS = 60 * 60 * 1000;
const SAFE_LINK = /^https:\/\/\S+$/;
const PROVIDERS = [[/teams\./, "Teams"], [/meet\.google\./, "Meet"], [/zoom\./, "Zoom"], [/webex\./, "Webex"], [/whereby\./, "Whereby"]];

function provider(url) {
  try {
    const name = new URL(url).hostname;
    return PROVIDERS.find(([re]) => re.test(name))?.[1] || name;
  } catch { return ""; }
}

// timer: { isFocusRunning(), onMeetingStart(ev) }
export function mountMeeting(card, timer) {
  let events = [], shownKey = null, wake = null, tick = null;
  const handled = new Map(); // event key → "snoozed" | "joined" | "dismissed"
  const started = new Set(); // events whose start has been dealt with

  const banner = el("div", "hu");
  banner.hidden = true;
  card.querySelector(".side").before(banner);

  const isOff = (ev, now) => {
    const h = handled.get(ev.key);
    return h === "joined" || h === "dismissed" || (h === "snoozed" && now < ev.s);
  };
  const current = now => events.find(ev => now >= ev.s - LEAD_MS && now < ev.s + STAY_MS && !isOff(ev, now));

  // After the consts above: if the calendar has already loaded, this calls update() straight away
  onCalendar(d => {
    events = (d.events || []).filter(e => !e.allDay && e.busy !== false)
      .map(e => ({
        key: `${e.eventId || e.title}@${e.start}`, title: e.title, place: e.location || "",
        join: SAFE_LINK.test(e.join || "") ? e.join : "", s: Date.parse(e.start), e: Date.parse(e.end),
      }))
      .sort((a, b) => a.s - b.s);
    update();
  });

  function update() {
    const now = Date.now();
    for (const ev of events) {
      if (now < ev.s || now >= ev.s + STAY_MS || started.has(ev.key)) continue;
      started.add(ev.key);
      if (now - ev.s < START_GRACE_MS && handled.get(ev.key) !== "dismissed") timer.onMeetingStart(ev);
    }
    const ev = current(now), phase = ev && (now < ev.s ? "soon" : "now");
    const key = ev ? `${ev.key}|${phase}` : null;
    if (key !== shownKey) {
      shownKey = key;
      build(ev, phase);
      host?.postMessage(ev ? "meeting|" + JSON.stringify({ id: ev.key, title: ev.title, where: provider(ev.join) || ev.place, join: ev.join, start: ev.s, end: ev.e, phase }) : "meeting:close");
    }
    if (ev) refresh(ev, phase, now);
    // Count down every second while shown; otherwise sleep until the next heads-up, start or end
    // (a one-off timer fires on time even while the window is hidden; repeating ones get slowed down)
    if (ev && !tick) tick = setInterval(update, TICK_MS);
    if (!ev && tick) { clearInterval(tick); tick = null; }
    clearTimeout(wake);
    const next = Math.min(now + MAX_WAIT_MS, ...events.flatMap(e => [e.s - LEAD_MS, e.s, e.s + STAY_MS]).filter(t => t > now));
    wake = setTimeout(update, next - now + 50);
  }

  function act(key, what) {
    if (!events.some(ev => ev.key === key)) return;
    handled.set(key, what);
    update();
  }
  onHostCommand("meeting:join", key => act(key, "joined")); // the window has opened the link itself
  onHostCommand("meeting:snooze", key => act(key, "snoozed"));
  onHostCommand("meeting:dismiss", key => act(key, "dismissed"));

  // Built once per heads-up (and phase): rebuilding every second would swallow clicks on its buttons
  function build(ev, phase) {
    banner.hidden = !ev;
    if (!ev) return banner.replaceChildren();
    // Two rows: countdown, title and × on top; time, place and the buttons under it
    const where = provider(ev.join) || ev.place;
    const what = el("span", "what", ev.title);
    what.title = ev.title + (ev.place ? " · " + ev.place : "");
    const x = el("button", "x", "×");
    x.title = "Dismiss: no more reminders, and the timer keeps running";
    x.onclick = () => act(ev.key, "dismissed");
    const top = el("div", "row");
    top.append(el("span", "when"), what, x);
    const meta = el("span", "meta", hm(new Date(ev.s)) + (where ? " · " + where : ""));
    meta.append(el("i", "sub"));
    const bottom = el("div", "row");
    bottom.append(meta);
    if (ev.join) {
      const join = el("button", "btn join", "Join");
      join.title = "Open the meeting link in your browser";
      join.onclick = () => { window.open(ev.join, "_blank"); act(ev.key, "joined"); };
      bottom.append(join);
    }
    if (phase === "soon") {
      const snooze = el("button", "btn ghost", "Snooze");
      snooze.title = "Remind me again when it starts";
      snooze.onclick = () => act(ev.key, "snoozed");
      bottom.append(snooze);
    }
    banner.replaceChildren(top, bottom);
    banner.querySelectorAll("button").forEach(b => { b.type = "button"; });
  }

  function refresh(ev, phase, now) {
    const secs = Math.ceil((ev.s - now) / 1000);
    banner.querySelector(".when").textContent = phase === "now" ? "NOW" : secs > 60 ? `IN ${Math.ceil(secs / 60)} MIN` : `IN ${secs} S`;
    const sub = banner.querySelector(".sub");
    sub.hidden = !(phase === "soon" && timer.isFocusRunning());
    sub.textContent = " · ⏸ pauses";
    sub.title = "The focus session pauses when the meeting starts";
  }
}
