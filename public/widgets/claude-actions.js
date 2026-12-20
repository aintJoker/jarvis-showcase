// The Claude card's actions. Claude writes them in its answer as ```focus-action {json}``` blocks:
// events and emails become a card that waits for Create / Send; music runs straight away;
// subtasks get a button that adds them to the active task.
import { el } from "../core/dom.js";
import { state, save } from "../core/store.js";
import { postJson as post } from "../core/api.js";

const BLOCK = /```focus-action[^\n]*\n([\s\S]*?)```/g;
const OPEN_BLOCK = /```focus-action[\s\S]*$/; // still streaming in: hide it until it's complete
// "working" statuses whose request is running in this page. One that's saved but not in here was
// cut off by a reload or restart, so it may or may not have gone through.
const inFlight = new WeakSet();

// Splits an answer into Markdown text and actions (in order)
export function parseAnswer(text) {
  const parts = [];
  let last = 0, m, index = 0;
  BLOCK.lastIndex = 0;
  while ((m = BLOCK.exec(text))) {
    parts.push({ type: "md", text: text.slice(last, m.index) });
    let action = null;
    try { action = JSON.parse(m[1]); } catch { /* malformed: show nothing for it */ }
    if (action?.kind) parts.push({ type: "action", action, index: index++ });
    last = BLOCK.lastIndex;
  }
  parts.push({ type: "md", text: text.slice(last).replace(OPEN_BLOCK, "") });
  return parts.filter(p => p.type === "action" || p.text.trim());
}
export const plainText = text => text.replace(BLOCK, "").replace(OPEN_BLOCK, "").trim();
// The music commands an answer ran, as commands. "open" is kept as one that can't be learned: its song isn't a command.
export function musicRan(text, acts = {}) {
  return parseAnswer(text).filter(p => p.type === "action" && p.action.kind === "music" && acts[p.index]?.state === "done")
    .map(p => ({ name: `music.${p.action.command}`, args: {} }));
}
// What's worth saying out loud of an answer to a spoken question. A small action that just worked says nothing.
export const spokenAnswer = text => {
  const said = plainText(text).replace(/[*_`#]/g, "").trim();
  return /^(done\W*)?$/i.test(said) ? "" : said;
};

// Reads the helper's JSON-lines stream, calling onEvent for each {type:...}
export async function readStream(response, onEvent) {
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (line.trim()) try { onEvent(JSON.parse(line)); } catch { /* skip */ }
    }
  }
}

// Music commands run as soon as the answer is complete, with no click, so they're held to Spotify only:
// /api/open would also open any web page or file, and text in an email Claude read could ask for one
const SPOTIFY_URI = /^spotify:[a-z]+(:[A-Za-z0-9]+)+$/;
export async function runMusic(a) {
  if (a.command === "open" ? !SPOTIFY_URI.test(String(a.uri)) : !MUSIC_TEXT[a.command]) return { state: "failed", note: "not a Spotify command" };
  try {
    const r = a.command === "open"
      ? await post("/api/open", { target: a.uri })
      : await post("/api/now-playing", { command: a.command });
    return r.ok ? { state: "done" } : { state: "failed", note: (await r.json().catch(() => ({}))).error || "Spotify didn't respond" };
  } catch { return { state: "failed", note: "Helper not running" }; }
}
const MUSIC_TEXT = { next: "skipped to the next song", prev: "went back a song", pause: "paused", play: "playing", toggle: "play/pause" };

