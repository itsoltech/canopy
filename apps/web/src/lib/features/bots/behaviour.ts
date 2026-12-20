import { watchWindowFocus } from "#lib/shared/activity.ts";
import { mascotClock, nextGesture } from "./mascot-clock.ts";
import { watchTopModal } from "#lib/shared/ui/window-modal.ts";
import { toStore } from "svelte/store";
import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import { duration } from "#lib/shared/ui/motion.ts";
import type { MascotMorph } from "./mascot-morph.svelte.ts";
import type { MascotShape } from "./mascot.ts";
import {
  advanceMascotMotion,
  canAnimate,
  cheerForChange,
  createMascotMotion,
  mascotTimings,
  pointerAttentionMs,
  type EyeOffset,
  type MascotMotion,
  type MascotState,
} from "@canopy/ui/mascot-expression";
import { watchAnimatedMascots } from "./animated-mascots.ts";
import { drawPose, queryParts, restParts, type MascotParts, type MascotMatrices } from "./mascot-parts.ts";

export type { MascotState } from "@canopy/ui/mascot-expression";

export interface MascotBehaviour {
  shape: MascotShape;
  setLayers: (pose: MascotMatrices | undefined) => void;
  setWave: (wave: { period: number; offset: number } | undefined) => void;
  morph?: MascotMorph | undefined;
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
  dialog: HTMLDialogElement | null;
  parts: MascotParts;
  options: MascotBehaviour;
  visible: boolean;
  hovered: boolean;
  rect: DOMRectReadOnly;
  userTarget?: EyeOffset | undefined;
  motion: MascotMotion | undefined;
  phase: number;
  next: number;
  last: number;
  layered?: boolean;
  wave?: number | undefined;
  pending?: boolean | undefined;
  written: string[];
}

// One coordinator per screen. No reactive state and no SVG reconstruction on animation frames.
const characters = new Map<SVGSVGElement, Character>();
let observer: IntersectionObserver | undefined;
let sizes: ResizeObserver | undefined;
let dispose: (() => void) | undefined;
const clock = mascotClock(tick);
let focused = false;
let topModal: HTMLDialogElement | undefined;
let geometryDirty = true;
let reduced = false;
let enabled = true;
let attentionOwner: Character | undefined;
let pointer = { x: 0, y: 0, at: -Infinity, touch: false };

function readTimings() {
  return mascotTimings({
    micro: duration("micro"),
    fast: duration("fast"),
    medium: duration("medium"),
    slow: duration("slow"),
    verySlow: duration("very-slow"),
  });
}

let timings: ReturnType<typeof readTimings>;
let timingsDirty = true;

function onScreen(c: Character): boolean {
  return c.visible && (topModal ? c.dialog === topModal : !c.dialog || c.dialog.open);
}

function awake(c: Character): boolean {
  return canAnimate({
    alive: c.options.alive ?? true,
    reduced: reduced || !enabled,
    hidden: document.hidden || !focused,
    visible: onScreen(c),
    size: Math.min(c.rect.width, c.rect.height),
  });
}

/** Back to the static drawing that small avatars and reduced motion show. */
function reset(c: Character): void {
  c.pending = undefined;

  if (c.layered) c.options.setLayers(undefined);
  c.layered = false;

  if (c.wave) c.options.setWave(undefined);
  c.wave = undefined;
  c.last = 0;
  c.next = 0;
  c.options.morph?.settle();

  if (!c.motion) return;
  c.motion = undefined;
  c.written = [];
  restParts(c.parts);

  if (attentionOwner === c) attentionOwner = undefined;
}

function paused() {
  return reduced || !enabled || !focused || document.hidden;
}

function schedule(): void {
  if (paused()) return;

  for (const c of characters.values()) {
    if (!onScreen(c) || c.options.alive === false) continue;
    clock.wake();

    return;
  }
}

function reconcile(): void {
  for (const c of characters.values()) if (!awake(c)) reset(c);

  if (paused()) clock.stop();
  else schedule();
}

/**
 * A happy hop with closed eyes. Small cheers (hover, a new message) go to one character on screen at a
 * time; finishing a turn always cheers, so every view of a bot that just finished celebrates together.
 */
function cheer(c: Character, big: boolean, now = performance.now(), mirrorSelection = false): void {
  if (!awake(c) || c.wave) return;

  c.motion ??= createMascotMotion(now, c.phase);

  // The preview and its selected shape mirror the same input in the appearance editor.
  if (!big && !mirrorSelection) {
    if (c.motion.cheer?.big || (attentionOwner && attentionOwner !== c)) return;
    attentionOwner = c;
  }

  c.motion.cheer = { start: now, big };
}

