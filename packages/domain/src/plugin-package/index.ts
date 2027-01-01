export { crc32 } from "./checksum.ts";

export { checkPluginJson } from "./contract-json.ts";

export { caption, displayText, Identifier } from "./fields.ts";

export * from "./manifest.ts";

export {
  isPluginSettingValue,
  PLUGIN_SETTING_TEXT_MAX_UNITS,
  type PluginSettingField,
  type PluginSettings,
  type PluginSettingValue,
} from "./settings.ts";

export { isStaticPng, MAX_PACKAGE_PIXELS, PLUGIN_AUDIO_MIME, PLUGIN_IMAGE_MIME, verifyPluginAsset } from "./media.ts";

export {
  parsePluginRepositoryUrl,
  pluginRepositoryRevision,
  pluginRepositorySource,
  type PluginRepositorySource,
} from "./repository.ts";

export { writePluginZip, type PluginZipFile } from "./write-zip.ts";

export const PLUGIN_MANIFEST_PATH = "canopy.plugin.json";
export const PLUGIN_MANIFEST_MAX_BYTES = 64 * 1024;
export const PLUGIN_ZIP_MAX_ENTRIES = 64;

export function canonicalPluginPackagePath(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
