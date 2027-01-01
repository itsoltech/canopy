import { motion } from "./tokens.ts";
import type { MascotShape } from "./mascot.ts";
import { clampEyes, eyeLimits, eyeOffset, idleDelay, type EyeOffset, type MascotState } from "./mascot-gaze.ts";
import { blend, pose, stillMix, type Cheer, type ExpressionMix } from "./mascot-pose.ts";

export { canAnimate, stateForStatus, type MascotState, type EyeOffset } from "./mascot-gaze.ts";

export { dotScale, type Pose } from "./mascot-pose.ts";

export { mascotMatrices } from "./mascot-matrices.ts";

/** All durations are in milliseconds. Each renderer supplies its current motion tokens. */
export function mascotTimings(durations?: {
  micro: number;
  fast: number;
  medium: number;
  slow: number;
  verySlow: number;
}) {
  "worklet";
  const tokens = durations ?? motion;

  return {
    blink: tokens.micro * 2,
    breath: tokens.verySlow * 8,
    glance: tokens.verySlow * 2,
    ease: tokens.micro,
    wave: tokens.verySlow * 2.4,
    spring: tokens.slow * 1.5,
    blend: tokens.fast,
    hop: tokens.medium,
    cheer: { small: tokens.medium * 3, big: tokens.verySlow * 6 },
  };
}

type Timings = ReturnType<typeof mascotTimings>;

export interface MascotMotion {
  phase: number;
  gaze: EyeOffset;
  glance: EyeOffset;
  glanceUntil: number;
  blinkAt: number;
  blinkStart: number;
  glanceAt: number;
  mix: ExpressionMix;
  cheer: Cheer | undefined;
}

export function createMascotMotion(now: number, phase = Math.random() * Math.PI * 2): MascotMotion {
  "worklet";

  return {
    phase,
    gaze: { x: 0, y: 0 },
    glance: { x: 0, y: 0 },
    glanceUntil: 0,
    blinkAt: now + idleDelay("blink"),
    blinkStart: 0,
    glanceAt: now + idleDelay("glance"),
    mix: stillMix(),
    cheer: undefined,
  };
}

interface ExpressionCue {
  state?: MascotState | undefined;
  event?: unknown;
  reaction?: string | undefined;
}

/** Undefined keeps the present expression, false starts a small hop, true celebrates a completed turn. */
export function cheerForChange(previous: ExpressionCue, next: ExpressionCue): boolean | undefined {
  "worklet";

  if (next.state !== previous.state) {
    const wasBusy = previous.state === "working" || previous.state === "typing";

    if (next.state === "done" || (wasBusy && (next.state ?? "idle") === "idle")) return true;

    if (next.state === "waiting") return false;
  }

  if ((next.event !== undefined && next.event !== previous.event) || next.reaction !== previous.reaction) return false;

  return undefined;
}

export const pointerAttentionMs = 5000;

interface MascotFrameInput {
  /** Renderers that sleep between idle gestures let breathing settle with the pose. */
  restBetweenGestures?: boolean | undefined;
  state: MascotState;
  shape: MascotShape;
  /** Appearance previews rock gently while the owner chooses a shape. */
  playful?: boolean | undefined;
  pupils?: boolean | undefined;
  /** Distances from the centre of the avatar to the pointer and the composer in px/dp. */
  pointerOffset?: EyeOffset | undefined;
  waitingOffset?: EyeOffset | undefined;
  pointerAge?: number | undefined;
  touch?: boolean | undefined;
  hovered?: boolean | undefined;
}

/** Where the eyes go: the pointer, the composer, the work, or an idle glance. */
function gazeTarget(
  c: MascotMotion,
  input: MascotFrameInput,
  limit: EyeOffset,
  now: number,
  timings: Timings,
): EyeOffset {
  "worklet";
  const { state, shape, pupils, pointerOffset, waitingOffset, pointerAge = Infinity } = input;
  const recentPointer = pointerAge < (input.touch ? timings.glance : pointerAttentionMs);

  if (
    pointerOffset &&
    (input.hovered || (recentPointer && state !== "working" && state !== "typing" && state !== "waiting"))
  )
    return eyeOffset(pointerOffset.x, pointerOffset.y, shape, pupils);

  if (state === "typing") {
    // Eyes run along the line being written, then jump back to start the next one.
    const line = (now % (timings.wave * 2)) / (timings.wave * 2);

    return clampEyes({ x: limit.x * (0.9 * line - 0.6), y: limit.y * 0.8 }, limit);
  }

  if (state === "working") return clampEyes({ x: -limit.x * 0.35, y: limit.y * 0.85 }, limit);

  if (state === "error") return clampEyes({ x: 0, y: limit.y * 0.7 }, limit);

  if (c.cheer?.big) return clampEyes({ x: limit.x * 0.4, y: -limit.y * 0.7 }, limit);

  if (state === "waiting")
    return waitingOffset
      ? eyeOffset(waitingOffset.x, waitingOffset.y, shape, pupils)
      : clampEyes({ x: 0, y: limit.y }, limit);

  if (pointerAge >= pointerAttentionMs && now >= c.glanceAt) {
    c.glance = clampEyes({ x: (Math.random() - 0.5) * 2 * limit.x, y: (Math.random() - 0.5) * limit.y }, limit);
    c.glanceUntil = now + timings.glance;
    c.glanceAt = now + idleDelay("glance");
  }

  return state === "idle" && !recentPointer && now < c.glanceUntil ? c.glance : { x: 0, y: 0 };
}

/** The eyelid: periodic blinks, as a vertical scale around the eyes' centre line. */
function blinkLid(c: MascotMotion, now: number, timings: Timings): number {
  "worklet";

  if (now >= c.blinkAt && !c.blinkStart) {
    c.blinkStart = now;
    c.blinkAt = now + idleDelay("blink");
  }

  const progress = c.blinkStart ? (now - c.blinkStart) / timings.blink : 1;

  if (progress >= 1) c.blinkStart = 0;

  return progress < 1 ? 1 - 0.92 * Math.sin(progress * Math.PI) ** 2 : 1;
}

/** Advance one visible character using a monotonic frame timestamp. */
export function advanceMascotMotion(
  c: MascotMotion,
  input: MascotFrameInput,
  now: number,
  elapsed: number,
  timings: Timings,
) {
  "worklet";
  const dt = Math.min(64, Math.max(0, elapsed));

  if (c.cheer && now - c.cheer.start > (c.cheer.big ? timings.cheer.big : timings.cheer.small)) c.cheer = undefined;
  const limit = eyeLimits(input.shape, input.pupils);
  const target = gazeTarget(c, input, limit, now, timings);
  const ease = 1 - Math.exp(-dt / timings.ease);
  c.gaze.x += (target.x - c.gaze.x) * ease;
  c.gaze.y += (target.y - c.gaze.y) * ease;
  blend(c.mix, input.state, c.cheer !== undefined, dt, timings);

  const expression = pose(c.mix, now, c.phase, c.gaze.x / limit.x, c.cheer, timings, input.restBetweenGestures);

  if (input.playful && input.state === "idle") {
    const cycle = (now / timings.breath) * Math.PI * 2 + c.phase;
    expression.body.rotate += 4 * Math.sin(cycle);
    expression.body.y -= 0.65 * (1 - Math.cos(cycle));
  }

  return {
    gazeSettled: Math.abs(target.x - c.gaze.x) < 0.001 && Math.abs(target.y - c.gaze.y) < 0.001,
    pose: expression,
    gaze: c.gaze,
    blink: blinkLid(c, now, timings),
  };
}
