import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import { turnRows } from "./turn-record.ts";
import { classifyFailure } from "@canopy/domain/failures";
import type { Harness } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "./errors.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { queuePositions, DISPATCHED, PENDING_PROVIDER_SWITCH, PREPARED_SWITCH } from "./turn-select.ts";

export type ProviderSwitchIntent = (
  | { requestDigest: string; worktreeSwitch?: never; audioRecovery?: never }
  | { worktreeSwitch: { permissionMode: string }; requestDigest?: never; audioRecovery?: never }
  | { audioRecovery: { permissionMode: string }; requestDigest?: never; worktreeSwitch?: never }
) & {
  provider: Harness;
  profileId: string;
  sourceProvider: Harness;
  sourceProfileId: string;
  sourceBindingId: string;
  sourceSessionId: string;
  continueTurnId: string;
};

export const sameSource = (thread: ThreadRow, intent: ProviderSwitchIntent) =>
  thread.provider === intent.sourceProvider &&
  (thread.provider_profile_id || "native") === intent.sourceProfileId &&
  (thread.provider_binding_id ?? "") === intent.sourceBindingId &&
  thread.provider_thread_id === intent.sourceSessionId;

export function switchTarget(
  thread: ThreadRow,
  intent: ProviderSwitchIntent,
  model: string,
  effort: string,
  tier: string,
) {
  return {
    ...thread,
    provider: intent.provider,
    provider_profile_id: intent.profileId,
    provider_thread_id: null,
    settings: { ...thread.settings, model, effort, serviceTier: tier },
  };
}

export function matchesQueuedProvider(current: ThreadRow, selection: TurnRow["input"]["providerSelection"]) {
  return (
    !selection ||
    (selection.bindingId === current.provider_binding_id &&
      selection.provider === current.provider &&
      selection.profileId === (current.provider_profile_id || "native"))
  );
}

export function queuedProviderSwitch(threadId: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql<
      Pick<TurnRow, "id" | "provider_switch" | "model" | "effort" | "service_tier">
    >`SELECT id,provider_switch,model,effort,service_tier FROM turns u WHERE u.thread_id=${threadId} AND ${sql.literal(PENDING_PROVIDER_SWITCH)} ORDER BY ordinal DESC LIMIT 1`.pipe(
      Effect.map(([row]) =>
        row && isSqlite(sql) && row.provider_switch
          ? { ...row, provider_switch: JSON.parse(String(row.provider_switch)) }
          : row,
      ),
    ),
  );
}

/** A new session on the same profile changes only the binding of already queued messages. */
export function rebindQueuedProvider(
  sql: SqlClient.SqlClient,
  thread: ThreadRow,
  intent: ProviderSwitchIntent,
  bindingId: string,
  sessionId: string,
) {
  return Effect.gen(function* () {
    const input = isSqlite(sql)
      ? sql`json_set(input,'$.providerSelection.bindingId',${bindingId})`
      : sql`jsonb_set(input,'{providerSelection,bindingId}',to_jsonb(${bindingId}::text))`;

    yield* sql`UPDATE turns SET input=${input},revision=revision+1
      WHERE thread_id=${thread.id} AND status='queued' AND rewind_id IS NULL
        AND input->'providerSelection'->>'bindingId'=${intent.sourceBindingId}
        AND input->'providerSelection'->>'provider'=${intent.provider}
        AND input->'providerSelection'->>'profileId'=${intent.profileId}`;

    // A profile change queued behind this message still expects the original session.
    // Advance only its matching source, keeping the owner's target and request digest.
    const pending = yield* queuedProviderSwitch(thread.id);

    if (!pending?.provider_switch?.requestDigest || !sameSource(thread, pending.provider_switch)) return;
    const updated = { ...pending.provider_switch, sourceBindingId: bindingId, sourceSessionId: sessionId };

    yield* sql`UPDATE turns SET provider_switch=${JSON.stringify(updated)},revision=revision+1
      WHERE thread_id=${thread.id} AND id=${pending.id}`;
  });
}

