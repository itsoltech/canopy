import type { Provider } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { InstanceStore } from "../store/instances.ts";

/** Revalidate placement and the applied profile at stream delivery. The worker independently requires its exact instance. */
export function generationWorker(owner: string, workerId: string, provider: Provider, profileId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [worker] = yield* sql<{
      name: string;
    }>`SELECT w.name FROM workers w LEFT JOIN worker_configs c ON c.worker_id=w.id
      WHERE w.id=${workerId} AND w.owner_user_id=${owner} AND w.archived_at IS NULL AND w.revoked_at IS NULL
      AND (c.version IS NULL OR (c.applied_version=c.version AND c.applied_ok))`;

    if (!worker) return;
    const assignments = yield* InstanceStore.use((store) => store.workerInstances(owner));

    return assignments
      .get(workerId)
      ?.some(
        (instance) =>
          instance.harness === provider && instance.id === profileId && instance.enabled && instance.available,
      )
      ? worker
      : undefined;
  });
}
