// What the dashboard tells the phone (POST /api/phone/snapshot): the open tasks and the recently-deleted bin, each
// as {id, name} so a tap on the phone names the exact task, plus today's shift label. Secret tasks never go: the
// phone can be seen by others like any screen. No DOM here, so it's tested under Node.
import { state } from "./store.js";
import { shownTasks } from "./secret-tasks.js";
import { dayView } from "./shift.js";
import { upcoming, radarOn } from "./people.js";
import { dueShopping } from "./teach.js";
import { wheyDue } from "./big-shop.js";
import { promiseForPhone } from "./promise.js";
import { urgesToday } from "./scroll-check.js";
import { nagsForPhone } from "./nags.js";
import { checkinForPhone, isAtPC, oneThing } from "./anchors.js";

export const MAX_PHONE_TASKS = 50; // the helper refuses more (server.js)

const forPhone = list => list.filter(t => !t.secret && String(t.name || "").trim()).slice(0, MAX_PHONE_TASKS).map(t => ({ id: String(t.id), name: t.name }));

// "Your minute" on the phone (option A of drafts/phone-instead-draft.html): a birthday to act on, the task to do now (your one thing first), and
// today's LEARN question (the trainer leaves it in state.trainerNext). Secret tasks never go.
function minuteItems(tasks) {
  const items = [], p = radarOn() && upcoming().find(x => x.days === 0 || (x.due && !x.gifted));
  // Gift ideas stay on the PC, like the gift task. The number goes only on the day (CALL / TEXT), and ping asks the
  // helper for the morning push about friends and family (drafts/phone-more-draft.html, D)
  if (p) items.push({ kind: "bday", id: String(p.id), gift: !p.gifted, ...(p.days === 0 && { ping: p.close >= 2, ...(p.phone && { tel: p.phone }) }),
    text: p.days ? `${p.name}'s birthday is in ${p.days} day${p.days > 1 ? "s" : ""}.` : `It's ${p.name}'s birthday today. Say it before lunch.` });
  const one = oneThing(); // the one thing you picked comes first, then the active task, then the top of the list
  const task = (one && tasks.find(t => t.id === String(one.id))) || tasks.find(t => t.id === String(state.activeId)) || tasks[0];
  const subs = (task && state.tasks.find(t => String(t.id) === task.id)?.subs) || [], step = subs.find(s => !s.done);
  if (task) items.push({ kind: "task", id: task.id, text: task.name, ...(step && { step: { name: step.name, done: subs.filter(s => s.done).length, of: subs.length } }) });
  if (state.trainerNext?.q) items.push({ kind: "learn", text: state.trainerNext.q, answer: state.trainerNext.a });
  return items;
}

// The Sunday week plan's material (helper: week-plan.js): the next open step of each open task (or the task itself),
// oldest task first, so the ones rotting longest get a day first. Secret tasks never go.
function planSteps(tasks) {
  return [...tasks].sort((a, b) => (Number(a.touched) || Number(a.id)) - (Number(b.touched) || Number(b.id))).slice(0, 14)
    .map(t => ({ task: t.name, step: (t.subs || []).find(s => !s.done)?.name || "" }));
}

export function phoneSnapshot(now = new Date()) {
  const tasks = forPhone(shownTasks().filter(t => !t.done));
  const bin = forPhone([...(state.taskBin || [])].reverse()); // newest first
  // The hidden shelf's own list: the helper keeps it apart and gives it out only to a paired phone that asks
  // (double-tap TASKS), never with the rest of today
  const secret = state.tasks.filter(t => t.secret && !t.done && String(t.name || "").trim()).slice(0, MAX_PHONE_TASKS).map(t => ({ id: String(t.id), name: t.name }));
  let shift = null;
  try { const v = dayView(now, state.shiftWeeks); shift = { label: v.label, phase: v.phase, wake: +v.wake, sleep: +v.sleep, weeks: state.shiftWeeks || [] }; } catch { /* no shift info yet */ }
  const shopping = (state.shopping || []).filter(i => !i.done).slice(0, MAX_PHONE_TASKS).map(i => ({ id: String(i.id), name: i.name, ...(i.group && { group: i.group }) }));
  const { count, swapped } = urgesToday();
  return { tasks, bin, secret, shopping, nags: nagsForPhone(), atPC: isAtPC(), checkin: checkinForPhone(now), learned: { ...(state.learnedWords || {}) }, shift, minute: minuteItems(tasks), urges: { count, swapped },
    planSteps: planSteps(shownTasks().filter(t => !t.done && !t.secret && String(t.name || "").trim())),
    promise: promiseForPhone(), // the deadline card, its strip and the helper's deadline push (core/promise.js)
    bigShop: state.bigShop?.off ? null : { wheyDue: wheyDue(state.bigShop?.wheyAt) }, // the helper's whey ping (big-shop-booking.js)
    shopDue: dueShopping().slice(0, 3).map(r => r.name) }; // shopping mode's "Add melk?" (core/teach.js)
}
