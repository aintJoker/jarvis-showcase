// Every command Jarvis can carry out, and what each may be given. The helper and the page both check against
// this list, so a command has to pass twice. Whoever asks can't choose the tier: it's only ever read from here.
//   safe = runs at once and is logged; ask = waits for a click in the page; anything not listed is refused.
//   phone = a paired phone may send it (phone-door.js). An ask with phone runs at once from the phone only: the tap and
//   the swipe on the phone are your click, and what it does can be undone (task.bin keeps the task until the day ends).
//   id = the arg is an item's id: digits only. The phone always names a task by id, never by name.
//   phoneOnly = only a paired phone may send it (so do all id commands): not the Claude card, not programs with the key.
export const MAX_TEXT = 200;
const PHONE_ONLY = { phone: true, phoneOnly: true, required: true };
const BY_ID = { ...PHONE_ONLY, arg: "id", id: true };

const TIMER_MODES = ["focus", "short", "long"];
// A Map, not an object: "__proto__" and "constructor" must not count as known commands
const COMMANDS = new Map([
  ["task.add", { tier: "safe", arg: "name", text: true, required: true, phone: true }],
  ["task.tick", { tier: "safe", arg: "id", id: true, required: true, phone: true }],
  ["task.untick", { tier: "safe", arg: "id", id: true, required: true, phone: true }],
  ["task.bin", { tier: "ask", arg: "id", id: true, required: true, phone: true }],
  ["task.restore", { tier: "safe", arg: "id", id: true, required: true, phone: true }],
  // The phone's shopping list and notes (core/shopping.js), and what its bar learns from your corrections (core/sorter.js)
  ["task.unadd", { tier: "ask", ...BY_ID }], // the bar's wrong guess: only a task added in the last minutes; UNDO puts it back
  ["shop.add", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],
  ["shop.tick", { tier: "safe", ...BY_ID }],
  ["shop.untick", { tier: "safe", ...BY_ID }],
  ["shop.remove", { tier: "ask", ...BY_ID }], // UNDO in the LOG card puts it back
  ["note.add", { tier: "safe", arg: "text", text: true, ...PHONE_ONLY }],
  ["note.remove", { tier: "ask", ...BY_ID }], // only the line it added, only if it's unchanged; UNDO puts it back
  ["person.add", { tier: "safe", arg: "text", text: true, ...PHONE_ONLY }],  // "Ola 14.01" (core/people.js)
  ["person.idea", { tier: "safe", arg: "text", text: true, ...PHONE_ONLY }], // "mamma blåbær jam"
  ["person.gift", { tier: "safe", ...BY_ID }],                               // GIFT TASK on the phone's Your minute card
  ["teach.add", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],  // shopping mode: "Add melk?" (core/teach.js)
  ["teach.skip", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],
  ["task.nag", { tier: "safe", ...BY_ID }],   // 🔔 on the phone: the nag ladder starts now (core/nags.js)
  ["task.unnag", { tier: "safe", ...BY_ID }],
  ["task.step", { tier: "safe", ...BY_ID }],  // DONE on the phone's next step: ticks the task's first open step (core/task-commands.js)
  ["day.one", { tier: "safe", ...BY_ID }],    // the check-ins' "one thing" (core/checkin.js)
  ["day.checkin", { tier: "safe", arg: "choice", choices: ["morning", "evening"], ...PHONE_ONLY }],
  ["promise.by", { tier: "safe", arg: "choice", choices: ["2", "4", "6", "bed"], ...PHONE_ONLY }],       // the morning check-in's "by when" (core/promise.js)
  ["promise.answer", { tier: "safe", arg: "choice", choices: ["done", "hour", "no"], ...PHONE_ONLY }], // the deadline's DONE / +1 HOUR / NO
  ["urge.log", { tier: "safe", arg: "choice", choices: ["swap", "scroll"], ...PHONE_ONLY }], // the phone's scroll check (core/scroll-check.js)
  ["learn.task", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],
  ["learn.shop", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],
  ["learn.note", { tier: "safe", arg: "name", text: true, ...PHONE_ONLY }],
  ["task.done", { tier: "safe", arg: "name", text: true, required: true }],
  ["task.sub", { tier: "safe", arg: "text", text: true, required: true }], // "Main task > step" (core/task-commands.js)
  ["task.remove", { tier: "ask", arg: "name", text: true, required: true }],
  ["timer.start", { tier: "safe", arg: "mode", choices: TIMER_MODES }],
  ["timer.pause", { tier: "safe" }],
  ["music.next", { tier: "safe" }],
  ["music.prev", { tier: "safe" }],
  ["music.toggle", { tier: "safe" }],
  ["music.play", { tier: "safe" }],
  ["music.pause", { tier: "safe" }],
  ["link.open", { tier: "safe", arg: "name", text: true, required: true }],
  ["volume.up", { tier: "safe" }],
  ["volume.down", { tier: "safe" }],
  ["volume.mute", { tier: "safe" }],
  ["pc.lock", { tier: "ask" }],
]);

