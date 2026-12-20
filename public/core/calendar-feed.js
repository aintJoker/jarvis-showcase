// Shares the latest /api/calendar result between widgets: the calendar widget publishes it,
// others (the timer's "next event" line) subscribe. Subscribers get the last result right away.
let latest = null;
const listeners = new Set();

export function publishCalendar(data) {
  latest = data;
  listeners.forEach(fn => fn(latest));
}
export function onCalendar(fn) {
  listeners.add(fn);
  if (latest) fn(latest);
}
