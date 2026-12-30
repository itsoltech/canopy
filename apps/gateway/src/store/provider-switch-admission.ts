import { withSqliteContext } from "@canopy/db/sqlite-client";
import { combinedAudioLimit } from "@canopy/domain/failures";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { requireAcpInstance } from "./acp-instances.ts";
import type { ProviderSwitchIntent } from "./provider-switch-intent.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";
import { changedWorktree, usesAcp } from "./worktree-session.ts";

/** Codex replays the rejected audio even on a text-only turn. Read the last visible
 * native outcome, including failures recorded before the gateway was updated. */
export function rejectedAudioSession(sql: SqlClient.SqlClient, threadId: string, session: string) {
  return sql<Pick<TurnRow, "status" | "error_source" | "error">>`
    SELECT status,error_source,error FROM turns
    WHERE thread_id=${threadId} AND provider='codex' AND provider_session_id=${session}
      AND status IN ('completed','failed','interrupted') AND last_seq IS NOT NULL
      AND rewind_id IS NULL AND withdrawn IS NULL
    ORDER BY last_seq DESC LIMIT 1`.pipe(
    Effect.map(
      ([end]) => end?.status === "failed" && end.error_source === "harness" && combinedAudioLimit(end.error ?? ""),
    ),
  );
}

/** Under whileHead. Let the next admission prepare a fresh session before sending any input. */
export function queueFreshSession(thread: ThreadRow, turn: TurnRow, permissionMode: string) {
  const { provider, provider_thread_id: session } = thread;

  if (turn.provider_switch || !session || (provider !== "codex" && !usesAcp(provider))) return Effect.succeed(false);

  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      if (provider === "codex") {
        // Browser-only sessions accept text only. For older workers, let dispatch
        // refuse the prepare command instead of sending the rejected audio again.
        if (thread.settings.browserOnly || !(yield* rejectedAudioSession(sql, thread.id, session))) return false;
      } else if (!isSqlite(sql) || !(yield* changedWorktree(sql, thread.id, thread.provider_binding_id ?? null)).length)
        return false;

      const profileId = thread.provider_profile_id || "native";

      const intent: ProviderSwitchIntent = {
        ...(provider === "codex" ? { audioRecovery: { permissionMode } } : { worktreeSwitch: { permissionMode } }),
        provider,
        profileId,
        sourceProvider: provider,
        sourceProfileId: profileId,
        sourceSessionId: session,
        sourceBindingId: thread.provider_binding_id ?? "",
        continueTurnId: "",
      };

      yield* sql`UPDATE turns SET provider_switch=${JSON.stringify(intent)}, revision=revision+1
        WHERE id=${turn.id} AND thread_id=${thread.id} AND provider_switch IS NULL`;

      return true;
    }),
  );
}

export function checkAcpSwitchInstance(owner: string, worker: string | null, profileId: string) {
  return SqlClient.SqlClient.use((sql) => requireAcpInstance(sql, owner, worker, profileId));
}

export function journalAcknowledged(workerId: string, journalId: string, threadId: string, through: bigint) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT 1 FROM worker_journal_cursors
      WHERE worker_id=${workerId} AND journal_id=${journalId}
      AND thread_id=${threadId} AND acked_seq>=${through}`.pipe(Effect.map((rows) => rows.length > 0));
  });
}

export function withProviderSwitchStart<A, E, R>(turnId: string, enqueue: Effect.Effect<A, E, R>) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* isSqlite(sql)
      ? withSqliteContext(sql, "canopy.provider_switch_start", turnId, enqueue)
      : Effect.andThen(sql`SELECT set_config('canopy.provider_switch_start',${turnId},true)`, enqueue);
  });
}
