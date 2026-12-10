import type { PluginScene } from "../contract.ts";
import { PLUGIN_IMAGE_MIME } from "../installation/media.ts";

export function isRasterAsset(blob: Blob | undefined): blob is Blob {
  return blob?.type === PLUGIN_IMAGE_MIME;
}

const objectUrls = new WeakMap<Blob, { url: string; refs: number }>();

export function acquireRasterSource(blob: Blob) {
  const entry = objectUrls.get(blob) ?? { url: URL.createObjectURL(blob), refs: 0 };
  entry.refs++;
  objectUrls.set(blob, entry);

  return {
    url: entry.url,
    release() {
      if (--entry.refs > 0) return;

      URL.revokeObjectURL(entry.url);
      objectUrls.delete(blob);
    },
  };
}

interface SceneImage {
  listeners: Set<() => void>;
  settled: boolean;
  bitmap?: ImageBitmap;
}

const decoded = new WeakMap<Blob, SceneImage>();

function releaseUnused(blob: Blob, image: SceneImage) {
  if (image.listeners.size || !image.settled) return;

  image.bitmap?.close();
  decoded.delete(blob);
}

function decode(blob: Blob): SceneImage {
  const image: SceneImage = { listeners: new Set(), settled: false };
  decoded.set(blob, image);

  void createImageBitmap(blob).then(
    (bitmap) => {
      image.bitmap = bitmap;
      image.settled = true;

      for (const listener of image.listeners) listener();

      releaseUnused(blob, image);
    },
    () => {
      image.settled = true;
      releaseUnused(blob, image);
    },
  );

  return image;
}

export function createCanvasImages(invalidate: () => void) {
  const images = new Map<Blob, SceneImage>();
  const references = new Map<string, Blob>();

  function discard(blob: Blob, image: SceneImage) {
    image.listeners.delete(invalidate);
    images.delete(blob);
    releaseUnused(blob, image);
  }

  function update(scene: PluginScene, assets: ReadonlyMap<string, Blob>) {
    references.clear();
    const needed = new Set<Blob>();

    for (const shape of scene.items) {
      if (shape.type !== "image") continue;

      const blob = assets.get(shape.asset);

      if (!isRasterAsset(blob)) continue;

      references.set(shape.asset, blob);
      needed.add(blob);
    }

    for (const [blob, image] of images) {
      if (!needed.has(blob)) discard(blob, image);
    }

    for (const blob of needed) {
      if (images.has(blob)) continue;

      const image = decoded.get(blob) ?? decode(blob);
      image.listeners.add(invalidate);
      images.set(blob, image);
    }
  }

  return {
    update,
    get: (asset: string) => {
      const blob = references.get(asset);

      return blob && images.get(blob)?.bitmap;
    },
    dispose: () => {
      references.clear();

      for (const [blob, image] of images) discard(blob, image);
    },
  };
}
