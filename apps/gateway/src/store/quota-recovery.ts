import { fromJsonString } from "@bufbuild/protobuf";
import { Provider, ProviderUsageSnapshotSchema, type ProviderUsageSnapshot } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import {
  activeUsageWindows,
  exhaustedUsageWindows,
  hasUsageCapacity,
  isUsageResetPlausible,
  resetMs,
  usageLimitFailure,
} from "@canopy/domain/provider-usage";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { canonicalTime } from "../sql-values.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { databaseNow, isSqlite } from "./storage-sql.ts";
import { DISPATCHED, queuePositions } from "./turn-select.ts";

interface QuotaFailureRow {
  error_code: string | null;
  failed_at: string | null;
}

function reportedFailure(row: QuotaFailureRow | undefined, now: number) {
  if (!row) return;
  const failure = usageLimitFailure(row.error_code ?? "", now);

  return failure && { ...failure, failedAt: row.failed_at };
}

/** Compare the observation and the finish stamped by the same worker, even after journal replay. */
function quotaFailureTime(sql: SqlClient.SqlClient) {
  return sql`coalesce((SELECT e.occurred_at FROM thread_events e
    WHERE e.thread_id=u.thread_id AND e.seq=u.last_seq AND e.kind='turn_finished' AND e.origin='worker'),
    u.completed_at)`;
}

function failedWindowsRenewed(snapshot: ProviderUsageSnapshot, provider: Provider, key: string, now: number) {
  const active = activeUsageWindows(snapshot, now);

  const windows =
    provider === Provider.ANTIGRAVITY && key === "usage"
      ? snapshot.windows
      : snapshot.windows.filter((window) => window.key === key);

  return windows.length > 0 && windows.every((window) => active.includes(window) && hasUsageCapacity(window));
}

/** Same session and policy at finish and at dispatch. Stop, rewind, archive and a provider change win. */
function recoverySource(sql: SqlClient.SqlClient, threadId: string, turnId: string) {
  return sql`
    SELECT u.*, ${quotaFailureTime(sql)} AS failed_at FROM turns u JOIN threads t ON t.id=u.thread_id
    WHERE u.thread_id=${threadId} AND u.id=${turnId} AND u.status='failed' AND u.trigger='user'
      AND u.started_at IS NOT NULL AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND u.goal_id IS NULL
      AND json_type(u.input,'$.shellCommand') IS NULL
      AND u.provider=t.provider AND u.provider_profile_id=coalesce(nullif(t.provider_profile_id,''),'native')
      AND u.provider_session_id=t.provider_thread_id AND t.provider_thread_id <> ''
      AND u.thread_permission_mode=coalesce(nullif(t.settings->>'permissionMode',''),'ASK')
      AND u.permission_mode=u.thread_permission_mode
      AND t.runtime='worker' AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
      AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL AND t.preparation_fingerprint IS NULL
      AND coalesce(t.settings->>'branchNote','')=''
      AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id=u.id AND c.kind='interruptTurn')
      AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.kind='unloadThread'
        AND (c.status IN ('pending','delivered') OR c.created_at >= u.started_at))
      AND NOT EXISTS (SELECT 1 FROM turns q WHERE q.thread_id=t.id AND q.ordinal>u.ordinal AND q.rewind_id IS NULL
        AND (q.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM worker_commands c
          WHERE c.turn_id=q.id AND c.kind='startTurn' AND c.status IN ('pending','delivered','completed'))))
  `;
}

/** Called under the ingest thread lock. Reserve one ordinary queue slot before prompts already waiting. */
export function queueQuotaRecovery(sql: SqlClient.SqlClient, threadId: string, turnId: string, code: string) {
  return Effect.gen(function* () {
    const failure = usageLimitFailure(code);

    if (!isSqlite(sql) || !failure) return [];
    const id = Bun.randomUUIDv7();

    const [inserted] = yield* sql<{ ordinal: number }>`
      INSERT INTO turns (id, thread_id, ordinal, trigger, resumes_turn_id, resume_reason, quota_wait_until,
        input, model, effort, service_tier, permission_mode, thread_permission_mode)
      SELECT ${id}, u.thread_id, (SELECT max(ordinal)+1 FROM turns WHERE thread_id=u.thread_id),
        'recovery', u.id, 'provider_quota', ${canonicalTime(new Date(failure.resetAt))},
        ${JSON.stringify({ text: "Continue" })}, u.model, u.effort, u.service_tier, u.permission_mode,
        u.thread_permission_mode
      FROM (${recoverySource(sql, threadId, turnId)}) u WHERE TRUE
      ON CONFLICT (resumes_turn_id) WHERE trigger='recovery' AND resume_reason='provider_quota' DO NOTHING
      RETURNING ordinal`;

    if (!inserted) return [];

    const queued = yield* sql<{ id: string }>`SELECT u.id FROM turns u
      WHERE u.thread_id=${threadId} AND u.id<>${id} AND u.status='queued' AND u.rewind_id IS NULL
        AND NOT ${sql.literal(DISPATCHED)} ORDER BY u.ordinal`;

    const ids = queued.map((turn) => turn.id);

    // Future slots keep the continuation after its source even if the user restored an older queue entry.
    if (ids.length) {
      yield* sql`UPDATE turns AS u SET ordinal=o.ordinal FROM (${queuePositions(
        sql,
        ids,
        ids.map((_, index) => inserted.ordinal + index + 1),
      )}) o WHERE u.thread_id=${threadId} AND u.id=o.id`;
    }

    return [id, ...ids];
  });
}