// Line breaks and tabs become a space. Other control characters go, and so do invisible format and private-use
// characters: they can make text read differently from what it is (bidi overrides) or hide words from you that
// Claude and the voice would still get (tag characters). Only the joiner that emoji are built with stays.
const EMOJI_JOINER = 0x200d;
const BREAKS = /[\t\n\r\v\f\u2028\u2029]+/g;
const INVISIBLE = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Co}]/gu; // breaks and tabs are cleanText's business; prompt-data.js keeps them
export const stripInvisible = text => String(text).replace(INVISIBLE, ch => (ch.codePointAt(0) === EMOJI_JOINER ? ch : ""));
export const cleanText = text => stripInvisible(String(text).replace(BREAKS, " ")).trim();

export const commandInfo = name => (typeof name === "string" ? COMMANDS.get(name) : undefined);
export const listCommands = () => [...COMMANDS].map(([name, info]) => ({ name, ...info }));
// What the Claude card's tool may ask for. Music keeps its own route there, with its own switch and Spotify check.
// Nor the commands that take a task id: Claude names tasks, it never sees their ids.
export const cardCommands = () => listCommands().filter(c => !c.name.startsWith("music.") && !c.id && !c.phoneOnly);
// What a paired phone may send (phone-door.js → commands.js submitFromPhone)
export const phoneCommands = () => listCommands().filter(c => c.phone);
const TASK_ID = /^[0-9]{1,16}$/;

const refuse = error => ({ ok: false, error });

// Returns { ok: true, name, tier, args } with fresh, cleaned args, or { ok: false, error }.
// The error never repeats what was sent: it ends up on screen and in answers to whoever sent it.
export function checkCommand(name, args) {
  const info = commandInfo(name);
  if (!info) return refuse("That command isn't on the list");
  const given = args ?? {};
  if (typeof given !== "object" || Array.isArray(given)) return refuse("Args must be an object");
  const keys = Object.keys(given);
  if (keys.some(key => key !== info.arg)) return refuse(`${name} was given an arg it doesn't take`);

  const clean = {};
  if (keys.length) {
    const value = given[info.arg];
    if (typeof value !== "string") return refuse(`${info.arg} must be text`);
    if (info.choices) {
      if (!info.choices.includes(value)) return refuse(`${info.arg} must be one of: ${info.choices.join(", ")}`);
      clean[info.arg] = value;
    } else {
      const text = cleanText(value);
      if (!text) return refuse(`${info.arg} is empty`);
      if (text.length > MAX_TEXT) return refuse(`${info.arg} is over ${MAX_TEXT} characters`);
      if (info.id && !TASK_ID.test(text)) return refuse(`${info.arg} must be a task id`);
      clean[info.arg] = text;
    }
  } else if (info.required) {
    return refuse(`${name} needs ${info.arg}`);
  }
  return { ok: true, name, tier: info.tier, phone: !!info.phone, args: clean };
}
