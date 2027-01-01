import { releaseChannel } from "@canopy/domain/release/version";
import { Schema } from "effect";
import { lstat, opendir, readFile, realpath, rmdir, unlink } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { valid } from "semver";

const DAY = 24 * 60 * 60 * 1000;
const recoveryId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const temporary = /^(?:[0-2]-)?temp-/;

const artifacts = {
  darwin: /^Canopy-(\d+\.\d+\.\d+(?:-(?:nightly|beta)\.\d+)?)-darwin-(?:arm64|x64)\.zip$/,
  win32: /^Canopy-(\d+\.\d+\.\d+(?:-(?:nightly|beta)\.\d+)?)-windows-x64\.exe$/,
};

const metadata = "update-info.json";
const blockmap = "current.blockmap";

const cachedUpdate = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ fileName: Schema.String, sha512: Schema.String })),
);

interface UpdateCache {
  platform: keyof typeof artifacts;
  version: string;
  cacheBase: string;
  userData: string;
  now?: number;
}

async function directory(path: string) {
  return isAbsolute(path) && (await lstat(path)).isDirectory() && relative(path, await realpath(path)) === "";
}

async function regular(path: string) {
  const stat = await lstat(path);

  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unexpected update cache entry");

  return stat;
}

async function missing(path: string) {
  try {
    await lstat(path);

    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
  }
}

/** A different profile may still be writing to a shared slot. Recheck the guard and
 * the file identity just before unlinking, including files moved here by a download. */
async function remove(folder: string, name: string, cutoff: number, guard?: string) {
  const path = join(folder, name);
  const file = await regular(path);

  if (file.mtimeMs > cutoff || !(await directory(folder)) || (guard && !(await missing(guard)))) return 0;
  const current = await regular(path);

  if (file.dev !== current.dev || file.ino !== current.ino || file.ctimeMs !== current.ctimeMs) return 0;
  await unlink(path);

  return file.size;
}

async function prunePending(folder: string, cache: UpdateCache, cutoff: number, recovery: boolean) {
  if (!(await directory(folder))) return 0;

  if (!recovery && (await lstat(folder)).mtimeMs > cutoff) return 0;
  const pattern = artifacts[cache.platform];
  const manifest = join(folder, metadata);
  const names = new Set<string>();

  for await (const entry of await opendir(folder)) {
    if (names.size >= 64) return 0;

    // Instance locks are per userData, not per cache. Even the current version can
    // be staged for another installation. Its manifest protects the entire slot.
    if (!recovery && entry.name === metadata) return 0;

    if (temporary.test(entry.name) && (await regular(join(folder, entry.name))).mtimeMs > cutoff) return 0;
    names.add(entry.name);
  }

  let bytes = 0;

  if (names.has(metadata)) {
    const info = await regular(manifest);

    if (info.size > 4096 || info.mtimeMs > cutoff) return 0;
    const { fileName } = cachedUpdate(await readFile(manifest, "utf8"));
    const version = pattern.exec(fileName)?.[1];

    if (!version || !valid(version)) return 0;

    // Recovery slots are private to the previous session. A crash can leave the
    // manifest behind after its package has already been removed.
    if (names.has(fileName)) bytes += await remove(folder, fileName, cutoff);

    if (!(await missing(join(folder, fileName)))) return bytes;
    bytes += await remove(folder, metadata, cutoff);
    names.delete(fileName);
  }

  for (const name of names) {
    if (name !== blockmap && !pattern.test(name.replace(temporary, ""))) continue;
    bytes += await remove(folder, name, cutoff, manifest).catch(() => 0);
  }

  return bytes;
}

async function pruneSlot(
  path: string,
  cache: UpdateCache,
  cutoff: number,
  kind: "primary" | "replacement" | "recovery",
) {
  if (!(await directory(path).catch(() => false))) return 0;
  const pending = join(path, "pending");
  const shared = kind !== "recovery";
  let bytes = await prunePending(pending, cache, cutoff, !shared).catch(() => 0);

  // The main cache holds the differential base (update.zip or installer.exe) and its map.
  if (kind === "primary") return bytes;

  // Never remove a shared directory. Only retire its extra base if no pending slot exists.
  if (!shared && (await directory(pending).catch(() => false))) await rmdir(pending).catch(() => {});

  if (!(await missing(pending))) return bytes;

  if (cache.platform === "darwin") bytes += await remove(path, "update.zip", cutoff, pending).catch(() => 0);
  bytes += await remove(path, blockmap, cutoff, pending).catch(() => 0);

  if (!shared) await rmdir(path).catch(() => {});

  return bytes;
}

async function pruneSlots(root: string, cache: UpdateCache, cutoff: number, recovery: boolean) {
  const slots = cache.platform === "win32" ? ["replacement", "replacement-2"] : ["replacement"];
  let bytes = 0;

  for (const name of slots)
    bytes += await pruneSlot(join(root, name), cache, cutoff, recovery ? "recovery" : "replacement");

  return bytes + (await pruneSlot(root, cache, cutoff, recovery ? "recovery" : "primary"));
}

/** Run once under the instance lock, before the first check. Timed-out helpers can keep writing
 * even after cancellation, so no slot is swept again during this process's lifetime. */
export async function pruneUpdateCache(cache: UpdateCache) {
  if (!valid(cache.version) || releaseChannel(cache.version) === "development") return 0;
  const cutoff = (cache.now ?? Date.now()) - DAY;
  const root = join(cache.cacheBase, "canopy-updater");
  let bytes = await pruneSlots(root, cache, cutoff, false);
  const updates = join(cache.userData, "updates");

  if (!(await directory(updates).catch(() => false))) return bytes;
  let visited = 0;

  for await (const entry of await opendir(updates)) {
    if (++visited > 128) break;

    if (!entry.isDirectory() || !recoveryId.test(entry.name)) continue;
    const path = join(updates, entry.name);
    const info = await lstat(path).catch(() => undefined);

    if (info?.isDirectory() && info.mtimeMs <= cutoff) bytes += await pruneSlots(path, cache, cutoff, true);
  }

  return bytes;
}
