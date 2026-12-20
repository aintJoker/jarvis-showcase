// Files for Jarvis's voice and hearing (/voice/*). The voice is Kokoro (Apache 2.0, public/core/voice-worker.js) and
// the hearing is Whisper (MIT, public/core/speech-worker.js); both run in the page. Their code comes from jsDelivr and
// the models from Hugging Face; each file is downloaded once into %LOCALAPPDATA%\FocusTimer\voice and served from
// there afterwards, so they work offline and the big models aren't fetched at every start.
// Only the exact files they need are allowed, each pinned to its checksum: the helper never fetches an address the page
// makes up, and never serves a file that isn't byte for byte the one checked.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { DATA_DIR } = require("./paths");

const DIR = path.join(DATA_DIR, "voice");
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000; // the model is 326 MB
const WHISPER = "onnx-community/whisper-small/resolve/main/";
// What the page checks for before offering the download
const WHISPER_MODELS = ["onnx/encoder_model.onnx", "onnx/decoder_model_merged_q4.onnx"];
const BASES = { hf: "https://huggingface.co/", cdn: "https://cdn.jsdelivr.net/" };
const KOKORO = "hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/", TRANSFORMERS = "cdn/npm/@huggingface/transformers@3.5.1/dist/";
// Every file the page may ask for, with its SHA-256. The code runs in the page, which holds the window's key, so a
// changed file (a hacked CDN, a tampered copy on disk) must never be served. Checked against the hashes Hugging Face
// (X-Linked-ETag) and jsDelivr (its data API) publish, 18 Dec 2026. A new version or voice means new hashes here.
const PINNED = {
  [`${KOKORO}config.json`]: "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f",
  [`${KOKORO}tokenizer.json`]: "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
  [`${KOKORO}tokenizer_config.json`]: "be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20",
  [`${KOKORO}onnx/model.onnx`]: "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb",
  [`${KOKORO}voices/af_heart.bin`]: "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b",
  [`hf/${WHISPER}config.json`]: "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18",
  [`hf/${WHISPER}generation_config.json`]: "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0",
  [`hf/${WHISPER}preprocessor_config.json`]: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  [`hf/${WHISPER}tokenizer.json`]: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  [`hf/${WHISPER}tokenizer_config.json`]: "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
  [`hf/${WHISPER}onnx/encoder_model.onnx`]: "b37cd6625dc36f9178ec7539a1876b9680ea26a910097e092be39dc766320c7b",
  [`hf/${WHISPER}onnx/decoder_model_merged_q4.onnx`]: "795c61b344576719c2b249cc9911c78b4cc552c8c6a5407be21a3380a0791b13",
  "cdn/npm/kokoro-js@1.2.1/dist/kokoro.web.js": "6067712fe4c43cdb36c762f860a5ab8d96ea1d9c8882466438eb9f3d0d20be8f",
  [`${TRANSFORMERS}transformers.min.js`]: "79fad8c1c2fd165bf1e77ace20ce023fab4dc13b6621f0e586c9b8c59c4d09d8",
  [`${TRANSFORMERS}ort-wasm-simd-threaded.jsep.mjs`]: "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9",
  [`${TRANSFORMERS}ort-wasm-simd-threaded.jsep.wasm`]: "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
};
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };

const downloads = new Map(); // file -> promise, so two requests for the same file share one download
const verified = new Set();  // files on disk whose hash matched since the helper started (checked once, the models are big)

async function sha256Of(file) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}

async function download(url, file, want, log) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = file + ".part";
  log(`voice: downloading ${url}`);
  const r = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(part));
  if ((await sha256Of(part)) !== want) {
    fs.rmSync(part, { force: true });
    throw new Error(`${url} isn't the file it should be (checksum)`);
  }
  fs.renameSync(part, file); // only a complete, checked file gets the real name
  verified.add(file);
  log(`voice: saved ${path.relative(DIR, file)} (${Math.round(fs.statSync(file).size / 1024 / 1024)} MB)`);
}

// GET /voice/<hf|cdn>/<path>: true if handled (served or failed), false if it isn't a voice file.
// mayDownload: the request carries the window's key. A file already here is served without it (public, checked), but
// only the window can make the helper fetch one.
async function serveVoice(pathname, res, log, { mayDownload = false } = {}) {
  const m = /^\/voice\/((hf|cdn)\/.+)$/.exec(pathname);
  if (!m || !Object.hasOwn(PINNED, m[1])) return false;
  const want = PINNED[m[1]], file = path.join(DIR, ...m[1].split("/"));
  const fail = (status, text) => { res.writeHead(status, { "Content-Type": "text/plain" }).end(text); return true; };
  if (fs.existsSync(file) && !verified.has(file)) {
    if ((await sha256Of(file)) === want) verified.add(file);
    else { log(`voice: ${m[1]} changed on disk, removed`); fs.rmSync(file, { force: true }); }
  }
  if (!fs.existsSync(file)) {
    if (!mayDownload) return fail(403, "Only the dashboard window can download voice files");
    const url = BASES[m[2]] + m[1].slice(m[2].length + 1);
    if (!downloads.has(file)) downloads.set(file, download(url, file, want, log).finally(() => downloads.delete(file)));
    try { await downloads.get(file); } catch (e) {
      log(`voice: download failed: ${e.message}`);
      return fail(502, "Couldn't download the voice file");
    }
  }
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
    "Content-Length": fs.statSync(file).size,
    "Cache-Control": "no-cache",
  });
  await pipeline(fs.createReadStream(file), res);
  return true;
}

// Is Whisper's model already here? The page asks before it offers the big download.
const speechModelPresent = () => WHISPER_MODELS.every(name => fs.existsSync(path.join(DIR, "hf", ...(WHISPER + name).split("/"))));

module.exports = { serveVoice, speechModelPresent };
