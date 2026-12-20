// The phone's scroll check (option C of drafts/phone-instead-draft.html): "I'M ABOUT TO SCROLL" offers a minute of
// something else first. Either answer is counted (urge.log from the phone), nothing is blocked, and the wrap-up says
// how the day went. state.urges: { day, count, swapped }, today's only.
import { state, save, tallyDay as today } from "./store.js"; // "today" is your day: a shift day starts at 22:00
import { registerCommand } from "./commands.js";

export const urgesToday = () => (state.urges?.day === today() ? state.urges : { day: today(), count: 0, swapped: 0 });

export function logUrge(swapped) {
  const u = urgesToday();
  state.urges = { day: u.day, count: u.count + 1, swapped: u.swapped + (swapped ? 1 : 0) };
  save();
}

export function registerUrgeCommands() {
  registerCommand("urge.log", ({ choice }) => ({
    text: choice === "swap" ? "Scroll check · a minute instead" : "Scroll check · scrolled",
    run() { logUrge(choice === "swap"); return { note: choice === "swap" ? "Nice. Counted as a win." : "Fair enough. Counted, not judged." }; },
  }));
}