/** The current native plan on this worker. Ignore stale configuration and profiles backed by a proxy. */
export function profileQuotaReset(
  sql: SqlClient.SqlClient,
  thread: ThreadRow,
  now: number,
  model: string,
  failure?: ReturnType<typeof reportedFailure>,
) {
  return Effect.gen(function* () {
    const provider = providerOf(thread.provider);

    if (
      !isSqlite(sql) ||
      !thread.worker_id ||
      ![Provider.CODEX, Provider.CLAUDE, Provider.ANTIGRAVITY].includes(provider)
    )
      return 0;

    // Keep a confirmed hold in the same session if the account report is late or recovery was cancelled.
    const [last] = failure
      ? []
      : yield* sql<QuotaFailureRow>`SELECT u.error_code, ${quotaFailureTime(sql)} AS failed_at FROM turns u
          WHERE u.thread_id=${thread.id} AND u.provider_session_id=${thread.provider_thread_id}
            AND (u.started_at IS NOT NULL OR (u.provider='codex' AND u.status='failed'
              AND u.error_source='harness' AND u.error_code LIKE 'usage_limit:%'))
            AND u.provider=${thread.provider} AND u.provider_profile_id=${thread.provider_profile_id || "native"}
            AND u.rewind_id IS NULL AND (${provider !== Provider.ANTIGRAVITY} OR u.model=${model})
          ORDER BY u.ordinal DESC LIMIT 1`;

    const knownFailure = failure ?? reportedFailure(last, now);
    const knownReset = knownFailure && knownFailure.resetAt > now ? knownFailure.resetAt : 0;

    const [row] = yield* sql<{
      snapshot: string;
      observed_at: string;
    }>`SELECT u.snapshot,u.observed_at FROM provider_usage u
      JOIN workers w ON w.id=u.worker_id
      JOIN worker_configs c ON c.worker_id=w.id AND c.version=u.config_version
      JOIN provider_instances i ON i.id=u.profile_id AND i.harness=${thread.provider}
      LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
      WHERE u.worker_id=${thread.worker_id} AND u.provider=${provider} AND u.profile_id=${thread.provider_profile_id || "native"}
        AND (w.owner_user_id=${thread.owner_user_id} OR w.owner_user_id IS NULL) AND w.revoked_at IS NULL AND w.archived_at IS NULL
        AND (i.created_by=${thread.owner_user_id} OR i.created_by IS NULL)
        AND i.kind='native' AND i.proxy_id IS NULL AND a.proxy_id IS NULL AND coalesce(a.enabled,i.all_workers)`;

    if (!row) return knownReset;
    const snapshot = fromJsonString(ProviderUsageSnapshotSchema, row.snapshot, { ignoreUnknownFields: true });

    const renewed =
      knownFailure?.failedAt &&
      row.observed_at > knownFailure.failedAt &&
      failedWindowsRenewed(snapshot, provider, knownFailure.key, now);

    const retainedReset = renewed ? 0 : knownReset;

    if (snapshot.usingExtraUsage || snapshot.creditsAvailable || snapshot.unlimitedCredits) return retainedReset;
    const exhausted = exhaustedUsageWindows(snapshot, now);

    const relevant =
      provider !== Provider.ANTIGRAVITY || exhausted.length === activeUsageWindows(snapshot, now).length
        ? exhausted
        : exhausted.filter((window) => window.key === knownFailure?.key);

    return Math.max(retainedReset, ...relevant.map(resetMs).filter((time) => isUsageResetPlausible(time, now)));
  });
}

export function checkQuotaAdmission(thread: ThreadRow, turn: TurnRow, now: number, online: boolean) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      if (!isSqlite(sql) || turn.input.shellCommand !== undefined) return;
      const recovery = turn.resume_reason === "provider_quota";

      const [source] =
        recovery && turn.resumes_turn_id
          ? yield* sql<
              QuotaFailureRow & { provider_session_id: string }
            >`${recoverySource(sql, thread.id, turn.resumes_turn_id)}`
          : [];

      const failure = reportedFailure(source, now);

      if (recovery && (!failure || source?.provider_session_id !== turn.provider_session_id)) {
        yield* sql`UPDATE turns SET status='cancelled', completed_at=${databaseNow(sql)} WHERE id=${turn.id}`;

        return "cancelled";
      }

      const reset = yield* profileQuotaReset(sql, thread, now, turn.model || thread.settings.model || "", failure);

      if (reset > now || (recovery && !online)) {
        const until = canonicalTime(new Date(Math.max(reset, now)));
        yield* sql`UPDATE turns SET quota_wait_until=${until} WHERE id=${turn.id} AND quota_wait_until IS NOT ${until}`;

        return "waiting";
      }

      if (turn.quota_wait_until) yield* sql`UPDATE turns SET quota_wait_until=NULL WHERE id=${turn.id}`;

      return undefined;
    }),
  );
}
