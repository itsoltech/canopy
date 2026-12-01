import { rowLock, isSqlite, databaseNow } from "../store/storage-sql.ts";
import { messageTimestamp } from "../sql-values.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { UsageActivity } from "./activity.ts";

export interface UsageState {
  computer_id: string;
  tracking_since: string;
  updated_at: string;
  revision: string;
}

export interface BucketRow {
  bucket_start: Date;
  provider: string;
  model: string;
  requested_service_tier: string;
  activity_key: string;
  activity_bot_name: string;
  worker_key: string;
  usage_worker_name: string;
  input_tokens: bigint;
  output_tokens: bigint;
  cached_input_tokens: bigint;
  cache_write_input_tokens: bigint;
  reasoning_output_tokens: bigint;
  reported_cost_usd: number;
  estimated_cost_usd: number;
  effective_cost_usd: number;
  unknown_estimated_cost_reports: bigint;
  unknown_effective_cost_reports: bigint;
  effective_reported_cost_reports: bigint;
  effective_estimated_cost_reports: bigint;
  reports: bigint;
  unknown_cost_reports: bigint;
  revision: bigint;
}

export type UsageWorker = Pick<ui.Worker, "id" | "name">;

/** Keep a counter in its original partition, including the historical unknown partition. */
export function counterWorker(observed: UsageWorker, original?: UsageWorker): UsageWorker {
  return original && (original.id !== observed.id || !observed.name) ? original : observed;
}

export function ensureUsageState(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    yield* sql`INSERT INTO usage_state(owner_user_id,computer_id)
      SELECT ${owner},coalesce((SELECT node_id FROM computer_identity WHERE owner_user_id=${owner}),'server:' || ${owner})
      ON CONFLICT DO NOTHING`;

    // SAFETY: the insert establishes this owner row or fails its user foreign key.
    return (yield* sql<UsageState>`SELECT computer_id, CAST(tracking_since AS text) AS tracking_since, CAST(updated_at AS text) AS updated_at, CAST(revision AS text) AS revision FROM usage_state WHERE owner_user_id=${owner}`)[0]!;
  });
}

export function bucketMessage(row: BucketRow, computerId: string): ui.UsageBucket {
  const totals = create(ui.UsageTotalsSchema, {
    inputTokens: BigInt(row.input_tokens),
    outputTokens: BigInt(row.output_tokens),
    cachedInputTokens: BigInt(row.cached_input_tokens),
    cacheWriteInputTokens: BigInt(row.cache_write_input_tokens),
    reasoningOutputTokens: BigInt(row.reasoning_output_tokens),
    reportedCostUsd: row.reported_cost_usd,
    estimatedCostUsd: row.estimated_cost_usd,
    effectiveCostUsd: row.effective_cost_usd,
    unknownEstimatedCostReports: BigInt(row.unknown_estimated_cost_reports),
    unknownEffectiveCostReports: BigInt(row.unknown_effective_cost_reports),
    effectiveReportedCostReports: BigInt(row.effective_reported_cost_reports),
    effectiveEstimatedCostReports: BigInt(row.effective_estimated_cost_reports),
    reports: BigInt(row.reports),
    unknownCostReports: BigInt(row.unknown_cost_reports),
  });

  return create(ui.UsageBucketSchema, {
    bucketStart: messageTimestamp(row.bucket_start),
    provider: row.provider,
    model: row.model,
    revision: BigInt(row.revision),
    computerId,
    requestedServiceTier: row.requested_service_tier,
    totals,
    activities: [
      {
        key: row.activity_key,
        botName: row.activity_bot_name,
        totals,
        workers: [{ workerId: row.worker_key, name: row.usage_worker_name, totals }],
      },
    ],
  });
}

