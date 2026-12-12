import type { VoiceMeter } from "./voice-meter.ts";

export type Speaker = "mic" | "reply" | "both" | "quiet";

function gradient(ctx: CanvasRenderingContext2D, width: number, reply: boolean) {
  const paint = ctx.createLinearGradient(0, 0, width, 0);
  paint.addColorStop(0, reply ? "#775bff00" : "#00b79500");
  paint.addColorStop(0.18, reply ? "#775bff" : "#00b795");
  paint.addColorStop(0.5, reply ? "#b35bff" : "#00bfea");
  paint.addColorStop(0.82, reply ? "#ed55ba" : "#467aff");
  paint.addColorStop(1, reply ? "#ed55ba00" : "#467aff00");

  return paint;
}

/** Sweep the measured amplitude history out from the middle, with a fine contour on each side. */
function ribbon(
  ctx: CanvasRenderingContext2D,
  channel: NonNullable<VoiceMeter["mic"]>,
  width: number,
  height: number,
  phase: number,
  reply: boolean,
) {
  const { envelope, level } = channel;
  const steps = Math.max(64, Math.min(256, Math.ceil(width)));
  ctx.strokeStyle = gradient(ctx, width, reply);
  const mid = height / 2;

  for (let strand = 0; strand <= 10; strand++) {
    const mix = strand / 10;
    ctx.beginPath();

    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const d = 2 * x - 1;
      const index = Math.abs(d) * (envelope.length - 2);
      const n = Math.floor(index);
      const energy = envelope[n]! + (envelope[n + 1]! - envelope[n]!) * (index - n);
      const amplitude = mid * 0.88 * (1 - d * d) * (0.46 * level + 0.54 * energy);
      const a = Math.sin(phase + d * 9) * Math.cos(d * 3);
      const b = Math.sin(d * 14 - phase * 0.75) * 0.68;
      ctx.lineTo(x * width, mid + amplitude * ((1 - mix) * a + mix * b));
    }

    const edge = strand === 0 || strand === 10;
    ctx.globalAlpha = edge ? 0.97 : 0.33;
    ctx.lineWidth = edge ? 1.65 : 0.8;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
}

export function animateVoice(
  canvas: HTMLCanvasElement,
  aura: HTMLElement,
  meter: VoiceMeter,
  reduced: boolean,
  report: (speaker: Speaker) => void,
) {
  const ctx = canvas.getContext("2d");
  let width = 0;
  let height = 0;

  const observer = new ResizeObserver(([entry]) => {
    if (!entry || !ctx) return;
    const density = Math.min(window.devicePixelRatio, 2);
    ({ width, height } = entry.contentRect);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
  });

  observer.observe(canvas);

  let frame = 0;
  let last = 0;
  let silent = false;

  const render = (now: number) => {
    frame = requestAnimationFrame(render);

    if (now - last < (reduced ? 150 : 32)) return;
    const elapsed = now - last;
    last = now;
    meter.mic?.sample(elapsed);
    meter.reply?.sample(elapsed);
    const mic = meter.mic?.level ?? 0;
    const reply = meter.reply?.level ?? 0;
    const local = mic > 0.09;
    const remote = reply > 0.09;
    report(local && remote ? "both" : remote ? "reply" : local ? "mic" : "quiet");

    if (!ctx || reduced || !width || !height) return;

    if (silent && mic < 0.01 && reply < 0.01) return;
    silent = mic < 0.01 && reply < 0.01;
    aura.style.opacity = (0.42 + Math.max(mic, reply) * 0.58).toFixed(2);
    ctx.clearRect(0, 0, width, height);
    const phase = now / 365;

    if (meter.mic && mic > 0.01) ribbon(ctx, meter.mic, width, height, phase, false);

    if (meter.reply && reply > 0.01) ribbon(ctx, meter.reply, width, height, -phase + 2, true);
  };

  frame = requestAnimationFrame(render);

  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    aura.style.removeProperty("opacity");
    ctx?.clearRect(0, 0, width, height);
  };
}
