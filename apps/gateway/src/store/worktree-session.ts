import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queueTurn } from "./agent-bus-queries.ts";
import type { ProviderSwitchIntent } from "./provider-switch-intent.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";

export function usesAcp(provider: string) {
  return provider === "grok" || provider === "antigravity" || provider === "acp";
}

// A completed preparation freezes through_seq before its first StartTurn. The source turn's
// first_seq marks a committed directory change even if the worker later loses that turn.
export function changedWorktree(sql: SqlClient.SqlClient, threadId: string, bindingId: string | null) {
  return sql`SELECT 1 FROM turns moved WHERE moved.thread_id=${threadId}
    AND moved.worktree_switch_source_cwd IS NOT NULL AND moved.rewind_id IS NULL
    AND moved.first_seq>coalesce((SELECT through_seq FROM thread_provider_switches
      WHERE thread_id=${threadId} AND id=${bindingId} AND state='completed'),0) LIMIT 1`;
}

/** Under whileHead. Let the next admission prepare a fresh session before sending any input. */
export function queueWorktreeSession(thread: ThreadRow, turn: TurnRow, permissionMode: string) {
  const { provider, provider_thread_id: session } = thread;

  if (turn.provider_switch || !usesAcp(provider) || !session) return Effect.succeed(false);

  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      if (!isSqlite(sql) || !(yield* changedWorktree(sql, thread.id, thread.provider_binding_id ?? null)).length)
        return false;

      const profileId = thread.provider_profile_id || "native";

      const intent: ProviderSwitchIntent = {
        worktreeSwitch: { permissionMode },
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

/** A continuation keeps the model selected for the source turn, including per-message overrides. */
export function queueWorktreeContinuation(
  sql: SqlClient.SqlClient,
  turnId: string,
  request: Parameters<typeof queueTurn>[1],
) {
  return Effect.gen(function* () {
    const next = yield* queueTurn(sql, request);

    yield* sql`UPDATE turns SET (model,effort,service_tier)=(
      SELECT model,effort,service_tier FROM turns WHERE id=${turnId} AND thread_id=${request.threadId})
      WHERE id=${next.id} AND NOT EXISTS (SELECT 1 FROM turns q WHERE q.thread_id=${request.threadId}
        AND q.status='queued' AND q.provider_switch IS NOT NULL AND q.rewind_id IS NULL)`;

    return next.id;
  });
}