/** Caller holds usage_state's owner lock; revision order therefore follows commit order. */
export function incrementBucket(
  sql: SqlClient.SqlClient,
  bucket: { owner: string; hour: Date; provider: string; model: string; activity: UsageActivity; worker: UsageWorker },
  requestedServiceTier: string,
  delta: ui.UsageTotals,
) {
  const { owner, hour, provider, model, activity, worker } = bucket;

  const greatest = isSqlite(sql) ? sql`max` : sql`greatest`;

  return Effect.gen(function* () {
    const state = yield* sql<{
      revision: string;
    }>`UPDATE usage_state SET revision=revision+1,updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} RETURNING CAST(revision AS text) AS revision`;

    // SAFETY: the caller holds the existing owner state row lock until this transaction commits.
    yield* sql`INSERT INTO usage_buckets(owner_user_id,bucket_start,provider,model,requested_service_tier,
      activity_key,bot_name,worker_key,worker_name,input_tokens,output_tokens,
      cached_input_tokens,cache_write_input_tokens,reasoning_output_tokens,reported_cost_usd,reports,unknown_cost_reports,
      estimated_cost_usd,unknown_estimated_cost_reports,effective_cost_usd,unknown_effective_cost_reports,
      effective_reported_cost_reports,effective_estimated_cost_reports,revision)
      VALUES(${owner},${hour},${provider},${model},${requestedServiceTier},${activity.key},${activity.botName ?? ""},
        ${worker.id},substr(CAST(${worker.name} AS text),1,200),${delta.inputTokens},${delta.outputTokens},
        ${delta.cachedInputTokens},${delta.cacheWriteInputTokens},${delta.reasoningOutputTokens},${delta.reportedCostUsd},
        ${delta.reports},${delta.unknownCostReports},${delta.estimatedCostUsd},${delta.unknownEstimatedCostReports},
        ${delta.effectiveCostUsd},${delta.unknownEffectiveCostReports},${delta.effectiveReportedCostReports},
        ${delta.effectiveEstimatedCostReports},${state[0]!.revision})
      ON CONFLICT(owner_user_id,bucket_start,provider,model,requested_service_tier,activity_key,worker_key) DO UPDATE SET
        worker_name=coalesce(nullif(excluded.worker_name,''),usage_buckets.worker_name),
        bot_name=coalesce(nullif(excluded.bot_name,''),usage_buckets.bot_name),
        input_tokens=usage_buckets.input_tokens+excluded.input_tokens,
        output_tokens=usage_buckets.output_tokens+excluded.output_tokens,
        cached_input_tokens=usage_buckets.cached_input_tokens+excluded.cached_input_tokens,
        cache_write_input_tokens=usage_buckets.cache_write_input_tokens+excluded.cache_write_input_tokens,
        reasoning_output_tokens=usage_buckets.reasoning_output_tokens+excluded.reasoning_output_tokens,
        reported_cost_usd=CASE WHEN usage_buckets.reports+excluded.reports=0 THEN 0
          ELSE ${greatest}(0,usage_buckets.reported_cost_usd+excluded.reported_cost_usd) END,
        estimated_cost_usd=CASE WHEN usage_buckets.reports+excluded.reports=0 THEN 0
          ELSE ${greatest}(0,usage_buckets.estimated_cost_usd+excluded.estimated_cost_usd) END,
        effective_cost_usd=CASE WHEN usage_buckets.reports+excluded.reports=0 THEN 0
          ELSE ${greatest}(0,usage_buckets.effective_cost_usd+excluded.effective_cost_usd) END,
        unknown_estimated_cost_reports=usage_buckets.unknown_estimated_cost_reports+excluded.unknown_estimated_cost_reports,
        unknown_effective_cost_reports=usage_buckets.unknown_effective_cost_reports+excluded.unknown_effective_cost_reports,
        effective_reported_cost_reports=usage_buckets.effective_reported_cost_reports+excluded.effective_reported_cost_reports,
        effective_estimated_cost_reports=usage_buckets.effective_estimated_cost_reports+excluded.effective_estimated_cost_reports,
        reports=usage_buckets.reports+excluded.reports,
        unknown_cost_reports=usage_buckets.unknown_cost_reports+excluded.unknown_cost_reports,
        revision=excluded.revision`;
  });
}

/** Acquire before transcript mutations, whose mirror journal also serializes writes. */
export function lockUsageOwner(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    yield* ensureUsageState(sql, owner);
    yield* sql`SELECT 1 FROM usage_state WHERE owner_user_id=${owner} ${rowLock(sql, sql`FOR UPDATE`)}`;
  });
}
