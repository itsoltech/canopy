import { withSqlTransaction } from "./transaction.ts";
import { fromJsonString, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ProviderUsageSnapshotSchema, type ProviderUsageReport, type ProviderUsageSnapshot } from "@canopy/contracts";
import { activeUsageWindows, exhaustedUsageWindows, hasUsageCapacity } from "@canopy/domain/provider-usage";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { jsonRows } from "../sql-values.ts";
import { ownerModule } from "./module-access.ts";
import { profileQuotaReset } from "./quota-recovery.ts";
import type { ThreadRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";

interface UsageRow {
  worker_id: string;
  provider: number;
  profile_id: string;
  snapshot: JsonValue;
  link_epoch: string | null;
  connected_at: string | Date | null;
}

function renewedAccountWindows(prior: string | undefined, snapshot: ProviderUsageSnapshot, now: number) {
  if (!prior) return false;
  const previous = fromJsonString(ProviderUsageSnapshotSchema, prior, { ignoreUnknownFields: true });
  const blockers = exhaustedUsageWindows(previous, now);
  const available = activeUsageWindows(snapshot, now).filter(hasUsageCapacity);

  return (
    blockers.length > 0 &&
    blockers.every((window) =>
      available.some((current) => current.key === window.key && current.windowMinutes === window.windowMinutes),
    )
  );
}

export function quotaWaitsDue(owner: string, now: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* isSqlite(sql)
      ? sql<{
          id: string;
          worker_id: string;
        }>`SELECT DISTINCT t.id,t.worker_id FROM turns u JOIN threads t ON t.id=u.thread_id
          WHERE u.status='queued' AND u.quota_wait_until IS NOT NULL AND u.quota_wait_until <= ${now}
            AND t.owner_user_id=${owner} AND t.deleted_at IS NULL AND t.archived_at IS NULL
            AND t.rewind_pending_id IS NULL AND t.status IN ('idle','failed','interrupted')
            AND ${ownerModule(sql, owner, "threads")}`
      : Effect.succeed([]);
  });
}

export function providerUsageRows(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<UsageRow>`SELECT u.*, CAST(wc.epoch AS TEXT) AS link_epoch, CAST(wc.connected_at AS TEXT) AS connected_at
        FROM provider_usage u
        JOIN workers w ON w.id=u.worker_id
        LEFT JOIN worker_connections wc ON wc.worker_id=w.id
        JOIN worker_configs c ON c.worker_id=w.id AND c.version=u.config_version
        JOIN provider_instances i ON i.id=u.profile_id
          AND i.harness=CASE u.provider WHEN 1 THEN 'claude' WHEN 2 THEN 'codex' WHEN 3 THEN 'grok' WHEN 4 THEN 'antigravity' END
        LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
        WHERE i.kind='native' AND i.proxy_id IS NULL AND a.proxy_id IS NULL
          AND (w.owner_user_id=${owner} OR w.owner_user_id IS NULL)
          AND (i.created_by=${owner} OR i.created_by IS NULL)
          AND w.archived_at IS NULL AND w.revoked_at IS NULL`.pipe(Effect.map(jsonRows(sql, "snapshot")));
  }).pipe(queryFamily("workers.store"), queryRpc);
}

export function saveProviderUsage(
  workerId: string,
  owner: string,
  harness: string,
  report: ProviderUsageReport,
  snapshot: ProviderUsageSnapshot,
  now: number,
  wakeAt: string,
  observed: string,
) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const checkWaits = isSqlite(sql) && snapshot.windows.some(hasUsageCapacity);

      const [prior] = checkWaits
        ? yield* sql<{ snapshot: string }>`SELECT snapshot FROM provider_usage WHERE worker_id=${workerId}
            AND provider=${report.provider} AND profile_id=${report.profileId} AND account_key=${report.accountKey}
            AND config_version=${report.configVersion} AND observed_at < ${observed}`
        : [];

      const rows =
        yield* sql`INSERT INTO provider_usage (worker_id, provider, profile_id, account_key, config_version, snapshot, observed_at)
        SELECT w.id, ${report.provider}, ${report.profileId}, ${report.accountKey}, c.version,
          ${JSON.stringify(toJson(ProviderUsageSnapshotSchema, snapshot))},
          ${observed}
        FROM workers w JOIN worker_configs c ON c.worker_id=w.id
        JOIN provider_instances i ON i.id=${report.profileId} AND i.harness=${harness}
        LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
        WHERE w.id=${workerId} AND c.version=${report.configVersion}
          AND (w.owner_user_id=${owner} OR w.owner_user_id IS NULL)
          AND (i.created_by=${owner} OR i.created_by IS NULL)
          AND coalesce(a.enabled, i.all_workers) AND i.kind='native' AND i.proxy_id IS NULL AND a.proxy_id IS NULL AND w.archived_at IS NULL AND w.revoked_at IS NULL
        ON CONFLICT (worker_id, provider, profile_id) DO UPDATE SET
          account_key=EXCLUDED.account_key, config_version=EXCLUDED.config_version,
          snapshot=EXCLUDED.snapshot, observed_at=EXCLUDED.observed_at
        WHERE provider_usage.config_version < EXCLUDED.config_version OR
          (provider_usage.config_version=EXCLUDED.config_version AND provider_usage.observed_at <= EXCLUDED.observed_at)
        RETURNING worker_id`;

      // Wake only this profile's existing waits. The normal admission path verifies the fresh window
      // and other active limits. Saving both changes together also covers a restart after the report.
      if (rows.length && checkWaits)
        yield* sql`UPDATE turns AS u SET quota_wait_until=${wakeAt}
            WHERE u.status='queued' AND u.rewind_id IS NULL AND u.quota_wait_until > ${wakeAt}
              AND (u.resume_reason='provider_quota' OR ${renewedAccountWindows(prior?.snapshot, snapshot, now)})
              AND EXISTS (SELECT 1 FROM threads t WHERE t.id=u.thread_id AND t.owner_user_id=${owner}
                AND t.worker_id=${workerId} AND t.provider=${harness}
                AND coalesce(nullif(t.provider_profile_id,''),'native')=${report.profileId}
                AND t.archived_at IS NULL AND t.deleted_at IS NULL)`;

      return rows;
    }),
  ).pipe(queryFamily("workers.store"), queryRpc);
}

export function readProfileQuotaReset(thread: ThreadRow, now: number, model: string) {
  return SqlClient.SqlClient.use((sql) => profileQuotaReset(sql, thread, now, model));
}
