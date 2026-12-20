// Claude: ask about your day from the dashboard. Answers come from Claude Code on your plan via the
// helper (claude-chat.js), streamed in. The settings panel sets what Claude may see (tasks, notes), read
// (connected Google Calendar, Gmail, Notion, Wispr Flow) and do (events, deleting your own events and emails
// after you confirm, music).
import { state, save } from "../core/store.js";
import { shownTasks, shownDone } from "../core/secret-tasks.js";
import { el } from "../core/dom.js";
import { markdown } from "../core/markdown.js";
import { postJson } from "../core/api.js";
import { isOpen, setOpen, setReadout } from "../core/dock.js";
import { addSetting } from "../core/settings-registry.js";
import { refreshSettings, hideSettings } from "../core/settings.js";
import { hint, sub } from "../core/settings-ui.js";
import { parseAnswer, plainText, readStream, renderAction, runMusic, spokenAnswer, musicRan } from "./claude-actions.js";
import { mountRecall } from "./claude-recall.js";
import { rememberQuestion } from "../core/memory-sync.js";

const QUICK = ["Plan my day", "Anything urgent in my email?", "Break down my active task", "Play something calm"];
const CHIPS = [
  ["SEES", [["tasks", "Tasks"], ["notes", "Notes"], ["memory", "Memory"]]],
  ["CAN READ", [["gcal", "Calendar"], ["gmail", "Gmail"], ["notion", "Notion"], ["wispr", "Wispr"]]],
  ["CAN DO", [["events", "Events"], ["delete", "Delete"], ["email", "Email"], ["music", "Spotify"], ["commands", "Dashboard"]]],
];
const PUBLIC_CHIPS = new Set(["SEES"]), ACCOUNT_CHIPS = new Set(["CAN READ", "CAN DO"]);
const RED_CHIPS = new Set(["delete"]); // red LED: it removes things
const DEFAULT_ALLOW = { tasks: true, notes: true, memory: true, gcal: true, gmail: true, notion: false, wispr: false, events: true, delete: true, email: true, music: true, commands: true };
const KEEP_MESSAGES = 40;
const FOLLOW_PX = 40; // within this of the bottom, a streaming answer keeps the log scrolled to its end

