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
  type EyeOffset,
  type MascotMotion,
  type MascotState,
} from "@canopy/ui/mascot-expression";
import { watchAnimatedMascots } from "./animated-mascots.ts";
import { drawPose, queryParts, restParts, type MascotParts } from "./mascot-parts.ts";

export type { MascotState } from "@canopy/ui/mascot-expression";

export interface MascotBehaviour {
  shape: MascotShape;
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
  pending?: boolean | undefined;
  written: string[];
}

// One coordinator per screen. No reactive state and no SVG reconstruction on animation frames.
const characters = new Map<SVGSVGElement, Character>();
let observer: IntersectionObserver | undefined;
let sizes: ResizeObserver | undefined;
let dispose: (() => void) | undefined;
let frame = 0;
let lastFrame = 0;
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
    hidden: document.hidden,
    visible: onScreen(c),
    size: Math.min(c.rect.width, c.rect.height),
  });
}

/** Back to the static drawing that small avatars and reduced motion show. */
function reset(c: Character): void {
  c.pending = undefined;
  c.options.morph?.settle();

  if (!c.motion) return;
  c.motion = undefined;
  c.written = [];
  restParts(c.parts);

  if (attentionOwner === c) attentionOwner = undefined;
}

function schedule(): void {
  if (frame || reduced || !enabled || document.hidden) return;

  if ([...characters.values()].some((c) => onScreen(c) && c.options.alive !== false))
    frame = requestAnimationFrame(tick);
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
function cheer(c: Character, big: boolean, now = performance.now(), mirrorSelection = false): void {
  if (!awake(c)) return;

  c.motion ??= createMascotMotion(now, c.phase);

  // The preview and its selected shape mirror the same input in the appearance editor.
  if (!big && !mirrorSelection) {
    if (c.motion.cheer?.big || (attentionOwner && attentionOwner !== c)) return;
    attentionOwner = c;
  }

  c.motion.cheer = { start: now, big };
  schedule();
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
function animate(c: Character, now: number, dt: number): void {
  c.motion ??= createMascotMotion(now, c.phase);

  if (c.pending !== undefined) {
    cheer(c, c.pending, now, c.options.playful);
    c.pending = undefined;
  }

  const x = c.rect.x + c.rect.width / 2;
  const y = c.rect.y + c.rect.height / 2;

  const { pose, gaze, blink } = advanceMascotMotion(
    c.motion,
    {
      state: c.options.state ?? "idle",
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

  c.options.morph?.advance(now);
  drawPose(c.parts, c.written, pose, gaze, blink, c.options.morph?.drawing?.eyeY ?? c.options.shape.eyeY);
}

function tick(now: number): void {
  frame = 0;

  if (reduced || !enabled || document.hidden) return;

  if (timingsDirty) {
    timings = readTimings();
    timingsDirty = false;
  }

  const dt = lastFrame ? now - lastFrame : 16;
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
