import type { MascotState } from "./mascot-gaze.ts";

/** Motion clocks in ms, derived from the duration tokens so Animation speed reaches every mascot. */
export interface ExpressionTimings {
  /** Breathing cycle: a slow squash and stretch on the body's base. */
  breath: number;
  /** One pass of the working loader's wave across its three dots. */
  wave: number;
  /** Period of the spring that folds the body into the loader and pops it back out. */
  spring: number;
  /** Time constant of the face blends: happy, sad, typing and waiting. */
  blend: number;
  /** A hop's air time; the landing wobble follows it. */
  hop: number;
}

/**
 * Where a character stands between its expressions. Every channel eases toward its target each frame,
 * so a change of state is a morph from the current pose, never a cut, even when it arrives mid-motion.
 */
export interface ExpressionMix {
  /** 0 = the character, 1 = folded into the middle dot of the working loader. Springs past both ends. */
  dots: number;
  velocity: number;
  happy: number;
  sad: number;
  typing: number;
  waiting: number;
}

export interface Cheer {
  start: number;
  /** Finishing a turn gets a full hop; hover and new messages a smaller one. */
  big: boolean;
}

export interface LoaderDot {
  x: number;
  y: number;
  opacity: number;
}

export interface Pose {
  /** Uniform scale of the whole character toward a loader dot, around the drawing's centre. */
  scale: number;
  /** The character's own place in the loader wave. */
  lift: number;
  opacity: number;
  sides: [LoaderDot, LoaderDot];
  /** Face opacity: the eyes fade before the body is small enough to blur them. */
  face: number;
  body: { y: number; rotate: number; sx: number; sy: number };
  /** Multiplier on the eyelids, on top of blinking. */
  lid: number;
  /** Happy closed eyes (∩ ∩). */
  joy: number;
}

export const dotScale = 0.3;
const dotGap = 11;
const damping = 0.55;

export function stillMix(): ExpressionMix {
  "worklet";

  return { dots: 0, velocity: 0, happy: 0, sad: 0, typing: 0, waiting: 0 };
}

function clamp(value: number, min = 0, max = 1) {
  "worklet";

  return Math.min(max, Math.max(min, value));
}

/** Moves every channel one frame toward the state's pose. */
export function blend(
  mix: ExpressionMix,
  state: MascotState,
  cheering: boolean,
  dt: number,
  t: ExpressionTimings,
): void {
  "worklet";
  const ease = 1 - Math.exp(-dt / t.blend);
  const toward = (from: number, target: boolean) => from + ((target ? 1 : 0) - from) * ease;

  mix.happy = toward(mix.happy, cheering);
  mix.sad = toward(mix.sad, state === "error");
  mix.typing = toward(mix.typing, state === "typing");
  mix.waiting = toward(mix.waiting, state === "waiting");

  // An underdamped spring: the body overshoots slightly as it pops out of the loader, so leaving
  // work reads as a small bounce instead of a linear grow. Fixed substeps keep it stable at 64 ms frames.
  const omega = (2 * Math.PI * 1000) / t.spring;
  const target = state === "working" ? 1 : 0;

  for (let left = dt; left > 0; left -= 16) {
    const h = Math.min(16, left) / 1000;
    mix.velocity += (omega * omega * (target - mix.dots) - 2 * damping * omega * mix.velocity) * h;
    mix.dots += mix.velocity * h;
  }

  if (Math.abs(target - mix.dots) < 0.001 && Math.abs(mix.velocity) < 0.001) {
    mix.dots = target;
    mix.velocity = 0;
  }
}

/** The loader wave: each dot rises and brightens in turn, left to right. */
function wave(now: number, index: number, t: ExpressionTimings): number {
  "worklet";

  return Math.max(0, Math.sin((now / t.wave) * Math.PI * 2 - (index * Math.PI * 2) / 3));
}

/** A side dot of the loader: it fans out from behind the body, then joins the wave. */
function loaderDot(now: number, index: 0 | 2, folded: number, t: ExpressionTimings): LoaderDot {
  "worklet";
  const lit = wave(now, index, t);
  const spread = 1 - (1 - folded) ** 3;

  return {
    x: 20 + (index - 1) * dotGap * spread,
    y: -2 * lit * folded,
    opacity: clamp(folded * 1.6 - 0.4) * (0.4 + 0.6 * lit),
  };
}

function cheerMotion(cheer: Cheer | undefined, now: number, t: ExpressionTimings) {
  "worklet";

  if (!cheer) return { y: 0, squash: 0 };
  const elapsed = now - cheer.start;
  const height = cheer.big ? 3.2 : 1.6;
  const y = elapsed < t.hop ? -height * Math.sin((elapsed / t.hop) * Math.PI) : 0;
  // A damped wobble from the landing: wide first, then tall, settling within a few hundred ms.
  const landed = elapsed - t.hop * 0.75;
  const squash = landed > 0 ? Math.exp(-landed / (t.hop * 0.8)) * Math.sin(landed / (t.hop * 0.2)) : 0;

  return { y, squash: squash * (cheer.big ? 1 : 0.5) };
}

/**
 * The full pose for one frame. `tilt` is the gaze's horizontal share of its limit (-1…1): the head
 * leans a little toward whatever the eyes follow.
 */
export function pose(
  mix: ExpressionMix,
  now: number,
  phase: number,
  tilt: number,
  cheer: Cheer | undefined,
  t: ExpressionTimings,
  restBetweenGestures = false,
): Pose {
  "worklet";
  const folded = clamp(mix.dots);
  const open = 1 - folded;
  const center = wave(now, 1, t) * folded;

  const sides: [LoaderDot, LoaderDot] = [loaderDot(now, 0, folded, t), loaderDot(now, 2, folded, t)];

  const breathing = restBetweenGestures ? clamp(mix.typing + mix.waiting + mix.happy) : 1 - mix.sad * 0.5;
  const breath = breathing * Math.sin((now / t.breath) * Math.PI * 2 + phase);
  const beat = Math.abs(Math.sin((now / (t.wave * 0.45)) * Math.PI));
  const sway = Math.sin((now / (t.wave * 3)) * Math.PI * 2);
  const jump = cheerMotion(cheer, now, t);

  return {
    // Overshoot only on the way out: a middle dot shrinking below its neighbours reads as a glitch.
    scale: 1 - (1 - dotScale) * Math.min(1, mix.dots),
    lift: -2 * center,
    opacity: 1 - 0.6 * folded + 0.6 * wave(now, 1, t) * folded,
    sides,
    face: clamp(1 - mix.dots * 2.2),
    body: {
      y: (jump.y + mix.typing * 1.6 * beat + mix.sad * 0.9) * open,
      rotate:
        (tilt * 5 + mix.waiting * sway * 3 + mix.typing * Math.sin((now / (t.wave * 1.6)) * Math.PI * 2) * 2.5) * open,
      sx: 1 + (-0.014 * breath + 0.09 * jump.squash + 0.035 * mix.sad + 0.025 * mix.typing * beat) * open,
      sy: 1 + (0.022 * breath - 0.12 * jump.squash - 0.05 * mix.sad - 0.04 * mix.typing * beat) * open,
    },
    lid: (1 - 0.92 * clamp(mix.happy)) * (1 - 0.45 * mix.sad) * (1 - 0.15 * mix.typing),
    joy: clamp(mix.happy),
  };
}
