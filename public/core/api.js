// POST to the helper: every POST /api/* must be JSON from this page's own origin (see server.js).
export const postJson = (url, body, signal) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
