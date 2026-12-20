// Sentences Jarvis understands by itself, in English and Norwegian, so they cost no Claude usage and run at once.
// A sentence has to match from start to end: "should I skip this song?" isn't "skip this song", and goes to Claude.
// A phrase only picks the command: command-list.js still decides whether it needs a click.
//
// The phrase book adds your own sentences to these: when Claude turned a spoken sentence into exactly one command in a
// chat that read nothing from outside, Jarvis offers to remember it, and it costs no Claude from then on.
import { checkCommand } from "./command-list.js";

export const MAX_PHRASES = 100;
const MAX_PHRASE_CHARS = 120;
const MIN_PHRASE_CHARS = 8, MIN_PHRASE_WORDS = 2; // a learned "okay" or "go" would fire on anything the mic picks up
const SONG = "(?:(?:this|the) )?(?:song|track)";
const SANG = "(?:denne |den )?(?:sangen|låten|sang|låt)";
const TIMER = "(?:the )?timer";
const TIMEREN = "(?:timeren|tidtakeren|nedtellingen)";
const TASK_LIST = "(?:(?:my|the) )?(?:tasks?|task list|to-?do list|list)";
const OPPGAVER = "(?:oppgavene(?: mine)?|oppgavelist[ae]n?|list[ae]n?)";

const fixed = (name, pattern, args = {}) => ({ name, pattern: new RegExp(`^(?:${pattern})$`, "iu"), args: () => args });
// {what} in each sentence is the task's name
const named = (name, arg, patterns, tidy = text => text) => patterns.map(pattern => ({
  name,
  pattern: new RegExp(`^${pattern.replace("{what}", "(?<what>.+?)")}$`, "iu"),
  args: m => ({ [arg]: tidy(m.groups.what.trim()) }),
}));
const capitalised = text => text.charAt(0).toLocaleUpperCase("nb") + text.slice(1);

const PHRASES = [
  fixed("music.next", `skip(?: ${SONG})?|next(?: ${SONG})?|hopp over(?: ${SANG})?|neste(?: ${SANG})?|bytt ${SANG}`),
  fixed("music.prev", `previous(?: ${SONG})?|go back a song|forrige(?: ${SANG})?`),
  // Play and pause, not a toggle: "play spotify" must never stop what's already playing
  fixed("music.play", "play(?: (?:the |some |a )?(?:music|song)| spotify)?|resume(?: (?:the )?music| spotify)?|start (?:the )?music|start spotify|spill(?: musikk| musikken| en sang| spotify)?|start musikken|fortsett(?: musikken| spotify)?"),
  fixed("music.pause", "(?:pause|stop)(?: (?:the )?music| spotify)?|(?:pause|stopp)(?: musikken| spotify)?"),
  fixed("volume.up", "volume up|turn (?:it |the (?:volume|sound|music) )?up|turn up the (?:volume|sound|music)|skru opp(?: lyden| volumet| musikken)?"),
  fixed("volume.down", "volume down|turn (?:it |the (?:volume|sound|music) )?down|turn down the (?:volume|sound|music)|skru ned(?: lyden| volumet| musikken)?"),
  fixed("volume.mute", "mute|unmute|mute (?:the )?(?:sound|volume|pc)|demp lyden|skru av lyden"),
  fixed("pc.lock", "lock (?:the |my )?(?:pc|computer|screen)|lås (?:pc-?en|maskinen|skjermen)(?: min)?"),
  fixed("timer.pause", `(?:pause|stop) ${TIMER}|(?:pause|stopp) ${TIMEREN}`),
  fixed("timer.start", `start ${TIMER}|start (?:a )?focus(?: session)?|start ${TIMEREN}|start fokus(?:økt)?|start (?:en )?økt`, { mode: "focus" }),
  fixed("timer.start", "(?:start|take) a short break|(?:start |ta )?(?:en )?kort pause", { mode: "short" }),
  fixed("timer.start", "(?:start|take) a long break|(?:start |ta )?(?:en )?lang pause", { mode: "long" }),
  ...named("task.remove", "name", [
    "(?:delete|remove) (?:the )?task:? {what}", "(?:delete|remove) (?:the )?{what} task",
    "(?:slett|fjern) oppgaven:? {what}", "(?:slett|fjern) oppgave:? {what}",
  ]),
  ...named("task.done", "name", [
    "tick off (?:the )?{what} task", "tick off (?:the )?{what}", "mark (?:the )?{what} (?:as )?done", "{what} is done",
    "kryss av (?:for )?{what}", "marker {what} som ferdig", "{what} er ferdig", "fullfør {what}",
  ]),
  ...named("task.add", "name", [
    `add {what} to ${TASK_LIST}`, "add (?:a )?(?:new )?task:? {what}", "new task:? {what}",
    `legg til {what} (?:i|på) ${OPPGAVER}`, "legg til (?:en )?(?:ny )?oppgave:? {what}", "ny oppgave:? {what}",
  ], capitalised),
  ...named("link.open", "name", ["open (?:up )?(?:my |the )?{what}", "go to (?:my |the )?{what}", "åpne (?:min |mitt |mi |mine )?{what}", "gå til (?:min |mitt |mi )?{what}"]),
];

const ADDRESS = /^(?:(?:hey|hi|hei|ok|okay) )?jarvis\W+/iu;

// The start of a text, cut at the end of a sentence when it can be
export function shortened(text, max) {
  const clean = String(text).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 0 ? cut.slice(0, end + 1) : cut;
}

// Two sentences count as the same whatever Whisper does with capitals and punctuation
export const phraseKey = text => String(text).replace(ADDRESS, "").toLocaleLowerCase("nb").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

export function findLearned(text, phrases) {
  const key = phraseKey(text), found = (phrases || []).find(p => p.key === key);
  return found ? { name: found.name, args: found.args } : null;
}

// What Claude did for a spoken sentence, if it's worth remembering: exactly one known command, and not from a chat that
// has read outside text, where the words that picked it may not be yours. Adding a task is out: its name changes each time.
export function learnableCommand(did, tainted) {
  if (tainted || did.length !== 1) return null;
  const { name, args } = did[0];
  return name !== "task.add" && checkCommand(name, args).ok ? { name, args } : null;
}

export function canLearn(say) {
  const key = phraseKey(say);
  return key.length >= MIN_PHRASE_CHARS && key.length <= MAX_PHRASE_CHARS && key.split(" ").length >= MIN_PHRASE_WORDS;
}

// A new list, with this sentence pointing at this command
export function addPhrase(phrases, say, { name, args }) {
  const key = phraseKey(say);
  if (!canLearn(say)) return phrases || [];
  return [...(phrases || []).filter(p => p.key !== key), { say: String(say).trim(), key, name, args }].slice(-MAX_PHRASES);
}

export const describeCommand = ({ name, args }) => [name, ...Object.values(args || {})].join(" · ");

// Returns { name, args } for a command, or null when this is one for Claude
export function matchPhrase(text) {
  const clean = String(text).trim().replace(/[.!?…]+$/u, "").replace(ADDRESS, "").trim();
  for (const phrase of PHRASES) {
    const match = phrase.pattern.exec(clean);
    if (match) return { name: phrase.name, args: phrase.args(match) };
  }
  return null;
}