/** Measures the visible characters and, for waiting ones, the composer they look at. */
function measure(): void {
  const composers = new Map<Element, DOMRect>();

  for (const c of characters.values())
    if (onScreen(c)) {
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

/** One frame of one awake character. Geometry and attention ownership belong to this screen. */
function animate(c: Character, now: number): void {
  if (c.wave) {
    if (c.options.state === "working") {
      if (c.wave !== timings.wave) {
        c.wave = timings.wave;
        c.options.setWave({ period: c.wave, offset: now % c.wave });
      }

      c.pending = undefined;

      return;
    }

    c.wave = undefined;
    c.options.setWave(undefined);
  }

  const dt = c.last && !c.next ? now - c.last : 16;
  c.last = now;
  c.motion ??= createMascotMotion(now, c.phase);

  if (c.pending !== undefined) {
    cheer(c, c.pending, now, c.options.playful);
    c.pending = undefined;
  }

  const x = c.rect.x + c.rect.width / 2;
  const y = c.rect.y + c.rect.height / 2;

  const { pose, gaze, blink, gazeSettled } = advanceMascotMotion(
    c.motion,
    {
      state: c.options.state ?? "idle",
      restBetweenGestures: !c.options.playful,
      shape: c.options.shape,
      pupils: c.options.pupils,
      playful: c.options.playful,
      pointerOffset: { x: pointer.x - x, y: pointer.y - y },
      waitingOffset: c.userTarget && { x: c.userTarget.x - x, y: c.userTarget.y - y },
      pointerAge: now - pointer.at,
      touch: pointer.touch,
      hovered: c.hovered,
    },
    now,
    dt,
    timings,
  );

  if (!c.motion.cheer && attentionOwner === c) attentionOwner = undefined;

  if (c.options.state === "working" && c.motion.mix.dots === 1 && !c.motion.mix.velocity && !c.motion.cheer) {
    c.wave = timings.wave;
    c.options.setWave({ period: c.wave, offset: now % c.wave });
    c.next = Infinity;
  } else
    c.next =
      c.options.playful || c.options.morph
        ? 0
        : nextGesture(
            c.motion,
            c.options.state,
            now,
            gazeSettled,
            c.hovered,
            pointer.at,
            pointer.touch ? timings.glance : pointerAttentionMs,
          );

  c.options.morph?.advance(now);

  const layers =
    (c.options.state === "typing" || c.options.state === "waiting") && !c.motion.mix.dots && pose.joy < 0.005;

  if (c.layered && !layers) c.options.setLayers(undefined);
  c.layered = layers;
  drawPose(
    c.parts,
    c.written,
    pose,
    gaze,
    blink,
    c.options.morph?.drawing?.eyeY ?? c.options.shape.eyeY,
    layers ? c.options.setLayers : undefined,
  );
}

function tick(now: number, dirty: boolean): number {
  if (paused()) return Infinity;

  if (timingsDirty) {
    timings = readTimings();
    timingsDirty = false;
  }

  // Read all geometry before writing any transforms; scroll/resize merely invalidate the cache.
  if (geometryDirty) measure();

  let next = Infinity;

  for (const c of characters.values()) {
    if (!awake(c)) {
      reset(c);
      continue;
    }

    if (dirty || c.next <= now) animate(c, now);
    next = Math.min(next, c.next);
  }

  return next;
}

function connect(): void {
  const stopFocus = watchWindowFocus((value) => {
    focused = value;
    geometryDirty = true;
    reconcile();
  });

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
    if (paused() || event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY, at: performance.now(), touch: false };
    schedule();
  };

  const tap = (event: PointerEvent) => {
    if (paused()) return;
    pointer = { x: event.clientX, y: event.clientY, at: performance.now(), touch: event.pointerType === "touch" };
    schedule();
  };

  const focus = (event: FocusEvent) => {
    if (paused() || !(event.target instanceof HTMLElement)) return;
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

  const stopModal = watchTopModal((dialog) => {
    topModal = dialog;
    geometryDirty = true;
    reconcile();
  });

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
    stopModal();
    stopMotion();
    stopFocus();
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerdown", tap);
    window.removeEventListener("focusin", focus);
    window.removeEventListener("scroll", invalidate, true);
    window.removeEventListener("resize", invalidate);
    document.removeEventListener("visibilitychange", reconcile);
    observer?.disconnect();
    sizes?.disconnect();
    clock.stop();
    attentionOwner = undefined;
    pointer = { x: 0, y: 0, at: -Infinity, touch: false };
  };
}

/** Svelte action with optional parameters. Updates do not re-register listeners or reset idle clocks. */
export function mascotBehaviour(node: SVGSVGElement, options: MascotBehaviour) {
  if (!characters.size) connect();
  options.morph?.select(options.shape, false);

  const c: Character = {
    node,
    dialog: node.closest("dialog"),
    options,
    parts: queryParts(node),
    visible: false,
    motion: undefined,
    hovered: false,
    // The intersection observer supplies the first rect when the character becomes visible.
    rect: new DOMRectReadOnly(),
    last: 0,
    next: 0,
    phase: Math.random() * Math.PI * 2,
    written: [],
  };

  characters.set(node, c);
  observer!.observe(node);
  sizes!.observe(node);

  const enter = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    c.hovered = true;
    cheer(c, false);
    schedule();
  };

  const leave = () => {
    c.hovered = false;
    schedule();
  };

  node.addEventListener("pointerenter", enter);
  node.addEventListener("pointerleave", leave);

  return {
    update(next: MascotBehaviour) {
      const previous = c.options;
      c.options = next;
      next.morph?.select(next.shape, awake(c));

      c.pending = cheerForChange(previous, next) ?? c.pending;

      if (next.state !== previous.state) geometryDirty = true;

      if (!awake(c)) reset(c);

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
