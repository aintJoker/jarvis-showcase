// public/phone/sw.js run in a stand-in service worker: a push always shows a notification, only short texts and paths
// inside /phone/ get through, and a tap opens or focuses the phone page. (The browser pane can't run service workers.)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../public/phone/sw.js", import.meta.url), "utf8");

function worker({ windows = [] } = {}) {
  const handlers = {}, shown = [], opened = [], messages = [];
  const self = {
    location: { origin: "https://jarvis-pc.tail1234.ts.net" },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => {},
    registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } },
    clients: {
      claim: async () => {},
      matchAll: async () => windows.map(url => ({ url, postMessage: m => messages.push(m), focus: async () => {} })),
      openWindow: async url => { opened.push(url); },
    },
  };
  vm.runInNewContext(source, { self, URL });
  const fire = async (type, event) => { let p; handlers[type]({ ...event, waitUntil: x => { p = x; } }); await p; };
  return { fire, shown, opened, messages };
}
const push = data => ({ data: { json: () => { if (data instanceof Error) throw data; return data; } } });

test("a push shows the codeword with the reps tag and a safe link", async () => {
  const w = worker();
  await w.fire("push", push({ title: "Jarvis", body: "Reps · 1 of 3", tag: "reps", url: "/phone/#reps" }));
  assert.equal(w.shown[0].title, "Jarvis");
  assert.equal(w.shown[0].body, "Reps · 1 of 3");
  assert.equal(w.shown[0].tag, "reps");
  assert.equal(JSON.stringify(w.shown[0].data), JSON.stringify({ url: "/phone/#reps" })); // made in the sandbox: another realm
});

test("odd pushes still show something, with outside links and long text cut away", async () => {
  const w = worker();
  await w.fire("push", push(new Error("not json")));
  await w.fire("push", push({ body: "x".repeat(500), url: "https://evil.example/", tag: "<b>" }));
  await w.fire("push", { data: null });
  assert.equal(w.shown.length, 3);
  assert.equal(w.shown[0].title, "Jarvis");
  assert.equal(w.shown[1].body.length, 120);
  assert.equal(w.shown[1].data.url, "/phone/");
  assert.equal(w.shown[1].tag, "jarvis");
});

test("a tap opens the page, or tells an open one to show the reps screen", async () => {
  const closed = { close: () => {}, data: { url: "/phone/#reps" } };
  const fresh = worker();
  await fresh.fire("notificationclick", { notification: closed });
  assert.deepEqual(fresh.opened, ["/phone/#reps"]);
  const open = worker({ windows: ["https://jarvis-pc.tail1234.ts.net/phone/"] });
  await open.fire("notificationclick", { notification: closed });
  assert.deepEqual(open.opened, []);
  assert.equal(JSON.stringify(open.messages), JSON.stringify([{ open: "reps" }]));
});
