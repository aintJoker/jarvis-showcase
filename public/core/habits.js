// Teach Jarvis, the pure part: what you keep doing by hand, found in the habit log (core/teach.js keeps it). No imports,
// so the tests run it under Node.
//   a task added on the same weekday in at least 3 of the last 4 weeks → "every <weekday>"
//   a shopping item added at least 4 times in 60 days, a steady 3-14 days apart → "about every N days"
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_MS = 864e5, WEEK_MS = 7 * DAY_MS;
const SHOP_WINDOW_DAYS = 60, SHOP_MIN = 4, GAP_MIN = 3, GAP_MAX = 14;

export const habitKey = name => String(name).trim().toLowerCase().replace(/\s+/g, " ");
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// log: [{ kind: "task" | "shop", name, at }] → [{ id, kind, name, weekday? , every? }]
export function findHabits(log, now = Date.now()) {
  const found = [], groups = new Map();
  for (const e of log) {
    const k = `${e.kind}:${habitKey(e.name)}`;
    groups.set(k, [...(groups.get(k) || []), e]);
  }
  for (const [k, entries] of groups) {
    const { kind, name } = entries.at(-1);
    if (kind === "task") {
      for (let weekday = 0; weekday < 7; weekday++) {
        const weeks = new Set(entries.filter(e => now - e.at < 4 * WEEK_MS && new Date(e.at).getDay() === weekday)
          .map(e => Math.floor((now - e.at) / WEEK_MS)));
        if (weeks.size >= 3) found.push({ id: `${k}:${weekday}`, kind, name, weekday });
      }
    } else if (kind === "shop") {
      const times = entries.map(e => e.at).filter(at => now - at < SHOP_WINDOW_DAYS * DAY_MS).sort((a, b) => a - b);
      if (times.length < SHOP_MIN) continue;
      const every = Math.round(median(times.slice(1).map((t, i) => (t - times[i]) / DAY_MS)));
      if (every >= GAP_MIN && every <= GAP_MAX) found.push({ id: k, kind, name, every });
    }
  }
  return found;
}

export const habitText = h => h.kind === "task" ? `every ${WEEKDAYS[h.weekday]}` : `about every ${h.every} days`;
