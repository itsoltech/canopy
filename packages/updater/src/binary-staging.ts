import { readdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { bootIdPattern } from "./posix-lock.ts";

const stagingName = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:next|backup)$/;

/** The link itself pins the original file. Device and inode numbers can change across remounts. */
export function legacyWitnessBoot(suffix: string) {
  const [id, boot, extra] = suffix.split(".");

  return id && boot && extra === undefined && bootIdPattern.test(id) && bootIdPattern.test(boot) ? boot : undefined;
}

/** The caller holds the lock and has checked the durable restart/rollback record. */
export async function removeAbandonedStaging(binaryPath: string) {
  const directory = dirname(binaryPath);
  const prefix = basename(binaryPath) + ".";

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix)) continue;
    const suffix = entry.name.slice(prefix.length);

    if (
      stagingName.test(suffix) ||
      (suffix.startsWith("update.lock.") && legacyWitnessBoot(suffix.slice("update.lock.".length)))
    )
      await rm(join(directory, entry.name), { force: true });
  }
}
