// Turns text into speech with Kokoro (kokoro-js, a free text-to-speech model, Apache 2.0) in a worker, so
// making the audio never freezes the dashboard. Runs on the GPU (WebGPU) when there is one, else on the CPU.
import { useLocalFiles } from "./local-fetch.js";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const KOKORO_JS = "/voice/cdn/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
const WASM_DIR = "/voice/cdn/npm/@huggingface/transformers@3.5.1/dist/";

useLocalFiles();

let tts = null; // the loaded model, kept until the page stops this worker

async function load(id) {
  if (tts) return tts;
  self.postMessage({ type: "status", id, text: "LOADING VOICE" });
  const { KokoroTTS, env } = await import(KOKORO_JS);
  env.wasmPaths = WASM_DIR;
  const gpu = "gpu" in navigator && await navigator.gpu.requestAdapter().catch(() => null);
  // fp32 is what Kokoro recommends on WebGPU; the 8-bit model is smaller and quicker on the CPU
  tts = await KokoroTTS.from_pretrained(MODEL, gpu ? { dtype: "fp32", device: "webgpu" } : { dtype: "q8", device: "wasm" });
  return tts;
}

// {type:"speak", id, lines, voice}: one "clip" message per line as it's ready, then "done" (or "error")
self.onmessage = async ({ data }) => {
  if (data?.type !== "speak") return;
  const { id, lines, voice } = data;
  try {
    const model = await load(id);
    for (let i = 0; i < lines.length; i++) {
      self.postMessage({ type: "status", id, text: `PREPARING ${i}/${lines.length}` });
      const out = await model.generate(lines[i], { voice });
      const audio = new Float32Array(out.audio); // a copy that owns its buffer, so it can be handed over
      self.postMessage({ type: "clip", id, i, audio, rate: out.sampling_rate }, [audio.buffer]);
    }
    self.postMessage({ type: "done", id });
  } catch (e) {
    self.postMessage({ type: "error", id, message: e?.message || String(e) });
  }
};