export function mount(card) {
  card.innerHTML = `
    <h2><span>Claude</span><span class="h-actions"><span class="lamp" title="This chat has read something a stranger could have written: mail, a calendar, a page, a playlist's name. Its commands wait for your click until you press NEW."></span><button class="new" title="Start a new chat">NEW</button></span></h2>
    <div class="log well"></div>
    <div class="quick"></div>
    <form class="ask"><textarea rows="1" placeholder="Ask Claude…" spellcheck="false"></textarea><button class="btn send">Send</button></form>`;
  const q = sel => card.querySelector(sel);
  const log = q(".log"), quick = q(".quick"), form = q(".ask"), input = form.querySelector("textarea"), sendBtn = q(".send");
  const recall = mountRecall({ form, input, sendBtn, after: log });
  state.claude ??= {};
  const chat = state.claude;
  chat.allow = { ...DEFAULT_ALLOW, ...chat.allow };
  chat.messages ??= [];
  let streaming = null; // { controller, msg } while an answer is coming in

  // Start Claude Code in the helper before the question is typed, so the answer comes quickly.
  // Nothing is sent to Claude (no tokens); the helper ignores this if a matching session is waiting.
  const warm = () => postJson("/api/claude/warm", { allow: chat.allow, sessionId: chat.sessionId }).catch(() => {});

  // Changing a chip restarts the session with the new tools. Which of your accounts Claude may read and act in is private.
  addSetting("claude", () => permissionChips(chat, warm, PUBLIC_CHIPS));
  addSetting("claude", () => permissionChips(chat, warm, ACCOUNT_CHIPS), { private: true });
  q(".new").onclick = () => { if (streaming) return; chat.messages = []; chat.sessionId = null; chat.tainted = chat.holdMusic = false; save(); render(); warm(); input.focus(); };

  // ---- rendering ----
  const nodes = new WeakMap(); // message → its element, so a streaming answer can be redrawn on its own
  const drawMessage = msg => { const node = renderMessage(msg); nodes.set(msg, node); return node; };
  function render() {
    log.replaceChildren(...(chat.messages.length ? chat.messages.map(drawMessage) : [el("div", "empty", "Ask about your tasks, your day, or anything else.")]));
    quick.replaceChildren(...(chat.messages.length ? [] : QUICK.map(text => {
      const b = el("button", "btn ghost", text);
      b.type = "button";
      b.onclick = () => ask(text);
      return b;
    })));
    q(".lamp").textContent = chat.tainted ? "READ OUTSIDE TEXT · CLICKS ON" : "";
    sendBtn.textContent = streaming ? "Stop" : "Send";
    sendBtn.classList.toggle("stop", !!streaming);
    log.scrollTop = log.scrollHeight;
  }

  function renderMessage(msg) {
    if (msg.who === "you") return el("div", "msg you", msg.text);
    const box = el("div", "msg bot");
    box.append(el("span", "who", "CLAUDE"));
    for (const s of msg.steps || []) box.append(el("span", "step" + (s.denied ? " denied" : ""), s.label));
    const live = msg !== streaming?.msg;
    for (const part of parseAnswer(msg.text || "")) {
      if (part.type === "md") {
        const div = el("div", "md");
        div.innerHTML = markdown(part.text); // markdown() escapes everything it's given
        box.append(div);
      } else {
        msg.acts ??= {};
        box.append(renderAction(part.action, msg.acts[part.index], {
          live, sessionId: msg.sessionId,
          setStatus: status => { msg.acts[part.index] = status; save(); render(); },
          afterAct: warm, // the action ran in its own process; get a fresh session that knows about it
        }));
      }
    }
    if (msg === streaming?.msg) {
      if (!msg.text && !msg.steps?.length) box.append(el("span", "thinking", "THINKING…"));
      else box.append(el("span", "cursor"));
    }
    if (msg.error) box.append(el("p", "error", msg.error));
    if (live && plainText(msg.text || "")) box.append(answerTools(msg));
    return box;
  }

  function answerTools(msg) {
    const row = el("div", "acts");
    const notes = el("button", "act", msg.toNotes ? "✓ IN NOTES" : "→ NOTES");
    notes.onclick = () => {
      if (msg.toNotes) return;
      state.notes = [state.notes, plainText(msg.text)].filter(Boolean).join("\n\n");
      msg.toNotes = true;
      save();
    };
    const copy = el("button", "act", "COPY");
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(plainText(msg.text)); copy.textContent = "✓ COPIED"; } catch { copy.textContent = "COPY FAILED"; }
    };
    row.append(notes, copy);
    return row;
  }

  // While text streams in, only the answer that's growing is redrawn (at most once a frame): rebuilding
  // the whole log each frame re-parsed every message and swallowed clicks on the older ones. It only
  // scrolls along if you're already at the bottom, so you can scroll up and read meanwhile.
  function renderStreaming() {
    const msg = streaming?.msg, old = msg && nodes.get(msg);
    if (!old?.isConnected) return render();
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < FOLLOW_PX;
    old.replaceWith(drawMessage(msg));
    if (atBottom) log.scrollTop = log.scrollHeight;
  }
  let pending = false;
  const renderSoon = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; if (streaming) renderStreaming(); }); } };

  // ---- asking ----
  async function ask(text, { spoken = false } = {}) {
    text = text.trim();
    if (!text || streaming) return;
    const msg = { who: "bot", text: "", steps: [], sessionId: chat.sessionId };
    rememberQuestion(text); // only when Settings → Memory keeps your questions
    chat.messages.push({ who: "you", text }, msg);
    chat.messages = chat.messages.slice(-KEEP_MESSAGES);
    streaming = { controller: new AbortController(), msg };
    setReadout("claude", "thinking…");
    render();
    try {
      const r = await postJson("/api/claude/ask", { text, context: context(chat.allow), allow: chat.allow, sessionId: chat.sessionId, spoken }, streaming.controller.signal);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The helper refused the question");
      let finished = false;
      await readStream(r, ev => {
        if (ev.type === "text") msg.text += ev.text;
        else if (ev.type === "step") msg.steps.push({ label: ev.label, denied: ev.denied });
        else if (ev.type === "done") {
          finished = true;
          if (ev.sessionId) chat.sessionId = msg.sessionId = ev.sessionId;
          if (ev.tainted !== undefined) { chat.tainted = ev.tainted; chat.holdMusic = ev.holdMusic; }
          if (ev.error) msg.error = ev.error;
        }
        renderSoon();
      });
      // The stream closed without its "done" line: the helper (or Claude Code) stopped mid-answer
      if (!finished && !msg.error) msg.error = "The helper stopped in the middle of the answer.";
    } catch (e) {
      // "Failed to fetch" or "network error": the helper isn't there (or went away mid-stream)
      msg.error = e.name === "AbortError" ? "Stopped." : /fetch|network/i.test(e.message) ? "Can't reach the helper — it should restart within a minute." : e.message;
    }
    streaming = null;
    if (!msg.error) await runMusicActions(msg); // a stopped or broken answer may hold half a plan: don't play it
    // Answered while the card was closed: say so on the dock key until it's opened
    if (!isOpen("claude")) unseen++;
    showReadout();
    save();
    render();
  }

  let unseen = 0;
  const showReadout = () => setReadout("claude", unseen ? `${unseen} new` : "ask", { badge: unseen });
  card.addEventListener("dockopen", () => { unseen = 0; showReadout(); warm(); });
  input.addEventListener("focus", warm); // e.g. the card was already open when the dashboard started

  async function runMusicActions(msg) {
    msg.acts ??= {};
    for (const part of parseAnswer(msg.text)) {
      if (part.type === "action" && part.action.kind === "music" && !msg.acts[part.index] && chat.allow.music) {
        // The same rule as commands: after reading outside text, nothing plays without a click
        msg.acts[part.index] = chat.holdMusic ? { state: "held" } : await runMusic(part.action);
      }
    }
  }

  form.onsubmit = e => {
    e.preventDefault();
    if (streaming) { streaming.controller.abort(); return; }
    recall.off(); // a search typed with RECALL on is asked as a question when sent
    const text = input.value;
    input.value = "";
    ask(text);
  };
  // Enter sends; while an answer streams it does nothing (submitting would stop the answer; Stop does that)
  input.onkeydown = e => {
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (!streaming) form.requestSubmit();
  };
  const showCard = () => {
    hideSettings();
    if (!isOpen("claude")) setOpen("claude", true); // warms up via "dockopen"
  };
  // A spoken question (core/talk.js): the same, and the answer goes back to be said out loud
  window.addEventListener("claude:ask-spoken", async e => {
    const answer = detail => window.dispatchEvent(new CustomEvent("jarvis:answer", { detail }));
    if (streaming) return answer({ text: "Hold on, I'm still answering the last one, Meatbag." });
    showCard();
    await ask(e.detail, { spoken: true });
    const last = chat.messages.at(-1);
    const held = Object.values(last?.acts || {}).some(status => status?.state === "held");
    answer({ text: last?.error || (held ? "That one needs your click, Sir." : spokenAnswer(last?.text || "")), music: musicRan(last?.text || "", last?.acts), tainted: !!chat.tainted || !!last?.error });
  });
  // Quick capture (core/capture.js) with "@…": open this card and ask straight away. While another answer is
  // coming in it waits in the box, or it would be lost.
  window.addEventListener("claude:ask", e => {
    showCard();
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (streaming) input.value = e.detail; else ask(e.detail);
  });
  showReadout();
  render();
}

