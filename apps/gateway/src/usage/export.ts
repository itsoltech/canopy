import { runDatabase } from "../database-runner.ts";
import { messageTimestamp } from "../sql-values.ts";
import { create } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ComputerStore } from "../computers/store.ts";
import { bucketMessage, ensureUsageState, type BucketRow } from "./storage.ts";
import { addTotals, normalizeUsageTotals } from "./totals.ts";

function groupUsageBuckets(
  rows: readonly (BucketRow & { group_revision: bigint })[],
  computerId: string,
  splitAdvisor: boolean,
) {
  const groups = Map.groupBy(rows, (row) => BigInt(row.group_revision));

  return Array.from(groups, ([revision, group]) => {
    const buckets = group.map((row) => bucketMessage(row, computerId));
    const parts = buckets.flatMap((bucket) => bucket.activities);
    const activities: ui.UsageActivityBucket[] = [];
    const totals = create(ui.UsageTotalsSchema);

    for (const [key, entries] of Map.groupBy(parts, (part) =>
      !splitAdvisor && part.key === "advisor" ? "thread" : part.key,
    )) {
      const amounts = create(ui.UsageTotalsSchema);
      const workers = new Map<string, ui.UsageWorkerBreakdown>();
      let botName = "";

      for (const entry of entries) {
        const worker = entry.workers[0];

        if (!worker?.totals?.reports) continue;
        worker.totals = normalizeUsageTotals(worker.totals);
        addTotals(amounts, worker.totals);
        const previous = workers.get(worker.workerId);

        if (previous?.totals) {
          addTotals(previous.totals, worker.totals);
          previous.name ||= worker.name;
        } else workers.set(worker.workerId, worker);
        botName ||= entry.botName;
      }

      if (!workers.size) continue;
      addTotals(totals, amounts);
      activities.push(
        create(ui.UsageActivityBucketSchema, { key, botName, workers: [...workers.values()], totals: amounts }),
      );
    }

    // SAFETY: Map.groupBy creates a group only after receiving its first row.
    return { ...buckets[0]!, revision, totals, activities };
  });
}

/** Source-local bounded replacement snapshots. No peer data or raw transcript crosses the link. */
export async function exportUsageBuckets(store: ComputerStore, request: link.UsageBucketsRequest) {
  const identity = await store.identity();

  return runDatabase(
    store.runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const state = yield* ensureUsageState(sql, store.owner);
      const limit = Math.min(Math.max(request.limit || 256, 1), 512);

      // A group replaces the same hour/provider/model/tier on old and new receivers.
      const rows = yield* sql<BucketRow & { group_revision: bigint }>`
        WITH changed AS (
          SELECT owner_user_id,bucket_start,provider,model,requested_service_tier,max(revision) AS group_revision
          FROM usage_buckets WHERE owner_user_id=${store.owner} AND revision>${request.afterRevision}
          GROUP BY owner_user_id,bucket_start,provider,model,requested_service_tier
          ORDER BY group_revision LIMIT ${limit + 1}
        )
        SELECT b.*,c.group_revision FROM changed c JOIN usage_activity_buckets b
        USING(owner_user_id,bucket_start,provider,model,requested_service_tier)
        ORDER BY c.group_revision,b.activity_key,b.revision DESC,b.worker_key`.pipe(
        Effect.provideService(SqlClient.SafeIntegers, true),
      );

      const buckets = groupUsageBuckets(rows, identity.node_id, request.splitAdvisorActivity);
      const page = buckets.slice(0, limit);
      const last = page.at(-1);

      return create(link.UsageBucketsResponseSchema, {
        buckets: page,
        nextRevision: last?.revision ?? request.afterRevision,
        hasMore: buckets.length > limit,
        trackingSince: messageTimestamp(state.tracking_since),
      });
    }),
  );
}
