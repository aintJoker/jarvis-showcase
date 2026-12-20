// The one box (Ctrl+Alt+N, core/capture.js): where does a typed or spoken line go? No DOM and no Claude, so it's quick,
// free, works while Claude is logged out, and the tests run it under Node.
//   @…, or a question                    → ask   (the Claude card)
//   a sentence Jarvis knows ("next song") → cmd   (the command layer, like talking: core/voice-phrases.js)
//   note … / buy … / a grocery / taught   → note / shop / task (the phone's own sorting: core/sorter.js)
//   bday Ola 14.01 / idea mamma jam       → bday / idea (the People radar)
//   anything else                         → task
// What you've taught it by correcting a guess (state.learnedWords) wins over everything but "@".
import { sortInput } from "./sorter.js";
import { matchPhrase, findLearned } from "./voice-phrases.js";

export const KINDS = ["task", "shop", "note", "ask"]; // what Tab cycles through ("cmd" only when a command was found)
export const LABELS = { task: "TASK", shop: "SHOP", note: "NOTE", ask: "ASK CLAUDE", cmd: "COMMAND", bday: "BIRTHDAY", idea: "GIFT IDEA" };
export const MAX_LINE_CHARS = 400;

// English and Norwegian question openers, or a question mark at the end. "Can you…" and "kan du…" are questions too:
// Claude has the command tool for those.
const QUESTION = /^(what|whats|what's|when|who|whose|how|why|where|which|is|are|was|were|can|could|would|will|do|does|did|should|hva|når|hvem|hvordan|hvorfor|hvor|hvilken|hvilke|kan|kunne|skal|er|har)\b|\?\s*$/iu;

// opts: { learned: state.learnedWords, phrases: state.voice.phrases, hasLink(name) → bool }
// Returns { kind, text, why, command? } or null for an empty line.
export function routeLine(raw, { learned = {}, phrases = [], hasLink = () => true } = {}) {
  const text = String(raw ?? "").trim().slice(0, MAX_LINE_CHARS);
  if (!text) return null;
  if (text.startsWith("@")) {
    const rest = text.slice(1).trim();
    return rest ? { kind: "ask", text: rest, why: "starts with @" } : null;
  }
  const sorted = sortInput(text, learned);
  if (sorted.why === "you taught me") return sorted;
  const command = findLearned(text, phrases) || matchPhrase(text);
  // "open the project folder" with no such Quick link: a question for Claude, which knows the names (like talk.js)
  if (command?.name === "link.open" && !hasLink(command.args?.name)) return { kind: "ask", text, why: "which link?" };
  if (command) return { kind: "cmd", text, why: describe(command), command };
  if (sorted.kind !== "task" || sorted.why === "task") return sorted; // "task …" in front: a task, without the word
  if (QUESTION.test(text)) return { kind: "ask", text, why: "a question" };
  return { kind: "task", text, why: "" };
}

// The next kind for Tab or a click on the chip (the box then sends the line as typed)
export function nextKind(kind, hasCommand) {
  const ring = hasCommand ? ["cmd", ...KINDS] : KINDS;
  return ring[(ring.indexOf(kind) + 1) % ring.length];
}

const describe = ({ name, args }) => [name, ...Object.values(args || {})].join(" · ");
