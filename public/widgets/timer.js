// Jarvis Core. Its main line is the next step (core/next-step.js): one thing to do now, big, with DONE / NOT NOW and
// today's wins. The circle (your waking day, core/shift.js, and Jarvis listening and talking, core/talk.js) only shows
// while a timer runs or Jarvis is talking; the timer only starts when you ask (a voice command or the tray). It then uses the inner ring,
// chimes and pops the window forward when it ends, and warns before a focus session would run into an event.
// The heading's "☾ WRAP UP" chip opens the end-of-day wrap-up (timer-wrapup.js). A banner warns 2 minutes before
// a meeting (timer-meeting.js), and a session pauses itself when you leave the PC (timer-away.js).
import { state, save, onChange, newDayCheck } from "../core/store.js";
import { activeTaskName, SECRET_NAME } from "../core/secret-tasks.js";
import { onKey, el, hm } from "../core/dom.js";
import { host, onHostCommand } from "../core/host.js";
import { onCalendar } from "../core/calendar-feed.js";
import { mountWrapUp } from "./timer-wrapup.js";
import { mountBrief } from "./timer-brief.js";
import { mountMeeting } from "./timer-meeting.js";
import { mountAway } from "./timer-away.js";
import { mountInk } from "./timer-ink.js";
import { registerTimerCommands } from "./timer-commands.js";
import { dayView, mergeWeeks, LAMPS } from "../core/shift.js";
import { tap, onTalkChange, talkState } from "../core/talk.js";
import { currentSay, hideSay, onSayChange } from "../core/core-say.js";
import { nextStep, headline, doStep, skipStep, DAY_GOAL } from "../core/next-step.js";
const LONG_SAY = 70; // characters: past this, Core's buttons go under the line
const ANSWER_MS = 4000; // how long Jarvis's answer to DONE / NOT NOW stays under the step

const DURATIONS = { focus: 25, short: 5, long: 15 }; // minutes
const BUFFER_MIN = 2;      // a shortened session ends this long before the event
const MIN_SHORTEN_MIN = 5; // don't offer a shortened session shorter than this
const LABELS = { focus: "Focus", short: "Short break", long: "Long break" };
const CIRC = 2 * Math.PI * 44; // the inner ring
const DAY_R = 52;              // the outer ring
const UP_NEXT = 3;             // how many coming events are listed beside the circle
// A gap this long between ticks means the PC was asleep (a minimized window still ticks about once a minute)
const SLEEP_GAP_MS = 3 * 60 * 1000;
// 60 minute marks around the bezel, longer every 5
const TICKS = Array.from({ length: 60 }, (_, i) => {
  const a = i / 60 * 2 * Math.PI, r1 = i % 5 ? 57 : 55, r2 = 59.5;
  return `<line x1="${60 + r1 * Math.cos(a)}" y1="${60 + r1 * Math.sin(a)}" x2="${60 + r2 * Math.cos(a)}" y2="${60 + r2 * Math.sin(a)}"/>`;
}).join("");