// In the settings panel: chips that switch what Claude can see, read and do (saved)
function permissionChips(chat, onChange, groups) {
  const nodes = [];
  for (const [label, chips] of CHIPS.filter(([label]) => groups.has(label))) {
    const row = el("div", "set-chips");
    for (const [key, name] of chips) {
      const b = el("button", "set-chip" + (RED_CHIPS.has(key) ? " red" : "") + (chat.allow[key] ? " on" : ""), name);
      b.type = "button";
      b.onclick = () => { chat.allow = { ...chat.allow, [key]: !chat.allow[key] }; save(); refreshSettings("claude"); onChange(); };
      row.append(b);
    }
    nodes.push(sub(label), row);
  }
  if (groups === PUBLIC_CHIPS) nodes.push(hint("Memory lets Claude search your saved days, read-only. Uses your Claude Code plan."));
  else nodes.push(hint("Events and emails only happen when you press the key. Deletes only your own events, one at a time."));
  return nodes;
}

// What's sent with every question: the time, and the tasks/notes if you allow them
function context(allow) {
  const now = new Date(), tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const off = -now.getTimezoneOffset(), sign = off >= 0 ? "+" : "-";
  const utc = `UTC${sign}${String(Math.floor(Math.abs(off) / 60)).padStart(2, "0")}:${String(Math.abs(off) % 60).padStart(2, "0")}`;
  const lines = [`Now: ${now.toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })} (${tz}, ${utc})`];
  if (allow.tasks) {
    lines.push("Tasks (* = active, x = done):");
    const tasks = shownTasks(); // secret tasks never reach Claude
    for (const t of tasks) {
      const subs = (t.subs || []).map(s => `${s.done ? "[x]" : "[ ]"} ${s.name}`).join("; ");
      lines.push(`${t.id === state.activeId ? "*" : t.done ? "x" : "-"} ${t.name}${t.pomos ? ` (${t.pomos} pomodoros)` : ""}${subs ? ` — subtasks: ${subs}` : ""}`);
    }
    if (!tasks.length) lines.push("(none)");
    const finished = shownDone().filter(d => !state.tasks.some(t => t.id === d.id)).map(d => d.name); // they've left the list above
    if (finished.length) lines.push(`Finished earlier today: ${finished.join("; ")}`);
  }
  if (allow.notes) lines.push("Notes:", state.notes?.trim() || "(empty)");
  if (allow.commands && state.links?.length) lines.push(`Quick links: ${state.links.map(l => l.name).join(", ")}`);
  return lines.join("\n");
}