const fmtWhen = (start, end) => {
  const s = new Date(start), e = end ? new Date(end) : null;
  if (isNaN(s)) return start;
  const day = s.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const t = d => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${day} · ${t(s)}${e && !isNaN(e) ? "–" + t(e) : ""}`;
};

// One action as an element. `status` is what already happened to it (saved with the chat);
// `ctx` has { sessionId, setStatus(status), live } — live is false while the answer is still streaming.
export function renderAction(a, status, ctx) {
  if (a.kind === "music") {
    const what = a.command === "open" ? `playing ${a.label || "your pick"}` : MUSIC_TEXT[a.command] || a.command;
    if (status?.state === "held") return heldMusic(a, what, ctx);
    const line = el("span", "step did" + (status?.state === "failed" ? " failed" : ""), `Spotify · ${what}`);
    if (status?.state === "failed") line.textContent += ` (${status.note})`;
    return line;
  }
  if (a.kind === "subtasks") return subtasksButton(a, status, ctx);
  if (a.kind === "event" || a.kind === "email" || a.kind === "delete-event") return confirmCard(a, status, ctx);
  return el("span");
}

// A music command from a chat that has read outside text: it waits here for a click, like the commands do
function heldMusic(a, what, ctx) {
  const row = el("div", "acts"), yes = el("button", "act main", `OK · SPOTIFY · ${what.toUpperCase()}`), no = el("button", "act", "CANCEL");
  yes.disabled = no.disabled = !ctx.live;
  yes.onclick = async () => ctx.setStatus(await runMusic(a));
  no.onclick = () => ctx.setStatus({ state: "failed", note: "cancelled" });
  row.append(yes, no);
  return row;
}

function subtasksButton(a, status, ctx) {
  const items = (Array.isArray(a.items) ? a.items : []).map(String).filter(Boolean).slice(0, 12);
  const activeTask = () => state.tasks.find(t => t.id === state.activeId);
  const row = el("div", "acts");
  if (status?.state === "done") { row.append(el("span", "act done", `✓ ADDED ${status.note}`)); return row; }
  const b = el("button", "act main");
  // The active task can change while this answer sits in the chat (the card isn't re-rendered for
  // that), so the label is refreshed on hover/focus and the task is looked up again on click
  const refresh = () => {
    const task = activeTask();
    b.textContent = task ? `+ ADD ${items.length} SUBTASKS TO “${task.name.toUpperCase()}”` : "PICK A TASK FIRST TO ADD THESE AS SUBTASKS";
    b.classList.toggle("no-task", !task);
    return task;
  };
  refresh();
  b.disabled = !ctx.live;
  b.onpointerenter = b.onfocus = refresh;
  b.onclick = () => {
    const task = refresh();
    if (!task) return;
    const now = Date.now();
    task.subs = [...(task.subs || []), ...items.map((name, i) => ({ id: now + i, name, done: false }))];
    task.folded = false;
    ctx.setStatus({ state: "done", note: `${items.length} SUBTASKS` });
    save();
  };
  row.append(b);
  return row;
}

function confirmCard(a, status, ctx) {
  const isEvent = a.kind === "event", isDelete = a.kind === "delete-event";
  const box = el("div", "action" + (isDelete ? " delete" : ""));
  box.append(el("div", "kind", isEvent ? "CREATE EVENT" : isDelete ? "DELETE EVENT" : a.threadId ? "REPLY BY EMAIL" : "SEND EMAIL"));
  const dl = el("dl");
  const field = (k, v, cls) => { if (v) dl.append(el("dt", null, k), el("dd", cls, String(v))); };
  // Claude may write one address as a string instead of a list; a crash here would blank the whole chat
  const list = v => [].concat(v ?? []).map(String).join(", ");
  if (isEvent) {
    field("TITLE", a.title); field("WHEN", fmtWhen(a.start, a.end)); field("WHERE", a.location); field("NOTES", a.description, "body");
    if (a.calendarId && a.calendarId !== "primary") field("CALENDAR", a.calendarId);
  } else if (isDelete) {
    const guests = Number(a.guests) || 0;
    field("TITLE", a.title); field("WHEN", fmtWhen(a.start, a.end)); field("WHERE", a.location);
    if (a.calendarId && a.calendarId !== "primary") field("CALENDAR", a.calendarId);
    if (a.recurring) field("REPEATS", "Only this day is deleted");
    if (guests) field("GUESTS", `${guests} guest${guests > 1 ? "s" : ""} get a cancellation from Google`);
  } else {
    field("TO", list(a.to)); field("CC", list(a.cc)); field("SUBJECT", a.subject); field("MESSAGE", a.body, "body");
  }
  box.append(dl);
  if (isDelete) box.append(el("div", "warn", "Goes to Google Calendar's bin · can be restored there for 30 days"));
  const go = el("div", "go");
  box.append(go);
  const settle = (text, cls = "") => { go.replaceChildren(el("span", "result " + cls, text)); box.classList.add("settled"); };

  if (status?.state === "working") {
    // Running (no buttons, so it can't be sent twice), or cut off by a reload: say it might have happened
    if (inFlight.has(status)) settle(status.note, "working");
    else settle("STOPPED BEFORE IT FINISHED — CHECK WHETHER IT WENT THROUGH BEFORE ASKING AGAIN", "no");
    return box;
  }
  if (status) {
    settle(status.note, status.state !== "done" ? "no" : isDelete ? "gone" : "");
    return box;
  }
  const buttons = isEvent ? [["Create", "send"]] : isDelete ? [["Delete", "send"]] : [["Send", "send"], ["Save draft", "draft"]];
  buttons.forEach(([label, mode], i) => {
    const b = el("button", "btn" + (i ? " ghost" : isDelete ? " danger" : ""), label);
    b.disabled = !ctx.live;
    b.onclick = () => confirm(mode);
    go.append(b);
  });
  const cancel = el("button", "btn ghost", "Cancel");
  cancel.disabled = !ctx.live;
  cancel.onclick = () => ctx.setStatus({ state: "cancelled", note: isDelete ? "CANCELLED — NOTHING WAS DELETED" : "CANCELLED — NOTHING WAS SENT OR CREATED" });
  go.append(cancel);

  async function confirm(mode) {
    // Saved before the request: any re-render from now on shows this instead of live buttons
    const working = { state: "working", note: mode === "draft" ? "SAVING DRAFT…" : isEvent ? "CREATING…" : isDelete ? "DELETING…" : "SENDING…" };
    inFlight.add(working);
    ctx.setStatus(working);
    const result = await runAction({ sessionId: ctx.sessionId, action: a, mode });
    if (result.busy) { // Claude is still answering: nothing happened, so bring the buttons back
      ctx.setStatus(undefined);
      return;
    }
    ctx.setStatus(result.ok ? { state: "done", note: "✓ " + result.note } : { state: "failed", note: "✗ " + result.note });
    ctx.afterAct?.();
  }
  return box;
}

// Runs a confirmed action in the helper's one-off run (also used by ticking an all-day event in Tasks).
// Resolves to { ok, note }: ok only if Claude actually called the write tool.
export async function runAction({ sessionId, action, mode }) {
  let text = "", error = null, usedTool = false;
  try {
    const r = await post("/api/claude/act", { sessionId, action, mode, allow: state.claude?.allow });
    if (r.status === 409) return { ok: false, busy: true, note: "Claude is still answering — try again in a moment" };
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The helper refused it");
    await readStream(r, ev => {
      if (ev.type === "text") text += ev.text;
      // Only the write tool counts (a delete looks the event up first); an older helper doesn't send `write`
      if (ev.type === "step") { if (ev.denied) error = "Claude wasn't allowed to do it"; else if (ev.write !== false) usedTool = true; }
      if (ev.type === "done" && ev.error) error = ev.error;
    });
  } catch (e) { error = /fetch|network/i.test(e.message) ? "Helper not running" : e.message; }
  const said = plainText(text).replace(/\s+/g, " ").slice(0, 200);
  if (!error && !usedTool) error = said || "Claude didn't do it"; // it answered without calling the tool
  return error ? { ok: false, note: error } : { ok: true, note: said || "Done" };
}
