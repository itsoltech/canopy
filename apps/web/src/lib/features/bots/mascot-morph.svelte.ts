import { mascotContour, mascotContourPath, mixMascotContours } from "@canopy/ui/mascot-contour";
import { duration, inOut } from "#lib/shared/ui/motion.ts";
import type { MascotShape } from "./mascot.ts";

/** Only the appearance preview interpolates geometry. The mascot coordinator supplies its visible frames. */
export function createMascotMorph() {
  let drawing = $state.raw<MascotShape>();
  let target: MascotShape | undefined;
  let points: readonly number[] | undefined;

  let transition:
    | {
        from: readonly number[];
        to: readonly number[];
        eyeY: number;
        start: number;
        duration: number;
      }
    | undefined;

  function settle() {
    drawing = target;
    points = undefined;
    transition = undefined;
  }

  return {
    get drawing() {
      return drawing;
    },
    select(shape: MascotShape, animate: boolean) {
      if (shape === target) return;
      target = shape;
      const ms = animate ? duration("slow") : 0;

      if (!drawing || ms <= 0) {
        settle();

        return;
      }

      transition = {
        from: points ?? mascotContour(drawing.body),
        to: mascotContour(shape.body),
        eyeY: drawing.eyeY,
        start: performance.now(),
        duration: ms,
      };
    },
    advance(now: number) {
      if (!transition || !target) return;
      const t = (now - transition.start) / transition.duration;

      if (t <= 0) return;

      if (t >= 1) {
        settle();

        return;
      }

      const progress = inOut(t);
      points = mixMascotContours(transition.from, transition.to, progress);
      drawing = {
        body: mascotContourPath(points),
        eyeY: transition.eyeY + (target.eyeY - transition.eyeY) * progress,
      };
    },
    settle,
  };
}

export type MascotMorph = ReturnType<typeof createMascotMorph>;
