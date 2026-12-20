// The Jarvis log card (LOG in the dock): every command from every source, with UNDO while this page is open, and
// the requests waiting for your OK. Routines (core/routines.js) land here too: what an ASK routine wants to do waits in
// the same amber box (APPLY / SKIP), and what one did is a line with UNDO, kept by the helper for 30 days. A request opens the card by itself but never takes keyboard focus, so a stray
// Space or Enter can't confirm it. Everything is written with textContent: command text comes from other programs.
import { el } from "../core/dom.js";
import { setOpen, setReadout } from "../core/dock.js";
import { getLog, getWaiting, approve, cancel, undo, onCommandsChange } from "../core/commands.js";
import { tap } from "../core/talk.js";
import { getRoutines, onRoutinesChange, routinePost } from "../core/routines.js";
import { onChange } from "../core/store.js";
import { pendingOffers, offerText, answer } from "../core/teach.js";

const NAME = "jarvis-log";

export function mount(card) {
  const heading = el("h2");
  const talk = el("button", "talk-key", "TALK");
  talk.type = "button";
  talk.title = "Talk to Jarvis (or Ctrl+Alt+N twice)";
  talk.onclick = tap;
  const actions = el("span", "h-actions");
  actions.append(talk);
  heading.append(el("span", null, "Jarvis log"), actions);
  const pending = el("div", "pending"), list = el("ul", "entries");
  card.append(heading, pending, list);
  let seenWaiting = 0;

  function renderCard(request) {
    const box = el("div", "ask"), go = el("div", "go");
    const yes = el("button", "btn", "OK"), no = el("button", "btn ghost", "Cancel");
    yes.type = no.type = "button";
    const armIn = request.readyAt - Date.now();
    if (armIn > 0) {
      yes.disabled = true; // commands.js refuses an early click too; this is so you can see it
      setTimeout(() => { yes.disabled = false; }, armIn);
    }
    yes.onclick = () => approve(request.id);
    no.onclick = () => cancel(request.id);
    go.append(yes, no);
    box.append(el("div", "from", `WAITING FOR YOU · ASKED BY ${request.source}${request.confirm ? " · THIS CHAT READ OUTSIDE TEXT" : ""}`), el("div", "what", request.text), go);
    return box;
  }

  const SOURCE = { downloads: "SORTER", bills: "BILLS", weekplan: "WEEK PLAN", inbox: "INBOX", bigshop: "BIG SHOP" };
  function renderWaitingRoutine(receipt) {
    const box = el("div", "ask"), go = el("div", "go");
    const yes = el("button", "btn", "APPLY"), no = el("button", "btn ghost", "SKIP");
    yes.type = no.type = "button";
    yes.onclick = () => routinePost("apply", { id: receipt.id });
    no.onclick = () => routinePost("skip", { id: receipt.id });
    go.append(yes, no);
    box.append(el("div", "from", `WAITING FOR YOU · ${SOURCE[receipt.routine] || "ROUTINE"}`), el("div", "what", receipt.text), go);
    return box;
  }
  // Teach Jarvis: something you keep adding by hand (core/teach.js)
  function renderOffer(h) {
    const box = el("div", "ask"), go = el("div", "go");
    for (const [label, choice, cls] of [["ASK ME FIRST", "ask", "btn"], ["JUST DO IT", "auto", "btn ghost"], ["NO", "no", "btn ghost"]]) {
      const b = el("button", cls, label);
      b.type = "button";
      b.onclick = () => answer(h, choice);
      go.append(b);
    }
    box.append(el("div", "from", "JARVIS NOTICED"), el("div", "what", offerText(h)), go);
    return box;
  }
  // A routine's receipt as a log line: done (UNDO), undone (struck through) or failed (red, with why)
  function routineEntry(receipt) {
    const li = el("li", receipt.status === "failed" ? "no" : receipt.status);
    li.append(el("span", "src", SOURCE[receipt.routine] || "ROUTINE"), el("span", "txt", receipt.error ? `${receipt.text}: ${receipt.error}` : receipt.text));
    if (receipt.canUndo && receipt.status === "done") {
      const button = el("button", "undo", "UNDO");
      button.type = "button";
      button.onclick = () => routinePost("undo", { id: receipt.id });
      li.append(button);
    }
    return { at: receipt.at, li };
  }

  function renderEntry(entry) {
    const li = el("li", entry.no ? "no" : null);
    li.append(el("span", "src", entry.source), el("span", "txt", entry.text));
    if (entry.undo) {
      const button = el("button", "undo", "UNDO");
      button.type = "button";
      button.onclick = () => undo(entry);
      li.append(button);
    }
    return li;
  }

  function render() {
    const { receipts } = getRoutines();
    const routineWaiting = receipts.filter(r => r.status === "waiting");
    const waiting = getWaiting(), offers = pendingOffers(), asks = waiting.length + routineWaiting.length + offers.length;
    // Commands and routine receipts in one list, newest first
    const lines = [...getLog().map(e => ({ at: e.at, li: renderEntry(e) })), ...receipts.filter(r => r.status !== "waiting" && r.status !== "skipped").map(routineEntry)]
      .sort((a, b) => b.at - a.at).map(x => x.li);
    pending.replaceChildren(...waiting.map(renderCard), ...routineWaiting.map(renderWaitingRoutine), ...offers.map(renderOffer));
    list.replaceChildren(...(lines.length ? lines : [el("li", "empty", "Nothing yet, Meatbag. Every command and routine lands here.")]));
    setReadout(NAME, asks ? `${asks} ASK` : lines.length ? String(lines.length) : "", { badge: asks });
    if (waiting.length > seenWaiting) setOpen(NAME, true); // a command ask opens the card; a routine's waits quietly
    seenWaiting = waiting.length;
  }
  onCommandsChange(render);
  onRoutinesChange(render);
  onChange(render); // Teach Jarvis's offers come from the saved state
  render();
}
