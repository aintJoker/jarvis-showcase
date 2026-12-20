// Interview trainer (the TRAIN key): the "💡 Learning" notes Claude Code wrote in your chats come back as interview
// questions. Answer by typing or talking (talking only fills the box, so you can fix what Whisper misheard), Claude grades
// it 0-5 with what you got and what you missed, and core/srs.js decides when the question comes back.
// The notes, questions and grading are on the helper (trainer.js); what you've practised is saved in state.trainer.
import { state, save, tallyDay } from "../core/store.js";
import { el } from "../core/dom.js";
import { postJson } from "../core/api.js";
import { setReadout } from "../core/dock.js";
import { addSetting } from "../core/settings-registry.js";
import { row, seg, hint } from "../core/settings-ui.js";
import { refreshSettings } from "../core/settings.js";
import { review, queue, nextDue, NEW_PER_DAY } from "../core/srs.js";
import { listen } from "../core/mic.js";
import { isRealSpeech } from "../core/mic-gate.js";
import { loadSpeech, transcribe } from "../core/speech.js";

const MAX_ANSWER_CHARS = 3000;
const NEW_CHOICES = [1, 3, 5];
const MIC_PROBLEMS = {
  NotAllowedError: "The microphone is blocked. Check Windows' microphone privacy settings, Sir.",
  NotFoundError: "No microphone found, Dude.",
  NotReadableError: "Another program is holding the microphone, Bro.",
};
const MIC_IDLE = "TAP TO TALK · STOPS WHEN YOU PAUSE · TAP AGAIN TO ADD MORE";

const settings = () => state.trainer ??= { cards: {}, mode: "type", newPerDay: NEW_PER_DAY };
const standIn = note => `Explain "${note.title}" the way you would in an interview, with an example.`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const dayLabel = day => new Date(day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).toUpperCase();

// `code` spans in a note, written as text nodes: notes come from transcripts and are never parsed as HTML
function withCode(text) {
  const p = el("p");
  String(text).split("`").forEach((part, i) => p.append(i % 2 ? el("code", null, part) : document.createTextNode(part)));
  return p;
}

