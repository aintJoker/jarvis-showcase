// Secret tasks (🔒 on a task): they live on the Tasks card's hidden shelf (double-click TASKS) and nowhere else.
// Everything that passes task names on, to Claude, the spoken brief, the wrap-up, Jarvis memory or the commands,
// reads them through these filters, so "Buy a gift" is never read out with someone in the room.
// They're still in saved state and the backups, on this PC only. No DOM here, so it can be tested under Node.
import { state, save } from "./store.js";

export const SECRET_NAME = "a secret task"; // what the Jarvis card says when you're working on one

const isSecret = t => !!t?.secret;
export const shownTasks = (tasks = state.tasks) => tasks.filter(t => !isSecret(t));
export const shownDone = (done = state.doneToday) => done.filter(d => !isSecret(d));
export const secretTasks = () => state.tasks.filter(isSecret);

// `secret` is left off rather than false, so a task that was never secret looks the same as before
const withSecret = (item, on) => {
  const { secret, ...rest } = item;
  return on ? { ...rest, secret: true } : rest;
};

export function setSecret(id, on) {
  state.tasks = state.tasks.map(t => (t.id === id ? withSecret(t, on) : t));
  state.doneToday = state.doneToday.map(d => (d.id === id ? withSecret(d, on) : d)); // ticked today: memory reads this
  save();
}

export function activeTaskName() {
  const active = state.tasks.find(t => t.id === state.activeId);
  if (!active) return null;
  return isSecret(active) ? SECRET_NAME : active.name;
}
