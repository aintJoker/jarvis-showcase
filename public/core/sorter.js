// The phone's bar: is what you typed a task, something to buy, or a note? A word list (Norwegian and English
// groceries), "kjøp …" / "buy …", "note …" / "notat …", and above all what you've taught it by correcting a guess
// (state.learnedWords, sent to the phone with the rest). No Claude, no tokens. No imports, so the phone page loads this
// very file (phone-door.js serves it as /phone/sorter.js) and the tests run it under Node.
export const KINDS = ["task", "shop", "note"];
export const LEARN_MAX_CHARS = 40; // longer text is a sentence, not a word to remember

const GROCERIES = new Set([
  // Norwegian
  "melk", "brød", "smør", "ost", "egg", "kaffe", "te", "juice", "yoghurt", "rømme", "fløte", "mel", "sukker", "salt", "pepper",
  "ris", "pasta", "poteter", "løk", "hvitløk", "gulrøtter", "tomater", "agurk", "paprika", "salat", "epler", "bananer", "appelsiner",
  "kylling", "kjøttdeig", "laks", "fisk", "pålegg", "skinke", "leverpostei", "syltetøy", "müsli", "havregryn", "cornflakes",
  "toalettpapir", "dopapir", "tørkepapir", "såpe", "oppvaskmiddel", "vaskemiddel", "tannkrem", "sjampo", "bleier", "batterier",
  "kaffefilter", "frukt", "grønnsaker", "brus", "vann", "sjokolade", "chips", "taco", "tortilla", "lompe", "pølser",
  // English
  "milk", "bread", "butter", "cheese", "eggs", "coffee", "tea", "flour", "sugar", "rice", "potatoes", "onions", "garlic", "carrots",
  "tomatoes", "cucumber", "lettuce", "apples", "bananas", "oranges", "chicken", "mince", "salmon", "ham", "jam", "cereal", "oats",
  "soap", "toothpaste", "shampoo", "detergent", "batteries", "fruit", "vegetables", "water", "chocolate", "crisps",
]);
const BUY = /^(kjøp|kjøpe|buy|get)\s+(.+)$/i;
const NOTE = /^(note|notat)\b[:\s]*(.*)$/i;
const TASK = /^(task|oppgave|todo|to-do)\b[:\s]+(.+)$/i;              // "Task lage matbudsjett": the word was meant as a label
const BDAY = /^(bday|birthday|bursdag)\s+(.+\s+\d{1,2}[./]\d{1,2})$/i; // "bday Ola 14.01" → the People radar (core/people.js)
const IDEA = /^(idea|ide|idé|gaveide)\s+(\S+\s+.+)$/i;                  // "idea mamma blåbær jam" → a gift idea for her

// learned: { word: kind } from the PC. Returns { kind, text, why }; text is what goes on the list. "bday" and "idea"
// aren't in KINDS: they can't be learned or moved, they are only ever typed on purpose.
export function sortInput(raw, learned = {}) {
  const text = String(raw ?? "").trim();
  const key = text.toLowerCase();
  if (key.length <= LEARN_MAX_CHARS && Object.hasOwn(learned, key) && KINDS.includes(learned[key])) {
    return { kind: learned[key], text, why: "you taught me" };
  }
  const bday = BDAY.exec(text);
  if (bday) return { kind: "bday", text: bday[2].trim(), why: "birthday" };
  const idea = IDEA.exec(text);
  if (idea) return { kind: "idea", text: idea[2].trim(), why: "gift idea" };
  const note = NOTE.exec(text);
  if (note && note[2].trim()) return { kind: "note", text: note[2].trim(), why: "note" };
  const buy = BUY.exec(text);
  if (buy) return { kind: "shop", text: buy[2].trim(), why: "word list" };
  if (GROCERIES.has(key)) return { kind: "shop", text, why: "word list" };
  const task = TASK.exec(text);
  if (task) return { kind: "task", text: task[2].trim(), why: "task" };
  return { kind: "task", text, why: "" };
}
