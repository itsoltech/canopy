import {
  InstancedMesh,
  DirectionalLight,
  PointLight,
  SpotLight,
  Line,
  LoadingManager,
  Mesh,
  Points,
  SkinnedMesh,
  Texture,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { check, MAX_TRIANGLES, ModelLimit } from "../geometry.ts";
import { checkImage } from "./images.ts";
import type { Resource } from "./types.ts";

export const MAX_NODES = 10_000;
export const MAX_IMAGES = 128;
const MAX_PIXELS = 32 * 1024 * 1024;
export const MAX_GEOMETRY_BYTES = 192 * 1024 * 1024;

type Disposable = { dispose(): void };

// Keep the original resources, even when the viewer replaces materials or hides a subtree.
class Pool {
  private readonly items = new Set<Disposable>();
  private closed = false;

  keep<T extends Disposable>(item: T) {
    if (this.closed) item.dispose();
    else this.items.add(item);

    return item;
  }

  dispose = () => {
    this.closed = true;

    for (const item of this.items) item.dispose();
    this.items.clear();
  };
}

export function asBuffer(bytes: Uint8Array<ArrayBuffer>) {
  return bytes.length === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
}

function dataUri(uri: string) {
  const comma = uri.indexOf(",");
  check(comma > 0 && comma <= 128 && /;base64$/i.test(uri.slice(0, comma)));
  const binary = atob(uri.slice(comma + 1));
  const result = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);

  return result;
}

// The renderer expands sparse or shared morph targets to a float RGBA texture
// array. Budget the expanded data once per geometry before the first draw.
function morphBytes(geometry: BufferGeometry) {
  const morphs = geometry.morphAttributes;
  const targets = morphs.position ?? morphs.normal ?? morphs.color;

  if (!targets) return 0;

  if (targets.length > 128) throw new ModelLimit();
  const stride = morphs.color ? 3 : morphs.normal ? 2 : 1;

  return targets.length * stride * 16 * geometry.getAttribute("position").count;
}

export class SceneAssets {
  readonly pool = new Pool();
  readonly warnings = new Set<string>();
  readonly manager = new LoadingManager().setURLModifier(() => {
    throw new Error("Unresolved model resource");
  });
  private limit?: ModelLimit;
  private pixels = 0;
  private images = 0;

  constructor(
    private readonly resource: Resource,
    readonly signal: AbortSignal,
  ) {}

  async read(uri: string) {
    this.signal.throwIfAborted();

    return /^data:/i.test(uri) ? dataUri(uri) : this.resource(uri);
  }

  async texture(
    source: () => Promise<Uint8Array<ArrayBuffer>>,
    decode: (bytes: Uint8Array<ArrayBuffer>) => Promise<Texture>,
  ) {
    try {
      if (++this.images > MAX_IMAGES) throw new ModelLimit();
      const bytes = await source();
      this.signal.throwIfAborted();
      this.pixels += checkImage(bytes);

      if (this.pixels > MAX_PIXELS) throw new ModelLimit();

      return this.pool.keep(await decode(bytes));
    } catch (cause) {
      // GLTFLoader treats missing images as optional. Preserve hard limits across its catch.
      if (cause instanceof ModelLimit) this.limit = cause;
      this.warnings.add("Some textures failed to load. Check the image files or embed them in the model.");
      throw cause;
    }
  }

  async bitmap(bytes: Uint8Array<ArrayBuffer>, flip: boolean) {
    const bitmap = await createImageBitmap(new Blob([bytes]), {
      imageOrientation: flip ? "flipY" : "from-image",
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    });

    // Check the decoder's result as well as the encoded header before uploading to WebGL.
    if (bitmap.width * bitmap.height > checkImage(bytes) || bitmap.width > 8192 || bitmap.height > 8192) {
      bitmap.close();
      throw new ModelLimit();
    }

    this.pool.keep({ dispose: () => bitmap.close() });
    const texture = new Texture(bitmap);
    texture.needsUpdate = true;

    return texture;
  }

  collect(root: Object3D) {
    const materials = new Set<Material>();
    root.traverse((node) => {
      if (node instanceof DirectionalLight || node instanceof SpotLight || node instanceof PointLight)
        this.pool.keep(node.shadow);

      if (node instanceof InstancedMesh) this.pool.keep(node);

      if (node instanceof SkinnedMesh && node.skeleton) this.pool.keep(node.skeleton);

      if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;

      this.pool.keep(node.geometry);

      for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
        if (materials.has(mat)) continue;
        materials.add(this.pool.keep(mat));

        for (const value of Object.values(mat)) if (value instanceof Texture) this.pool.keep(value);
      }
    });

    return materials;
  }

  validate(root: Object3D, clips: AnimationClip[]) {
    this.signal.throwIfAborted();

    if (this.limit) throw this.limit;
    let nodes = 0;
    let draws = 0;
    let elements = 0;
    let indexedVertices = 0;
    let morphs = 0;
    const visited = new Set<BufferGeometry>();
    let tracks = 0;

    for (const clip of clips) {
      tracks += clip.tracks.length;
      check(Number.isFinite(clip.duration));
    }

    if (clips.length > 256 || tracks > 20_000) throw new ModelLimit();

    root.traverse((node) => {
      if (++nodes > MAX_NODES) throw new ModelLimit();

      if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
      const geometry = node.geometry;
      const positions = geometry.getAttribute("position");
      const instances = node instanceof InstancedMesh ? node.count : 1;
      const count = geometry.index?.count ?? positions.count;
      elements += count * instances;
      draws += Math.max(geometry.groups.length, 1);

      if (elements > MAX_TRIANGLES * 3 || draws > MAX_NODES) throw new ModelLimit();
      check(positions.itemSize === 3 && instances > 0);

      if (visited.has(geometry)) return;
      visited.add(geometry);

      if (geometry.index) indexedVertices += positions.count;
      morphs += morphBytes(geometry);

      if (indexedVertices > 1_500_000 || morphs > MAX_GEOMETRY_BYTES) throw new ModelLimit();

      if (geometry.index) {
        for (const index of geometry.index.array) check(index >= 0 && index < positions.count);
      }

      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      check(!!box && [...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite));
    });
    check(elements > 0);
  }
}
