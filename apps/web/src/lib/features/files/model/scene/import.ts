import type { WebGLRenderer } from "three";
import { MODEL_PREVIEW_BYTES } from "#lib/shared/model-preview.ts";
import { ModelLimit } from "../geometry.ts";
import type { Resource, SceneData, SceneFormat } from "./types.ts";

export async function importScene(
  format: SceneFormat,
  bytes: Uint8Array<ArrayBuffer>,
  resource: Resource,
  renderer: WebGLRenderer,
  signal: AbortSignal,
): Promise<SceneData> {
  signal.throwIfAborted();

  if (bytes.length > MODEL_PREVIEW_BYTES) throw new ModelLimit();
  const { SceneAssets } = await import("./import-assets.ts");
  const assets = new SceneAssets(resource, signal);

  try {
    const { root, clips } =
      format === "fbx"
        ? await (await import("./import-fbx.ts")).loadFbx(bytes, assets)
        : await (await import("./import-gltf.ts")).loadGltf(bytes, assets, renderer);

    assets.validate(root, clips);

    return { root, clips, warnings: [...assets.warnings], dispose: assets.pool.dispose };
  } catch (cause) {
    assets.pool.dispose();
    throw cause;
  }
}
