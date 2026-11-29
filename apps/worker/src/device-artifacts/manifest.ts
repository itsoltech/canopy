import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { DeviceArtifactManifest, WorkspaceCopyEntry } from "@canopy/contracts";
import { copySafePath } from "@canopy/domain/workspace-copy";
import { CommandError } from "../runtime/host-types.ts";

export const MAX_BYTES = 1024 ** 3;
export const MAX_ENTRIES = 8192;
export const MAX_NAMES_BYTES = 1024 ** 2;
export const MAX_OUTPUTS = 128;
export const inputFormats = new Set(["apk", "aab", "ipa", "app"]);
export const outputFormats = new Set(["png", "mp4"]);

export const refused = (message = "This Device artifact could not be transferred safely.") =>
  new CommandError("DEVICE_ARTIFACT_REFUSED", message, true);

export const integrity = () => refused("The Device artifact failed its integrity check.");
export const sizeLimit = () => refused("One Device artifact can contain up to 1 GiB and 8,192 entries.");
export const rootName = (format: string) => `${outputFormats.has(format) ? "capture" : "payload"}.${format}`;

export const recordingFile = (path: string) =>
  path === "capture.mp4" || /^capture\.part-\d{3}\.mp4$/.test(path) || path === "capture.gesture-telemetry.json";

export function digest(format: string, entries: readonly WorkspaceCopyEntry[], hashes: ReadonlyMap<string, string>) {
  const hash = createHash("sha256").update(`device-artifact-v1\0${format}\n`);

  for (const e of entries) {
    const content = e.directory || e.symlink ? "" : hashes.get(e.path);

    if (content === undefined) throw integrity();
    hash.update(JSON.stringify([e.path, e.directory, e.mode, e.symlink, String(e.size), content]) + "\n");
  }

  return hash.digest("hex");
}

export function checkManifest(manifest: DeviceArtifactManifest, output: boolean) {
  const { entries, format, bytes, sha256 } = manifest;

  if (
    !(output ? outputFormats : inputFormats).has(format) ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    bytes <= 0n ||
    bytes > BigInt(MAX_BYTES) ||
    !entries.length ||
    entries.length > (output ? MAX_OUTPUTS : MAX_ENTRIES)
  )
    throw refused();
  const root = rootName(format);
  const tree = format === "app";
  const byPath = new Map<string, WorkspaceCopyEntry>();
  const keys = new Set<string>();
  let total = 0n;
  let names = 0;

  for (const e of entries) {
    const parent = posix.dirname(e.path);
    const key = e.path.normalize("NFC").toLowerCase();
    names += Buffer.byteLength(e.path) + Buffer.byteLength(e.symlink);
    total += e.size;

    if (
      !copySafePath(e.path) ||
      e.blocked ||
      e.secret ||
      e.ignored ||
      e.included ||
      e.metadata ||
      e.size < 0n ||
      /[<>"|?*]/.test(e.path) ||
      keys.has(key) ||
      names > MAX_NAMES_BYTES ||
      total > bytes ||
      (e.mode & ~0o777) !== 0 ||
      e.path.split("/").length > 48 ||
      (e.directory && !!e.symlink) ||
      ((e.directory || e.symlink) && e.size !== 0n) ||
      (e.symlink && (!tree || !copySafePath(e.symlink) || /[<>"|?*]/.test(e.symlink)))
    )
      throw refused();

    if (tree) {
      if (e.path === root ? !e.directory : !e.path.startsWith(root + "/") || !byPath.get(parent)?.directory)
        throw refused();
    } else if (e.directory || e.symlink || (format === "mp4" ? !recordingFile(e.path) : e.path !== root))
      throw refused();

    keys.add(key);
    byPath.set(e.path, e);
  }

  if (total !== bytes || !byPath.has(root)) throw integrity();

  if (tree) {
    const plist = byPath.get(root + "/Info.plist") ?? byPath.get(root + "/Contents/Info.plist");

    if (!plist || plist.directory || plist.symlink || !plist.size)
      throw refused("Choose an application bundle containing Info.plist.");

    for (const entry of entries) if (entry.symlink) verifyLink(entry, byPath);
  }

  return byPath;
}

// Resolve through the manifest only. Every target is relative and contains no upward component.
function verifyLink(entry: WorkspaceCopyEntry, entries: ReadonlyMap<string, WorkspaceCopyEntry>) {
  let parts = entry.path.split("/");

  for (let links = 0; links < 40; links++) {
    let prefix = "";
    let followed = false;

    for (const [index, part] of parts.entries()) {
      const path = prefix ? prefix + "/" + part : part;
      const found = entries.get(path);

      if (!found) throw refused("An application bundle link has no internal target.");

      if (found.symlink) {
        parts = [...parts.slice(0, index), ...found.symlink.split("/"), ...parts.slice(index + 1)];
        followed = true;
        break;
      }

      prefix = path;
    }

    if (!followed) return;
  }

  throw refused("An application bundle contains a cyclic or excessively deep link.");
}
