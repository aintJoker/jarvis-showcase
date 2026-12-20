// For the voice workers. Their libraries fetch code and models from jsDelivr and Hugging Face; here those addresses
// are pointed at the helper's /voice/ route, which downloads each allowed file once and keeps it on the PC (voice-files.js).
const HF = "https://huggingface.co/", CDN = "https://cdn.jsdelivr.net/";

const local = url => (url.startsWith(HF) ? "/voice/hf/" + url.slice(HF.length) : url.startsWith(CDN) ? "/voice/cdn/" + url.slice(CDN.length) : url);

export function useLocalFiles() {
  const realFetch = self.fetch.bind(self);
  self.fetch = (input, init) => {
    if (typeof input === "string") return realFetch(local(input), init);
    if (input instanceof URL) return realFetch(local(input.href), init);
    if (input instanceof Request) return realFetch(new Request(local(input.url), input), init);
    return realFetch(input, init);
  };
}
