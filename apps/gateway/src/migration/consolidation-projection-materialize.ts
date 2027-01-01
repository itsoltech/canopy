import { materializeSqliteProjection } from "./consolidation-sqlite-materialize.ts";
import {
  projectionOperation,
  projectionOperationId,
  readProjectionManifest,
} from "@canopy/consolidation/projection-format";
import { consolidationError } from "@canopy/consolidation/types";
import { requiredSqlitePath } from "../database-path.ts";

interface MaterializeOptions {
  targetDatabaseUrl: string;
  operationId: string;
}

export function materializeConsolidationProjection(
  stagingEnv: NodeJS.ProcessEnv,
  directory: string,
  options: MaterializeOptions,
) {
  return projectionOperation(async () => {
    const manifest = await readProjectionManifest(directory);

    if (manifest.operationId !== projectionOperationId(options.operationId))
      throw consolidationError("The projection operation does not match.");

    return materializeSqliteProjection(requiredSqlitePath(stagingEnv), options.targetDatabaseUrl, directory, manifest);
  });
}
