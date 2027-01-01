import type { Geometry } from "./geometry.ts";
import { FaceStyles, MAX_COORDINATES, SurfaceBuilder } from "./static-properties.ts";

type Attributes = Record<string, string>;

type ColorGroup = { kind: "color"; colors: number[] };

type TextureGroup = { kind: "texture"; texid: string; first: number; count: number };

type Group = ColorGroup | TextureGroup;

function color(value = "") {
  if (!/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(value)) return 0xffffffff;

  return Number.parseInt(value.length === 7 ? value.slice(1) + "ff" : value.slice(1), 16);
}

function tile(value: string | undefined) {
  return value === "mirror" || value === "none" || value === "clamp" ? value : "wrap";
}

/** Texture paths name parts in this same ZIP. They are never sidecar file requests. */
function texturePath(model: string, value: string) {
  if (!value || value.length > 1024 || /[:\\]/.test(value)) return;
  const directory = model.slice(0, model.lastIndexOf("/") + 1);
  const path = value.startsWith("/") ? value.slice(1) : /^3d\//i.test(value) ? value : directory + value;
  const parts = path.split("/");

  if (!parts.includes("..") && !parts.includes("") && /\.(png|jpe?g)$/i.test(path))
    return parts.filter((part) => part !== ".").join("/");
}

export class ThreeMFMaterials extends SurfaceBuilder {
  readonly placed = new FaceStyles();
  private groups = new Map<string, Group>();
  private textures = new Map<string, number>();
  private group: Group | undefined;
  private pid = "";
  private index = 0;
  private colorSlot = 0;
  private colors = 0;

  startPart() {
    this.groups.clear();
    this.textures.clear();
    this.group = undefined;
  }

  resource(path: string, tag: string, attrs: Attributes) {
    const id = attrs["id"];

    if (tag === "texture2d" && id && this.slots.length < 255) {
      const file = texturePath(path, attrs["path"] ?? "");

      if (file) {
        this.textures.set(
          id,
          this.slot({
            kind: "texture",
            path: file,
            wrapU: tile(attrs["tilestyleu"]),
            wrapV: tile(attrs["tilestylev"]),
          }),
        );
      }
    } else if (tag === "basematerials" || tag === "colorgroup" || tag === "texture2dgroup") {
      this.group = undefined;

      if (!id || this.groups.size >= 4096) return;
      this.group =
        tag === "texture2dgroup"
          ? { kind: "texture", texid: attrs["texid"] ?? "", first: this.coordinates, count: 0 }
          : { kind: "color", colors: [] };
      this.groups.set(id, this.group);
    } else if (tag === "tex2coord" && this.group?.kind === "texture") {
      this.coordinate(Number(attrs["u"]), Number(attrs["v"]));
      this.group.count++;
    } else if ((tag === "base" || tag === "color") && this.group?.kind === "color" && this.colors < 65536) {
      this.group.colors.push(color(attrs["displaycolor"] ?? attrs["color"]));
      this.colors++;
    }
  }

  close(tag: string) {
    if (tag === "basematerials" || tag === "colorgroup" || tag === "texture2dgroup") this.group = undefined;
  }

  object(attrs: Attributes) {
    this.pid = attrs["pid"] ?? "";
    this.index = Number(attrs["pindex"] ?? 0);
  }

  triangle(face: number, attrs: Attributes) {
    const group = this.groups.get(attrs["pid"] ?? this.pid);

    if (!group) return;
    const a = Number(attrs["p1"] ?? this.index);
    const b = Number(attrs["p2"] ?? a);
    const c = Number(attrs["p3"] ?? a);

    if (group.kind === "color") {
      const first = group.colors[a];

      if (first === undefined) return;
      this.colorSlot ||= this.slot({ kind: "color" });
      this.faces.set(face, this.colorSlot, first, group.colors[b], group.colors[c]);
    } else {
      const slot = this.textures.get(group.texid);
      const { first, count } = group;

      if (!slot || !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c)) return;

      if (Math.min(a, b, c) < 0 || Math.max(a, b, c) >= Math.min(count, MAX_COORDINATES - first)) return;
      this.faces.set(face, slot, first + a, first + b, first + c);
    }
  }

  attach(model: Geometry, images: (names: Set<string>) => Record<string, Uint8Array<ArrayBuffer>>) {
    this.finish(model, this.placed);
    const surface = model.surface;

    if (!surface) return model;
    const used = new Set(surface.faces);
    const paths = new Set<string>();

    for (const [index, slot] of surface.slots.entries()) {
      if (used.has(index) && slot.kind === "texture") paths.add(slot.path);
    }

    if (paths.size) {
      const files = images(paths);

      for (const slot of surface.slots) {
        if (slot.kind !== "texture") continue;
        const data = files[slot.path];

        if (data) slot.bytes = data;
      }
    }

    if (!surface.slots.some((slot) => slot.kind === "texture" && slot.bytes)) {
      if (this.colorSlot && used.has(this.colorSlot)) delete surface.uv;
      else delete model.surface;
    }

    return model;
  }
}
