import { runDatabase } from "../database-runner.ts";
import { sqliteTimestamp } from "@canopy/db/sqlite-client";
import { rowLock, isSqlite, databaseNow } from "../store/storage-sql.ts";
import { toJson } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { computerLink as link, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ComputerStore } from "./store.ts";
import { validateUsagePage } from "./usage-validation.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { normalizeUsageTotals } from "../usage/totals.ts";

export async function usageCursor(store: ComputerStore, node: string, signal?: AbortSignal) {
  const { owner } = store;

  const rows = await runDatabase(
    store.runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<{ cursor: string }>`SELECT CAST(cursor AS TEXT) AS cursor FROM remote_usage_state
        WHERE owner_user_id=${owner} AND node_id=${node}`;
    }).pipe(Effect.timeout("5 seconds"), queryFamily("computers.store"), queryRpc),
    { signal },
  );

  return BigInt(rows[0]?.cursor ?? 0);
}

/** A page is a replacement of source-owned buckets, committed together with its checkpoint. */
export async function saveUsagePage(
  store: ComputerStore,
  node: string,
  after: bigint,
  response: link.UsageBucketsResponse,
  limit: number,
  signal?: AbortSignal,
) {
  const since = validateUsagePage(node, after, response, limit);
  const { owner } = store;

  const buckets = response.buckets.map((bucket) => ({
    bucket_start: sqliteTimestamp(timestampDate(bucket.bucketStart!)),
    provider: bucket.provider,
    model: bucket.model,
    requested_service_tier: bucket.requestedServiceTier,
    revision: String(bucket.revision),
    payload: toJson(ui.UsageBucketSchema, {
      ...bucket,
      computerId: node,
      totals: normalizeUsageTotals(bucket.totals!),
    }),
  }));

  await runDatabase(
    store.runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (!isSqlite(sql)) yield* sql`SET LOCAL statement_timeout = '10s'`;

          // A concurrent unlink waits for this page, then cascades it away. A revoked peer cannot recreate state.
          const peer = yield* sql`SELECT node_id FROM computer_peers
            WHERE owner_user_id=${owner} AND node_id=${node} AND via_node_id IS NULL ${rowLock(sql, sql`FOR SHARE`)}`;

          if (!peer.length)
            return yield* Effect.fail(new ConnectError("Computer is no longer linked", Code.PermissionDenied));
          yield* sql`INSERT INTO remote_usage_state(owner_user_id,node_id) VALUES(${owner},${node}) ON CONFLICT DO NOTHING`;

          const state = yield* sql<{ cursor: string }>`SELECT CAST(cursor AS TEXT) AS cursor FROM remote_usage_state
            WHERE owner_user_id=${owner} AND node_id=${node} ${rowLock(sql)}`;

          const current = BigInt(state[0]!.cursor);

          if (current > after && current >= response.nextRevision) return;

          if (current !== after)
            return yield* Effect.fail(new ConnectError("Usage cursor changed; resume from checkpoint", Code.Aborted));

          if (buckets.length) {
            const values = isSqlite(sql)
              ? sql`SELECT ${owner},${node},value->>'bucket_start',value->>'provider',value->>'model',
                  value->>'requested_service_tier',value->'payload',CAST(value->>'revision' AS INTEGER)
                  FROM json_each(${JSON.stringify(buckets)}) WHERE true`
              : sql`SELECT ${owner}::uuid,${node},b.bucket_start,b.provider,b.model,b.requested_service_tier,b.payload,b.revision
                  FROM jsonb_to_recordset(${JSON.stringify(buckets)}::jsonb)
                  AS b(bucket_start timestamptz,provider text,model text,requested_service_tier text,payload jsonb,revision bigint)`;

            const upgraded = isSqlite(sql)
              ? sql`(json_type(remote_usage_buckets.payload,'$.activities') IS NULL AND json_type(excluded.payload,'$.activities') IS NOT NULL)
                OR (NOT EXISTS(SELECT 1 FROM json_each(remote_usage_buckets.payload,'$.activities') a,json_each(a.value,'$.workers'))
                    AND EXISTS(SELECT 1 FROM json_each(excluded.payload,'$.activities') a,json_each(a.value,'$.workers')))
                OR (NOT EXISTS(SELECT 1 FROM json_each(remote_usage_buckets.payload,'$.activities') a WHERE a.value->>'key'='advisor')
                    AND EXISTS(SELECT 1 FROM json_each(excluded.payload,'$.activities') a WHERE a.value->>'key'='advisor'))`
              : sql`(NOT remote_usage_buckets.payload ? 'activities' AND excluded.payload ? 'activities')
                OR (NOT (remote_usage_buckets.payload @? '$.activities[*].workers[*]') AND excluded.payload @? '$.activities[*].workers[*]')`;

            yield* sql`INSERT INTO remote_usage_buckets(owner_user_id,node_id,bucket_start,provider,model,requested_service_tier,payload,revision) ${values}
              ON CONFLICT(owner_user_id,node_id,bucket_start,provider,model,requested_service_tier)
              DO UPDATE SET payload=excluded.payload,revision=excluded.revision
              WHERE remote_usage_buckets.revision<excluded.revision OR (remote_usage_buckets.revision=excluded.revision AND (${upgraded}))`;
          }

          yield* sql`UPDATE remote_usage_state SET cursor=${String(response.nextRevision)},
            tracking_since=${sqliteTimestamp(since)},updated_at=${databaseNow(sql)},has_more=${response.hasMore}
            WHERE owner_user_id=${owner} AND node_id=${node}`;
        }),
      );
    }).pipe(Effect.timeout("10 seconds"), queryFamily("computers.store"), queryRpc),
    { signal },
  );
}
