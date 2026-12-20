// Decides when you've finished talking, from how loud each slice of audio is. No browser needed, so it can be tested.
// The quiet level is measured first, so a noisy fan doesn't count as speech and keep the microphone open.
export const SAMPLE_RATE = 16000;
export const CALIBRATE_MS = 300;
export const END_SILENCE_MS = 1200;   // this long quiet after speech ends it
export const NO_SPEECH_MS = 8000;     // tapped and said nothing
export const MAX_MS = 25000;          // never listens longer than this, whatever it hears
const MIN_LEVEL = 0.012;
const OVER_NOISE = 3;

export const loudness = samples => Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / (samples.length || 1));

// push(level, atMs) answers "listening", "finished" (you spoke, then stopped) or "nothing" (you never spoke)
export function createSilenceGate() {
  let floor = 0, measured = 0, spoke = false, lastLoud = 0;
  return {
    push(level, at) {
      if (at >= MAX_MS) return spoke ? "finished" : "nothing";
      if (at < CALIBRATE_MS) {
        measured += 1;
        floor += (level - floor) / measured;
        return "listening";
      }
      if (level > Math.max(MIN_LEVEL, floor * OVER_NOISE)) {
        spoke = true;
        lastLoud = at;
        return "listening";
      }
      if (spoke) return at - lastLoud >= END_SILENCE_MS ? "finished" : "listening";
      return at >= NO_SPEECH_MS ? "nothing" : "listening";
    },
  };
}

// Whisper hears these in silence and noise, because films' subtitles end with them
const NOT_SPEECH = /^(\W*|\[.*\]|\(.*\)|takk for (at du så på|meg|det)\W*|teksting (av|:).*|undertekst.*|thanks? (you )?for watching\W*|thank you\W*|you\W*)$/i;
export const isRealSpeech = text => !NOT_SPEECH.test(String(text).trim());
