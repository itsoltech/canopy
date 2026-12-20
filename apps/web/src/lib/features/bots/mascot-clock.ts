import { pointerAttentionMs, type MascotMotion, type MascotState } from "@canopy/ui/mascot-expression";

/** A deadline of zero means the next display frame. An idle face only wakes for its own gestures. */
export function nextGesture(
  motion: MascotMotion,
  state: MascotState = "idle",
  now: number,
  gazeSettled: boolean,
  hovered: boolean,
  pointerAt: number,
  attentionMs: number,
): number {
  const { mix, blinkAt, glanceAt, glanceUntil } = motion;

  if (
    state === "typing" ||
    state === "working" ||
    state === "waiting" ||
    motion.cheer ||
    motion.blinkStart ||
    !gazeSettled ||
    mix.dots ||
    mix.velocity ||
    mix.happy > 0.0001 ||
    mix.typing > 0.0001 ||
    mix.waiting > 0.0001 ||
    Math.abs(mix.sad - (state === "error" ? 1 : 0)) > 0.0001
  )
    return 0;

  if (hovered) return blinkAt;
  const expiry = pointerAt + attentionMs;

  if (expiry > now) return Math.min(blinkAt, expiry);

  if (state !== "idle") return blinkAt;

  // A tap releases the gaze sooner than the quiet period required for a spontaneous glance.
  return Math.min(
    blinkAt,
    Math.max(glanceAt, pointerAt + pointerAttentionMs),
    glanceUntil > now ? glanceUntil : Infinity,
  );
}

/** One cancellable alarm for the screen, even when many avatars are asleep. */
export function mascotClock(draw: (now: number, dirty: boolean) => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let dirty = false;

  function request() {
    timer = undefined;

    if (!frame) frame = requestAnimationFrame(tick);
  }

  function tick(now: number) {
    frame = 0;
    const invalidated = dirty;
    dirty = false;
    const next = draw(now, invalidated);

    if (frame || !Number.isFinite(next)) return;

    if (next <= now) request();
    else timer = setTimeout(request, Math.ceil(next - performance.now()));
  }

  return {
    wake() {
      dirty = true;
      clearTimeout(timer);
      request();
    },
    stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      timer = undefined;
      frame = 0;
      dirty = false;
    },
  };
}
