// The phone's service worker: shows the pushes the PC sends (phone-push.js) and opens the page when one is tapped.
// No caching and no fetch handler: the page always comes fresh from the PC. A push carries only a fixed codeword, a tag
// and a path inside /phone/; anything else in it is ignored.
const SAFE_URL = /^\/phone\/(#[a-z]{1,12})?$/;
const MAX_TEXT = 120;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { /* not ours: show the plain fallback below */ }
  const text = (v, fallback) => (typeof v === "string" && v.trim() ? v.slice(0, MAX_TEXT) : fallback);
  // The nag ladder sets the Jarvis icon's red number to the open nags (phone-nags.js); 0 clears it
  if (Number.isInteger(m.badge) && m.badge >= 0 && m.badge < 100) {
    try { m.badge ? self.navigator.setAppBadge?.(m.badge) : self.navigator.clearAppBadge?.(); } catch { /* no badges here */ }
  }
  // iOS takes away push permission from a page that gets a push and shows nothing, so there's always a notification
  e.waitUntil(self.registration.showNotification(text(m.title, "Jarvis"), {
    body: text(m.body, ""),
    tag: /^[a-z]{1,12}$/.test(m.tag) ? m.tag : "jarvis", // a newer reminder replaces the older one on the lock screen
    renotify: true, // ...and still rings and shows a banner, so the 45-minute follow-up isn't silent
    icon: "/phone/icon.png",
    data: { url: SAFE_URL.test(m.url) ? m.url : "/phone/" },
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = e.notification.data?.url || "/phone/";
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find(c => new URL(c.url).pathname.startsWith("/phone/"));
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ open: new URL(url, self.location.origin).hash.slice(1) }); // the page opens that screen itself
    return open.focus();
  })());
});
