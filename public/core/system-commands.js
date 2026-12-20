// What Jarvis may do outside the app: open one of your Quick links, change the volume, lock the PC. A link is found
// by name in your own list, so text can never make up a new target: it picks one you already named, or nothing.
import { state } from "./store.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { postJson } from "./api.js";

const VOLUME = [
  ["volume.up", "volumeup", "Louder, Dude."],
  ["volume.down", "volumedown", "Quieter, Sir."],
  ["volume.mute", "mute", "Mute pressed, Coolguy."],
];
const GENERIC_ENDING = /\s+(folder|mappa|mappen|site|website|nettside|nettsiden|app|program|programmet|link|lenke|lenken)$/iu;
const MIN_WORD = 4; // "up" or "bed" must not open a link just because its name contains them
const squeezed = text => text.toLowerCase().replace(/\s+/g, "");
// "ClaudeProject" and "Claude project" are both the words claude and project
const wordsOf = text => text.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function matches(query, links) {
  const wanted = squeezed(query), words = wordsOf(query);
  const exact = links.filter(l => squeezed(l.name) === wanted);
  if (exact.length || !words.length || words.some(w => w.length < MIN_WORD)) return exact;
  return links.filter(l => { const own = wordsOf(l.name); return words.every(w => own.includes(w)); });
}

// The exact name first, then one link with all these whole words, also without "folder" or "site" at the end.
// Null when there's none or several: never a guess, because this can start a program, and it runs without a click.
export function findLink(query, links) {
  for (const words of [query, query.replace(GENERIC_ENDING, "")]) {
    const found = matches(words, links);
    if (found.length === 1) return found[0];
    if (found.length > 1) return null;
  }
  return null;
}

function openLink({ name }) {
  const link = findLink(name, state.links || []);
  if (!link) throw new CommandFailure(`No single Quick link matches “${name}”, Dude.`);
  const { name: found, target } = link;
  return {
    text: `Open Quick link · ${found}`,
    async run() {
      const answer = await postJson("/api/open", { target }).catch(() => null);
      if (!answer?.ok) throw new CommandFailure(`“${found}” wouldn't open, Meatbag.`);
      return { note: `Opened ${found}.` };
    },
  };
}

export function registerSystemCommands() {
  registerCommand("link.open", openLink);
  for (const [name, command, note] of VOLUME) {
    registerCommand(name, () => ({
      text: note,
      async run() {
        const answer = await postJson("/api/now-playing", { command }).catch(() => null);
        if (!answer?.ok) throw new CommandFailure("The volume didn't respond, Meatbag.");
        return { note };
      },
    }));
  }
  registerCommand("pc.lock", () => ({
    text: "Lock the PC",
    async run() {
      const answer = await postJson("/api/lock-pc", {}).catch(() => null);
      if (!answer?.ok) throw new CommandFailure("The PC didn't lock, Meatbag.");
      return { note: "Locked. Go touch some grass, Bro." };
    },
  }));
}
