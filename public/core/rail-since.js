// The rail's SINCE tag: an elapsed timer ("time since") that counts from a saved start stamp.
// Only the stamp (and an optional name) is saved in state.since, never a running count, so the time shown
// is always now − start: the app being closed or the PC being off for days is simply included.
import { state, save } from "./store.js";
import { el } from "./dom.js";

const NAME_MAX = 40;
const pad = n => String(n).padStart(2, "0");
let confirming = false; // RESET asks once before wiping the stamp

function parts(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(t / 86400), h: Math.floor(t / 3600) % 24, m: Math.floor(t / 60) % 60, s: t % 60 };
}
const elapsed = () => Date.now() - state.since.start;
// Rail-sized: "2d 4h", "4h 05m", "7:09"
const short = ms => { const p = parts(ms); return p.d ? `${p.d}d ${p.h}h` : p.h ? `${p.h}h ${pad(p.m)}m` : `${p.m}:${pad(p.s)}`; };
const stamp = t => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const running = () => Number.isFinite(state.since?.start);

export function sinceTag() {
  const tag = el("div", "tag tag-since");
  tag.append(el("span", "lb", "SINCE"), el("span", "v"));
  renderSinceTag(tag);
  return tag;
}

export function renderSinceTag(tag) {
  tag.classList.toggle("off", !running());
  tag.querySelector(".v").textContent = running() ? short(elapsed()) : "–";
  tag.title = running() ? `${state.since.name || "Time since"} · started ${stamp(state.since.start)}` : "Start an elapsed timer";
}

// Closing the card drops a half-asked RESET
export const sinceClosed = () => { confirming = false; };

// What the card looks like apart from the ticking time: rebuild it only when this changes, so its
// buttons aren't swapped out between mouse-down and mouse-up (a lost click)
export const sinceView = pinned => [running() && state.since.start, state.since?.name, confirming, pinned].join("|");

// Every second: just the time
export function tickSince(pop) {
  const big = pop.querySelector(".since-big");
  if (big && running()) big.replaceChildren(...bigTime());
}
function bigTime() {
  const p = parts(elapsed());
  return [...(p.d ? [el("span", "d", p.d + "d"), " "] : []), `${pad(p.h)}:${pad(p.m)}:${pad(p.s)}`];
}

// Pop contents. `pinned`: the card can be clicked (START/RESET, the name box)
export function sinceDetails(pinned, refresh) {
  const kids = [el("div", "t", (running() && state.since.name || "Time since").toUpperCase())];
  if (running()) {
    const big = el("div", "big since-big");
    big.append(...bigTime());
    kids.push(big, el("div", "hint since-label", "Started"), el("div", "since-stamp", stamp(state.since.start)));
  } else kids.push(el("div", "cond", "Not running. START stamps the date and time and counts from there, even while the PC is off."));
  if (pinned) kids.push(actions(refresh));
  kids.push(el("div", "hint", pinned ? (confirming ? "reset wipes the start stamp" : "click SINCE again to close") : "click to pin and start or reset"));
  return kids;
}

function actions(refresh) {
  const wrap = el("div", "since-acts");
  const button = (label, cls, fn) => {
    const b = el("button", "since-btn" + (cls ? " " + cls : ""), label);
    b.type = "button";
    b.onclick = e => { e.stopPropagation(); fn(); refresh(); };
    return b;
  };
  if (!running()) {
    const name = el("input");
    name.type = "text";
    name.placeholder = "Name it (optional)";
    name.maxLength = NAME_MAX;
    name.onkeydown = e => { if (e.key === "Enter") go.click(); };
    const go = button("START", "go", () => start(name.value));
    wrap.append(name, go);
  } else if (confirming) {
    wrap.append(button("RESET", "red", reset), button("KEEP", null, () => { confirming = false; }));
  } else wrap.append(button("RESET", null, () => { confirming = true; }));
  return wrap;
}

function start(name) {
  state.since = { start: Date.now(), name: name.trim().slice(0, NAME_MAX) };
  confirming = false;
  document.activeElement?.blur(); // the pop doesn't rebuild while its name box has focus
  save();
}
function reset() {
  delete state.since;
  confirming = false;
  save();
}
