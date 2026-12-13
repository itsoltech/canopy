import { LoadingManager, type Texture, type WebGLRenderer } from "three";
import { GLTFLoader, type GLTFParser } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import dracoScript from "three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url";
import dracoWasm from "three/addons/libs/draco/gltf/draco_decoder.wasm?url";
import { check, ModelLimit } from "../geometry.ts";
import { asBuffer, type SceneAssets } from "./import-assets.ts";
import { checkGltf } from "./import-gltf-limits.ts";

// Three starts decoder initialization during parse, even for an unused primitive.
// Wait for the worker URL to be created before disposing a rejected import.
class Draco extends DRACOLoader {
  declare decoderPending: Promise<void>;
}

async function basisLoader(renderer: WebGLRenderer) {
  const [{ KTX2Loader }, script, wasm] = await Promise.all([
    import("three/addons/loaders/KTX2Loader.js"),
    import("three/addons/libs/basis/basis_transcoder.js?url"),
    import("three/addons/libs/basis/basis_transcoder.wasm?url"),
  ]);

  const manager = new LoadingManager().setURLModifier((url) => {
    if (url === "basis/basis_transcoder.js") return script.default;

    if (url === "basis/basis_transcoder.wasm") return wasm.default;
    throw new Error("Unresolved transcoder");
  });

  return new KTX2Loader(manager).setTranscoderPath("basis/").setWorkerLimit(1).detectSupport(renderer);
}

function transcode(loader: KTX2Loader, bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  check(view.getUint32(0) === 0xab4b5458 && view.getUint32(4) === 0x203230bb);
  const levels = Math.max(1, view.getUint32(40, true));
  let decoded = 0;

  for (let i = 0; i < levels; i++) {
    decoded += Number(view.getBigUint64(96 + i * 24, true));

    if (decoded > 96 * 1024 * 1024) throw new ModelLimit();
  }

  // The KTX2 worker takes ownership. The source buffer may be shared by other views.
  return new Promise<Texture>((resolve, reject) => loader.parse(bytes.slice().buffer, resolve, reject));
}

function bindResources(parser: GLTFParser, json: ReturnType<typeof checkGltf>, assets: SceneAssets) {
  const binary = parser.loadBuffer.bind(parser);
  const textures = new Map<number, Promise<Texture>>();

  parser.loadBuffer = async (id) => {
    const { uri, byteLength } = json.buffers![id]!;

    if (uri === undefined) {
      check(id === 0);

      const body = await binary(id);
      check(body.byteLength >= byteLength);

      return body;
    }

    const bytes = await assets.read(uri);
    check(bytes.length >= byteLength);

    return asBuffer(bytes);
  };

  // Resolve pixels before Three can create a URL or start an image request. Its
  // material loader still handles samplers, UV transforms and texture color spaces.
  parser.loadImageSource = (id, loader) => {
    const cached = textures.get(id);

    if (cached) return cached.then((texture) => assets.pool.keep(texture.clone()));
    const image = json.images![id]!;

    const pending = assets.texture(
      async () => {
        if (image.bufferView !== undefined) {
          const buffer: ArrayBuffer = await parser.getDependency("bufferView", image.bufferView);

          return new Uint8Array(buffer);
        }

        check(image.uri !== undefined);

        return assets.read(image.uri!);
      },
      (bytes) =>
        loader === parser.options.ktx2Loader
          ? transcode(parser.options.ktx2Loader, bytes)
          : assets.bitmap(bytes, false),
    );

    textures.set(id, pending);

    return pending;
  };
}

export async function loadGltf(bytes: Uint8Array<ArrayBuffer>, assets: SceneAssets, renderer: WebGLRenderer) {
  const loader = new GLTFLoader(assets.manager);
  const { signal } = assets;
  // Older system WebViews do not have Promise.withResolvers.
  let abort: () => void = () => {};

  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
  });

  let draco: Draco | undefined;
  let basis: KTX2Loader | undefined;

  loader.register((parser) => {
    const json = checkGltf(parser);
    const used = new Set(json.extensionsUsed);
    bindResources(parser, json, assets);

    if (used.has("KHR_draco_mesh_compression")) {
      draco = new Draco().setDecoderPath({ js: dracoScript, wasm: dracoWasm }).setWorkerLimit(1);
      loader.setDRACOLoader(draco);
    }

    return {
      name: "CanopyResources",
      async beforeRoot() {
        if (draco) await draco.decoderPending;

        if (used.has("EXT_meshopt_compression") || used.has("KHR_meshopt_compression")) {
          const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
          parser.options.meshoptDecoder = MeshoptDecoder;
        }

        if (used.has("KHR_texture_basisu")) {
          const transcoder = await basisLoader(renderer);
          signal.throwIfAborted();
          basis = transcoder;
          parser.options.ktx2Loader = basis;
          await basis.init();
        }

        signal.throwIfAborted();
      },
    };
  });

  signal.throwIfAborted();
  signal.addEventListener("abort", abort);

  try {
    const parsed = loader.parseAsync(asBuffer(bytes), "").then((model) => {
      // A late parse after cancellation still passes its resources to the closed pool.
      for (const scene of model.scenes) assets.collect(scene);

      return { root: model.scene, clips: model.animations };
    });

    return await Promise.race([parsed, cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);

    if (draco) {
      const release = () => draco?.dispose();
      void draco.decoderPending?.then(release, release);
    }

    if (basis) {
      const release = () => basis?.dispose();
      void basis.transcoderPending?.then(release, release);
    }
  }
}
