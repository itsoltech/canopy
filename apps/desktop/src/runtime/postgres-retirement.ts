import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { postgresDataPath, sqliteDatabasePath } from "./database-profile.ts";
import { serializePostgresImport } from "./postgres-import-lock.ts";

const DAY = 24 * 60 * 60 * 1000;

/** A published import fences the cluster, so it only remains as a manual recovery copy. */
export const POSTGRES_RETENTION_MS = 14 * DAY;

const RETIRED = "postgres.retired-";
const retiredName = /^postgres\.retired-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const running = new Set<string>();

interface RetirementOptions {
  signal: AbortSignal;
  log: (line: string) => void;
  now?: number;
}

/** Background start-up step of a local gateway serving SQLite. A failure keeps the cluster until the next start. */
export function retireImportedPostgresLater(directory: string, options: RetirementOptions) {
  retireImportedPostgres(directory, options).catch(() =>
    options.log("Kept the old PostgreSQL database. The next start will check it again."),
  );
}

/** Call once the local gateway serves the published SQLite database. Removes the cluster together
 * with its import runtime. A rename hides the whole directory first, so an interrupted removal never
 * leaves a partial cluster that a later start could mistake for an import source. */
export async function retireImportedPostgres(directory: string, options: RetirementOptions) {
  if (running.has(directory)) return;
  running.add(directory);

  try {
    await removeRetired(directory, options.log);
    const now = options.now ?? Date.now();

    // Checking first avoids creating the import lock in profiles that never had a cluster.
    const state = retention(directory, now);

    if (!state) return;

    if (state !== "due") {
      options.log(`Kept local PostgreSQL files. ${state}`);

      return;
    }

    const retired = await serializePostgresImport(directory, options.signal, async () => {
      if (retention(directory, now) !== "due") return false;
      renameSync(join(directory, "postgres"), join(directory, RETIRED + randomUUID()));

      return true;
    });

    if (!retired) return;
    options.log("Removing the PostgreSQL database kept for 14 days after the SQLite import");
    await removeRetired(directory, options.log);
  } finally {
    running.delete(directory);
  }
}

/** Do not include an unrelated backup or a redirected directory in the cluster rename. */
function managedEntries(root: string) {
  return readdirSync(root, { withFileTypes: true }).every(
    (entry) => (entry.name === "data" || entry.name === "versions") && entry.isDirectory(),
  );
}

function retention(directory: string, now: number) {
  const root = join(directory, "postgres");
  const postgres = lstatSync(root, { throwIfNoEntry: false });

  if (!postgres) return;

  if (!postgres.isDirectory() || !managedEntries(root)) return "Unexpected files or links in the cluster directory.";
  const data = postgresDataPath(directory);

  if (!lstatSync(join(data, "PG_VERSION"), { throwIfNoEntry: false })?.isFile())
    return "Could not identify a local cluster.";

  // A server left running or a relocation that still exports this source keeps the cluster.
  if (lstatSync(join(data, "postmaster.pid"), { throwIfNoEntry: false })) return "A postmaster may still be running.";

  if (lstatSync(join(directory, "gateway-migration.json"), { throwIfNoEntry: false }))
    return "A gateway relocation record is present.";
  const receipt = sqliteDatabasePath(directory) + ".postgres-import";
  const file = lstatSync(receipt, { throwIfNoEntry: false });

  if (!file?.isFile() || file.nlink !== 1) return "Missing or unexpected SQLite import receipt.";
  using db = new Database(receipt, { readonly: true });

  if (db.query<{ published: number }, []>("SELECT published FROM import_receipt").get()?.published !== 1)
    return "SQLite import publication is unconfirmed.";

  // Recording the publication is the receipt's last write.
  const remaining = file.mtimeMs + POSTGRES_RETENTION_MS - now;

  if (remaining > 0) {
    const days = Math.ceil(remaining / DAY);

    return `The SQLite import recovery period ends in ${days} ${days === 1 ? "day" : "days"}.`;
  }

  return "due";
}

/** Only the exact names this module creates: never a user's similarly named copy. */
async function removeRetired(directory: string, log: (line: string) => void) {
  for (const entry of readdirSync(directory)) {
    if (!retiredName.test(entry)) continue;

    try {
      const path = join(directory, entry);

      if (!lstatSync(path).isDirectory() || !managedEntries(path)) continue;
      await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch {
      log("Could not finish removing the old PostgreSQL database. The next start will try again.");
    }
  }
}
