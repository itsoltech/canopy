import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Geometry } from "./geometry.ts";
import type { PrintProject } from "./print-project.ts";

type Area = NonNullable<PrintProject["area"]>;

type Plate = PrintProject["plates"][number];

function grid(area: Area, excluded: PrintProject["excluded"]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  const { x, y, width, height } = area;
  const step = Math.max(10, Math.ceil(Math.max(width, height) / 800) * 10);
  const line = Math.max(width, height) / canvas.width;
  ctx.scale(canvas.width / width, -canvas.height / height);
  ctx.translate(-x, -y - height);

  function polygon(points: Area["points"]) {
    ctx.beginPath();

    for (const point of points) ctx.lineTo(point.x, point.y);
    ctx.closePath();
  }

  polygon(area.points);
  ctx.fillStyle = "#303941";
  ctx.fill();
  ctx.strokeStyle = "#9caeb8";
  ctx.lineWidth = line * 8;
  ctx.stroke();
  ctx.clip();

  for (let i = step; i < Math.max(width, height); i += step) {
    ctx.beginPath();
    ctx.moveTo(x + i, y);
    ctx.lineTo(x + i, y + height);
    ctx.moveTo(x, y + i);
    ctx.lineTo(x + width, y + i);
    ctx.strokeStyle = i % (5 * step) === 0 ? "#56646e" : "#404c55";
    ctx.lineWidth = line * 1.8;
    ctx.stroke();
  }

  if (excluded) {
    polygon(excluded);
    ctx.fillStyle = "#865440";
    ctx.fill();
  }

  return canvas;
}

function panel(canvas: HTMLCanvasElement, width: number, height: number) {
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const material = new MeshBasicMaterial({ map, alphaTest: 0.5 });
  const geometry = new PlaneGeometry(width, height);

  return {
    mesh: new Mesh(geometry, material),
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}

function label(id: number, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 80;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#4b5c69";
  ctx.fillRect(0, 0, 128, 80);
  ctx.fillStyle = "#ffffff";
  ctx.font = "600 58px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(id).padStart(2, "0"), 64, 61);

  return panel(canvas, size * 1.6, size);
}

function subset(indices: Uint32Array, plate: Plate) {
  const result = new Uint32Array(plate.items.reduce((total, item) => total + item.end - item.start, 0));
  let offset = 0;

  for (const { start, end } of plate.items) {
    result.set(indices.subarray(start, end), offset);
    offset += end - start;
  }

  return result;
}

/** Frame the saved layout separately. Measurements and material indices always use the full, original mesh. */
export function plateView(model: Geometry, project: PrintProject, area: Area, selected: number) {
  const root = new Group();
  const bounds = new Box3();
  const { width, height, x, y } = area;
  const bed = panel(grid(area, project.excluded), width, height);
  const panels = [bed];
  const columns = Math.ceil(Math.sqrt(project.plates.length));
  const tag = Math.min(width, height) * 0.09;
  const single = project.plates.find((p) => p.id === selected);

  for (const plate of single ? [single] : project.plates) {
    // These slicers place beds left to right with a 20% gap and start the next row below.
    const left = x + ((plate.id - 1) % columns) * width * 1.2;
    const bottom = y - Math.floor((plate.id - 1) / columns) * height * 1.2;
    const plane = bed.mesh.clone();
    plane.position.set(left + width / 2, bottom + height / 2, -0.02);
    root.add(plane);
    const number = label(plate.id, tag);
    number.mesh.position.set(left + tag * 0.8, bottom - tag / 2, -0.02);
    root.add(number.mesh);
    panels.push(number);
  }

  bounds.setFromObject(root);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(model.positions, 3));
  const indices = single ? subset(model.indices!, single) : model.indices!;
  geometry.setIndex(new BufferAttribute(indices, 1));

  // Also keep parts outside the bed visible. The model positions are in a unit sphere.
  const center = new Vector3().fromArray(model.center);
  const point = new Vector3();

  if (single) {
    for (const index of indices) {
      bounds.expandByPoint(
        point
          .fromArray(model.positions, index * 3)
          .multiplyScalar(model.radius)
          .add(center),
      );
    }
  } else {
    const half = new Vector3().fromArray(model.dimensions).multiplyScalar(0.5);
    bounds.expandByPoint(point.copy(center).sub(half));
    bounds.expandByPoint(point.copy(center).add(half));
  }

  const size = bounds.getSize(new Vector3());
  const scale = 2 / Math.max(size.x, size.y, size.z);
  root.scale.setScalar(scale);
  root.position.copy(bounds.getCenter(point)).multiplyScalar(-scale);
  const color = project.filaments.length === 1 && project.filaments[0]?.color;

  return {
    root,
    geometry,
    center,
    scale: model.radius,
    color: color ? color.slice(0, 7) : undefined,
    dispose() {
      geometry.dispose();

      for (const entry of panels) entry.dispose();
    },
  };
}
