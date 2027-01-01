import { isNumber, listOf, parseObject, str, type JsonObject } from "@canopy/domain/json";
import { xml } from "./three-mf-xml.ts";

export type BuildItem = { id: string; start: number; end: number };

type Plate = {
  id: number;
  name: string;
  items: { start: number; end: number }[];
};

type Point = { x: number; y: number };

const project = "Metadata/project_settings.config";
const config = "Metadata/Slic3r_PE.config";
const layout = "Metadata/model_settings.config";

export const printParts = new Set([project, config, layout]);

function plateList(bytes: Uint8Array, items: BuildItem[]) {
  // instance_id counts occurrences of this object in build order, including repeated assemblies.
  const occurrences = new Map<string, BuildItem[]>();

  for (const item of items) {
    const group = occurrences.get(item.id) ?? [];
    group.push(item);
    occurrences.set(item.id, group);
  }

  const plates: Plate[] = [];
  const assigned = new Set<BuildItem>();
  let plate: Plate | undefined;
  let instance: { object: string; index: number } | undefined;

  xml(
    bytes,
    (tag, attrs) => {
      if (tag === "plate") {
        if (plate || plates.length >= 64) throw new Error("Invalid plate list");
        plate = { id: plates.length + 1, name: "", items: [] };
      } else if (plate && tag === "model_instance") {
        instance = { object: "", index: 0 };
      } else if (plate && tag === "metadata") {
        const key = attrs["key"];
        const value = attrs["value"] ?? "";

        if (instance) {
          if (key === "object_id") instance.object = value;

          if (key === "instance_id") instance.index = Number(value);
        } else if (key === "plater_id") plate.id = Number(value);
        else if (key === "plater_name") plate.name = value.trim().slice(0, 160);
      }
    },
    (tag) => {
      if (!plate) return;

      if (tag === "model_instance" && instance) {
        const item = occurrences.get(instance.object)?.[instance.index];

        if (!item || assigned.has(item)) throw new Error("Invalid plate assignment");
        assigned.add(item);
        plate.items.push({ start: item.start, end: item.end });
        instance = undefined;
      } else if (tag === "plate") {
        plates.push(plate);
        plate = undefined;
      }
    },
  );

  plates.sort((a, b) => a.id - b.id);

  if (plates.some((entry, index) => entry.id !== index + 1)) throw new Error("Missing plate");

  return plates;
}

function readPlates(bytes: Uint8Array | undefined, items: BuildItem[]) {
  if (!bytes) return;

  try {
    return plateList(bytes, items);
  } catch {
    // A partial mapping could put an object on the wrong plate.
    return undefined;
  }
}

function area(values: string[]) {
  if (values.length < 3 || values.length > 256) return;

  const points: Point[] = [];

  for (const value of values) {
    const pair = value.split("x");

    if (pair.length !== 2 || !pair.every((n) => n.trim() && Math.abs(Number(n)) <= 100000)) return;
    points.push({ x: Number(pair[0]), y: Number(pair[1]) });
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;

  if (width >= 1 && height >= 1) return { x, y, width, height, points };
}

function settings(files: Record<string, Uint8Array>): JsonObject {
  const decoder = new TextDecoder();

  if (files[project]) return parseObject(decoder.decode(files[project]));

  if (!files[config]) return {};

  const fields: Record<string, string[]> = Object.create(null);

  for (const line of decoder.decode(files[config]).split(/\r?\n/)) {
    const match = /^;?\s*(\w+)\s*=\s*(.*)$/.exec(line);

    if (match) fields[match[1]!] = match[2]!.split(match[1] === "bed_shape" ? "," : ";");
  }

  return fields;
}

function profile(data: JsonObject) {
  function values(key: string) {
    const field = data[key];
    const list = listOf(field);

    return (list.length ? list : [field])
      .slice(0, 256)
      .map((v) => (isNumber(v) ? String(v) : str(v)).trim().slice(0, 160));
  }

  const first = (key: string) => values(key)[0] ?? "";

  const positive = (key: string) =>
    values(key)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);

  const types = values("filament_type");
  const names = values("filament_settings_id");
  const colors = values("filament_colour");

  const filaments = Array.from(
    { length: Math.min(64, Math.max(types.length, names.length, colors.length)) },
    (_, i) => {
      const color = colors[i] ?? "";

      return {
        type: types[i] ?? "",
        name: names[i] ?? "",
        color: /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(color) ? color : "",
      };
    },
  ).filter((f) => f.type || f.name || f.color);

  return {
    printer: first("printer_model"),
    preset: first("printer_settings_id"),
    process: first("print_settings_id"),
    bed: first("curr_bed_type"),
    nozzle: positive("nozzle_diameter"),
    layer: positive("layer_height")[0],
    filaments,
    area: area(values("printable_area")) ?? area(values("bed_shape")),
    excluded: area(values("bed_exclude_area"))?.points,
  };
}

export function printProject(files: Record<string, Uint8Array>, paths: Set<string>, items: BuildItem[], unit: string) {
  const print = profile(settings(files));
  const plates = paths.has(layout) ? readPlates(files[layout], items) : [];

  // The slicer's bed coordinates and plate offsets are in millimetres.
  if (!plates || unit !== "mm") print.area = undefined;

  if (
    !print.area &&
    !print.printer &&
    !print.preset &&
    !print.process &&
    !print.bed &&
    !print.nozzle.length &&
    !print.layer &&
    !print.filaments.length &&
    !plates?.length
  )
    return;

  if (print.area && plates && !plates.length)
    plates.push({ id: 1, name: "", items: items.map(({ start, end }) => ({ start, end })) });

  return { ...print, plates: plates ?? [] };
}

export type PrintProject = NonNullable<ReturnType<typeof printProject>>;
