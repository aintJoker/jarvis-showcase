// Turns your voice into text with Whisper (MIT licence) in a worker, on this PC: no audio ever leaves it. The GPU does
// the work when there is one, else the CPU.
import { useLocalFiles } from "./local-fetch.js";

const MODEL = "onnx-community/whisper-small";
const TRANSFORMERS_JS = "/voice/cdn/npm/@huggingface/transformers@3.5.1/dist/transformers.min.js";
const WASM_DIR = "/voice/cdn/npm/@huggingface/transformers@3.5.1/dist/";
// The two files voice-files.js allows. The smaller 8-bit encoder gives nonsense on the GPU, and takes 45 s doing it.
const DTYPE = { encoder_model: "fp32", decoder_model_merged: "q4" };
const MAX_NEW_TOKENS = 128; // about 20 seconds of speech

useLocalFiles();

let loaded = null;
function load() {
  loaded ??= (async () => {
    const { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, Tensor, env } = await import(TRANSFORMERS_JS);
    env.allowLocalModels = false;
    env.useBrowserCache = false; // the helper already keeps the files; a second copy would double the disk use
    env.backends.onnx.wasm.wasmPaths = WASM_DIR;
    const gpu = "gpu" in navigator && await navigator.gpu.requestAdapter().catch(() => null);
    const [processor, tokenizer, model] = await Promise.all([
      AutoProcessor.from_pretrained(MODEL),
      AutoTokenizer.from_pretrained(MODEL),
      WhisperForConditionalGeneration.from_pretrained(MODEL, { dtype: DTYPE, device: gpu ? "webgpu" : "wasm" }),
    ]);
    return { processor, tokenizer, model, Tensor };
  })().catch(e => { loaded = null; throw e; }); // a failed download can be tried again
  return loaded;
}

// Whisper's first decoding step scores every language. Only these two count, so short Norwegian can't become Danish.
async function pickLanguage(model, Tensor, inputs) {
  const { lang_to_id: ids, decoder_start_token_id: start } = model.generation_config;
  const { logits } = await model({ input_features: inputs.input_features, decoder_input_ids: new Tensor("int64", [BigInt(start)], [1, 1]) });
  return logits.data[ids["<|en|>"]] >= logits.data[ids["<|no|>"]] ? "english" : "norwegian";
}

async function transcribe(audio) {
  const { processor, tokenizer, model, Tensor } = await load();
  const inputs = await processor(audio);
  const language = await pickLanguage(model, Tensor, inputs);
  const ids = await model.generate({ ...inputs, max_new_tokens: MAX_NEW_TOKENS, language, task: "transcribe" });
  return { text: tokenizer.batch_decode(ids, { skip_special_tokens: true })[0].trim(), language };
}

// {type:"hear", id, audio}: one "heard" message with the text (or "error"). {type:"load", id}: only gets it ready.
// One at a time: the model refuses a second run while one is going ("Session already started").
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  const { type, id, audio } = data || {};
  queue = queue.then(async () => {
    try {
      if (type === "load") { await load(); self.postMessage({ type: "ready", id }); }
      else if (type === "hear") self.postMessage({ type: "heard", id, ...await transcribe(audio) });
    } catch (e) {
      self.postMessage({ type: "error", id, message: e?.message || String(e) });
    }
  });
};
