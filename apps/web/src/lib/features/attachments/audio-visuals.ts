import { analyzeRecording } from "@canopy/ui/audio-analysis";

const sampleRate = 24000;
let pending = Promise.resolve();

// decodeAudioData cannot be aborted. Avoid overlapping PCM buffers when switching files.
export function readAudio(src: string, signal: AbortSignal) {
  const next = pending.then(() => decodeRecording(src, signal));
  pending = next.then(
    () => undefined,
    () => undefined,
  );

  return next;
}

// The native player stays on its range stream. Decode a bounded copy only while the player is visible.
async function decodeRecording(src: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await fetch(src, { signal, priority: "low" });

  if (!response.ok) throw new Error("Cannot load audio");
  const encoded = await response.arrayBuffer();
  signal.throwIfAborted();
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const buffer = await context.decodeAudioData(encoded);
  signal.throwIfAborted();

  return analyzeRecording(buffer, signal);
}

function surface(canvas: HTMLCanvasElement) {
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;

  if (canvas.width !== Math.floor(width * scale)) canvas.width = width * scale;

  if (canvas.height !== Math.floor(height * scale)) canvas.height = height * scale;
  const ctx = canvas.getContext("2d");

  if (!ctx || !width || !height) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);

  return { ctx, width, height };
}

export function paintWave(canvas: HTMLCanvasElement, peaks: Float32Array, played: boolean) {
  const target = surface(canvas);

  if (!target) return;
  const { ctx, width, height } = target;
  const bars = Math.max(1, Math.floor(width / 3));
  const step = width / bars;
  const limit = Math.max(0.08, ...peaks);
  const gradient = ctx.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, "#0891b2");
  gradient.addColorStop(1, "#818cf8");
  ctx.fillStyle = played ? gradient : "#828da7";

  for (let i = 0; i < bars; i++) {
    let peak = 0;

    for (let j = Math.floor((i * peaks.length) / bars); j < ((i + 1) * peaks.length) / bars; j++)
      peak = Math.max(peak, peaks[j] ?? 0);
    const size = Math.max(2, Math.min(1, peak / limit) ** 0.78 * (height - 4));
    ctx.beginPath();
    ctx.roundRect(i * step, (height - size) / 2, step - 1, size, 1);
    ctx.fill();
  }
}
