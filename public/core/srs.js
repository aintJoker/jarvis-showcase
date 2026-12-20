// Spaced repetition for the interview trainer (widgets/trainer.js): when each question comes back.
// It's SM-2, the algorithm behind Anki and SuperMemo: a good answer pushes the next review further out (1 day, 3 days,
// then the last gap times the card's "ease"), a weak one (under 3) starts it over tomorrow, and every score nudges the ease.
// Days are plain dates ("2026-11-06"), so a question is due all day, whatever time you open the card. No DOM in here.
import { addDays } from "./dom.js";

export const MIN_EASE = 1.3;
const START_EASE = 2.5;
const PASS_SCORE = 3;
export const NEW_PER_DAY = 3; // new questions a day, on top of the ones due for review

export { addDays } from "./dom.js"; // the trainer's tests and callers know it from here

// card: { reps, interval, ease } or undefined for a new one. Returns a new card; the old one is left as it was.
export function review(card, score, today) {
  const ease = card?.ease ?? START_EASE, reps = card?.reps ?? 0, interval = card?.interval ?? 0;
  const q = Math.max(0, Math.min(5, Math.round(score)));
  const nextEase = Math.max(MIN_EASE, ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  if (q < PASS_SCORE) return { reps: 0, interval: 1, ease: nextEase, due: addDays(today, 1), last: today, score: q };
  const nextInterval = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(interval * nextEase);
  return { reps: reps + 1, interval: nextInterval, ease: nextEase, due: addDays(today, nextInterval), last: today, score: q };
}

// Today's queue: questions due for review (oldest due first), then new ones, newest note first, while there's room
// for today's new ones. notes: [{ id, at }], cards: { id: card }, newSeen: how many new ones you've already started today.
export function queue(notes, cards, today, newSeen = 0, newPerDay = NEW_PER_DAY) {
  const due = notes.filter(n => cards[n.id] && cards[n.id].due <= today).sort((a, b) => cards[a.id].due.localeCompare(cards[b.id].due));
  const fresh = notes.filter(n => !cards[n.id]).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return [...due, ...fresh.slice(0, Math.max(0, newPerDay - newSeen))];
}

// The first day after today when something is due, for "all done" (null if nothing is scheduled)
export function nextDue(cards, today) {
  const days = Object.values(cards).map(c => c.due).filter(d => d > today).sort();
  return days[0] || null;
}
