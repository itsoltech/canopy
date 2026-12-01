import { dotScale, type Pose } from "./expression.ts";
import type { EyeOffset } from "./behaviour-math.ts";

/** The animated groups of one `MascotFace` drawing. */
export interface MascotParts {
  /** The whole character, scaled down into the working loader's middle dot. */
  morph: SVGGElement;
  /** Body pose: breath, squash, hop and tilt around the base. */
  body: SVGGElement;
  face: SVGGElement;
  eyes: SVGGElement;
  lids: SVGGElement;
  joy: SVGGElement;
  dots: SVGGElement;
  dot: [SVGGElement, SVGGElement];
}

export function queryParts(node: SVGSVGElement): MascotParts {
  // SAFETY: MascotFace always renders every part below, and the action is only used on its svg.
  const part = (name: string) => node.querySelector<SVGGElement>(`[data-mascot-${name}]`)!;
  const dot = node.querySelectorAll<SVGGElement>("[data-mascot-dot]");

  return {
    morph: part("morph"),
    body: part("character"),
    face: part("face"),
    eyes: part("gaze"),
    lids: part("lids"),
    joy: part("joy"),
    dots: part("dots"),
    // SAFETY: MascotFace renders exactly two side dots.
    dot: [dot[0]!, dot[1]!],
  };
}

/** Back to the static drawing that small avatars and reduced motion show. */
export function restParts({ morph, body, face, eyes, lids, joy, dots, dot }: MascotParts): void {
  for (const group of [morph, body, eyes, lids, joy, ...dot]) group.removeAttribute("transform");
  face.removeAttribute("opacity");
  morph.removeAttribute("opacity");
  joy.setAttribute("opacity", "0");
  dots.setAttribute("opacity", "0");
}

const fixed = (value: number, digits = 2) => value.toFixed(digits);

/**
 * Writes one frame. Values are rounded to steps no screen shows (0.01 of the 40-unit drawing) and an
 * attribute is only set when its text changed: every write costs the page a style pass.
 */
export function drawPose(
  { morph, body, face, eyes, lids, joy, dots, dot }: MascotParts,
  written: string[],
  p: Pose,
  gaze: EyeOffset,
  blink: number,
  eyeY: number,
): void {
  let index = 0;

  const write = (element: SVGGElement, name: string, value: string) => {
    if (written[index] !== value) {
      element.setAttribute(name, value);
      written[index] = value;
    }

    index++;
  };

  const look = `translate(${fixed(gaze.x)} ${fixed(gaze.y)})`;
  const aroundEyes = (scale: number) => `translate(20 ${eyeY}) scale(1 ${fixed(scale, 3)}) translate(-20 ${-eyeY})`;
  const { y, rotate, sx, sy } = p.body;

  write(morph, "transform", `translate(20 ${fixed(20 + p.lift)}) scale(${fixed(p.scale, 3)}) translate(-20 -20)`);
  write(morph, "opacity", fixed(p.opacity));
  // Squash and stretch anchor at the base (y 34), so the body lands on the ground instead of shrinking.
  write(
    body,
    "transform",
    `translate(0 ${fixed(y)}) rotate(${fixed(rotate, 1)} 20 24) translate(20 34) scale(${fixed(sx, 3)} ${fixed(sy, 3)}) translate(-20 -34)`,
  );
  write(face, "opacity", fixed(p.face));
  write(eyes, "transform", look);
  write(lids, "transform", aroundEyes(blink * p.lid));
  write(joy, "opacity", fixed(p.joy));
  write(joy, "transform", `${look} ${aroundEyes(0.4 + 0.6 * p.joy)}`);
  write(dots, "opacity", p.sides[0].opacity || p.sides[1].opacity ? "1" : "0");

  for (const [i, side] of p.sides.entries()) {
    const element = dot[i === 0 ? 0 : 1];
    write(
      element,
      "transform",
      `translate(${fixed(side.x)} ${fixed(20 + side.y)}) scale(${dotScale}) translate(-20 -20)`,
    );
    write(element, "opacity", fixed(side.opacity));
  }
}
