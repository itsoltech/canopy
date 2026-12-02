import {
  canonicalPluginPackagePath,
  isPluginPackagePath,
  MAX_PACKAGE_PIXELS,
  parsePluginManifest,
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_MANIFEST_PATH,
  verifyPluginAsset,
  writePluginZip,
  type PluginManifest,
  type PluginZipFile,
} from "@canopy/domain/plugin-package";
import {
  PLUGIN_PROPOSAL_ENTRY,
  PLUGIN_PROPOSAL_MAX_ARGUMENTS,
  ProposePlugin,
  type PluginProposalArgs,
} from "@canopy/domain/plugin-proposal";
import { Option, Schema } from "effect";
import { Invalid } from "../store/errors.ts";

const decodeArgs = Schema.decodeUnknownOption(ProposePlugin);

function readManifest(json: string): PluginManifest {
  if (!json.isWellFormed() || Buffer.byteLength(json) > PLUGIN_MANIFEST_MAX_BYTES) {
    throw new Invalid("The manifest must be valid UTF-8 and fit in 64 KiB.");
  }

  let manifest: PluginManifest;

  try {
    manifest = parsePluginManifest(JSON.parse(json));
  } catch {
    throw new Invalid(
      "Provide a valid Canopy plugin manifest with an ID, name, version, API version 1 and contributions.",
    );
  }

  if (manifest.entry !== PLUGIN_PROPOSAL_ENTRY && (manifest.entry !== undefined || !manifest.contributions.settings)) {
    throw new Invalid("Set the manifest entry to plugin.js, or declare settings for a plugin without JavaScript.");
  }

  return manifest;
}

function verifyArchivePaths(paths: readonly string[]): void {
  const canonicalPaths = new Set(paths.map(canonicalPluginPackagePath));

  if (paths.length !== canonicalPaths.size) throw new Invalid("Plugin files must have distinct paths.");

  for (const path of canonicalPaths) {
    let offset = path.indexOf("/");

    while (offset !== -1) {
      if (canonicalPaths.has(path.slice(0, offset))) throw new Invalid("A plugin file cannot also be a folder.");
      offset = path.indexOf("/", offset + 1);
    }
  }
}

function proposalAssets(manifest: PluginManifest, files: NonNullable<PluginProposalArgs["assets"]>): PluginZipFile[] {
  const declared = new Set(Object.values(manifest.assets ?? {}));
  verifyArchivePaths([PLUGIN_MANIFEST_PATH, ...(manifest.entry ? [manifest.entry] : []), ...declared]);

  if (files.length !== declared.size)
    throw new Invalid("Provide one file for each asset path declared in the manifest.");
  let pixels = 0;

  return files.map(({ path, data_base64 }) => {
    if (!isPluginPackagePath(path) || !path.isWellFormed() || !declared.delete(path)) {
      throw new Invalid("Each asset must use a distinct relative path declared in the manifest.");
    }

    const bytes = Buffer.from(data_base64, "base64");

    if (bytes.toString("base64") !== data_base64) throw new Invalid("Encode each asset as standard padded base64.");
    const media = verifyPluginAsset(path, bytes);

    if (!media) throw new Invalid("Use static PNG images or PCM WAV audio for plugin assets.");
    pixels += media.pixels;

    if (pixels > MAX_PACKAGE_PIXELS) throw new Invalid("Plugin images can total up to 8 million pixels.");

    return { path, bytes };
  });
}

export function buildPluginProposal(args: PluginProposalArgs) {
  const proposal = Option.getOrThrowWith(
    decodeArgs(args, { onExcessProperty: "error" }),
    () => new Invalid("Provide manifest_json, source and optional assets within the tool limits."),
  );

  const assetUnits =
    proposal.assets?.reduce((units, asset) => units + asset.path.length + asset.data_base64.length, 0) ?? 0;

  if (
    proposal.manifest_json.length + proposal.source.length + assetUnits > PLUGIN_PROPOSAL_MAX_ARGUMENTS ||
    Buffer.byteLength(JSON.stringify(proposal)) > PLUGIN_PROPOSAL_MAX_ARGUMENTS
  ) {
    throw new Invalid("Plugin proposal arguments must fit in 256 KiB.");
  }

  if (!proposal.source.isWellFormed()) {
    throw new Invalid("Provide plugin.js source as valid UTF-8 text.");
  }

  const manifest = readManifest(proposal.manifest_json);

  if (!manifest.entry && proposal.source) throw new Invalid("Declare plugin.js as the entry to include JavaScript.");
  const entry = manifest.entry ? [{ path: manifest.entry, bytes: Buffer.from(proposal.source) }] : [];

  const bytes = writePluginZip([
    { path: PLUGIN_MANIFEST_PATH, bytes: Buffer.from(proposal.manifest_json) },
    ...entry,
    ...proposalAssets(manifest, proposal.assets ?? []),
  ]);

  return { name: `${manifest.id}-${manifest.version}.canopy-plugin.zip`, bytes };
}
