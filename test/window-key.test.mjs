// The window's key (window-key.js): which page requests the helper lets through, in each of its three modes.
// helper-api.test.mjs tries the real helper with a key; this covers the modes a test helper can't be started in.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createWindowGuard, takeKeyFromEnv, ENV_NAME, WINDOW_HEADER } = require("../window-key.js");

const KEY = "ab".repeat(32);
const withKey = key => ({ [WINDOW_HEADER]: key });

test("with a key, only requests carrying exactly that key get through", () => {
  const guard = createWindowGuard({ key: KEY, testCopy: false });
  assert.equal(guard.mode, "key");
  assert.equal(guard.allows(withKey(KEY)), true);
  for (const sent of [undefined, "", KEY.slice(0, -1), KEY + "0", "cd".repeat(32), KEY.toUpperCase()]) {
    assert.equal(guard.allows(withKey(sent)), false, String(sent));
    assert.equal(guard.matches(withKey(sent)), false, String(sent));
  }
});

test("the real helper with no key refuses every page request (fails closed)", () => {
  const guard = createWindowGuard({ key: undefined, testCopy: false });
  assert.equal(guard.mode, "locked");
  assert.equal(guard.allows({}), false);
  assert.equal(guard.allows(withKey("")), false, "an empty key doesn't match a missing one");
  assert.equal(guard.allows(withKey(KEY)), false);
});

test("a key that isn't 64 hex characters counts as none", () => {
  for (const key of ["short", "", "zz".repeat(32)]) {
    assert.equal(createWindowGuard({ key, testCopy: false }).mode, "locked", key);
    assert.equal(createWindowGuard({ key, testCopy: false }).allows(withKey(key)), false, key);
  }
});

test("a test copy with no key stays Origin-only, so the browser pane can still test it", () => {
  const guard = createWindowGuard({ key: undefined, testCopy: true });
  assert.equal(guard.mode, "origin-only");
  assert.equal(guard.allows({}), true);
  assert.equal(guard.matches({}), false, "but the ping never claims it's the window's");
});

test("a test copy given a key enforces it like the real one", () => {
  assert.equal(createWindowGuard({ key: KEY, testCopy: true }).allows({}), false);
});

test("refusals are logged at most once a minute", () => {
  const lines = [];
  let clock = 0;
  const guard = createWindowGuard({ key: KEY, testCopy: false, log: line => lines.push(line), now: () => clock });
  guard.allows({}); guard.allows({});
  assert.equal(lines.length, 1);
  clock += 60 * 1000;
  guard.allows({});
  assert.equal(lines.length, 2);
  assert.ok(lines.every(line => !line.includes(KEY)));
});

test("the key is taken out of the environment, so programs the helper starts don't inherit it", () => {
  const env = { [ENV_NAME]: KEY, OTHER: "x" };
  assert.equal(takeKeyFromEnv(env), KEY);
  assert.deepEqual(env, { OTHER: "x" });
  assert.equal(takeKeyFromEnv(env), undefined);
});
