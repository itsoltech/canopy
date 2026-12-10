import { open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { CANOPY_VERSION } from "@canopy/domain/release/version";

export interface UpdateRecord {
  commandId: string;
  previousVersion: string;
  version: string;
  state: "restarting" | "migrating_database" | "succeeded" | "failed";
  /** Set by the SQLite gateway that staged this update. Its backup can reopen the same database. */
  previousGatewayDatabase?: "sqlite";
  reason: string;
}

export function awaitsStartup(
  record: UpdateRecord | undefined,
): record is UpdateRecord & { state: "restarting" | "migrating_database" } {
  return record?.state === "restarting" || record?.state === "migrating_database";
}

export async function readUpdateRecord(binaryPath = process.execPath): Promise<UpdateRecord | undefined> {
  try {
    // SAFETY: only recordUpdate writes this file (0600, atomic rename), always from an UpdateRecord.
    return JSON.parse(await readFile(`${binaryPath}.update.json`, "utf8")) as UpdateRecord;
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function recordUpdate(binaryPath: string, record: UpdateRecord): Promise<void> {
  const temp = `${binaryPath}.update.${crypto.randomUUID()}.tmp`;
  const fd = await open(temp, "wx", 0o600);

  try {
    await fd.writeFile(JSON.stringify(record));
    await fd.sync();
  } finally {
    await fd.close();
  }

  await rename(temp, `${binaryPath}.update.json`);
  await syncRecordDirectory(binaryPath);
}

async function syncRecordDirectory(binaryPath: string) {
  if (process.platform === "win32") return;
  const directory = await open(dirname(binaryPath), "r");

  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

export async function clearUpdateResult(binaryPath = process.execPath): Promise<void> {
  const record = await readUpdateRecord(binaryPath);

  if (record && !awaitsStartup(record)) await rm(`${binaryPath}.update.json`, { force: true });
}

/** The installed PG supervisor times out and rolls back only "restarting". Persist this phase before
 * the first database import can commit a fence that makes its .bak unusable. A failed/interrupted
 * import keeps the candidate installed for a retry, including across service-manager restarts. */
export async function beginGatewaySqliteUpgrade(
  binaryPath = process.execPath,
  version = CANOPY_VERSION,
): Promise<boolean> {
  const record = await readUpdateRecord(binaryPath);

  if (!awaitsStartup(record) || record.version !== version || record.previousGatewayDatabase === "sqlite") return false;

  if (record.state === "restarting") await recordUpdate(binaryPath, { ...record, state: "migrating_database" });
  // Even a concurrent migrator that observed our rename must wait for durable publication before fencing PG.
  else await syncRecordDirectory(binaryPath);

  return true;
}
