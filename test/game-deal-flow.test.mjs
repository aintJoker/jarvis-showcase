// The Gaming Deal end to end on the page side, with a stand-in for the window (window.chrome.webview): a game starts,
// Jarvis offers on Core and in the toast, DEAL starts the 15 minutes, a ticked step ends it. No audio, no real timers.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const sent = [], listeners = [];
globalThis.document.documentElement = { classList: { add() {} } };
globalThis.window.chrome = { webview: { addEventListener: (_, fn) => listeners.push(fn), postMessage: m => sent.push(m) } };
const fromWindow = data => listeners.forEach(fn => fn({ data }));

const { state, save } = await import("../public/core/store.js");
const { currentSay } = await import("../public/core/core-say.js");
const { setupGameDeal } = await import("../public/core/game-deal.js");
state.speakFirst = { voice: false }; // the toast and Core only
setupGameDeal();

const lastToast = () => JSON.parse(sent.filter(m => m.startsWith("say|")).at(-1).slice(4));

test("no deal when you already moved a task today", () => {
  state.tasks = [{ id: 1, name: "Update CV", done: false, subs: [], touched: Date.now() }];
  fromWindow('game|{"name":"World of Warcraft - Forever"}');
  assert.equal(sent.length, 0);
});

test("a game with nothing done today: offer, DEAL from the toast, then a ticked step ends it", () => {
  state.tasks = [{ id: 2, name: "Update CV", done: false, subs: [{ id: 9, name: "Fill in the work history", done: false }] }];
  state.gameDeal = {};
  fromWindow('game|{"name":"World of Warcraft - Forever"}');
  assert.deepEqual(lastToast().acts, ["DEAL", "PLAY ANYWAY"]);
  assert.match(lastToast().text, /^World of Warcraft - Forever is loading\. Deal: 15 minutes on "Fill in the work history"/);
  assert.equal(currentSay().key, "deal-offer");

  fromWindow('game|{"name":"World of Warcraft - Forever"}');
  assert.equal(sent.filter(m => m.startsWith("say|")).length, 1, "once a day, not again on a restart of the game");

  fromWindow("say:act|0"); // DEAL, clicked on the toast
  assert.equal(state.activeId, 2);
  assert.match(currentSay().text, /^Deal on: "Fill in the work history"\. 15 min left/);

  state.tasks[0].subs[0].done = true;
  state.tasks[0].touched = Date.now() + 1;
  save(); // onChange: the deal sees the step
  assert.equal(state.gameDeal.deal, null);
  assert.match(currentSay().text, /^Step done\. Go play/);
  assert.deepEqual(lastToast().acts, ["GO PLAY"]);
});

test("PLAY ANYWAY is logged and the next offer brings it up", () => {
  state.tasks = [{ id: 3, name: "Cancel subscriptions", done: false, subs: [] }];
  state.gameDeal = { skips: [Date.now() - 86400e3] };
  fromWindow('game|{"name":"Some Steam game"}');
  assert.match(lastToast().text, /dodged 1 deal this week/);
  fromWindow("say:act|1"); // PLAY ANYWAY
  assert.equal(state.gameDeal.skips.length, 2);
  assert.match(currentSay().text, /^Your funeral\. Logged: 2 this week\./);
});
