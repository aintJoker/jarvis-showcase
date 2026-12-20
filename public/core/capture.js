// The one box (option A of drafts/one-input-draft.html): Ctrl+Alt+N anywhere (tray.ps1) drops a one-line box over the
// top of the dashboard, and it works out where the line goes (core/one-input.js): a task, the shopping list, a note at
// the bottom of the notes pad, a command Jarvis knows ("next song"), or a question for the Claude card ("?" or "@").
//  - The coloured chip shows the guess as you type; Tab or a click on it changes it. Enter sends.
//  - After a task, shopping or note, the box says where it went for a moment, with one-tap keys to move it: that also
//    teaches the word (state.learnedWords, shared with the phone's bar).
//  - Press Ctrl+Alt+N again while the box is open, or 🎙, to talk: the words come into the box (core/talk.js). A spoken
//    question or command goes on to talk.js, so Jarvis answers out loud as before.
// If the window was hidden when you pressed the hotkey, it hides again after a task, shopping or note.
import { state, save, addTask } from "./store.js";
import { el } from "./dom.js";
import { host, onHostCommand } from "./host.js";
import { routeLine, nextKind, LABELS, MAX_LINE_CHARS } from "./one-input.js";
import { addItem, addNoteLine, removeItem, removeNoteLine, learnWord } from "./shopping.js";
import { addPersonFrom, ideaFrom, isIdeaFor } from "./people.js";
import { receiveCommand, getLog, CommandFailure } from "./commands.js";
import { findLink } from "./system-commands.js";
import { listenInto, isListening, actOnSpoken } from "./talk.js";

const DONE_SHOW_MS = 2600;   // how long "→ SHOP · Melk" (and its move keys) stays before the box closes
const SPOKEN_SEND_MS = 1500; // a spoken line waits this long in the box (any key stops it) before it's sent
const MOVES = ["task", "shop", "note"];
const WHERE = { task: "TASKS", shop: "SHOP", note: "NOTES", bday: "PEOPLE", idea: "PEOPLE" };
const HINT = "ENTER · SEND   TAB · CHANGE   ESC";

let ui = null;            // the box's elements
let hideAfter = false;    // the window was hidden before the hotkey: hide it again when done
let picked = null;        // the kind you chose with Tab or the chip, or null for the guess
let sent = null;          // { kind, ref, text, line } of what was just added, for the move keys
let closeTimer = null, spokenTimer = null;

const opts = () => ({ learned: state.learnedWords || {}, phrases: state.voice?.phrases || [], hasLink: name => !!findLink(name, state.links || []) });
function current() {
  const guess = routeLine(ui.input.value, opts());
  if (!guess || !picked || picked === guess.kind) return guess;
  // Your pick sends the line as typed (minus a leading @); a command can only be the one that was found
  return { kind: picked, text: ui.input.value.trim().replace(/^@\s*/, ""), why: "your pick" };
}

// ---- showing ----
function render() {
  if (ui.box.classList.contains("done")) return;
  const g = current(), listening = isListening();
  ui.box.dataset.kind = listening ? "listen" : g?.kind || "";
  ui.chip.hidden = !g || listening;
  if (g) ui.chip.textContent = LABELS[g.kind];
  ui.why.textContent = listening ? "LISTENING… CTRL+ALT+N OR 🎙 TO STOP" : g?.why || "";
  ui.hint.textContent = listening ? "" : HINT;
  ui.box.classList.toggle("listening", listening);
}
function open(back) {
  if (!ui.box.hidden && !ui.box.classList.contains("done")) return talk(); // pressed again while open: talk
  hideAfter = back === "back";
  clearTimeout(closeTimer);
  ui.box.hidden = false;
  ui.box.classList.remove("done", "bad");
  ui.moves.replaceChildren();
  ui.input.value = "";
  picked = null;
  render();
  setTimeout(() => ui.input.focus(), 50); // the window has to be active first
}
function close(andHide) {
  clearTimeout(closeTimer);
  clearTimeout(spokenTimer);
  if (isListening()) listenInto(() => {}); // stops the microphone; what it heard goes nowhere
  ui.box.hidden = true;
  ui.input.blur();
  if (andHide && hideAfter) host?.postMessage("close"); // hides to the tray
}
function showDone(text, { bad = false, moves = [] } = {}) {
  ui.box.classList.add("done");
  ui.box.classList.toggle("bad", bad);
  ui.box.dataset.kind = bad ? "bad" : sent?.kind || "";
  ui.chip.hidden = true;
  ui.why.textContent = text;
  ui.hint.textContent = "";
  ui.moves.replaceChildren(...moves.map(k => { const b = el("button", "", LABELS[k]); b.type = "button"; b.onclick = () => move(k); return b; }));
  clearTimeout(closeTimer);
  closeTimer = setTimeout(closeWhenIdle, DONE_SHOW_MS);
}
// The move keys stay while the mouse is on them
function closeWhenIdle() {
  if (ui.box.matches(":hover")) { closeTimer = setTimeout(closeWhenIdle, 500); return; }
  close(true);
}

