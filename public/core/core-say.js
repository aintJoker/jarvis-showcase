// Jarvis Core's speech line, shared. People, Money and Teach Jarvis each add a speaker: a function returning what Core
// should say right now ({ key, text, acts: [{ label, run, ghost }] }) or null. Core shows the first one by priority
// (lower first); its ✕ hides that key for the rest of your day. Core redraws on every state change and when a module calls
// refreshSay() (e.g. after fresh data from the helper). Text is shown with textContent: some of it comes from outside.
import { state, save, tallyDay as today } from "./store.js"; // "today" is your day: a shift day starts at 22:00

export const SAY = { ASK: 10, PEOPLE: 20, MONEY: 30, OFFER: 40 }; // today's routine asks beat reminders, offers come last
const speakers = [], listeners = new Set();

export function addSpeaker(priority, fn) {
  speakers.push({ priority, fn });
  speakers.sort((a, b) => a.priority - b.priority);
  refreshSay();
}
export const onSayChange = fn => listeners.add(fn);
export const refreshSay = () => listeners.forEach(fn => fn());

const isHidden = key => state.sayHidden?.[key] === today();
export function currentSay() {
  for (const { fn } of speakers) {
    let said = null;
    try { said = fn(); } catch (e) { console.error("A Core speaker failed", e); }
    if (said && !isHidden(said.key)) return said;
  }
  return null;
}

// Only today's hidden keys are kept, so the list never grows
export function hideSay(key) {
  const kept = Object.entries(state.sayHidden || {}).filter(([, day]) => day === today());
  state.sayHidden = { ...Object.fromEntries(kept), [key]: today() };
  save();
}