export function mount(card) {
  card.innerHTML = `
    <h2><span class="day-label">Today</span><span class="h-actions"><span class="tally"></span><span class="mini"></span></span></h2>
    <div class="side">
      <div class="dial" role="button" tabindex="0" title="Tap to talk (or Ctrl+Alt+N twice)">
        <svg viewBox="0 0 120 120"><g class="ticks">${TICKS}</g><circle class="track" cx="60" cy="60" r="${DAY_R}"/><circle class="day" cx="60" cy="60" r="${DAY_R}" pathLength="100"/><g class="marks"></g><g class="core-ring"><circle class="bar" cx="60" cy="60" r="44"/></g></svg>
        <div class="time"><b class="clock">–</b><small class="cap"></small><small class="away-tag" hidden></small></div>
      </div>
      <div class="right"><div class="phase"></div><div class="count"></div><ul class="up"></ul><div class="quiet" hidden></div></div>
    </div>
    <div class="nx well">
      <div class="nx-top"><span class="nx-led"></span><span class="nx-task"></span><span class="nx-wins" title="Steps and tasks done today"></span></div>
      <div class="nx-h"><span class="nx-first"></span> <em class="nx-rest"></em></div><div class="nx-sub"></div><div class="nx-segs"></div>
      <div class="nx-acts"><button class="btn nx-done" type="button">DONE</button><button class="btn ghost nx-later" type="button">NOT NOW</button></div>
    </div>
    <div class="say well"><span class="say-text"></span><span class="keys"><span class="say-acts"></span><button class="key toggle" type="button">TIMER 25</button><button class="key stop" type="button" hidden>STOP</button></span></div>
    <div class="guard" hidden>
      <p></p>
      <div><button class="btn shorten"></button><button class="btn ghost anyway">Start anyway</button><button class="btn ghost cancel" title="Esc">Cancel</button></div>
    </div>`;
  mountWrapUp(card);
  mountBrief(card); // after the wrap-up: its chip goes first in the heading (☀ BRIEF, ☾ WRAP UP)
  mountInk(card);
  const q = sel => card.querySelector(sel);
  const bar = q(".bar");
  bar.style.strokeDasharray = CIRC;

  let mode = "focus";
  let total = DURATIONS.focus * 60 * 1000; // length of this session (shorter if it was cut to fit before an event)
  let remaining = total;
  let endsAt = null; // timestamp while running, null while paused
  let tick = null, finishTimer = null;
  let lastTickAt = 0; // when update() last ran, to notice a sleep
  let taskId = null;   // the task this focus session was started for: it gets the 🍅 even if you switch meanwhile

  // The session is saved (state.timer) whenever it starts, pauses or changes, so a reload or a tray
  // Restart picks it up again instead of losing a half-done session
  function persist() {
    state.timer = { mode, total, remaining, endsAt, taskId };
    save();
  }

  const away = mountAway(card, {
    // You left at `at` (ms): pause a running focus session and wind it back to that moment
    pauseAt(at) {
      if (mode !== "focus" || !endsAt) return false;
      const left = endsAt - at;
      pause();
      remaining = Math.max(0, Math.min(total, left));
      persist();
      return true;
    },
    resume: () => start(),
    refresh: () => render(), // the speech bar says PAUSED · AWAY
    count(ms) { remaining = Math.max(0, remaining - ms); start(true); }, // ends at once if the time ran out meanwhile
  });
  mountMeeting(card, {
    isFocusRunning: () => mode === "focus" && !!endsAt,
    onMeetingStart: () => { if (mode === "focus" && endsAt) pause(); },
  });

  function setMode(m) {
    pause();
    hideGuard();
    away.clear();
    mode = m;
    total = remaining = DURATIONS[m] * 60 * 1000;
    taskId = null;
    document.documentElement.dataset.mode = m;
    persist();
  }
  function start(force) {
    if (endsAt) return;
    away.clear();
    if (!force && mode === "focus" && warnIfClash()) return;
    hideGuard();
    ensureAudio();
    if (mode === "focus" && !state.tasks.some(t => t.id === taskId)) taskId = state.activeId;
    run(Date.now() + remaining);
    persist();
  }
  function run(until) {
    endsAt = until;
    lastTickAt = Date.now();
    tick = setInterval(update, 250);
    // Repeating timers get slowed to ~1/min while minimized; a one-off timer still fires on time
    finishTimer = setTimeout(() => endsAt && update(), endsAt - Date.now() + 50);
  }
  function pause() {
    if (!endsAt) return;
    remaining = Math.max(0, endsAt - Date.now());
    endsAt = null;
    clearInterval(tick);
    clearTimeout(finishTimer);
    persist();
  }
  function update() {
    const now = Date.now();
    if (mode === "focus" && now - lastTickAt > SLEEP_GAP_MS) {
      // The PC slept through (part of) the session: pause it where it was when the PC went to sleep,
      // instead of counting the sleep as focus time and finishing a pomodoro nobody worked
      const left = endsAt - lastTickAt;
      pause();
      remaining = Math.max(0, Math.min(total, left));
      persist();
      return;
    }
    lastTickAt = now;
    remaining = Math.max(0, endsAt - now);
    if (remaining === 0) finish(); else renderClock();
  }
  function finish() {
    endsAt = null;
    clearInterval(tick);
    clearTimeout(finishTimer);
    chime();
    host?.postMessage("attention"); // pop the window to the front
    if (mode === "focus") {
      newDayCheck(); // a session that ends on a new day starts that day's tally (saved just below)
      state.done++;
      // The session's real length: shortened ones count as shorter (time given back after being away
      // or asleep was worked later, so it's in `total` too)
      state.focusMin = (state.focusMin || 0) + Math.round(total / 60000);
      // The task it was started for, even if that one is gone by now: another task didn't earn the 🍅
      const t = state.tasks.find(t => t.id === (taskId ?? state.activeId));
      if (t) t.pomos++;
      save();
    }
    // The circle goes back to being the day; a break is something you ask for
    const wasFocus = mode === "focus";
    setMode("focus");
    if (!host && window.Notification?.permission === "granted") new Notification(wasFocus ? "Nice work! Take a break." : "Break's over — back to it!");
  }

  // ---- sound ----
  let audio;
  function ensureAudio() {
    if (!audio) try { audio = new AudioContext(); } catch {}
    if (!host && window.Notification && Notification.permission === "default") Notification.requestPermission();
  }
  function chime() {
    if (!audio) return;
    // Started from the tray or a hotkey there was no click on the page, so the context may still be
    // suspended (silent); try to wake it. Harmless if it's already running.
    if (audio.state === "suspended") audio.resume().catch(() => {});
    [660, 880, 990].forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = "sine";
      const t = audio.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(audio.destination);
      o.start(t); o.stop(t + 0.65);
    });
  }

  // ---- calendar: "events" are the busy timed ones (not all-day, not "Show as: Free"), "timed" everything with a time ----
  let events = [], timed = [];
  onCalendar(d => {
    timed = (d.events || []).filter(e => !e.allDay)
      .map(e => ({ title: e.title, location: e.location, busy: e.busy !== false, s: Date.parse(e.start), e: Date.parse(e.end) }))
      .sort((a, b) => a.s - b.s);
    events = timed.filter(e => e.busy);
    const weeks = mergeWeeks(state.shiftWeeks, d.events);
    if (weeks !== state.shiftWeeks) { state.shiftWeeks = weeks; save(); }
    render();
  });

  // Returns true (and shows the warning) if the session would run into the start of an event
  function warnIfClash() {
    const now = Date.now(), end = now + remaining;
    const clash = events.find(e => e.s > now && e.s < end);
    if (!clash) return false;
    const fitNow = () => Math.floor((clash.s - Date.now()) / 60000) - BUFFER_MIN;
    const fit = fitNow();
    const guard = q(".guard"), shorten = q(".shorten");
    guard.querySelector("p").textContent =
      `${clash.title} starts at ${hm(new Date(clash.s))}. This session would run ${Math.ceil((end - clash.s) / 60000)} min into it.`;
    shorten.hidden = fit < MIN_SHORTEN_MIN;
    shorten.textContent = `Shorten to ${fit} min`;
    // Worked out again on click: the warning may have been showing for a while
    shorten.onclick = () => {
      const mins = fitNow();
      if (mins < MIN_SHORTEN_MIN) {
        shorten.hidden = true;
        guard.querySelector("p").textContent = `${clash.title} starts at ${hm(new Date(clash.s))}. There's no longer time for a ${MIN_SHORTEN_MIN}-minute session before it.`;
        return;
      }
      // A fresh session becomes a full, shorter one; one under way loses the part that was cut off
      // (so the dial and today's focus minutes stay right)
      total -= remaining - mins * 60000;
      remaining = mins * 60000;
      start(true);
    };
    guard.hidden = false;
    return true;
  }
  function hideGuard() { q(".guard").hidden = true; }

  // ---- the day: the outer ring, its dots and the list beside it ----
  const span = ms => { const m = Math.max(0, Math.ceil(ms / 60000)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
  const short = ms => { const m = Math.max(0, Math.ceil(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h` : `${m}m`; };
  const isUnderWay = () => !!endsAt || remaining < total;
  let view = dayView(new Date(), state.shiftWeeks);
  function renderDay() {
    const now = new Date();
    view = dayView(now, state.shiftWeeks);
    card.classList.toggle("asleep", view.asleep);
    card.style.setProperty("--accent", isUnderWay() ? "" : LAMPS[view.kind]);
    q(".day-label").textContent = view.label;
    q(".day").style.strokeDasharray = `${view.fraction * 100} 100`;
    const awakeMs = view.sleep - view.wake;
    q(".marks").replaceChildren(...timed.filter(e => e.s >= view.wake && e.s <= view.sleep).map(e => {
      const a = (e.s - view.wake) / awakeMs * 2 * Math.PI;
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", 60 + DAY_R * Math.cos(a));
      dot.setAttribute("cy", 60 + DAY_R * Math.sin(a));
      dot.setAttribute("r", 2.2);
      if (e.s <= now) dot.setAttribute("class", "past");
      return dot;
    }));
    q(".phase").textContent = view.phase;
    q(".count").textContent = `${view.countLabel} ${span(view.leftMs)}`;
    const coming = timed.filter(e => e.s > now).slice(0, UP_NEXT);
    q(".up").replaceChildren(...(coming.length ? coming.map(e => {
      const row = el("li"), name = el("span", null, e.title);
      name.title = e.title + (e.location ? " · " + e.location : "");
      const sameDay = new Date(e.s).toDateString() === now.toDateString();
      row.append(el("b", null, (sameDay ? "" : new Date(e.s).toLocaleDateString("en-GB", { weekday: "short" }) + " ") + hm(new Date(e.s))), name);
      return row;
    }) : [el("li", "none", "Nothing coming up")]));
    const quiet = q(".quiet");
    quiet.hidden = !view.quiet;
    quiet.textContent = view.phase === "AT WORK" ? "QUIET: notices wait until you're home" : "QUIET: notices wait until you're up";
  }
  setInterval(() => render(), 30 * 1000);

  // ---- rendering ----
  function fmt(ms) {
    const s = Math.ceil(ms / 1000);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }
  // The tick runs 4× a second, but the clock only changes once a second: skip the DOM work in between
  let lastSecs = -1;
  function renderClock(force) {
    const secs = Math.ceil(remaining / 1000);
    if (!force && secs === lastSecs) return;
    lastSecs = secs;
    const under = isUnderWay();
    q(".clock").textContent = under ? fmt(remaining) : span(view.leftMs);
    q(".clock").classList.toggle("idle", !under);
    q(".cap").textContent = under ? LABELS[mode].toUpperCase() : view.countLabel.toUpperCase();
    bar.style.strokeDashoffset = under ? CIRC * (1 - remaining / total) : 0;
    document.title = under ? (endsAt ? "▶ " : "⏸ ") + fmt(remaining) + " · " + LABELS[mode] : "Jarvis · " + view.label;
    q(".mini").textContent = under ? document.title : `${view.countLabel} ${short(view.leftMs)}`; // the heading is narrow
    reportToTray();
  }
  // The tray icon and taskbar button show the same thing as the circle: a session if there is one, otherwise the day.
  // A session counts down by itself between reports. Mode/pause changes go at once; while running, the time every 15 s;
  // while paused, any change of the time (e.g. wound back after being away), since the tray's dial doesn't count down then
  let lastShape = "", lastLeft = -1;
  function reportToTray() {
    const running = !!endsAt;
    const report = isUnderWay()
      ? { mode, running, left: Math.ceil(remaining / 1000), total: total / 1000, quiet: view.quiet }
      : { mode: view.kind, running: false, left: Math.round((1 - view.fraction) * 1000), total: 1000, quiet: view.quiet, text: `${view.label} · ${view.countLabel} ${span(view.leftMs)}` };
    const shape = JSON.stringify({ mode: report.mode, running, total: report.total, quiet: view.quiet, text: report.text });
    if (shape === lastShape && (report.left === lastLeft || (running && report.left % 15))) return;
    lastShape = shape; lastLeft = report.left;
    host?.postMessage("timer:" + JSON.stringify(report));
  }
  function sayLine() {
    const talk = talkState();
    if (talk.note) return talk.note;
    if (away.isAway()) return "PAUSED · AWAY";
    if (!isUnderWay()) return currentSay(); // People, Money, Teach Jarvis (core/core-say.js); nothing: no line
    const active = activeTaskName(); // "a secret task" for a secret one: the card is always in view
    return mode !== "focus" ? "Stretch, breathe, hydrate" : active === SECRET_NAME ? "Working on a secret task" : active || "Focus. Pick a task below, Sir.";
  }
  function render() {
    renderDay();
    renderClock(true);
    const under = isUnderWay(), talk = talkState();
    q(".toggle").textContent = endsAt ? "PAUSE" : under ? "RESUME" : "TIMER 25";
    q(".stop").hidden = !under;
    q(".toggle").hidden = !under; // no timer key while idle: a timer starts by voice or from the tray
    const said = sayLine();
    q(".say").classList.toggle("gone", !said);
    q(".say-text").textContent = said?.text ?? said ?? "";
    q(".say-acts").replaceChildren(...(said ? sayKeys(said) : []));
    q(".say").classList.toggle("long", String(said?.text ?? said ?? "").length > LONG_SAY || (said?.acts || []).length > 1);
    card.classList.toggle("dial-off", !under && talk.phase === "off" && !talk.speaking);
    renderNext();
    q(".dial").dataset.ring = talk.phase === "listening" ? "listen" : talk.phase === "thinking" || talk.phase === "asking" ? "think" : talk.speaking ? "speak" : under ? "session" : "idle";
    // Today's tally (this used to be its own "Today" card)
    q(".tally").textContent = state.done ? `${state.done} 🍅 · ${state.focusMin || 0} min today` : "";
  }

  // ---- the next step ----
  let answer = null, answerTimer = null; // Jarvis's word after DONE / NOT NOW
  function renderNext() {
    const n = nextStep(), box = q(".nx");
    box.classList.toggle("rot", !!n?.rotting);
    q(".nx-task").textContent = n ? (n.rotting ? `${n.task.name} · ${n.days} days` : n.task.name) : "";
    const { first, rest } = n ? headline(n.step.name ?? "Tick it off") : { first: "List's", rest: "empty." };
    q(".nx-first").textContent = first;
    q(".nx-rest").textContent = rest;
    q(".nx-sub").textContent = answer ?? (n ? n.sub : "Enjoy it, or add something below, Meatbag.");
    q(".nx-segs").replaceChildren(...(n ? Array.from({ length: n.step.of }, (_, i) => el("i", i < n.step.at ? "on" : "")) : []));
    const wins = n?.wins ?? 0;
    q(".nx-wins").replaceChildren(...Array.from({ length: DAY_GOAL }, (_, i) => el("i", i < wins ? "on" : "")), ` ${wins}/${DAY_GOAL}`);
    q(".nx-acts").hidden = !n;
    q(".nx-done").textContent = n?.step.name === null ? "TICK IT" : "DONE";
  }
  function answerWith(text) {
    answer = text;
    clearTimeout(answerTimer);
    answerTimer = setTimeout(() => { answer = null; render(); }, ANSWER_MS);
    render();
  }
  q(".nx-done").onclick = () => { const n = nextStep(); if (n) answerWith(doStep(n.task.id)); };
  q(".nx-later").onclick = () => { const n = nextStep(); if (n) { skipStep(n.task.id); answerWith("Fine. This one, then."); } };

  // A speaker's buttons, then ✕ (hide that line until tomorrow)
  function sayKeys(said) {
    if (!said.key) return [];
    const keys = [...(said.acts || []), { label: "✕", run: () => hideSay(said.key) }].map(({ label, run }) => {
      const key = el("button", "key", label);
      key.type = "button";
      key.onclick = () => { run(); render(); };
      return key;
    });
    keys.at(-1).title = "Not today";
    return keys;
  }

  const toggle = () => endsAt ? pause() : start();
  q(".toggle").onclick = toggle;
  q(".stop").onclick = () => setMode("focus");
  const dial = q(".dial");
  dial.onclick = () => tap();
  dial.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); tap(); } };
  q(".anyway").onclick = () => start(true);
  q(".cancel").onclick = hideGuard;
  onKey(e => { if (e.key === "Escape") hideGuard(); });
  onHostCommand("timer:toggle", toggle); // from the tray menu
  onTalkChange(render);
  onSayChange(render);
  registerTimerCommands({
    mode: () => mode,
    isRunning: () => !!endsAt,
    isUnderWay: () => !!endsAt || remaining < total,
    setMode,
    start: () => start(),
    pause,
  });
  onChange(render); // the active task's name is in the speech bar
  restore();

  // Picks up the session saved before a reload. One that ran out while the page was closed counts if it
  // ended only just now (a quick Restart); after longer, the PC may have been off, so it starts afresh.
  function restore() {
    const t = state.timer;
    if (!t || !DURATIONS[t.mode] || !(t.total > 0) || !(t.remaining >= 0) || t.remaining > t.total) return setMode("focus");
    mode = t.mode; total = t.total; remaining = t.remaining; taskId = t.taskId ?? null;
    document.documentElement.dataset.mode = mode;
    if (!t.endsAt) return remaining < total ? render() : setMode("focus"); // saved before the circle changed: a break waiting at the full time
    if (t.endsAt > Date.now()) { run(t.endsAt); return render(); }
    if (Date.now() - t.endsAt < SLEEP_GAP_MS) { endsAt = t.endsAt; return finish(); }
    setMode(mode);
  }
}
