// The shopping list (state.shopping: [{ id, name, done, doneAt }]), notes from the phone (added to the bottom of the
// notes pad, state.notes) and the words the phone's bar has learned (state.learnedWords: { word: kind }), with their
// commands. Ticked items leave the list CLEAR_MS later, like tasks. The list waits across days: groceries don't expire.
// No DOM here, so it can be tested under Node. The SHOP card is widgets/shopping.js.
import { state, save, onChange } from "./store.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { CLEAR_MS } from "./task-done.js";
import { KINDS, LEARN_MAX_CHARS } from "./sorter.js";

export const MAX_SHOP = 100;
export const MAX_LEARNED = 300;          // the oldest correction goes first
const MAX_PHONE_NOTES = 50;              // lines the phone added that it may still take back
const two = n => String(n).padStart(2, "0");

let lastId = 0;
function newId() {
  lastId = Math.max(Date.now(), lastId + 1);
  while (state.shopping.some(i => i.id === lastId)) lastId++;
  return lastId;
}

// ---- the list (also used by the SHOP card) ----
// group: where it is in the shop (core/big-shop.js GROUPS); from: who put it there ("bigshop": not a habit of yours)
export function addItem(name, { group, from } = {}) {
  if (state.shopping.length >= MAX_SHOP) throw new CommandFailure(`The shopping list already has ${MAX_SHOP} things on it, Meatbag. Go shopping.`);
  const same = state.shopping.find(i => !i.done && i.name.toLowerCase() === name.toLowerCase());
  if (same) throw new CommandFailure(`${same.name} is already on the shopping list.`);
  const item = { id: newId(), name, done: false, ...(group && { group }), ...(from && { from }) };
  state.shopping = [...state.shopping, item];
  save();
  return item;
}
const findItem = id => {
  const item = state.shopping.find(i => String(i.id) === String(id));
  if (!item) throw new CommandFailure("That's not on the shopping list any more.");
  return item;
};
export function setBought(id, done) {
  const item = findItem(id);
  state.shopping = state.shopping.map(i => (i === item ? (done ? { ...i, done: true, doneAt: Date.now() } : (({ doneAt, ...rest }) => ({ ...rest, done: false }))(i)) : i));
  save();
  return item;
}
export function removeItem(id) {
  const item = findItem(id), index = state.shopping.indexOf(item);
  state.shopping = state.shopping.filter(i => i !== item);
  save();
  return () => { // undo: back in its place
    if (state.shopping.some(i => i.id === item.id)) return;
    state.shopping = [...state.shopping.slice(0, index), item, ...state.shopping.slice(index)];
    save();
  };
}

// ---- notes from the phone: "HH:MM  text" at the bottom of the pad ----
function addNote(text) {
  const now = new Date(), id = Date.now();
  const line = `${two(now.getHours())}:${two(now.getMinutes())}  ${text}`;
  state.notes = (state.notes || "").replace(/\s+$/, "") ? `${state.notes.replace(/\s+$/, "")}\n${line}` : line;
  state.phoneNotes = [...(state.phoneNotes || []), { id, line }].slice(-MAX_PHONE_NOTES);
  save();
  return id;
}
// Only the exact line it added, and only if it's still there unchanged: your own writing is never touched
function removeNote(id) {
  const entry = (state.phoneNotes || []).find(n => String(n.id) === String(id));
  const lines = (state.notes || "").split("\n");
  const at = entry ? lines.lastIndexOf(entry.line) : -1;
  if (at < 0) throw new CommandFailure("That note has changed or gone, so I left the notes pad alone.");
  state.notes = [...lines.slice(0, at), ...lines.slice(at + 1)].join("\n");
  state.phoneNotes = state.phoneNotes.filter(n => n !== entry);
  save();
  return () => { state.notes = [...state.notes.split("\n").slice(0, at), entry.line, ...state.notes.split("\n").slice(at)].join("\n"); save(); };
}

// ---- what the bar learned ----
function learn(word, kind) {
  const key = word.toLowerCase().trim();
  if (!key || key.length > LEARN_MAX_CHARS) throw new CommandFailure("That's too long to remember as one word.");
  const { [key]: _, ...rest } = state.learnedWords || {};
  const entries = Object.entries(rest);
  state.learnedWords = Object.fromEntries([...entries.slice(Math.max(0, entries.length - MAX_LEARNED + 1)), [key, kind]]);
  save();
}

// For the one box on the PC (core/capture.js): the same note lines and learning as the phone, called directly (the box
// is the page itself, so it doesn't go through the phone-only commands). removeNoteLine returns an undo, like removeNote.
export const addNoteLine = text => addNote(text);
export const removeNoteLine = id => removeNote(id);
export const learnWord = (word, kind) => learn(word, kind);

// ---- the commands (all phone-only: command-list.js) ----
export function registerShoppingCommands() {
  registerCommand("shop.add", ({ name }) => ({
    text: `Shopping · ${name}`,
    run() { const { id } = addItem(name); return { ref: id, note: `On the shopping list: ${name}.` }; },
  }));
  registerCommand("shop.tick", ({ id }) => {
    const { name } = findItem(id);
    return { text: `Bought · ${name}`, run() { setBought(id, true); return { note: `Bought: ${name}.`, undo() { setBought(id, false); return { note: `“${name}” is back on the list.` }; } }; } };
  });
  registerCommand("shop.untick", ({ id }) => {
    const { name } = findItem(id);
    return { text: `Not bought · ${name}`, run() { setBought(id, false); return { note: `“${name}” is back on the list.` }; } };
  });
  registerCommand("shop.remove", ({ id }) => {
    const { name } = findItem(id);
    return { text: `Off the shopping list · ${name}`, run() { const undo = removeItem(id); return { note: `Took ${name} off the shopping list.`, undo() { undo(); return { note: `“${name}” is back.` }; } }; } };
  });
  registerCommand("note.add", ({ text }) => ({
    text: `Note · ${text}`,
    run() { return { ref: addNote(text), note: "Added to your notes." }; },
  }));
  registerCommand("note.remove", ({ id }) => ({
    text: "Take back a note from the phone",
    run() { const undo = removeNote(id); return { note: "Took that note back off the pad.", undo() { undo(); return { note: "The note is back." }; } }; },
  }));
  for (const kind of KINDS) {
    registerCommand(`learn.${kind}`, ({ name }) => ({
      text: `Learn · ${name} → ${kind}`,
      run() { learn(name, kind); return { note: `Learned: “${name}” is ${kind === "shop" ? "shopping" : kind === "note" ? "a note" : "a task"} from now on.` }; },
    }));
  }
}

// Bought things leave the list CLEAR_MS after the tick, worked out from doneAt on every save (a restart can't strand one)
let timer = null;
function clearDue() {
  const now = Date.now();
  if (state.shopping.some(i => i.done && now - i.doneAt >= CLEAR_MS)) {
    state.shopping = state.shopping.filter(i => !(i.done && now - i.doneAt >= CLEAR_MS));
    save();
  }
  schedule();
}
function schedule() {
  clearTimeout(timer);
  const due = state.shopping.filter(i => i.done).map(i => i.doneAt + CLEAR_MS);
  if (due.length) timer = setTimeout(clearDue, Math.max(0, Math.min(...due) - Date.now()));
}
export function watchShopping() {
  onChange(schedule);
  schedule();
}
