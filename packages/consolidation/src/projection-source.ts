import { Effect } from "effect";
import type { Database } from "./catalog.ts";
import { consolidationError } from "./types.ts";

export const selectedOwner = (env: NodeJS.ProcessEnv) => env["CANOPY_DEV_USER_EMAIL"] ?? "dev@localhost";

export function assertProjectionOffline(sql: Database, operationId: string, allowCommitted: boolean) {
  return Effect.gen(function* () {
    const [row] = yield* sql`SELECT 1 FROM gateway_relocation_fence WHERE singleton AND operation_id=${operationId}
        AND (state='drained' OR (state='committed' AND ${allowCommitted}))`;

    if (row) return;

    return yield* Effect.fail(
      consolidationError("Keep the matching source gateway offline and drain it before finalizing the projection."),
    );
  });
}
