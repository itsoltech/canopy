import { mascotMatrices, type Pose, type EyeOffset } from "@canopy/ui/mascot-expression";

export type MascotMatrices = ReturnType<typeof mascotMatrices>;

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
  layers?: (pose: MascotMatrices) => void,
): void {
  let index = 0;

  const write = (element: SVGGElement, name: string, value: string) => {
    if (written[index] !== value) {
      element.setAttribute(name, value);
      written[index] = value;
    }

    index++;
  };

  const matrix = mascotMatrices(p, gaze, blink, eyeY);

  if (layers) {
    layers(matrix);

    return;
  }

  const transform = (element: SVGGElement, values: number[]) =>
    write(element, "transform", `matrix(${values.join(" ")})`);

  transform(morph, matrix.morph);
  write(morph, "opacity", fixed(p.opacity));
  transform(body, matrix.body);
  write(face, "opacity", fixed(p.face));
  transform(eyes, matrix.gaze);
  transform(lids, matrix.lids);
  write(joy, "opacity", fixed(p.joy));
  transform(joy, matrix.joy);
  write(dots, "opacity", p.sides[0].opacity || p.sides[1].opacity ? "1" : "0");
  transform(dot[0], matrix.left);
  write(dot[0], "opacity", fixed(p.sides[0].opacity));
  transform(dot[1], matrix.right);
  write(dot[1], "opacity", fixed(p.sides[1].opacity));
}
