import {
  MAX_PACKAGE_PIXELS,
  parsePluginManifest,
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_MANIFEST_PATH,
  PluginEntryRequiredError,
  verifyPluginAsset,
  type PluginManifest,
} from "@canopy/domain/plugin-package";
import { SOURCE_BYTES } from "../runtime/protocol.ts";
import { MAX_ARCHIVE_BYTES, PluginZip } from "./zip.ts";

export interface PluginPackage {
  readonly manifest: PluginManifest;
  readonly digest: string;
  readonly source: string;
  readonly assets: ReadonlyMap<string, Blob>;
}

const text = new TextDecoder("utf-8", { fatal: true });

export class PluginImportError extends Error {}

function readManifest(bytes: Uint8Array<ArrayBuffer>): PluginManifest {
  try {
    return parsePluginManifest(JSON.parse(text.decode(bytes)));
  } catch (error) {
    if (error instanceof PluginEntryRequiredError) {
      throw new PluginImportError(
        "The plugin manifest needs an entry file for its contributions. Choose a corrected ZIP.",
      );
    }

    throw new PluginImportError(
      "The plugin manifest is invalid or uses an unsupported API version. Choose a corrected ZIP.",
    );
  }
}

class PackageAssets implements ReadonlyMap<string, Blob> {
  readonly #files: ReadonlyMap<string, Blob>;

  constructor(files: ReadonlyMap<string, Blob>) {
    this.#files = files;
  }

  get size() {
    return this.#files.size;
  }

  get(key: string) {
    return this.#files.get(key);
  }

  has(key: string) {
    return this.#files.has(key);
  }

  keys() {
    return this.#files.keys();
  }

  values() {
    return this.#files.values();
  }

  entries() {
    return this.#files.entries();
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  forEach<This>(
    callback: (this: This | undefined, value: Blob, key: string, map: ReadonlyMap<string, Blob>) => void,
    thisArg?: This,
  ) {
    for (const [key, value] of this.#files) callback.call(thisArg, value, key, this);
  }
}

async function readPackage(archive: Blob, expectedDigest?: string): Promise<PluginPackage> {
  const buffer = await archive.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");

  if (expectedDigest !== undefined && expectedDigest !== digest) {
    throw new PluginImportError("The saved plugin no longer matches the imported ZIP. Import the original file again.");
  }

  const zip = new PluginZip(buffer);

  if (!zip.paths.includes(PLUGIN_MANIFEST_PATH)) {
    throw new PluginImportError("The ZIP needs a canopy.plugin.json manifest at its root. Choose a Canopy plugin ZIP.");
  }

  const manifest = readManifest(await zip.read(PLUGIN_MANIFEST_PATH, PLUGIN_MANIFEST_MAX_BYTES));
  const assetPaths = new Set(Object.values(manifest.assets ?? {}));
  const { entry } = manifest;

  if (assetPaths.has(PLUGIN_MANIFEST_PATH) || (entry && (entry === PLUGIN_MANIFEST_PATH || assetPaths.has(entry)))) {
    throw new PluginImportError(
      "Use separate files for the entry script, manifest, and media. Choose a corrected ZIP.",
    );
  }

  const paths = new Set([PLUGIN_MANIFEST_PATH, ...assetPaths]);

  if (entry) paths.add(entry);

  if (paths.size !== zip.paths.length || zip.paths.some((path) => !paths.has(path))) {
    throw new PluginImportError("The ZIP files must match the manifest. Choose a corrected ZIP.");
  }

  const assets = new Map<string, Blob>();
  const code = entry ? await zip.read(entry, SOURCE_BYTES) : undefined;
  const source = code ? text.decode(code) : "";

  if (entry && code) assets.set(entry, new Blob([code]));
  let pixels = 0;

  for (const path of assetPaths) {
    const bytes = await zip.read(path, 4 * 1024 * 1024);
    const media = verifyPluginAsset(path, bytes);

    if (!media) {
      throw new PluginImportError("Use static PNG images or PCM WAV audio for plugin assets. Choose a corrected ZIP.");
    }

    pixels += media.pixels;

    if (pixels > MAX_PACKAGE_PIXELS) {
      throw new PluginImportError("The plugin images exceed 8 million pixels in total. Choose a smaller ZIP.");
    }

    assets.set(path, new Blob([bytes], { type: media.type }));
  }

  return Object.freeze({ manifest, digest, source, assets: Object.freeze(new PackageAssets(assets)) });
}

export async function readPluginPackage(archive: Blob, expectedDigest?: string): Promise<PluginPackage> {
  if (archive.size > MAX_ARCHIVE_BYTES) throw new PluginImportError("Choose a plugin ZIP under 8 MB.");

  if (!crypto.subtle) throw new PluginImportError("Open Canopy over a secure connection to verify plugin ZIP files.");

  try {
    return await readPackage(archive, expectedDigest);
  } catch (error) {
    if (error instanceof PluginImportError) throw error;
    throw new PluginImportError(
      "Could not read the plugin ZIP. Choose a valid ZIP with the files listed in its manifest.",
    );
  }
}
