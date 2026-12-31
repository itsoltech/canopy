import { requestSqliteDrain, readSqliteFence, commitSqliteFence, clearSqliteFence } from "./sqlite-fence-operator.ts";
import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { requiredSqlitePath } from "../database-path.ts";

export type RelocationFence = { operationId: string; state: "draining" | "drained" | "committed" };

function requireOperationId(id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
    throw new DatabaseMigrationError("A gateway relocation operation requires a UUID.");

  return id.toLowerCase();
}

/** Persists the start fence before a running gateway begins to drain. */
export async function requestDrain(env: NodeJS.ProcessEnv, operationId: string): Promise<void> {
  requestSqliteDrain(requiredSqlitePath(env), requireOperationId(operationId));
}

/** Only an operator promotes a quiet, stopped source to drained. It can also inspect an empty target. */
export async function readFence(env: NodeJS.ProcessEnv): Promise<RelocationFence | undefined> {
  return readSqliteFence(requiredSqlitePath(env));
}

/** The original source remains fenced permanently after the coordinator commits it. */
export async function commitSourceFence(env: NodeJS.ProcessEnv, operationId: string): Promise<void> {
  commitSqliteFence(requiredSqlitePath(env), requireOperationId(operationId));
}

/** The shutdown claim is observed in the same transaction that removes the source fence. */
export async function abortFence(env: NodeJS.ProcessEnv, operationId: string): Promise<{ shuttingDown: boolean }> {
  return clearSqliteFence(requiredSqlitePath(env), requireOperationId(operationId), false);
}

/** Only the coordinator that verified destination activation authorization may call this. */
export async function clearImportedFence(env: NodeJS.ProcessEnv, operationId: string): Promise<void> {
  clearSqliteFence(requiredSqlitePath(env), requireOperationId(operationId), true);
}
