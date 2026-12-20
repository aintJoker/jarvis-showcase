// The microphone, on only while you're being listened to: every way out closes it again, so Windows' microphone sign
// goes away too. The audio stays in memory here and is never saved or sent anywhere.
import { SAMPLE_RATE, createSilenceGate, loudness } from "./mic-gate.js";

const WORKLET = new URL("./mic-worklet.js", import.meta.url);

// Resolves once the microphone is open, to { done, stop }. done resolves to the audio as a Float32Array when you've
// finished, or null if you never spoke; stop() ends it early and keeps what it heard. Rejects if it can't be opened.
export async function listen() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const closeStream = () => stream.getTracks().forEach(t => t.stop());
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    await context.audioWorklet.addModule(WORKLET);
  } catch (e) {
    closeStream();
    context.close();
    throw e;
  }
  const source = context.createMediaStreamSource(stream), capture = new AudioWorkletNode(context, "mic-capture");
  const gate = createSilenceGate(), chunks = [];
  let samples = 0, finish;
  const done = new Promise(resolve => { finish = resolve; });

  function close(keep) {
    if (!finish) return;
    capture.port.onmessage = null;
    source.disconnect();
    closeStream();
    context.close();
    const audio = keep ? new Float32Array(samples) : null;
    let at = 0;
    if (audio) for (const chunk of chunks) { audio.set(chunk, at); at += chunk.length; }
    finish(audio);
    finish = null;
  }

  capture.port.onmessage = ({ data }) => {
    chunks.push(data);
    samples += data.length;
    const verdict = gate.push(loudness(data), samples / SAMPLE_RATE * 1000);
    if (verdict !== "listening") close(verdict === "finished");
  };
  source.connect(capture);
  return { done, stop: () => close(true) };
}
