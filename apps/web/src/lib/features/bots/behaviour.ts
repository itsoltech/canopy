import { toStore } from "svelte/store";
import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import { duration } from "#lib/shared/ui/motion.ts";
import type { MascotShape } from "./mascot.ts";
import {
  canAnimate,
  clampEyes,
  eyeLimits,
  eyeOffset,
  idleDelay,
  type EyeOffset,
  type MascotState,
} from "./behaviour-math.ts";
import { watchAnimatedMascots } from "./animated-mascots.ts";
import { blend, pose, stillMix, type Cheer, type ExpressionMix } from "./expression.ts";
import { drawPose, queryParts, restParts, type MascotParts } from "./mascot-parts.ts";

export type { MascotState } from "./behaviour-math.ts";

export interface MascotBehaviour {
  shape: MascotShape;
  alive?: boolean;
  state?: MascotState;
  /** Change this token on a live message, never on a historical row's initial mount. */
  event?: unknown;
  /** A name change gives the same quiet expression as hover. */
  reaction?: string;
  playful?: boolean;
  pupils?: boolean;
}

interface Character {
  node: SVGSVGElement;
  parts: MascotParts;
  options: MascotBehaviour;
  visible: boolean;
  active: boolean;
  hovered: boolean;
  rect: DOMRectReadOnly;
  userTarget?: EyeOffset | undefined;
  gaze: EyeOffset;
  glance: EyeOffset;
  glanceUntil: number;
  blinkAt: number;
  blinkStart: number;
  glanceAt: number;
  phase: number;
  mix: ExpressionMix;
  cheer?: Cheer | undefined;
  pending?: Cheer["big"] | undefined;
  written: string[];
}

// One coordinator per screen. No reactive state and no SVG reconstruction on animation frames.
const characters = new Map<SVGSVGElement, Character>();
let observer: IntersectionObserver | undefined;
let sizes: ResizeObserver | undefined;
let dispose: (() => void) | undefined;
let frame = 0;
let lastFrame = 0;
let geometryDirty = true;
let reduced = false;
let enabled = true;
let attentionOwner: Character | undefined;
let pointer = { x: 0, y: 0, at: -Infinity, touch: false };

function readTimings() {
  const slowest = duration("very-slow");

  return {
    blink: duration("micro") * 2,
    breath: slowest * 8,
    glance: slowest * 2,
    ease: duration("micro"),
    wave: slowest * 2.4,
    spring: duration("slow") * 1.5,
    blend: duration("fast"),
    hop: duration("medium"),
    cheer: { small: duration("medium") * 3, big: slowest * 6 },
  };
}

let timings: ReturnType<typeof readTimings>;
let timingsDirty = true;

function awake(c: Character): boolean {
  return canAnimate({
    alive: c.options.alive ?? true,
    reduced: reduced || !enabled,
    hidden: document.hidden,
    visible: c.visible,
    size: Math.min(c.rect.width, c.rect.height),
  });
}

/** Back to the static drawing that small avatars and reduced motion show. */
function reset(c: Character): void {
  if (!c.active) return;
  c.active = false;
  c.gaze = { x: 0, y: 0 };
  c.mix = stillMix();
  c.cheer = undefined;
  c.blinkStart = 0;
  c.glanceUntil = 0;
  c.written = [];
  restParts(c.parts);

  if (attentionOwner === c) attentionOwner = undefined;
}

function schedule(): void {
  if (frame || reduced || !enabled || document.hidden) return;

  if ([...characters.values()].some((c) => c.visible && c.options.alive !== false)) frame = requestAnimationFrame(tick);
}

function reconcile(): void {
  for (const c of characters.values()) if (!awake(c)) reset(c);

  if (reduced || !enabled || document.hidden) {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  } else schedule();
}

/**
 * A happy hop with closed eyes. Small cheers (hover, a new message) go to one character on screen at a
 * time; finishing a turn always cheers, so every view of a bot that just finished celebrates together.
 */
function cheer(c: Character, big: boolean, now = performance.now()): void {
  if (!awake(c)) return;

  if (!big) {
    if (c.cheer?.big || (attentionOwner && attentionOwner !== c)) return;
    attentionOwner = c;
  }

  c.cheer = { start: now, big };
  schedule();
}

/** Measures the visible characters and, for waiting ones, the composer they look at. */
function measure(): void {
  const composers = new Map<Element, DOMRect>();

  for (const c of characters.values())
    if (c.visible) {
      c.rect = c.node.getBoundingClientRect();

      if (c.options.state === "waiting") {
        const composer = c.node.closest("[data-mascot-chat]")?.querySelector("textarea");

        if (composer) {
          const rect = composers.get(composer) ?? composer.getBoundingClientRect();
          composers.set(composer, rect);
          c.userTarget = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }
      }
    }

  geometryDirty = false;
}

