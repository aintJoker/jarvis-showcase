// The timer's commands. timer.js passes in what's needed: mode(), isRunning(), isUnderWay() (running, or paused
// partway through), setMode(m), start(), pause().
import { registerCommand, CommandFailure } from "../core/commands.js";

export function registerTimerCommands(timer) {
  registerCommand("timer.start", ({ mode }) => ({
    text: `Start timer · ${mode || timer.mode()}`,
    run() {
      const wanted = mode || timer.mode();
      if (wanted !== timer.mode()) {
        // Changing mode resets the clock, which would throw away the session you're in
        if (timer.isUnderWay()) throw new CommandFailure(`A ${timer.mode()} session is under way, Sir. Finish or reset it first.`);
        timer.setMode(wanted);
      }
      if (timer.isRunning()) return { note: "The timer's already running, Dude." };
      timer.start();
      // start() holds back when a meeting would be cut into, and shows its warning on the timer card
      if (!timer.isRunning()) throw new CommandFailure("A meeting clashes with that session. The warning's on the timer card, Meatbag.");
      return {
        note: "Timer running. Stare at the work, Sir, not the dial.",
        undo() {
          timer.pause();
          return { note: "Timer paused." };
        },
      };
    },
  }));
  registerCommand("timer.pause", () => ({
    text: "Pause timer",
    run() {
      if (!timer.isRunning()) return { note: "Nothing's running, Coolguy." };
      timer.pause();
      return { note: "Timer paused." };
    },
  }));
}
