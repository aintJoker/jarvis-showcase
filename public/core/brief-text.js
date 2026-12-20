// The morning brief's text: pure functions with no page or sound in them (widgets/timer-brief.js uses them, test/ checks them).
export const FROM_HOUR = 6; // the brief is "today's" from 06:00
// Written when you're there to hear it: fresher calendar and mail, and nothing spent on days nobody's at the PC
export const isBriefDue = ({ hour, atPC, briefDay, today }) => hour >= FROM_HOUR && atPC && briefDay !== today;
export const stripEmoji = s => String(s).replace(/[\p{Extended_Pictographic}️‍]/gu, "").replace(/\s+/g, " ").trim();
export function spokenTime(d) { // "4 PM", "4:30 PM": reads better aloud than "16:30"
  const h = d.getHours() % 12 || 12, m = d.getMinutes(), ampm = d.getHours() < 12 ? "AM" : "PM";
  return m ? `${h}:${String(m).padStart(2, "0")} ${ampm}` : `${h} ${ampm}`;
}
// The "|$" keeps a last line without a full stop: Claude sometimes ends on one, and it used to vanish
export const sentences = text => (text.match(/[^.!?]+(?:[.!?]+["')]*|$)/g) || [text]).map(s => s.trim()).filter(Boolean);
export const charCount = lines => lines.join(" ").length;
// Keeps the opening and the closing line, and drops what comes just before the closing line until it fits
export function fitLength(lines, maxChars) {
  const kept = [...lines];
  while (kept.length > 2 && charCount(kept) > maxChars) kept.splice(-2, 1);
  return { lines: kept, trimmed: lines.length - kept.length };
}
// The brief when Claude isn't writing it, from the same facts ("Key: value" lines)
export function templateBrief(f, [n1, n2]) {
  const get = key => f.find(l => l.startsWith(key + ":"))?.slice(key.length + 1).trim();
  const lines = [`Good morning, ${n1}.`, `It's ${get("Today").replace(/ \d{4}$/, "")}.`];
  if (get("All day today")) lines.push(`On the calendar all day: ${get("All day today")}.`);
  const weather = /^(-?\d+) degrees, ([^,]+)/.exec(get("Weather outside") || "");
  if (weather) lines.push(`It's ${weather[1]} degree${Math.abs(weather[1]) === 1 ? "" : "s"} outside and ${weather[2]}.`);
  const cal = get("Calendar today");
  lines.push(cal && cal !== "nothing timed" ? `Coming up: ${cal.split("; ").slice(0, 4).map(e => e.replace(/^(\d[\d:]* [AP]M) (.+)$/, "$2 at $1")).join(", then ")}.` : "Nothing in the calendar. Suspicious.");
  if (get("Main task")) lines.push(`Main task: ${get("Main task")}.`);
  lines.push(`That's all, ${n2}. Try not to waste it.`);
  return lines;
}
