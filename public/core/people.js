// The People radar (option 1 of drafts/jarvis-next-draft.html): birthdays of the people who matter, how close they are
// (3 family, 2 friend, 1 colleague) and gift ideas, in state.people. The closer they are, the earlier Jarvis warns
// (LEAD days). Then Core says it, and GIFT TASK adds a secret task. People radar in ⚙ → Routines: OFF (quiet), ASK (Core
// says it, you tap GIFT TASK) or AUTO (Jarvis adds the secret gift task itself). No DOM: the card is widgets/people.js.
import { state, save, addTask } from "./store.js";
import { setSecret } from "./secret-tasks.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { stripInvisible } from "./command-list.js";
import { addSpeaker, refreshSay, SAY } from "./core-say.js";

export const LEAD = { 1: 2, 2: 7, 3: 21 };
const MAX_PEOPLE = 100;
export const MAX_NAME = 30;
const MAX_IDEAS = 5, MAX_IDEA = 120;
const DAY_MS = 864e5, CHECK_MS = 60 * 60 * 1000;
const two = n => String(n).padStart(2, "0");

export const people = () => state.people || [];
export const dateText = p => `${two(p.day)}.${two(p.month)}`;

// "14.01", "14.1" or "14/01" → { day, month }, or null if it isn't a real date (29.02 is allowed)
export function parseDate(text) {
  const m = /^(\d{1,2})[./](\d{1,2})$/.exec(String(text).trim());
  if (!m) return null;
  const day = Number(m[1]), month = Number(m[2]);
  const longest = new Date(2024, month, 0).getDate(); // 2024 is a leap year
  return month >= 1 && month <= 12 && day >= 1 && day <= longest ? { day, month } : null;
}

// The next birthday (today counts) as { days, year }. 29.02 falls on 28.02 in other years.
export function nextBirthday(p, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (const year of [start.getFullYear(), start.getFullYear() + 1]) {
    const day = Math.min(p.day, new Date(year, p.month, 0).getDate());
    const date = new Date(year, p.month - 1, day);
    if (date >= start) return { days: Math.round((date - start) / DAY_MS), year };
  }
}

// Everyone, soonest first, with days left, whether the warning window is open and whether this year's gift task exists
export function upcoming(now = new Date()) {
  return people().map(p => {
    const { days, year } = nextBirthday(p, now);
    return { ...p, days, year, due: days <= LEAD[p.close], gifted: p.giftYear === year };
  }).sort((a, b) => a.days - b.days);
}

// The exact name, or the only one starting with it ("mam" → Mamma); two that fit is an error, not a guess
const findPerson = name => {
  const key = String(name).toLowerCase(), exact = people().find(p => p.name.toLowerCase() === key);
  if (exact) return exact;
  const fits = people().filter(p => p.name.toLowerCase().startsWith(key));
  if (fits.length > 1) throw new CommandFailure(`“${name}” fits ${fits.map(p => p.name).join(" and ")}. Say the whole name.`);
  return fits[0];
};
const update = (id, change) => { state.people = people().map(p => (p.id === id ? { ...p, ...change } : p)); save(); };

export function addPerson(name, date, close = 2) {
  const clean = stripInvisible(name).trim().slice(0, MAX_NAME), when = parseDate(date);
  if (!clean) throw new CommandFailure("Who, Meatbag? A name first.");
  if (!when) throw new CommandFailure(`“${date}” isn't a date. Day and month, like 14.01.`);
  if (people().length >= MAX_PEOPLE) throw new CommandFailure(`${MAX_PEOPLE} people is the limit. Popular, aren't you.`);
  if (people().some(p => p.name.toLowerCase() === clean.toLowerCase())) throw new CommandFailure(`${clean} is already on the list.`);
  const person = { id: Math.max(Date.now(), ...people().map(p => p.id + 1)), name: clean, ...when, close: [1, 2, 3].includes(close) ? close : 2, ideas: [] };
  state.people = [...people(), person];
  save();
  return person;
}
export const removePerson = id => { state.people = people().filter(p => p.id !== id); save(); };
// For CALL / TEXT on the phone on the day: digits with an optional +, spaces dropped; empty takes it away
export function setPhone(id, text) {
  const number = String(text).replace(/[\s-]/g, "");
  if (number && !/^\+?[0-9]{3,15}$/.test(number)) throw new CommandFailure(`“${text}” isn't a phone number.`);
  update(id, { phone: number || undefined });
}