/** Where the eyes go: the pointer, the composer, the work, or an idle glance. */
function gazeTarget(c: Character, now: number, recentPointer: boolean): EyeOffset {
  const state = c.options.state ?? "idle";
  const { shape, pupils } = c.options;
  const limit = eyeLimits(shape, pupils);
  const centre = { x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.height / 2 };

  if (c.hovered || (recentPointer && state !== "working" && state !== "typing" && state !== "waiting"))
    return eyeOffset(pointer.x - centre.x, pointer.y - centre.y, shape, pupils);

  // Down at the keyboard while writing; drooping after a failure; up and around after finishing.
  if (state === "typing") {
    // Eyes run along the line being written, then jump back to start the next one.
    const line = (now % (timings.wave * 2)) / (timings.wave * 2);

    return clampEyes({ x: limit.x * (0.9 * line - 0.6), y: limit.y * 0.8 }, limit);
  }

  if (state === "working") return clampEyes({ x: -limit.x * 0.35, y: limit.y * 0.85 }, limit);

  if (state === "error") return clampEyes({ x: 0, y: limit.y * 0.7 }, limit);

  if (c.cheer?.big) return clampEyes({ x: limit.x * 0.4, y: -limit.y * 0.7 }, limit);

  if (state === "waiting")
    return c.userTarget
      ? eyeOffset(c.userTarget.x - centre.x, c.userTarget.y - centre.y, shape, pupils)
      : clampEyes({ x: 0, y: limit.y }, limit);

  if (now - pointer.at > 5000 && now >= c.glanceAt) {
    c.glance = clampEyes({ x: (Math.random() - 0.5) * 2 * limit.x, y: (Math.random() - 0.5) * limit.y }, limit);
    c.glanceUntil = now + timings.glance;
    c.glanceAt = now + idleDelay("glance");
  }

  return state === "idle" && !recentPointer && now < c.glanceUntil ? c.glance : { x: 0, y: 0 };
}

/** The eyelid: periodic blinks, as a vertical scale around the eyes' centre line. */
function blinkLid(c: Character, now: number): number {
  if (now >= c.blinkAt && !c.blinkStart) {
    c.blinkStart = now;
    c.blinkAt = now + idleDelay("blink");
  }

  const progress = c.blinkStart ? (now - c.blinkStart) / timings.blink : 1;

  if (progress >= 1) c.blinkStart = 0;

  return progress < 1 ? 1 - 0.92 * Math.sin(progress * Math.PI) ** 2 : 1;
}

/** One frame of one awake character: gaze, blink, breath, state blends and cheers, written as attributes. */
function animate(c: Character, now: number, dt: number): void {
  if (!c.active) {
    c.active = true;
    c.blinkAt = now + idleDelay("blink");
    c.glanceAt = now + idleDelay("glance");
  }

  if (c.pending !== undefined) {
    cheer(c, c.pending, now);
    c.pending = undefined;
  }

  if (c.cheer && now - c.cheer.start > (c.cheer.big ? timings.cheer.big : timings.cheer.small)) {
    c.cheer = undefined;

    if (attentionOwner === c) attentionOwner = undefined;
  }

  const state = c.options.state ?? "idle";
  const limit = eyeLimits(c.options.shape, c.options.pupils);
  const target = gazeTarget(c, now, now - pointer.at < (pointer.touch ? timings.glance : 5000));
  const ease = 1 - Math.exp(-dt / timings.ease);
  c.gaze.x += (target.x - c.gaze.x) * ease;
  c.gaze.y += (target.y - c.gaze.y) * ease;

  blend(c.mix, state, c.cheer !== undefined, dt, timings);
  const p = pose(c.mix, now, c.phase, c.gaze.x / limit.x, c.cheer, timings);
  drawPose(c.parts, c.written, p, c.gaze, blinkLid(c, now), c.options.shape.eyeY);
}

function tick(now: number): void {
  frame = 0;

  if (reduced || !enabled || document.hidden) return;

  if (timingsDirty) {
    timings = readTimings();
    timingsDirty = false;
  }

  const dt = Math.min(64, lastFrame ? now - lastFrame : 16);
  lastFrame = now;

  // Read all geometry before writing any transforms; scroll/resize merely invalidate the cache.
  if (geometryDirty) measure();

  let count = 0;

  for (const c of characters.values()) {
    if (!awake(c)) {
      reset(c);
      continue;
    }

    count++;
    animate(c, now, dt);
  }

  if (count) frame = requestAnimationFrame(tick);
  else lastFrame = 0;
}

