// The task commands. A task is found by name once, up front; from then on it's only ever touched by its id, so
// an ask card deletes the task it showed or nothing. No DOM here, so it can be tested under Node.
import { state, save, addTask } from "./store.js";
import { shownTasks, SECRET_NAME } from "./secret-tasks.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { setTaskDone, reopenTask } from "./task-done.js";
import { touchTask } from "./task-rot.js";

export const MAX_COMMAND_TASKS = 100;
export const MAX_BIN = 100; // recently deleted keeps at most this many // commands stop here so a runaway program can't bury the list; adding by hand still works

// Exact name first (any case), then one task whose name contains the words. Never a guess between several.
export function findTask(query, tasks) {
  const wanted = query.toLowerCase();
  const exact = tasks.filter(t => t.name.toLowerCase() === wanted);
  const matches = exact.length ? exact : tasks.filter(t => t.name.toLowerCase().includes(wanted));
  if (matches.length === 1) return matches[0];
  if (!matches.length) throw new CommandFailure(`No task matches “${query}”, Dude.`);
  throw new CommandFailure(`Several tasks match “${query}”. Be more exact, Meatbag.`);
}

const byId = id => {
  const task = state.tasks.find(t => t.id === id);
  if (!task) throw new CommandFailure("That task is gone now, so I left everything alone.");
  return task;
};

function addCommand({ name }) {
  if (state.tasks.length >= MAX_COMMAND_TASKS) throw new CommandFailure(`The list already has ${MAX_COMMAND_TASKS} tasks, so I won't add more, Meatbag. Clear some first.`);
  return {
    text: `Add task · ${name}`,
    run() {
      const { id } = addTask(name);
      return {
        ref: id, // the phone needs it to undo the add
        note: `Task added: ${name}. Try not to ignore this one, Meatbag.`,
        undo() {
          state.tasks = state.tasks.filter(t => t.id !== id);
          if (state.activeId === id) state.activeId = null;
          save();
          return { note: `Took “${name}” back off the list.` };
        },
      };
    },
  };
}

// "Main task > step": a subtask under one open task, found like task.done. Ids are kept unique even when several
// steps arrive in the same millisecond.
const SUB_SEPARATOR = " > ";
const MAX_SUBS = 30;
function addSubCommand({ text }) {
  const cut = text.indexOf(SUB_SEPARATOR);
  const parent = cut > 0 ? text.slice(0, cut).trim() : "", name = cut > 0 ? text.slice(cut + SUB_SEPARATOR.length).trim() : "";
  if (!parent || !name) throw new CommandFailure(`Write it as “Main task${SUB_SEPARATOR}step”, Dude.`);
  const { id: taskId, name: found } = findTask(parent, shownTasks().filter(t => !t.done));
  if ((byId(taskId).subs || []).length >= MAX_SUBS) throw new CommandFailure(`“${found}” already has ${MAX_SUBS} steps. That's a project, not a task.`);
  return {
    text: `Add step · ${found} › ${name}`,
    run() {
      const subs = byId(taskId).subs || [];
      const subId = Math.max(Date.now(), ...subs.map(s => s.id + 1));
      const withSubs = list => state.tasks.map(t => (t.id === taskId ? { ...t, subs: list(t.subs || []) } : t));
      state.tasks = withSubs(list => [...list, { id: subId, name, done: false }]);
      save();
      return {
        note: `Step added under “${found}”: ${name}.`,
        undo() {
          state.tasks = withSubs(list => list.filter(s => s.id !== subId));
          save();
          return { note: `Took the step “${name}” back off.` };
        },
      };
    },
  };
}

function finishTask({ name }) {
  const { id, name: found } = findTask(name, shownTasks().filter(t => !t.done)); // commands can neither see nor touch a secret task
  return {
    text: `Tick off · ${found}`,
    run() {
      const task = byId(id), wasActive = state.activeId === id;
      setTaskDone(id, true);
      return {
        note: `Ticked off: ${found}. Look at you, Sir.`,
        undo() {
          reopenTask(task, wasActive);
          return { note: `“${found}” is open again.` };
        },
      };
    },
  };
}

function removeTask({ name }) {
  const { id, name: found } = findTask(name, shownTasks());
  return {
    text: `Delete task · ${found}`,
    run() {
      const task = byId(id), index = state.tasks.indexOf(task), wasActive = state.activeId === id;
      state.tasks = state.tasks.filter(t => t.id !== id);
      if (wasActive) state.activeId = null;
      save();
      return {
        note: `Deleted: ${found}. One less thing to avoid, Bro.`,
        undo() {
          const back = task.done ? { ...task, doneAt: Date.now() } : task; // a ticked one gets its full delay again
          state.tasks = [...state.tasks.slice(0, index), back, ...state.tasks.slice(index)];
          if (wasActive) state.activeId = id;
          save();
          return { note: `“${found}” is back.` };
        },
      };
    },
  };
}

// ---- by id, for the phone (it always names the exact task tapped). Only the phone may name a task by id
// (commands.js), so ticking reaches the secret shelf too, as on the PC; deleting a secret task stays on the PC.
// The LOG card is in view of visitors, so a secret task is "a secret task" there.
const shownById = (id, list = shownTasks()) => {
  const task = list.find(t => String(t.id) === id);
  if (!task) throw new CommandFailure("That task isn't on the list any more, Dude.");
  return task;
};
const logName = task => (task.secret ? SECRET_NAME : task.name);

