import type { CreativeLayer } from "@canopy/domain/creative-preview";

const LOCATION = /^(?:[a-z][a-z\d+.-]*:\/\/|[a-z]:[\\/]|~?[\\/]|\.{1,2}[\\/]|file:)/i;
const EMBEDDED = /(^|[\s"'(=])((?:[a-z][a-z\d+.-]*:\/\/|[a-z]:[\\/]|~?[\\/]|\.{1,2}[\\/])[^\s"')]+)/gi;
const ASSET_PATH = /^\S+[\\/]\S+\.[a-z\d]{2,5}(?:[?#]\S*)?$/i;

const fallback: Readonly<Record<CreativeLayer["type"], string>> = {
  sequence: "Sequence",
  video: "Video",
  image: "Image",
  audio: "Audio",
  title: "Title",
};

const baseName = (location: string) =>
  location
    .replace(/[?#].*$/s, "")
    .split(/[\\/]/)
    .findLast((part) => part && !part.endsWith(":")) ?? "";

/** Media layers are named after their source. Show the file name, without folders, hosts or signed queries. */
export function layerName(raw: string, type: CreativeLayer["type"]): string {
  const name = raw.replace(/\s+/g, " ").trim();

  if (/^(?:data|blob):/i.test(name)) return fallback[type];

  const shown =
    LOCATION.test(name) || ASSET_PATH.test(name)
      ? baseName(name)
      : name.replace(EMBEDDED, (_match, before: string, location: string) => before + baseName(location));

  return shown.trim() || fallback[type];
}