function connect(): void {
  const stopMotion = toStore(() => (motionPreferences.reduced ? "off" : motionPreferences.speed)).subscribe((speed) => {
    reduced = speed === "off";
    timingsDirty = true;
    reconcile();
  });

  const invalidate = () => {
    geometryDirty = true;
    schedule();
  };

  const move = (event: PointerEvent) => {
    if (reduced || !enabled || document.hidden || event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY, at: performance.now(), touch: false };
    schedule();
  };

  const tap = (event: PointerEvent) => {
    if (reduced || !enabled || document.hidden) return;
    pointer = { x: event.clientX, y: event.clientY, at: performance.now(), touch: event.pointerType === "touch" };
    schedule();
  };

  const focus = (event: FocusEvent) => {
    if (reduced || !enabled || document.hidden || !(event.target instanceof HTMLElement)) return;
    const rect = event.target.getBoundingClientRect();
    pointer = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, at: performance.now(), touch: true };
    schedule();
  };

  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const c = entry.target instanceof SVGSVGElement ? characters.get(entry.target) : undefined;

      if (c) {
        c.visible = entry.isIntersecting;
        c.rect = entry.boundingClientRect;

        if (!c.visible) reset(c);
      }
    }

    geometryDirty = true;
    schedule();
  });
  sizes = new ResizeObserver(invalidate);

  const preference = watchAnimatedMascots((value) => {
    enabled = value;
    reconcile();
  });

  window.addEventListener("pointermove", move, { passive: true });
  window.addEventListener("pointerdown", tap, { passive: true });
  window.addEventListener("focusin", focus);
  window.addEventListener("scroll", invalidate, { passive: true, capture: true });
  window.addEventListener("resize", invalidate, { passive: true });
  document.addEventListener("visibilitychange", reconcile);
  dispose = () => {
    preference();
    stopMotion();
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerdown", tap);
    window.removeEventListener("focusin", focus);
    window.removeEventListener("scroll", invalidate, true);
    window.removeEventListener("resize", invalidate);
    document.removeEventListener("visibilitychange", reconcile);
    observer?.disconnect();
    sizes?.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    attentionOwner = undefined;
    pointer = { x: 0, y: 0, at: -Infinity, touch: false };
  };
}

/** Svelte action with optional parameters. Updates do not re-register listeners or reset idle clocks. */
export function mascotBehaviour(node: SVGSVGElement, options: MascotBehaviour) {
  if (!characters.size) connect();

  const c: Character = {
    node,
    options,
    parts: queryParts(node),
    visible: false,
    active: false,
    hovered: false,
    // The intersection observer supplies the first rect when the character becomes visible.
    rect: new DOMRectReadOnly(),
    gaze: { x: 0, y: 0 },
    glance: { x: 0, y: 0 },
    glanceUntil: 0,
    blinkAt: 0,
    blinkStart: 0,
    glanceAt: 0,
    phase: Math.random() * Math.PI * 2,
    mix: stillMix(),
    written: [],
  };

  characters.set(node, c);
  observer!.observe(node);
  sizes!.observe(node);

  const enter = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    c.hovered = true;
    cheer(c, false);
  };

  const leave = () => {
    c.hovered = false;
  };

  node.addEventListener("pointerenter", enter);
  node.addEventListener("pointerleave", leave);

  return {
    update(next: MascotBehaviour) {
      const previous = c.options;
      c.options = next;

      if (next.event !== undefined && next.event !== previous.event) c.pending = false;

      if (next.reaction !== previous.reaction) c.pending = false;

      if (next.state !== previous.state) {
        geometryDirty = true;
        const busy = (state?: MascotState) => state === "working" || state === "typing";

        if (next.state === "waiting") c.pending = false;

        // Finishing a turn, with or without an explicit "done", pops out of the work with a full hop.
        if (next.state === "done" || (busy(previous.state) && (next.state ?? "idle") === "idle")) c.pending = true;

        // A bot failure is not a field validation error: it droops instead of shaking, and its status
        // text carries the feedback.
      }

      if (!awake(c)) {
        c.pending = undefined;
        reset(c);
      }

      schedule();
    },
    destroy() {
      reset(c);
      node.removeEventListener("pointerenter", enter);
      node.removeEventListener("pointerleave", leave);
      observer!.unobserve(node);
      sizes!.unobserve(node);
      characters.delete(node);

      if (!characters.size) {
        dispose?.();
        dispose = undefined;
      }
    },
  };
}
