import { analyzeRecording } from "@canopy/ui/audio-analysis";

declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
}

let bytes: Uint8Array<ArrayBuffer> | undefined;
let offset = 0;
const notify = (event: string) => window.ReactNativeWebView.postMessage(event);

async function decode(buffer: ArrayBuffer) {
  // No sound output. expo-video owns the clock, volume and audio session.
  const context = new OfflineAudioContext(1, 1, 16000);
  const recording = await context.decodeAudioData(buffer);
  const { peaks } = await analyzeRecording(recording);
  const level = Math.max(0.08, ...peaks);
  const envelope = Uint8Array.from(peaks, (peak) => Math.round(255 * (peak / level) ** 0.78));
  notify("peaks:" + btoa(String.fromCharCode(...envelope)));
}

function receive(event: Event) {
  if (!(event instanceof MessageEvent)) return;
  event.stopPropagation();
  const value = String(event.data);

  if (value.startsWith("size:") && !bytes && !offset) {
    bytes = new Uint8Array(Number(value.slice(5)));
    notify("next");
  } else if (value.startsWith("data:") && bytes) {
    const chunk = atob(value.slice(5));

    for (let i = 0; i < chunk.length; i++) bytes[offset++] = chunk.charCodeAt(i);

    if (offset < bytes.length) notify("next");
    else {
      const payload = bytes;
      bytes = undefined;
      void decode(payload.buffer).catch(() => notify("failed"));
    }
  }
}

window.addEventListener("message", receive);

document.addEventListener("message", receive);

notify("start");
