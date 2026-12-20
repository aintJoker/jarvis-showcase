// The brief must never go silent: when Cartesia says no, the lines not yet voiced go to Kokoro (here a fake worker).
import test from "node:test";
import assert from "node:assert/strict";
import { voiceBrief } from "../public/core/brief-voice.js";

const samples = new Float32Array([0.1, 0.2]);
const voiced = () => new Response(samples.buffer, { headers: { "X-Sample-Rate": "44100" } });
const refused = why => new Response(JSON.stringify({ fallback: why }), { status: 409 });

// Answers each "speak" the way core/voice-worker.js does: one clip per line, then done
class FakeKokoro {
  static spoken = [];
  postMessage({ id, lines }) {
    FakeKokoro.spoken.push(...lines);
    queueMicrotask(() => {
      lines.forEach((_, i) => this.onmessage({ data: { type: "clip", id, i, audio: samples, rate: 24000 } }));
      this.onmessage({ data: { type: "done", id } });
    });
  }
  terminate() {}
}

function run(t, answers, lines, options = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // the voice's idle timer would keep the tests running for 10 minutes
  FakeKokoro.spoken = [];
  globalThis.Worker = FakeKokoro;
  let call = 0;
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const answer = answers[call++];
    if (answer instanceof Error) throw answer;
    return answer();
  });
  const clips = {}, voices = [];
  const done = voiceBrief(lines, "2026-11-02", { onClip: (i, c) => { clips[i] = c.rate; }, onVoice: (who, why) => voices.push([who, why]), ...options });
  return done.then(() => ({ clips, voices, fetch }));
}

test("every line comes from Cartesia when it answers", async t => {
  const { clips, voices } = await run(t, [voiced, voiced], ["One.", "Two."]);
  assert.deepEqual(clips, { 0: 44100, 1: 44100 });
  assert.deepEqual(voices, [["cartesia", undefined]]);
  assert.deepEqual(FakeKokoro.spoken, []);
});

test("with no key, Kokoro reads the whole brief", async t => {
  const { clips, voices } = await run(t, [() => refused("no-key")], ["One.", "Two."]);
  assert.deepEqual(clips, { 0: 24000, 1: 24000 });
  assert.deepEqual(voices, [["kokoro", "no-key"]]);
  assert.deepEqual(FakeKokoro.spoken, ["One.", "Two."]);
});

test("if Cartesia stops mid-way, Kokoro takes over at that line and the clip numbers stay right", async t => {
  const { clips, fetch } = await run(t, [voiced, () => refused("guard")], ["One.", "Two.", "Three."]);
  assert.deepEqual(clips, { 0: 44100, 1: 24000, 2: 24000 });
  assert.deepEqual(FakeKokoro.spoken, ["Two.", "Three."]);
  assert.equal(fetch.mock.callCount(), 2); // no more paid requests once it has switched
});

test("if the helper can't be reached, Kokoro still reads it", async t => {
  const { voices } = await run(t, [new TypeError("fetch failed")], ["One."]);
  assert.deepEqual(voices, [["kokoro", "unreachable"]]);
  assert.deepEqual(FakeKokoro.spoken, ["One."]);
});

test("a newer brief on its way stops spending characters on this one", async t => {
  let lines = 0;
  const { fetch } = await run(t, [voiced, voiced, voiced], ["One.", "Two.", "Three."], { shouldStop: () => ++lines > 1 });
  assert.equal(fetch.mock.callCount(), 1);
});
