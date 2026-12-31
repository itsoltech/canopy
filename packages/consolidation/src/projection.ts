import { sqlitePath } from "@canopy/db/migration-source";
import { exportSqliteProjection } from "./sqlite-export.ts";
import { mkdir, rm } from "node:fs/promises";
import {
  checkProjectionArchive,
  projectionOperation,
  projectionOperationId,
  readProjectionManifest,
} from "./projection-format.ts";
import { consolidationError } from "./types.ts";

export { loadApprovedConsolidationSecrets } from "./projection-secrets.ts";

interface ExportOptions {
  operationId: string;
  offline: boolean;
}

export function verifyConsolidationProjection(directory: string) {
  return projectionOperation(async () => {
    const manifest = await readProjectionManifest(directory);
    await checkProjectionArchive(directory, manifest);

    return manifest;
  });
}

export function exportConsolidationProjection(env: NodeJS.ProcessEnv, directory: string, options: ExportOptions) {
  return projectionOperation(async () => {
    const operationId = projectionOperationId(options.operationId);
    await mkdir(directory, { mode: 0o700 });

    try {
      const path = sqlitePath(env);

      if (!path) throw consolidationError("Select the SQLite database to export.");

      return await exportSqliteProjection(path, env, directory, operationId, options.offline);
    } catch (error) {
      await rm(directory, { force: true, recursive: true });
      throw error;
    }
  });
}