export function mount(card) {
  card.innerHTML = `
    <h2><span>Interview trainer</span><span class="h-actions"><span class="count"></span><button type="button" class="skip" title="Ask it later">SKIP</button></span></h2>
    <div class="body"></div>
    <details class="library"><summary></summary>
      <input type="text" class="find" placeholder="Find a note…" spellcheck="false">
      <div class="well lib"></div></details>`;
  const body = card.querySelector(".body"), count = card.querySelector(".count"), skipBtn = card.querySelector(".skip");
  const library = card.querySelector(".library"), find = card.querySelector(".find"), lib = card.querySelector(".lib");

  let notes = null, loadError = "", order = [], view = "question", result = null, asking = false;
  let mic = null, micBusy = false;

  const today = () => tallyDay();
  const cards = () => settings().cards;
  const newSeen = () => (settings().newDay === today() ? settings().newSeen || 0 : 0);
  const current = () => notes?.find(n => n.id === order[0]);

  const skippedSet = new Set(); // skipped this time the window is open: they go to the back of the queue
  function rebuild() {
    const ids = queue(notes || [], cards(), today(), newSeen(), settings().newPerDay ?? NEW_PER_DAY).map(n => n.id);
    order = [...ids.filter(id => !skippedSet.has(id)), ...ids.filter(id => skippedSet.has(id))];
    // Today's question for the phone's Your minute card (core/phone-snapshot.js): the question and the note's gist
    const n = current(), next = n?.question ? { q: n.question, a: `${String(n.title).replace(/[.:\s]+$/, "")}: ${String(n.body || "").slice(0, 300)}` } : null;
    if (JSON.stringify(next) !== JSON.stringify(state.trainerNext ?? null)) { state.trainerNext = next; save(); }
  }

  async function loadNotes() {
    try {
      const r = await fetch("/api/trainer/notes");
      if (!r.ok) throw new Error("HTTP " + r.status);
      notes = (await r.json()).notes || [];
      loadError = "";
    } catch (e) {
      console.error("Trainer notes didn't load", e);
      loadError = "Couldn't read the notes, Meatbag. Restart Jarvis from the tray if the helper is old.";
    }
    rebuild();
    render();
    writeMissingQuestions();
  }

  // Claude writes the questions once per note, in one batch for today's queue and the next few, and they're saved
  async function writeMissingQuestions() {
    if (asking || !notes) return;
    const missing = [...order, ...notes.map(n => n.id)].filter((id, i, all) => all.indexOf(id) === i && !notes.find(n => n.id === id)?.question).slice(0, 20);
    if (!missing.length) return;
    asking = true;
    try {
      const r = await postJson("/api/trainer/questions", { ids: missing });
      const made = r.ok ? (await r.json()).questions || {} : {};
      for (const n of notes) if (made[n.id]) n.question = made[n.id];
    } catch (e) {
      console.error("Trainer questions failed", e);
    }
    asking = false;
    if (view === "question" && !body.querySelector("textarea")?.value) render(); // never swap the question under an answer
  }

  function schedule(note, score) {
    const s = settings(), isNew = !s.cards[note.id];
    s.cards = { ...s.cards, [note.id]: review(s.cards[note.id], score, today()) };
    if (isNew) { s.newSeen = newSeen() + 1; s.newDay = today(); }
    save();
  }

  async function grade(note, question, text, buttons, status) {
    buttons.forEach(b => { b.disabled = true; });
    buttons[0].textContent = "Grading…";
    status.textContent = "";
    try {
      const r = await postJson("/api/trainer/grade", { id: note.id, question, answer: text });
      const g = await r.json();
      if (!r.ok || g.error) throw new Error(g.error === "busy" ? "Claude is still on the last one. Try again in a moment." : g.error || "HTTP " + r.status);
      schedule(note, g.score);
      result = { note, question, ...g, card: cards()[note.id] };
      view = "result";
      render();
    } catch (e) {
      console.error("Grading failed", e);
      status.textContent = "Grading failed: " + e.message.replace(/([^.!?])$/, "$1.") + " Your answer is still here.";
      buttons.forEach(b => { b.disabled = false; });
      buttons[0].textContent = "Grade me";
    }
  }

  // ---- talking: the microphone fills the same box ----
  async function tapMic(box, micRow, label) {
    if (micBusy) return;
    if (mic) return mic.stop();
    try {
      const has = await (await fetch("/api/voice-model")).json();
      if (!has.present) { label.textContent = "HEARING NEEDS THE VOICE MODEL: TAP CTRL+ALT+V ONCE TO DOWNLOAD IT"; return; }
    } catch { /* let the model load say what's wrong */ }
    loadSpeech().catch(e => console.error(e)); // wakes up while you talk
    try {
      mic = await listen();
    } catch (e) {
      label.textContent = (MIC_PROBLEMS[e.name] || "The microphone wouldn't open, Meatbag.").toUpperCase();
      return;
    }
    micRow.classList.add("live");
    label.textContent = "LISTENING · TAP TO STOP";
    const audio = await mic.done;
    mic = null;
    micRow.classList.remove("live");
    if (!audio) { label.textContent = "DIDN'T HEAR ANYTHING · " + MIC_IDLE; return; }
    micBusy = true;
    label.textContent = "WRITING DOWN WHAT YOU SAID…";
    try {
      const { text } = await transcribe(audio);
      if (isRealSpeech(text)) {
        box.value = (box.value.trim() ? box.value.trim() + " " : "") + text.trim();
        box.dispatchEvent(new Event("input"));
      }
      label.textContent = MIC_IDLE;
    } catch (e) {
      console.error(e);
      label.textContent = "HEARING FAILED · DETAILS ARE IN THE CONSOLE";
    }
    micBusy = false;
  }
  const stopMic = () => { try { mic?.stop(); } catch { /* already closed */ } };

  // ---- views ----
  function questionView(note) {
    const question = note.question || standIn(note);
    const q = el("div", "well q");
    q.append(el("small", null, (note.at ? "FROM " + dayLabel(note.at.slice(0, 10)) + " · " : "") + note.title.toUpperCase()), document.createTextNode(question));

    const mode = settings().mode === "talk" ? "talk" : "type";
    const sw = el("div", "mode");
    for (const m of ["type", "talk"]) {
      const b = el("button", m === mode ? "on" : null, m.toUpperCase());
      b.type = "button";
      b.onclick = () => { stopMic(); settings().mode = m; save(); render(); refreshSettings("trainer"); };
      sw.append(b);
    }
    const head = el("div", "row");
    head.append(el("span", "note label", "YOUR ANSWER"), sw);

    const box = el("textarea");
    box.maxLength = MAX_ANSWER_CHARS;
    box.placeholder = mode === "talk" ? "Tap the button and talk. Your words land here, and you can fix them…" : "Explain it like you're in the interview, Meatbag…";
    box.value = settings().draft?.id === note.id ? settings().draft.text : "";
    box.oninput = () => { settings().draft = { id: note.id, text: box.value }; save(); };

    const parts = [q, head, box];
    if (mode === "talk") {
      const micRow = el("div", "well mic"), dot = el("button", "dot"), label = el("span", null, MIC_IDLE);
      dot.type = "button";
      dot.title = "Tap to talk";
      dot.onclick = () => tapMic(box, micRow, label);
      micRow.append(dot, label);
      parts.push(micRow);
    }

    const acts = el("div", "acts"), go = el("button", "btn", "Grade me"), show = el("button", "btn ghost", "Just show me");
    go.type = show.type = "button";
    const status = el("p", "note status");
    go.onclick = () => {
      const text = box.value.trim();
      if (!text) { box.placeholder = "Nothing to grade yet, Coolguy. Type or talk first."; box.focus(); return; }
      stopMic();
      grade(note, question, text, [go, show], status);
    };
    show.onclick = () => {
      stopMic();
      schedule(note, 0);
      result = { note, question, score: 0, shown: true, card: cards()[note.id] };
      view = "result";
      render();
    };
    box.onkeydown = e => { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); go.click(); } };
    acts.append(go, show);
    parts.push(acts, status);
    return parts;
  }

  function resultView() {
    const { note, score, got, missed, shown, card: c } = result;
    const box = el("div", "well grade");
    if (!shown) {
      const s = el("div", "score");
      s.append("SCORE ");
      for (let i = 0; i < 5; i++) s.append(el("i", i < score ? "lit" + (score < 4 ? " mid" : "") : null));
      s.append(` ${score}/5`);
      const g = el("div", "got"), m = el("div", "miss");
      g.append(el("b", null, "GOT: "), got || "Not much this time.");
      m.append(el("b", null, "MISSED: "), missed || "Nothing important.");
      box.append(s, g, m);
    }
    const left = order.length - 1;
    box.append(el("div", "note next", (c.interval === 1 ? "BACK TOMORROW" : `BACK IN ${c.interval} DAYS`) + ` · ${left} LEFT TODAY`));
    const orig = el("details");
    orig.open = !!shown;
    orig.append(el("summary", null, "THE ORIGINAL NOTE"), withCode(note.body));
    box.append(orig);
    const next = el("button", "btn", left ? "Next question" : "Done");
    next.type = "button";
    next.onclick = () => {
      if (settings().draft?.id === note.id) delete settings().draft;
      save();
      view = "question";
      result = null;
      skippedSet.delete(note.id);
      order = order.filter(id => id !== note.id);
      rebuild();
      render();
    };
    return [box, next];
  }

  function doneView() {
    const later = nextDue(cards(), today());
    return [el("div", "well empty", "All done for today, Coolguy." + (later ? ` Next one is due ${dayLabel(later)}.` : "") +
      " Want more? Raise new questions a day in ⚙, or pick any note from the library.")];
  }

  function renderLibrary() {
    const all = notes || [], term = find.value.trim().toLowerCase();
    library.querySelector("summary").textContent = `LIBRARY · ${plural(all.length, "note").toUpperCase()}`;
    const rows = all.filter(n => !term || n.title.toLowerCase().includes(term) || n.body.toLowerCase().includes(term))
      .slice().reverse().map(n => {
        const c = cards()[n.id], isDue = c && c.due <= today();
        const r = el("button", "lib-row" + (isDue ? " due" : "")), tag = c ? (isDue ? "DUE" : `${c.score}/5 · ${dayLabel(c.due)}`) : "NEW";
        r.type = "button";
        r.title = "Practise this one now";
        r.append(el("span", null, n.title), el("span", null, tag));
        r.onclick = () => {
          stopMic();
          order = [n.id, ...order.filter(id => id !== n.id)];
          view = "question";
          result = null;
          render();
          body.querySelector("textarea")?.focus();
        };
        return r;
      });
    lib.replaceChildren(...(rows.length ? rows : [el("div", "note", all.length ? "No note matches that." : "No notes yet.")]));
  }

  function render() {
    const note = current(), dueCount = order.length - (view === "result" ? 1 : 0);
    count.textContent = notes ? (dueCount > 0 ? `${dueCount} DUE` : "ALL DONE") : "";
    skipBtn.hidden = view !== "question" || order.length < 2;
    setReadout("trainer", !notes ? "…" : dueCount > 0 ? `${dueCount} due` : "done");
    if (loadError) body.replaceChildren(el("p", "note", loadError));
    else if (!notes) body.replaceChildren(el("p", "note", "Reading your learning notes…"));
    else if (!notes.length) body.replaceChildren(el("div", "well empty", "No learning notes yet, Meatbag. They come from the 💡 Learning notes in your Claude Code chats."));
    else if (view === "result" && result) body.replaceChildren(...resultView());
    else if (note) body.replaceChildren(...questionView(note));
    else body.replaceChildren(...doneView());
    renderLibrary();
  }

  skipBtn.onclick = () => {
    if (order.length < 2) return;
    stopMic();
    skippedSet.add(order[0]);
    order = [...order.slice(1), order[0]];
    render();
  };
  find.oninput = renderLibrary;

  addSetting("trainer", () => [
    row("Answer by", seg([["type", "TYPE"], ["talk", "TALK"]], settings().mode === "talk" ? "talk" : "type", m => { settings().mode = m; save(); refreshSettings("trainer"); render(); })),
    row("New questions a day", seg(NEW_CHOICES.map(n => [n, String(n)]), settings().newPerDay ?? NEW_PER_DAY, n => { settings().newPerDay = n; save(); refreshSettings("trainer"); rebuild(); render(); })),
    hint("The TYPE / TALK switch on the card changes this too. Talking needs the voice model (talk once: Ctrl+Alt+N twice). Each graded answer is one small Haiku request on your plan; questions are written once per note and saved."),
  ]);

  // New notes appear as you chat with Claude Code, and a new day brings new questions: look again when the window comes back
  document.addEventListener("visibilitychange", () => { if (!document.hidden && view === "question" && !body.querySelector("textarea")?.value) loadNotes(); });
  loadNotes();
}