/** A continuation can reuse only an input already delivered in this owner's current, visible thread. */
export function limitContinuation(threadId: string, turnId: string) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const [source] = yield* sql<TurnRow>`SELECT u.* FROM turns u JOIN threads t ON t.id=u.thread_id
        WHERE u.thread_id=${threadId} AND u.id=${turnId} AND u.status='failed'
        AND u.rewind_id IS NULL AND u.withdrawn IS NULL
        AND u.provider_session_id IS NOT DISTINCT FROM t.provider_thread_id
        AND NOT EXISTS (SELECT 1 FROM turns later WHERE later.thread_id=t.id AND later.ordinal>u.ordinal
          AND later.rewind_id IS NULL AND (later.started_at IS NOT NULL OR later.status='running'
            OR EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id=later.id AND c.kind='startTurn'
              AND c.status IN ('pending','delivered','completed'))))`.pipe(turnRows(sql));

      if (!source || classifyFailure(source.error ?? "", source.error_code ?? "") !== "usage_limit")
        return yield* Effect.fail(new Invalid("Choose the latest turn that reached its usage limit."));

      const [progress] = yield* sql`SELECT 1 FROM thread_items WHERE thread_id=${threadId}
        AND turn_id=${turnId} AND type NOT IN ('user_message','model_change','reasoning') LIMIT 1`;

      const text = "Continue the interrupted task. Check the outcome of any unfinished action before repeating it.";

      const input: TurnRow["input"] =
        progress || source.trigger !== "user" || source.input.shellCommand !== undefined || !source.input.text
          ? { text, ...(source.input.attachments && { attachments: source.input.attachments }) }
          : { ...source.input, humanAuthored: false };

      delete input.providerSelection;

      return input;
    }),
  );
}

/** Move ahead of unsent messages, retaining every other turn's relative order. The thread is locked. */
export function prioritizeContinuation(
  sql: SqlClient.SqlClient,
  threadId: string,
  turnId: string,
  intent?: ProviderSwitchIntent,
) {
  return Effect.gen(function* () {
    const superseded =
      intent?.continueTurnId && isSqlite(sql)
        ? yield* sql<{ id: string }>`UPDATE turns AS u SET status='cancelled', completed_at=${databaseNow(sql)}
        WHERE u.thread_id=${threadId} AND u.status='queued' AND u.trigger='recovery'
          AND u.resume_reason='provider_quota' AND u.resumes_turn_id=${intent.continueTurnId}
          AND NOT ${sql.literal(DISPATCHED)} RETURNING id`
        : [];

    const rows = yield* sql<{ id: string; ordinal: number }>`
      SELECT u.id,u.ordinal FROM turns u WHERE u.thread_id=${threadId} AND u.status='queued'
        AND u.rewind_id IS NULL AND NOT ${sql.literal(DISPATCHED)} AND NOT ${sql.literal(PREPARED_SWITCH)} ORDER BY u.ordinal`;

    if (rows.length < 2) return superseded.map((turn) => turn.id);
    const rebound = rows.filter((row) => row.id !== turnId).map((row) => row.id);
    const ids = [turnId, ...rebound];
    yield* sql`UPDATE turns SET ordinal=-ordinal WHERE thread_id=${threadId} AND id IN (${uuidSet(sql, ids)})`;

    const binding =
      intent && JSON.stringify({ provider: intent.provider, profileId: intent.profileId, bindingId: turnId });

    const selection = !binding
      ? sql`u.input`
      : isSqlite(sql)
        ? sql`json_set(u.input,'$.providerSelection',json(${binding}))`
        : sql`jsonb_set(u.input,'{providerSelection}',${binding}::jsonb)`;

    yield* sql`UPDATE turns AS u SET ordinal=o.ordinal, revision=u.revision + CASE WHEN u.id=${turnId} THEN 0 ELSE 1 END, input=CASE WHEN u.id=${turnId} THEN u.input ELSE ${selection} END
      FROM (${queuePositions(
        sql,
        ids,
        rows.map((row) => row.ordinal),
      )}) AS o WHERE u.thread_id=${threadId} AND u.id=o.id`;

    return [...superseded.map((turn) => turn.id), ...rebound];
  });
}