export function addIdea(name, idea) {
  const person = findPerson(name), text = stripInvisible(idea).trim().slice(0, MAX_IDEA);
  if (!person) throw new CommandFailure(`I don't know a ${name}. Add them first: bday ${name} dd.mm`);
  if (!text) throw new CommandFailure("What's the idea?");
  update(person.id, { ideas: [...(person.ideas || []), text].slice(-MAX_IDEAS) });
  return person;
}

// What the phone bar and the one box send (core/sorter.js): "Ola Nordmann 14.01" and "mamma blåbær jam"
const splitLast = text => /^(.+)\s+(\S+)$/.exec(text) || [, text, ""];
const splitFirst = text => /^(\S+)\s+(.+)$/.exec(text) || [, text, ""];
export const addPersonFrom = text => { const [, name, date] = splitLast(text); return addPerson(name, date); };
export const isIdeaFor = text => { try { return !!findPerson(splitFirst(text)[1]); } catch { return true; } }; // two that fit: let addIdea say so
// "idea board redesign" with no Board on the list was a task after all
export function ideaFrom(text) {
  const [, name, idea] = splitFirst(text);
  if (!isIdeaFor(text)) return { task: addTask(`Idea ${text}`) };
  return { person: addIdea(name, idea) };
}

// A secret task, so the gift stays a surprise on screen too. Once per birthday.
export function giftTask(id, now = new Date()) {
  const p = upcoming(now).find(x => x.id === id);
  if (!p || p.gifted) return;
  const task = addTask(`Gift for ${p.name} (birthday ${dateText(p)})`);
  setSecret(task.id, true);
  update(id, { giftYear: p.year });
}

const mode = () => state.peopleMode || "ask";
export const radarOn = () => mode() !== "off";
export const setPeopleMode = m => { state.peopleMode = m; save(); runRadar(); };

function sayBirthday() {
  if (mode() === "off") return null;
  const p = upcoming().find(x => x.days === 0 || (x.due && !x.gifted));
  if (!p) return null;
  const idea = p.ideas?.length ? ` You saved an idea: ${p.ideas.at(-1)}.` : "";
  const text = p.days === 0 ? `It's ${p.name}'s birthday today, Sir. Say it before lunch.` : `${p.name}'s birthday is in ${p.days} day${p.days > 1 ? "s" : ""}, Coolguy.${idea}`;
  return { key: `bday-${p.id}-${p.year}`, text, acts: p.gifted ? [] : [{ label: "GIFT TASK", run: () => giftTask(p.id) }] };
}

// AUTO: add the gift tasks whose window has opened
function runRadar() {
  if (mode() === "auto") upcoming().filter(p => p.due && !p.gifted).forEach(p => giftTask(p.id));
  refreshSay();
}

export function setupPeople() {
  addSpeaker(SAY.PEOPLE, sayBirthday);
  runRadar();
  setInterval(runRadar, CHECK_MS); // the window lives in the tray for days
  // Phone bar / one box: "bday Ola 14.01", "idea mamma blåbær jam" (core/sorter.js)
  registerCommand("person.add", ({ text }) => ({ text: `Birthday · ${text}`, run() {
    const p = addPersonFrom(text);
    return { note: `${p.name} added, ${dateText(p)}. I'll warn you ${LEAD[p.close]} days ahead.` };
  } }));
  registerCommand("person.gift", ({ id }) => ({ text: "Gift task for a birthday", run() {
    const p = upcoming().find(x => String(x.id) === id);
    if (!p) throw new CommandFailure("That birthday isn't on the list any more.");
    if (p.gifted) throw new CommandFailure(`The gift task for ${p.name} is already there.`);
    if (!p.due) throw new CommandFailure(`${p.name}'s birthday isn't close yet.`);
    giftTask(p.id);
    return { note: `Secret gift task added for ${p.name}.` };
  } }));
  registerCommand("person.idea", ({ text }) => ({ text: `Gift idea · ${text}`, run() {
    const { person, task } = ideaFrom(text);
    return { note: person ? `Saved for ${person.name}.` : `No one called that on your People list, so it's a task: ${task.name}.` };
  } }));
}