// ---- sending ----
async function send(spoken = false) {
  clearTimeout(spokenTimer);
  if (ui.box.classList.contains("done")) return; // a second Enter while it says where it went would add it twice
  const g = current();
  if (!g) return close(true);
  if (spoken && (g.kind === "ask" || g.kind === "cmd")) { hideAfter = false; close(false); return actOnSpoken(g.text); }
  if (g.kind === "ask") return ask(g.text);
  if (g.kind === "idea" && !isIdeaFor(g.text)) return sendAs({ kind: "task", text: ui.input.value.trim() }); // "idea board redesign"
  if (g.kind === "cmd") return runCommand(g.command);
  sendAs(g);
}
function sendAs(g) {
  try {
    const ref = add(g.kind, g.text), movable = MOVES.includes(g.kind); // a birthday or an idea is typed on purpose
    sent = movable ? { kind: g.kind, ref, text: g.text, line: ui.input.value.trim() } : null;
    showDone(`→ ${WHERE[g.kind]} · ${g.text}`, { moves: movable ? MOVES.filter(k => k !== g.kind) : [] });
  } catch (e) {
    if (!(e instanceof CommandFailure)) console.error(e);
    showDone(e instanceof CommandFailure ? e.message : "That didn't work, Meatbag. Details are in the console.", { bad: true });
  }
}
function add(kind, text) {
  if (kind === "shop") return addItem(text).id;
  if (kind === "bday") return addPersonFrom(text).id;
  if (kind === "idea") return ideaFrom(text).person.id;
  if (kind === "note") return addNoteLine(text);
  return addTask(text).id;
}
function ask(text) {
  // The Claude card opens and asks; the window stays up so you can see the answer
  window.dispatchEvent(new CustomEvent("claude:ask", { detail: text }));
  hideAfter = false;
  close(false);
}
async function runCommand(command) {
  const before = getLog()[0];
  await receiveCommand({ name: command.name, args: command.args, source: "TYPED" });
  const entry = getLog()[0];
  if (entry === before) { hideAfter = false; return showDone("That one needs your click in the LOG card, Sir."); }
  sent = null;
  showDone(entry.text, { bad: !!entry.no });
}

// A move key: take it back out, put it where you meant, and remember the word for next time (on the phone too)
function move(kind) {
  if (!sent) return;
  const { kind: from, ref, text, line } = sent;
  sent = null;
  try {
    if (from === "task") { state.tasks = state.tasks.filter(t => t.id !== ref); if (state.activeId === ref) state.activeId = null; save(); }
    if (from === "shop") removeItem(ref);
    if (from === "note") removeNoteLine(ref);
    sent = { kind, ref: add(kind, line), text: line, line };
    try { learnWord(line, kind); } catch { /* a sentence is too long to learn as a word: just moved */ }
    showDone(`Moved to ${WHERE[kind]}, and learned it · ${line}`, { moves: MOVES.filter(k => k !== kind) });
  } catch (e) {
    showDone(e instanceof CommandFailure ? e.message : "That didn't move, Meatbag. Details are in the console.", { bad: true });
    if (!(e instanceof CommandFailure)) console.error(e);
  }
}

// ---- talking ----
function talk() {
  clearTimeout(spokenTimer);
  listenInto(heard).then(render);
  setTimeout(render, 50);
}
function heard(text) {
  render();
  if (ui.box.hidden) return;
  if (!text) { ui.why.textContent = "DIDN'T CATCH THAT. TYPE IT, OR PRESS CTRL+ALT+N AGAIN"; return; }
  ui.input.value = text.slice(0, MAX_LINE_CHARS);
  picked = null;
  render();
  ui.input.focus();
  spokenTimer = setTimeout(() => send(true), SPOKEN_SEND_MS);
}

// ---- building ----
export function setupCapture() {
  const box = el("form", "capture"), input = el("input"), mic = el("button", "capture-mic", "🎙");
  const line = el("div", "capture-line"), chip = el("button", "capture-chip"), why = el("span", "capture-why");
  const moves = el("span", "capture-moves"), hint = el("span", "capture-hint");
  input.type = "text";
  input.maxLength = MAX_LINE_CHARS;
  input.placeholder = "Task, shopping, note, command or question…";
  input.spellcheck = false;
  mic.type = chip.type = "button";
  mic.title = "Talk (or press Ctrl+Alt+N again)";
  chip.title = "Change where it goes (Tab)";
  line.append(chip, why, moves, hint);
  box.append(el("span", "capture-led"), input, mic, line);
  box.hidden = true;
  document.body.append(box);
  ui = { box, input, chip, why, moves, hint };

  const cycle = () => { const g = current(); if (g) { picked = nextKind(g.kind, !!routeLine(input.value, opts())?.command); render(); } };
  input.oninput = () => { picked = null; clearTimeout(spokenTimer); render(); };
  input.onkeydown = e => {
    clearTimeout(spokenTimer); // you're changing the spoken line: it waits for your Enter
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    if (e.key === "Tab" && !e.shiftKey && input.value.trim()) { e.preventDefault(); cycle(); }
  };
  chip.onclick = () => { cycle(); input.focus(); };
  mic.onclick = () => { talk(); input.focus(); };
  // Clicked away: hide the window again too if it was hidden (not while listening or showing where it went)
  input.onblur = () => setTimeout(() => {
    if (!box.hidden && !box.classList.contains("done") && !isListening() && !box.contains(document.activeElement)) close(true);
  }, 150);
  box.onsubmit = e => { e.preventDefault(); send(); };
  onHostCommand("capture:open", open);
}
