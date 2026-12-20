// Today and the next 2 days from your Google Calendar (served by the local helper, see server.js),
// printed on a drum that slowly turns past a "now" line. Scroll it with the mouse wheel to look ahead.
// Drag a task from the Tasks card onto the roll to block time for it: a focus-block event is proposed
// at the drop time and created in Google Calendar (via the Claude helper) only when you press Create.
import { el, hm } from "../core/dom.js";
import { state } from "../core/store.js";
import { publishCalendar } from "../core/calendar-feed.js";
import { setReadout } from "../core/dock.js";
import { postJson } from "../core/api.js";
import { runAction } from "./claude-actions.js";
import { addSetting } from "../core/settings-registry.js";
import { openSettings, refreshSettings } from "../core/settings.js";
import { row as settingRow, hint, stateText, miniButton, lineForm } from "../core/settings-ui.js";

const DAYS = 3;                  // matches DAYS in server.js
const PX_PER_MIN = 34 / 60;      // spacing on the roll
const H = 200, R = H / 2;        // window height; roll radius = half of it, so the edges are the horizon
const PERSPECTIVE = 520;         // matches .drum's perspective in calendar.css
const BLOCK_MIN = 50, BLOCK_STEP = 15, BLOCK_MAX = 240; // a focus block: two pomodoros by default
const PENDING_MS = 6 * 60 * 60 * 1000; // show a just-created block until the calendar feed has it (or 6 h)
const pad = n => String(n).padStart(2, "0");
const MIN_EVENT_PX = 26;          // an event is drawn at least this tall, so its title fits
const dayLabel = d => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
// "2026-10-30T14:00:00+01:00": local time with its offset, as Google Calendar expects
function isoLocal(d) {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export function mount(card) {
  card.innerHTML = `
    <h2><span>Calendar</span><span class="h-actions"><span class="synced"></span><button class="refresh" title="Sync now">↻</button></span></h2>
    <div class="cal-body"></div>
    <div class="block-slot"></div>`;
  const q = sel => card.querySelector(sel);
  let calData = null, retryTimer = null;
  let formOpen = false, askingOff = false, formMessage = ""; // the settings panel's connect box
  let pending = []; // focus blocks just created: { title, start, end, until }
  const RETRY_MS = 30 * 1000; // after "helper not running": the window restarts it, so check back soon

  async function load(force) {
    clearTimeout(retryTimer);
    const btn = q(".refresh");
    btn.classList.add("spin");
    let fresh;
    try {
      const r = await fetch("/api/calendar" + (force ? "?force" : ""));
      if (!r.ok) throw new Error();
      fresh = await r.json();
    } catch {
      fresh = { offline: true };
      retryTimer = setTimeout(load, RETRY_MS);
    }
    btn.classList.remove("spin");
    // Every window focus asks again: an unchanged answer mustn't rebuild the roll, which also turned it back to now
    if (JSON.stringify(fresh) === JSON.stringify(calData)) return;
    calData = fresh;
    render();
  }

  function render() {
    const body = q(".cal-body"), d = calData;
    if (d) publishCalendar(d); // the timer shows the next event from this
    updateReadout();
    body.innerHTML = "";
    q(".synced").textContent = d?.syncedAt ? "synced " + hm(new Date(d.syncedAt)) : "";
    drum.detach();
    if (!d) return;
    if (d.offline) return body.append(el("p", "note", "Calendar unavailable — open Jarvis Dashboard from its Start menu shortcut."));
    if (!d.configured) {
      const note = el("p", "note cal-connect"), go = el("button", null, "Connect it in settings");
      go.type = "button";
      go.onclick = () => openSettings("calendar");
      note.append(go, " to see today and the next 2 days here.");
      body.append(note);
      return;
    }
    for (const msg of d.errors || []) body.append(el("p", "cal-error", "Couldn't sync: " + msg));
    // Just-created blocks stay on the roll (dashed) until the feed has them
    const now = Date.now();
    pending = pending.filter(p => now < p.until && !(d.events || []).some(e => e.title === p.title && Date.parse(e.start) === Date.parse(p.start)));
    const root = drum.build(body, [...d.events, ...pending.map(p => ({ ...p, allDay: false, pending: true }))]);
    acceptDrops(root);
  }

  // ---- time blocking: drop a task on the roll ----
  function acceptDrops(root) {
    const mark = el("div", "drop-mark");
    mark.append(el("span"));
    root.append(mark);
    const isTask = e => e.dataTransfer?.types.includes("text/x-task-id");
    const startAt = e => { // the quarter hour under the pointer, never in the past
      const mins = Math.round(drum.minutesAt(e.clientY - root.getBoundingClientRect().top) / 15) * 15;
      const date = new Date(drum.day0() + mins * 60000), soonest = Math.ceil(Date.now() / 900000) * 900000;
      return new Date(Math.max(date.getTime(), soonest));
    };
    root.addEventListener("dragover", e => {
      if (!isTask(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const top = e.clientY - root.getBoundingClientRect().top;
      mark.style.top = Math.max(0, Math.min(H, top)) + "px";
      mark.firstChild.textContent = hm(startAt(e));
      root.classList.add("drag-over");
    });
    root.addEventListener("dragleave", e => { if (!root.contains(e.relatedTarget)) root.classList.remove("drag-over"); });
    root.addEventListener("drop", e => {
      if (!isTask(e)) return;
      e.preventDefault();
      root.classList.remove("drag-over");
      const task = state.tasks.find(t => String(t.id) === e.dataTransfer.getData("text/x-task-id"));
      if (task) propose(task.name, startAt(e));
    });
  }

  // The proposal: "Block “Write brief” · Fri 30 Oct · 14:00–14:50", length adjustable, created on Create
  function propose(name, start) {
    const slot = q(".block-slot"), box = el("div", "block");
    let minutes = BLOCK_MIN;
    const when = el("span", "when"), go = el("div", "go");
    const title = "Focus: " + name;
    const end = () => new Date(start.getTime() + minutes * 60000);
    const show = () => { when.textContent = `${dayLabel(start)} · ${hm(start)}–${hm(end())} (${minutes} min)`; };
    const step = (label, delta) => {
      const b = el("button", "len", label);
      b.type = "button";
      b.onclick = () => { minutes = Math.max(BLOCK_STEP, Math.min(BLOCK_MAX, minutes + delta)); show(); };
      return b;
    };
    const head = el("div", "what");
    head.append("Block ", el("b", null, `“${name}”`));
    const line = el("div", "line");
    line.append(when, step("−15", -BLOCK_STEP), step("+15", BLOCK_STEP));
    const create = el("button", "btn", "Create"), cancel = el("button", "btn ghost", "Cancel");
    create.type = cancel.type = "button";
    cancel.onclick = () => slot.replaceChildren();
    create.onclick = () => createBlock(go, line, { title, start: isoLocal(start), end: isoLocal(end()), description: "Focus block from Jarvis Dashboard" });
    go.append(create, cancel);
    box.append(el("div", "kind", "CREATE EVENT"), head, line, go);
    show();
    slot.replaceChildren(box);
  }

  // Same path as the Claude card's confirmed events: one short Claude run with only create_event allowed
  async function createBlock(go, line, ev) {
    line.querySelectorAll("button").forEach(b => { b.disabled = true; });
    go.replaceChildren(el("span", "result working", "CREATING…"));
    const result = await runAction({ action: { kind: "event", ...ev }, mode: "send" });
    const done = el("span", "result" + (result.ok ? "" : " no"), (result.ok ? "✓ " : "✗ ") + result.note);
    const close = el("button", "btn ghost", "OK");
    close.type = "button";
    close.onclick = () => q(".block-slot").replaceChildren();
    go.replaceChildren(done, close);
    if (result.ok) {
      pending.push({ title: ev.title, start: ev.start, end: ev.end, until: Date.now() + PENDING_MS });
      render();
      load(true);
    }
  }

  // The dock key's readout: the next timed event today, or "now" during one
  function updateReadout() {
    const d = calData;
    if (!d) return;
    if (d.offline) return setReadout("calendar", "offline");
    if (!d.configured) return setReadout("calendar", "set up");
    const now = Date.now(), midnight = new Date().setHours(24, 0, 0, 0);
    const timed = (d.events || []).filter(e => !e.allDay && e.busy !== false);
    if (timed.some(e => Date.parse(e.start) <= now && now < Date.parse(e.end))) return setReadout("calendar", "now");
    const next = timed.find(e => Date.parse(e.start) > now && Date.parse(e.start) < midnight);
    setReadout("calendar", next ? hm(new Date(next.start)) : "free today");
  }

  const drum = makeDrum();
  q(".refresh").onclick = () => load(true);

  // In the settings panel. The private link is never shown again once saved, only whether there is one.
  const redrawSetting = () => refreshSettings("calendar", { force: true });
  async function saveUrls(urls) {
    formMessage = "Connecting…";
    redrawSetting();
    try {
      const r = await postJson("/api/calendar/urls", { urls });
      const data = await r.json();
      if (data.error) throw new Error(data.error);
      calData = data;
      formOpen = false;
      formMessage = data.errors?.length ? "Saved, but " + data.errors.join("; ") : "";
    } catch (err) {
      formMessage = err.message.includes("fetch") ? "Can't reach the helper. Open Jarvis Dashboard from its Start menu shortcut." : err.message;
    }
    askingOff = false;
    render();
    redrawSetting();
  }
  addSetting("calendar", () => {
    const connected = !!calData?.configured, message = formMessage ? [hint(formMessage)] : [];
    if (askingOff) {
      const acts = el("div", "set-acts");
      acts.append(miniButton("DISCONNECT", () => saveUrls(""), true), miniButton("CANCEL", () => { askingOff = false; redrawSetting(); }));
      return [hint("Remove the calendar link? You'd have to paste it from Google again to reconnect."), acts];
    }
    const lines = [settingRow("Google Calendar", stateText(connected ? "CONNECTED" : "NOT CONNECTED", !connected))];
    if (connected && !formOpen) {
      const acts = el("div", "set-acts");
      acts.append(miniButton("CHANGE", () => { formOpen = true; formMessage = ""; redrawSetting(); }), miniButton("DISCONNECT", () => { askingOff = true; redrawSetting(); }, true));
      lines.push(acts, hint("The private link stays hidden and only on this PC."));
    } else {
      lines.push(lineForm({ placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics", label: "CONNECT", onSubmit: text => saveUrls(text) }),
        hint("In Google Calendar on the web: Settings → your calendar → Integrate calendar → Secret address in iCal format. Separate several links with spaces. Stored only on this PC."));
      if (connected) lines.push(miniButton("KEEP THE CURRENT LINK", () => { formOpen = false; formMessage = ""; redrawSetting(); }));
    }
    return [...lines, ...message];
  });

  // Turn the roll every 30 s, re-sync every 5 minutes and when the window regains focus
  setInterval(() => { drum.place(); updateReadout(); }, 30 * 1000);
  setInterval(() => load(), 5 * 60 * 1000);
  window.addEventListener("focus", () => load());
  load();
}

// The drum: ticks, date markers and events sit at angles on a cylinder; rotateX + perspective + shading
// make it read as a roll. `offset` (minutes) is how far the wheel has turned it away from now.
function makeDrum() {
  let items = [], events = [], strip = null, nowLabel = null, day0 = 0;
  let offset = 0, returning = false, idleTimer;

  const nowMins = () => (Date.now() - day0) / 60000;
  // The roll runs in real minutes since midnight today. Labels come from the real clock time at that
  // point, not from minutes ÷ 60: on the day the clocks change, the day is 23 or 25 hours long
  const timeAt = m => new Date(day0 + m * 60000);
  const clock = m => hm(timeAt(m));

  function build(body, raw) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    day0 = start.getTime();
    const end = new Date(start); end.setDate(end.getDate() + DAYS);
    const span = (end - start) / 60000, minsOf = iso => (Date.parse(iso) - day0) / 60000;

    // Today's all-day events are in the task card (tasks-calendar.js); later days' sit on their date marker
    const allDay = raw.filter(e => e.allDay);

    const root = el("div", "drum");
    root.title = "Scroll to look ahead";
    root.innerHTML = `<div class="strip"></div><div class="now-line"><span></span></div>`;
    strip = root.querySelector(".strip");
    nowLabel = root.querySelector(".now-line span");
    body.append(root);
    items = [];

    for (let m = 0; m <= span; m += 15) {
      const t = timeAt(m);
      if (t.getHours() === 0 && t.getMinutes() === 0) {
        const date = t.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }).toUpperCase();
        const later = allDay.filter(e => minsOf(e.start) <= m && minsOf(e.end) > m && m > 0).map(e => e.title).join(" · ");
        add(`<b>${date}</b><i></i>${later ? `<em></em>` : ""}`, "tk major midnight", m, 18).querySelector("em")?.append(later);
      } else if (t.getMinutes() === 0) add(`<b>${pad(t.getHours())}:00</b><i></i>`, "tk major", m, 18);
      else add(`<i></i>`, "tk", m, 10);
    }

    // Timed events, clipped to the visible days; overlapping ones share the width in lanes
    events = raw.filter(e => !e.allDay)
      .map(e => ({ title: e.title, location: e.location, pending: e.pending, s: minsOf(e.start), e: minsOf(e.end) }))
      .filter(e => e.e > 0 && e.s < span)
      // Where its box ends on screen: a short meeting is drawn taller than it lasts, and the next one
      // must get its own lane instead of covering its title
      .map(e => ({ ...e, drawnEnd: Math.max(e.e, Math.max(0, e.s) + MIN_EVENT_PX / PX_PER_MIN) }))
      .sort((a, b) => a.s - b.s || b.e - a.e);
    assignLanes(events);
    for (const ev of events) {
      const s = Math.max(0, ev.s), e = Math.min(span, ev.e);
      const node = add(`<small>${ev.s < 0 ? "…" : clock(ev.s)}–${ev.e > span ? "…" : clock(ev.e)}</small>`, "evt", s, Math.max(MIN_EVENT_PX, (e - s) * PX_PER_MIN), true);
      if (ev.location) { // "12:00–13:00 - Oslo, Norway"; long addresses are cut short, hover shows all of it
        node.querySelector("small").append(" - ", el("span", "loc", ev.location));
        node.title = ev.location;
      }
      node.append(ev.title);
      if (ev.pending) { node.classList.add("pending"); node.title = "Just created; waiting for the calendar to sync"; }
      node.style.setProperty("--lane", ev.lane);
      node.style.setProperty("--lanes", ev.lanes);
      ev.node = node;
    }

    root.addEventListener("wheel", e => {
      e.preventDefault();
      returning = false;
      offset = Math.max(-nowMins(), Math.min(span - nowMins(), offset + e.deltaY * 0.35));
      place();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { returning = true; requestAnimationFrame(glide); }, 2500); // roll back to now
    }, { passive: false });
    place();
    return root;
  }

  // Which minute (from midnight today) is under a point `y` px from the top of the roll: the inverse of
  // place(), including the perspective that pulls far-away rows towards the centre. Bisection is
  // plenty: the projection is monotonic over the visible part of the drum.
  function minutesAt(y) {
    const project = th => R * Math.sin(th) * PERSPECTIVE / (PERSPECTIVE + R * (1 - Math.cos(th)));
    const want = y - H / 2;
    let lo = -1.5, hi = 1.5;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (project(mid) < want) lo = mid; else hi = mid; }
    return nowMins() + offset + (lo + hi) / 2 * R / PX_PER_MIN;
  }

  function add(html, cls, min, h, hangs = false) {
    const node = el("div", cls);
    node.innerHTML = html;
    node.style.height = h + "px";
    strip.append(node);
    items.push({ node, min, h, hangs }); // events hang from their start; ticks are centred on theirs
    return node;
  }

  function place() {
    if (!strip) return;
    const at = nowMins() + offset, nowY = at * PX_PER_MIN;
    for (const it of items) {
      const th = (it.min * PX_PER_MIN + (it.hangs ? it.h / 2 : 0) - nowY) / R; // angle on the drum
      if (Math.abs(th) > 1.5) { it.node.style.visibility = "hidden"; continue; }
      it.node.style.visibility = "";
      it.node.style.transform = `translateY(${H / 2 + R * Math.sin(th) - it.h / 2}px) translateZ(${R * (Math.cos(th) - 1)}px) rotateX(${-th}rad)`;
      it.node.style.opacity = (0.4 + 0.6 * Math.cos(th)).toFixed(3);
    }
    for (const ev of events) {
      ev.node.classList.toggle("past", ev.e <= at);
      ev.node.classList.toggle("now", ev.s <= at && at < ev.e);
    }
    nowLabel.textContent = clock(at);
  }

  function glide() {
    if (!returning) return;
    offset *= 0.88;
    if (Math.abs(offset) < 0.05) { offset = 0; returning = false; }
    place();
    if (returning) requestAnimationFrame(glide);
  }

  function detach() { strip = null; clearTimeout(idleTimer); offset = 0; returning = false; }

  return { build, place, detach, minutesAt, day0: () => day0 };
}

// Greedy lanes (by where the boxes start and end on screen): each event takes the first lane free at its start; every event in an overlapping
// cluster gets that cluster's lane count so they split the width evenly.
function assignLanes(events) {
  let cluster = [], lanes = [], clusterEnd = -Infinity;
  const close = () => { for (const ev of cluster) ev.lanes = lanes.length; cluster = []; lanes = []; };
  for (const ev of events) {
    const s = Math.max(0, ev.s); // drawn from the top of the roll if it began before today
    if (s >= clusterEnd) { close(); clusterEnd = -Infinity; }
    let lane = lanes.findIndex(end => end <= s);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = ev.drawnEnd;
    ev.lane = lane;
    cluster.push(ev);
    clusterEnd = Math.max(clusterEnd, ev.drawnEnd);
  }
  close();
}
