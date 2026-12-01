import type { EyeOffset } from "./mascot-gaze.ts";
import { dotScale, type LoaderDot, type Pose } from "./mascot-pose.ts";

type Matrix = [number, number, number, number, number, number];

/** Quantize in drawing coordinates before composing transforms to avoid subpixel-only updates. */
function rounded(value: number, precision: number) {
  "worklet";

  return Math.round(value * precision) / precision;
}

/** Scale about the middle of the drawing and translate its centre to (x, y). */
function centered(scale: number, x: number, y: number): Matrix {
  "worklet";

  return [scale, 0, 0, scale, x - 20 * scale, y - 20 * scale];
}

function sideMatrix(side: LoaderDot) {
  "worklet";

  return centered(dotScale, rounded(side.x, 100), rounded(20 + side.y, 100));
}

/** Squash around the base (20, 34), then tilt around (20, 24) and lift the body. */
function bodyMatrix(body: Pose["body"]): Matrix {
  "worklet";
  const angle = (rounded(body.rotate, 10) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const sx = rounded(body.sx, 1000);
  const sy = rounded(body.sy, 1000);
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;

  return [a, b, c, d, 20 - 10 * sin - 20 * a - 34 * c, rounded(body.y, 100) + 24 + 10 * cos - 20 * b - 34 * d];
}

/** SVG affine matrices in the drawing's 40×40 viewBox, shared by DOM and native group renderers. */
export function mascotMatrices(pose: Pose, gaze: EyeOffset, blink: number, eyeY: number) {
  "worklet";
  const x = rounded(gaze.x, 100);
  const y = rounded(gaze.y, 100);
  const lid = rounded(blink * pose.lid, 1000);
  const joy = rounded(0.4 + 0.6 * pose.joy, 1000);
  const eyes: Matrix = [1, 0, 0, 1, x, y];
  const lids: Matrix = [1, 0, 0, lid, 0, eyeY * (1 - lid)];
  const happyEyes: Matrix = [1, 0, 0, joy, x, y + eyeY * (1 - joy)];

  return {
    morph: centered(rounded(pose.scale, 1000), 20, rounded(20 + pose.lift, 100)),
    body: bodyMatrix(pose.body),
    gaze: eyes,
    lids,
    joy: happyEyes,
    left: sideMatrix(pose.sides[0]),
    right: sideMatrix(pose.sides[1]),
  };
}
