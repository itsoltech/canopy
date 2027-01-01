import { CompressedTexture, LinearFilter, Loader, Texture } from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { check } from "../geometry.ts";
import { asBuffer, type SceneAssets } from "./import-assets.ts";
import { inspectFbx } from "./import-fbx-limits.ts";

// FBXLoader builds materials synchronously. Capture each texture slot, then
// resolve only the slots used by the finished model through the workspace reader.
class TextureSlots extends Loader<Texture> {
  readonly paths = new Map<Texture, string>();

  override load(path: string) {
    const slot = new Texture();
    this.paths.set(slot, path);

    return slot;
  }
}

async function decodeTexture(bytes: Uint8Array<ArrayBuffer>, path: string, assets: SceneAssets) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (view.getUint32(0) === 0x44445320) {
    const { DDSLoader } = await import("three/addons/loaders/DDSLoader.js");
    const dds = new DDSLoader(assets.manager).parse(asBuffer(bytes), true);
    check(!dds.isCubemap && dds.mipmaps.length > 0);
    const texture: Texture = new CompressedTexture(dds.mipmaps, dds.width, dds.height);
    texture.format = dds.format;

    if (dds.mipmapCount === 1) texture.minFilter = LinearFilter;
    texture.needsUpdate = true;

    return texture;
  }

  if (/\.tga$|^data:image\/tga;/i.test(path)) {
    check(bytes[1]! <= 1 && [1, 2, 3, 9, 10, 11].includes(bytes[2]!));
    const { TGALoader } = await import("three/addons/loaders/TGALoader.js");

    return new TGALoader(assets.manager).createDataTexture(asBuffer(bytes));
  }

  return assets.bitmap(bytes, true);
}

function configure(texture: Texture, slot: Texture) {
  texture.name = slot.name;
  texture.colorSpace = slot.colorSpace;
  texture.mapping = slot.mapping;
  texture.wrapS = slot.wrapS;
  texture.wrapT = slot.wrapT;
  texture.offset.copy(slot.offset);
  texture.repeat.copy(slot.repeat);

  return texture;
}

export async function loadFbx(bytes: Uint8Array<ArrayBuffer>, assets: SceneAssets) {
  assets.signal.throwIfAborted();
  const file = inspectFbx(bytes);
  const slots = new TextureSlots(assets.manager);
  assets.manager.addHandler(/.*/, slots);
  const root = new FBXLoader(assets.manager).parse(asBuffer(file.bytes), "");
  const materials = assets.collect(root);
  const sources = new Map<string, Promise<Texture>>();
  const pending = new Map<Texture, Promise<Texture | null>>();
  const updates: Promise<void>[] = [];

  for (const material of materials) {
    for (const [key, slot] of Object.entries(material)) {
      if (!(slot instanceof Texture)) continue;
      const path = slots.paths.get(slot);

      if (!path) continue;
      let job = pending.get(slot);

      if (!job) {
        let source = sources.get(path);

        if (!source) {
          source = assets.texture(
            async () => file.images.get(path) ?? assets.read(path),
            (data) => decodeTexture(data, path, assets),
          );
          sources.set(path, source);
        }

        job = source.then(
          (texture) => configure(assets.pool.keep(texture.clone()), slot),
          () => null,
        );
        pending.set(slot, job);
      }

      updates.push(
        job.then((texture) => {
          Object.assign(material, { [key]: texture });
        }),
      );
    }
  }

  await Promise.all(updates);

  return { root, clips: root.animations };
}
