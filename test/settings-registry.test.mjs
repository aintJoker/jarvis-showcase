// The settings registry: widgets add their settings to a fixed list of sections, and one failing part
// must not take the rest of the panel with it.
import test from "node:test";
import assert from "node:assert/strict";
import { SECTIONS, addSetting, partsOf, publicPartsOf, privatePartsOf, renderPart, onSettingsOpen, runOpenHooks } from "../public/core/settings-registry.js";

test("sections have a fixed order, whatever order the widgets load in", () => {
  assert.deepEqual(SECTIONS.map(([id]) => id), ["jarvis", "routines", "money", "voice", "brief", "claude", "trainer", "memory", "calendar", "phone", "weather", "alerts", "backups", "keys"]);
});

test("parts stay in the order they were added within their section", () => {
  const first = () => [], second = () => [];
  addSetting("weather", first);
  addSetting("weather", second);
  assert.deepEqual(partsOf("weather"), [first, second]);
});

test("a section nothing was added to has no parts", () => {
  assert.deepEqual(partsOf("keys"), []);
});

test("a part marked private only shows in the hidden section, not in its own", () => {
  const open = () => [], secret = () => [];
  addSetting("voice", open);
  addSetting("voice", secret, { private: true });
  assert.deepEqual(publicPartsOf("voice"), [open]);
  assert.deepEqual(privatePartsOf("voice"), [secret]);
  assert.deepEqual(partsOf("voice"), [open, secret]); // refreshing a section still reaches both
});

test("every part of a private section is private, even without the flag", () => {
  const link = () => [];
  addSetting("calendar", link);
  assert.deepEqual(publicPartsOf("calendar"), []);
  assert.deepEqual(privatePartsOf("calendar"), [link]);
});

test("adding to a section that doesn't exist fails at once, instead of the setting silently not showing", () => {
  assert.throws(() => addSetting("nonsense", () => []), /nonsense/);
});

test("a part that throws gives null, so the panel can show the others", () => {
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(renderPart(() => { throw new Error("broken"); }), null);
  } finally {
    console.error = original;
  }
});

test("a part's nodes come back as an array", () => {
  assert.deepEqual(renderPart(() => ["a", "b"]), ["a", "b"]);
});

test("every open hook runs even if one throws", () => {
  const original = console.error;
  console.error = () => {};
  let ran = 0;
  onSettingsOpen(() => { throw new Error("broken"); });
  onSettingsOpen(() => { ran++; });
  try {
    runOpenHooks();
  } finally {
    console.error = original;
  }
  assert.equal(ran, 1);
});
