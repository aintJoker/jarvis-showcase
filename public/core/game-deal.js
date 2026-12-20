// The Gaming Deal (B in drafts/jarvis-speaks-draft.html): when a game starts (host/presence.ps1 sends "game|{name}"
// for a Steam game or World of Warcraft, any version) and you haven't moved a task today, Jarvis offers a bargain once a day instead of nagging:
// DEAL = 15 minutes on one step, then the game is guilt-free; PLAY ANYWAY = fine, but it's logged and he brings it up.
// The offer shows on Core and in the toast (core/toast.js) and is said out loud at once: you're at the PC with your
// headphones on. Ticking a step during the deal ends it early. Secret tasks are never named.
// A broken promise (core/promise.js) is the cost of missing it: the deal is then on the promised task, offered even if
// you moved something else today, until that task moves.
import { state, save, onChange, tallyDay } from "./store.js";
import { addSpeaker, refreshSay, SAY } from "./core-say.js";
import { onHostCommand } from "./host.js";
import { announce } from "./talk.js";
import { showToast, closeToast } from "./toast.js";
import { worstRotting } from "./task-rot.js";
import { owedToday } from "./promise.js";
import { logicalDay } from "./shift.js";
import { addSetting } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, toggle, hint } from "./settings-ui.js";

const DEAL_MS = 15 * 60 * 1000;
const WEEK_MS = 7 * 24 * 3600 * 1000;
const NOTE_MS = 30 * 1000;           // how long an answer stays on Core
const CHECK_MS = 15 * 1000;          // how often a running deal looks for a ticked step or its end
const MAX_NAME = 40;                 // a Steam game's name comes from the registry: keep it short

const opts = () => state.gameDeal || {};
const isOn = () => opts().on !== false;
const outLoud = () => state.speakFirst?.voice !== false; // the same switch as speaking first (⚙ → VOICE)
const open = tasks => tasks.filter(t => !t.done && !t.secret);

// ---- pure, for tests ----
// Did you move anything today (your day, core/shift.js): a task finished, or a step ticked?
export function didStepToday({ tasks = [], doneToday = [], shiftWeeks }, now = new Date()) {
  const day = logicalDay(now, shiftWeeks);
  return doneToday.some(d => !d.secret) || tasks.some(t => t.touched && logicalDay(new Date(t.touched), shiftWeeks) === day);
}
// The step to bargain with: the task you're on, else the one rotting longest, else the oldest open one
export function pickStep(tasks, activeId, now = Date.now()) {
  const list = open(tasks);
  const t = list.find(x => x.id === activeId) || worstRotting(list, now) || list[0];
  if (!t) return null;
  const next = (t.subs || []).find(s => !s.done);
  return { taskId: t.id, text: next ? next.name : t.name };
}
export const skipsThisWeek = (skips = [], now = Date.now()) => skips.filter(at => now - at < WEEK_MS).length;
export function dealLine(game, step, skips) {
  const name = String(game || "").trim().slice(0, MAX_NAME) || "The game";
  const tally = skips ? ` You've dodged ${skips} deal${skips > 1 ? "s" : ""} this week, Meatbag. I'm counting.` : "";
  return `${name} is loading. Deal: 15 minutes on "${step}", then play guilt-free. Or play now and I'll remember.${tally}`;
}
export function owedLine(game, step) {
  const name = String(game || "").trim().slice(0, MAX_NAME) || "The game";
  return `${name}? You broke today's promise, Bro. No guilt-free play until it moves. Deal: 15 minutes on "${step}" first.`;
}

// ---- the offer and the deal ----
let offer = null, note = null; // offer: { text }, note: { text, until }

function say(text, acts = []) {
  showToast(text, { acts });
  if (outLoud()) announce(text);
}
function flash(text) {
  note = { text, until: Date.now() + NOTE_MS };
  setTimeout(refreshSay, NOTE_MS + 50);
  refreshSay();
}

function onGame(json) {
  let game;
  try { game = JSON.parse(json); } catch { return; }
  const owed = owedToday(), day = tallyDay() + (owed ? "-owed" : "");
  if (!isOn() || opts().offered === day || opts().deal || (!owed && didStepToday(state))) return;
  const step = owed ? pickStep(state.tasks, owed.id) : pickStep(state.tasks, state.activeId);
  if (!step) return; // nothing to bargain with: enjoy
  state.gameDeal = { ...opts(), offered: day };
  save();
  offer = { text: owed ? owedLine(game?.name, step.text) : dealLine(game?.name, step.text, skipsThisWeek(opts().skips)), step };
  refreshSay();
  say(offer.text, offerActs());
}
const offerActs = () => [{ label: "DEAL", run: takeDeal }, { label: "PLAY ANYWAY", run: playAnyway }];

function takeDeal() {
  if (!offer) return;
  const { step } = offer;
  offer = null;
  closeToast();
  const now = Date.now();
  state.activeId = step.taskId;
  state.gameDeal = { ...opts(), deal: { taskId: step.taskId, text: step.text, start: now, until: now + DEAL_MS, done: state.doneToday.length } };
  save();
  refreshSay();
}
function playAnyway() {
  if (!offer) return;
  offer = null;
  closeToast();
  const skips = [...(opts().skips || []).filter(at => Date.now() - at < WEEK_MS), Date.now()];
  state.gameDeal = { ...opts(), skips };
  save();
  flash(`Your funeral. Logged: ${skips.length} this week.`);
}
function endDeal(early) {
  state.gameDeal = { ...opts(), deal: null };
  save();
  const text = early ? "Step done. Go play, Bro. You earned it, barely." : "15 minutes done. The game's yours, Meatbag. Guilt-free, as promised.";
  flash(text);
  say(text, [{ label: "GO PLAY", run: () => {} }]);
}
function checkDeal() {
  const deal = opts().deal;
  if (!deal) return;
  const moved = state.doneToday.length > deal.done || state.tasks.some(t => t.touched > deal.start);
  if (moved || Date.now() >= deal.until) endDeal(moved);
}

function sayDeal() {
  if (note && Date.now() < note.until) return { key: "deal-note", text: note.text };
  note = null;
  if (offer) return { key: "deal-offer", text: offer.text, acts: offerActs() };
  const deal = opts().deal;
  if (!deal) return null;
  const left = Math.max(1, Math.ceil((deal.until - Date.now()) / 60000));
  return { key: "deal-on", text: `Deal on: "${deal.text}". ${left} min left, then the game.`, acts: [{ label: "CALL IT OFF", run: callOff }] };
}
function callOff() {
  state.gameDeal = { ...opts(), deal: null, skips: [...(opts().skips || []).filter(at => Date.now() - at < WEEK_MS), Date.now()] };
  save();
  flash("Deal off. Logged as dodged.");
}

export function setupGameDeal() {
  onHostCommand("game", onGame);
  onHostCommand("game:end", () => { if (offer) { offer = null; closeToast(); refreshSay(); } });
  addSpeaker(SAY.ASK - 9, sayDeal);
  onChange(checkDeal); // a ticked step ends the deal at once
  setInterval(() => { checkDeal(); if (opts().deal) refreshSay(); }, CHECK_MS);
  addSetting("jarvis", () => [
    row("Gaming Deal", toggle(isOn(), on => { state.gameDeal = { ...opts(), on }; save(); refreshSettings("jarvis"); })),
    hint(`When a game starts (Steam, or World of Warcraft) and you haven't moved a task today, Jarvis offers once a day: ${DEAL_MS / 60000} minutes on one step first, then play guilt-free. PLAY ANYWAY is fine, but he counts it for the week (${skipsThisWeek(opts().skips)} so far).`),
  ]);
}
