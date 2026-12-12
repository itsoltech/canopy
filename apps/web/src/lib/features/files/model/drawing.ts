import type { ModelView } from "@canopy/domain/model-view";
import type { Geometry } from "./geometry.ts";
import type { Span } from "./measure.ts";

export type Projection = Exclude<ModelView["view"], "iso" | undefined>;

export const projections = [
  { value: "top", label: "Top" },
  { value: "front", label: "Front" },
  { value: "right", label: "Right" },
  { value: "bottom", label: "Bottom" },
  { value: "back", label: "Back" },
  { value: "left", label: "Left" },
] as const;

export const axes = ["x", "y", "z"] as const;

type Coordinate = (typeof axes)[number];

type Basis = { horizontal: Coordinate; vertical: Coordinate; reverse?: Coordinate };

const planes: Record<Projection, Basis> = {
  top: { horizontal: "x", vertical: "y" },
  bottom: { horizontal: "x", vertical: "y", reverse: "y" },
  front: { horizontal: "x", vertical: "z" },
  back: { horizontal: "x", vertical: "z", reverse: "x" },
  right: { horizontal: "y", vertical: "z" },
  left: { horizontal: "y", vertical: "z", reverse: "y" },
};

export function drawing(model: Geometry, view: Projection, width: number, height: number) {
  const basis = planes[view];

  function axis(name: Coordinate) {
    const index = axes.indexOf(name);

    return {
      name,
      index,
      direction: basis.reverse === name ? -1 : 1,
      length: model.dimensions[index]!,
      origin: model.center[index]!,
    };
  }

  const horizontal = axis(basis.horizontal);
  const vertical = axis(basis.vertical);
  // One isotropic scale for the orthographic frustum and the dimension lines.
  const scale = Math.min(Math.max(1, width - 92) / horizontal.length, Math.max(1, height - 92) / vertical.length);
  const pixels = Number.isFinite(scale) ? scale : 1;

  return { horizontal, vertical, width, height, pixels, radius: model.radius };
}

export type Drawing = ReturnType<typeof drawing>;

export type Check = NonNullable<ModelView["checks"]>[number];

export function projectSpan(frame: Drawing, check: Check, span: Span) {
  const { horizontal: h, vertical: v, pixels, width, height } = frame;

  if (check.axis !== h.name && check.axis !== v.name) return;

  const x = (n: number) => width / 2 + h.direction * (n - h.origin) * pixels;
  const y = (n: number) => height / 2 - v.direction * (n - v.origin) * pixels;
  const center = (span.low + span.high) / 2;

  return {
    x: x(check.axis === h.name ? center : check[h.name]),
    y: y(check.axis === v.name ? center : check[v.name]),
    rotation: check.axis === h.name ? 0 : -90,
    length: (span.high - span.low) * pixels,
  };
}

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export function distance(n: number) {
  const size = Math.abs(n);

  return size >= 1e6 || (size > 0 && size < 0.001) ? n.toExponential(2) : format.format(n);
}
