// voice-files.js: every voice file is pinned to its checksum; a changed copy on disk is removed, never served, and
// only the window's key may start a download. Temp folder only: nothing is downloaded here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

process.env.LOCALAPPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "voice-files-"));
const { serveVoice } = createRequire(import.meta.url)("../voice-files.js");
const CONFIG = "hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/config.json";
const file = path.join(process.env.LOCALAPPDATA, "FocusTimer", "voice", ...CONFIG.split("/"));
const fakeRes = () => { const r = { status: 0, writeHead(s) { r.status = s; return r; }, end() { return r; } }; return r; };

test("a file that isn't on the list isn't a voice file", async () => {
  assert.equal(await serveVoice("/voice/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_adam.bin", fakeRes(), () => {}), false);
});

test("a tampered copy is removed, and without the window's key nothing is downloaded instead", async () => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"evil":true}');
  const res = fakeRes(), logs = [];
  assert.equal(await serveVoice("/voice/" + CONFIG, res, m => logs.push(m)), true);
  assert.equal(res.status, 403);
  assert.equal(fs.existsSync(file), false);
  assert.match(logs.join(" "), /changed on disk/);
});