function tickById({ id }) {
  const found = shownById(id, state.tasks.filter(t => !t.done));
  const taskId = found.id, name = logName(found);
  return {
    text: `Tick off · ${name}`,
    run() {
      const task = byId(taskId), wasActive = state.activeId === taskId;
      setTaskDone(taskId, true);
      return { note: `Ticked off: ${name}. From your phone, even.`, undo() { reopenTask(task, wasActive); return { note: `“${name}” is open again.` }; } };
    },
  };
}

// The phone's NEXT STEP: ticks the first open step of that task (never a secret one), not the task itself
function stepById({ id }) {
  const task = shownById(id, state.tasks.filter(t => !t.done && !t.secret));
  const step = (task.subs || []).find(s => !s.done);
  if (!step) throw new CommandFailure("That task has no open steps, Dude.");
  const setStep = done => { task.subs = task.subs.map(s => (s.id === step.id ? { ...s, done } : s)); if (done) touchTask(task); save(); }; // resets the rot, counts a win
  return {
    text: `Step done · ${step.name}`,
    run() { setStep(true); return { note: `✓ ${step.name}. One step closer.`, undo() { setStep(false); return { note: `“${step.name}” is open again.` }; } }; },
  };
}

// Also once the ticked task has left the list (CLEAR_MS): today's log still has it (a secret one comes back secret)
function untickById({ id }) {
  const onList = state.tasks.find(t => String(t.id) === id && t.done);
  const logged = state.doneToday.find(d => String(d.id) === id);
  const task = onList || (logged && { id: logged.id, name: logged.name, pomos: 0, done: false, subs: [], ...(logged.secret ? { secret: true } : {}) });
  if (!task) throw new CommandFailure("That task wasn't ticked today, so there's nothing to undo.");
  const name = logName(task);
  return { text: `Untick · ${name}`, run() { reopenTask(task); return { note: `“${name}” is open again.` }; } };
}

// Into the recently-deleted bin (state.taskBin, emptied when the day changes), not gone
function binById({ id }) {
  const { id: taskId, name } = shownById(id);
  const putBack = task => {
    state.taskBin = state.taskBin.filter(t => t.id !== task.id);
    if (!state.tasks.some(t => t.id === task.id)) state.tasks = [...state.tasks, task];
    save();
  };
  return {
    text: `Delete task · ${name}`,
    run() {
      const task = byId(taskId);
      state.tasks = state.tasks.filter(t => t.id !== taskId);
      if (state.activeId === taskId) state.activeId = null;
      state.taskBin = [...state.taskBin.filter(t => t.id !== taskId), { ...task, binnedAt: Date.now() }].slice(-MAX_BIN); // oldest drop out first
      save();
      return { note: `Deleted: ${name}. It's in RECENTLY DELETED until the day ends.`, undo() { putBack(stripBin(task)); return { note: `“${name}” is back.` }; } };
    },
  };
}
const stripBin = ({ binnedAt, ...task }) => task;

export function restoreFromBin(id) {
  const task = state.taskBin.find(t => String(t.id) === String(id) && !t.secret);
  if (!task) throw new CommandFailure("That task isn't in recently deleted any more.");
  state.taskBin = state.taskBin.filter(t => t !== task);
  if (!state.tasks.some(t => t.id === task.id)) state.tasks = [...state.tasks, stripBin(task)];
  save();
  return task;
}
function restoreById({ id }) {
  const task = state.taskBin.find(t => String(t.id) === id && !t.secret);
  if (!task) throw new CommandFailure("That task isn't in recently deleted any more.");
  return { text: `Restore · ${task.name}`, run() { restoreFromBin(id); return { note: `Restored: ${task.name}.` }; } };
}

// The phone bar guessed wrong: take back a task it just added, without leaving it in the bin. Only a fresh one (the id
// is its creation time, addTask in store.js), never ticked, never secret; UNDO in the LOG card puts it back.
const UNADD_MS = 10 * 60 * 1000;
function unaddById({ id }) {
  const task = shownById(id, shownTasks().filter(t => !t.done));
  if (!(Date.now() - task.id < UNADD_MS)) throw new CommandFailure("That task is too old to take back. Swipe it to delete it instead.");
  return {
    text: `Take back · ${task.name}`,
    run() {
      const index = state.tasks.indexOf(byId(task.id));
      state.tasks = state.tasks.filter(t => t.id !== task.id);
      if (state.activeId === task.id) state.activeId = null;
      save();
      return { note: `Took “${task.name}” back off the list.`, undo() { if (!state.tasks.some(t => t.id === task.id)) { state.tasks = [...state.tasks.slice(0, index), task, ...state.tasks.slice(index)]; save(); } return { note: `“${task.name}” is back.` }; } };
    },
  };
}

export function registerTaskCommands() {
  registerCommand("task.unadd", unaddById);
  registerCommand("task.add", addCommand);
  registerCommand("task.done", finishTask);
  registerCommand("task.sub", addSubCommand);
  registerCommand("task.remove", removeTask);
  registerCommand("task.tick", tickById);
  registerCommand("task.untick", untickById);
  registerCommand("task.step", stepById);
  registerCommand("task.bin", binById);
  registerCommand("task.restore", restoreById);
}
