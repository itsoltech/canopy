import { withSqliteContext } from "@canopy/db/sqlite-client";
import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { turnRows } from "./turn-record.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { CommandResultSchema, CommandSchema, type Command, type CommandResult } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain/failures";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore } from "./store.ts";
import { sameSource, switchTarget, type ProviderSwitchIntent } from "./provider-switch-intent.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { switchNativeGoal, settleFailedGoalSwitch } from "./goal-provider-switch.ts";
import { changedWorktree } from "./worktree-session.ts";
import { sourceContextPending } from "./provider-context-delivery.ts";

interface SwitchRow {
  id: string;
  source_provider: string;
  target_provider: string;
  target_profile_id: string;
}

function reusableTarget(sql: SqlClient.SqlClient, threadId: string, intent: ProviderSwitchIntent) {
  const bindingId = isSqlite(sql)
    ? sql`nullif(leaving.provider_switch->>'sourceBindingId','')`
    : sql`nullif(leaving.provider_switch->>'sourceBindingId','')::uuid`;

  const family = (transfer: "x" | "moved") =>
    isSqlite(sql)
      ? sql`EXISTS (SELECT 1 FROM thread_transfers_committed_family f WHERE f.id=${sql.literal(transfer)}.id AND f.value=s.thread_id)`
      : sql`s.thread_id=ANY(${sql.literal(transfer)}.family)`;

  return sql<{
    source_session_id: string;
    through_seq: string;
  }>`SELECT s.source_session_id,CAST(s.through_seq AS TEXT) AS through_seq
    FROM thread_provider_switches s JOIN turns leaving ON leaving.id=s.id AND leaving.rewind_id IS NULL
    LEFT JOIN thread_provider_switches incoming ON incoming.id=${bindingId}
    LEFT JOIN turns entering ON entering.id=incoming.id
    LEFT JOIN turns receipt ON receipt.id=incoming.context_turn_id
    WHERE s.thread_id=${threadId} AND s.state='completed'
      AND s.source_provider=${intent.provider} AND s.source_profile_id=${intent.profileId}
      AND (nullif(leaving.provider_switch->>'sourceBindingId','') IS NULL
        OR (incoming.context_delivered AND entering.rewind_id IS NULL AND receipt.rewind_id IS NULL)
        OR EXISTS (SELECT 1 FROM thread_transfers x WHERE x.id=${bindingId}
          AND ${family("x")} AND x.state IN ('committed','done'))
        OR EXISTS (SELECT 1 FROM computer_move_files f WHERE f.token=${bindingId}
          AND f.sessions->CAST(s.thread_id AS TEXT)->>'providerBindingId'=CAST(f.token AS TEXT)
          AND f.sessions->CAST(s.thread_id AS TEXT)->>'providerThreadId'=s.source_session_id
          AND f.state IN ('staged','kept','done')))
      AND NOT EXISTS (SELECT 1 FROM thread_transfers moved WHERE ${family("moved")}
        AND moved.state IN ('committed','done') AND moved.created_at>=s.created_at)
      AND (${intent.provider !== "grok"} OR NOT EXISTS (SELECT 1 FROM turns moved WHERE moved.thread_id=s.thread_id
        AND moved.worktree_switch_source_cwd IS NOT NULL AND moved.rewind_id IS NULL
        AND (moved.first_seq>s.through_seq OR (moved.provider=s.source_provider AND moved.provider_session_id=s.source_session_id))))
      AND NOT EXISTS (SELECT 1 FROM thread_rewinds r WHERE r.thread_id=s.thread_id AND
        (r.completed_seq>s.through_seq OR r.restored_seq>s.through_seq))
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=s.thread_id AND u.rewind_id IS NOT NULL
        AND u.provider_session_id=s.source_session_id)
    ORDER BY s.created_at DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]));
}

function blocked(thread: ThreadRow, intent: ProviderSwitchIntent) {
  if (!sameSource(thread, intent)) return "The thread's agent changed before this message reached the queue head.";

  if (thread.has_pending_requests) return "Resolve the thread's pending requests before switching agents.";

  if (Number(thread.background_tasks)) return "Stop the thread's running background tasks before switching agents.";

  return undefined;
}

/** Called under whileHead. Only a completed prepare for this turn can release its StartTurn. */
export function prepareProviderSwitch(thread: ThreadRow, turn: TurnRow, intent: ProviderSwitchIntent) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* GatewayStore;
    const [row] = yield* sql<{ state: string }>`SELECT state FROM thread_provider_switches WHERE id=${turn.id}`;

    if (row?.state === "completed") return { ready: true } as const;

    if (row) return { ready: false } as const;

    const [pending] = yield* sql`SELECT 1 FROM worker_commands WHERE thread_id=${thread.id}
      AND kind IN ('setGoal','steerTurn','interruptTurn','createThread','rewindThread')
      AND status IN ('pending','delivered') AND expires_at>${databaseNow(sql)} LIMIT 1`;

    if (pending) return { ready: false } as const;
    const error = blocked(thread, intent);

    if (error) {
      yield* store.failTurn(turn.id, error, "platform", "PROVIDER_SWITCH_BLOCKED");

      return { error } as const;
    }

    // Different ACP profiles can run unrelated programs with independent session ID namespaces.
    const fresh =
      intent.worktreeSwitch ||
      intent.provider === "acp" ||
      intent.provider === "antigravity" ||
      (intent.provider === "grok" &&
        isSqlite(sql) &&
        (yield* changedWorktree(sql, thread.id, thread.provider_binding_id ?? null)).length > 0);

    const currentSession = !fresh && intent.provider === thread.provider;

    const previous = currentSession || fresh ? undefined : yield* reusableTarget(sql, thread.id, intent);

    const source = store.threadSpec(thread);

    // A same-provider switch prefers the current full session, including work done since the earlier profile was left.
    const reusable =
      previous?.source_session_id ??
      (currentSession && !(yield* sourceContextPending(sql, thread.id)) ? source.providerThreadId : "");

    const target = store.threadSpec(
      intent.worktreeSwitch
        ? {
            ...thread,
            provider_thread_id: null,
            settings: {
              ...thread.settings,
              model: turn.model || thread.settings.model || "",
              permissionMode: intent.worktreeSwitch.permissionMode,
            },
          }
        : switchTarget(thread, intent, turn.model ?? "", turn.effort ?? "", turn.service_tier ?? ""),
    );

    target.providerBindingId = turn.id;

    const command = yield* store.enqueueCommand({
      workerId: thread.worker_id!,
      threadId: thread.id,
      turnId: turn.id,
      ttlSeconds: 86400,
      command: create(CommandSchema, {
        kind: {
          case: "prepareThreadProvider",
          value: {
            operationId: turn.id,
            source,
            target,
            reusableProviderThreadId: reusable,
            allowNative: Boolean(reusable),
          },
        },
      }),
    });

    yield* sql`INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_profile_id,source_session_id,
      target_provider,target_profile_id,through_seq,context_after_seq) VALUES (${turn.id},${thread.id},${command.commandId},
      ${thread.provider},${intent.sourceProfileId},${source.providerThreadId},${intent.provider},${intent.profileId},(SELECT last_seq FROM threads WHERE id=${thread.id}),${previous?.through_seq ?? 0})`;

    return { command } as const;
  });
}

type PrepareCommand = Extract<Command["kind"], { case: "prepareThreadProvider" }>["value"];

export function completeProviderSwitch(
  commandId: string,
  prepare: PrepareCommand,
  result: CommandResult,
  scope: { owner: string; workerId: string },
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const source = prepare.source;
    const target = prepare.target;

    if (!source || !target) return;

    const [thread] =
      yield* sql<ThreadRow>`SELECT * FROM threads WHERE id=${source.threadId} AND owner_user_id=${scope.owner} AND worker_id=${scope.workerId} ${rowLock(sql)}`;

    const [row] =
      yield* sql<SwitchRow>`SELECT id,source_provider,target_provider,target_profile_id FROM thread_provider_switches WHERE id=${prepare.operationId}
      AND thread_id=${source.threadId} AND command_id=${commandId} AND state='preparing' ${rowLock(sql)}`;

    if (!row || !thread) return;
    const [turn] = yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${row.id}`.pipe(turnRows(sql));

    if (!turn) return;
    const intent = turn.provider_switch;
    const ready = result.preparedThreadProvider;

    const ok = Boolean(
      result.ok &&
      ready?.providerThreadId &&
      intent &&
      sameSource(thread, intent) &&
      source.providerBindingId === intent.sourceBindingId &&
      target.providerBindingId === row.id &&
      !thread.deleted_at &&
      !thread.archived_at &&
      !thread.transfer_pending_id &&
      !thread.rewind_pending_id &&
      turn.status === "queued" &&
      !turn.rewind_id &&
      source.cwd === thread.cwd &&
      (!ready.resumed || (prepare.allowNative && Boolean(prepare.reusableProviderThreadId))),
    );

    const error = ok
      ? ""
      : safeFailureDetail(
          result.errorMessage || result.errorCode || "The prepared session no longer matches this thread.",
        );

    const store = yield* GatewayStore;

    if (!(yield* store.commandDone(commandId, ok, toJson(CommandResultSchema, result)))) return;

    if (ok && ready) {
      yield* sql`UPDATE thread_provider_switches SET state='completed',target_session_id=${ready.providerThreadId},native=${ready.resumed},
        through_seq=(SELECT last_seq FROM threads WHERE id=${thread.id}),context_after_seq=CASE WHEN ${ready.resumed} THEN context_after_seq ELSE 0 END,
        context_delivered=${ready.resumed && row.source_provider === row.target_provider} WHERE id=${row.id}`;

      const settings = JSON.stringify(
        intent?.worktreeSwitch
          ? {}
          : {
              model: turn.model ?? "",
              effort: turn.effort ?? "",
              serviceTier: turn.service_tier ?? "",
            },
      );

      const update = sql`UPDATE threads SET provider_binding_id=${row.id},provider=${row.target_provider},provider_profile_id=nullif(${row.target_profile_id},'native'),
        provider_thread_id=${ready.providerThreadId},context_usage=NULL,settings=${isSqlite(sql) ? sql`json_patch(settings,${settings})` : sql`settings || ${settings}::jsonb`}
        WHERE id=${thread.id}`;

      if (isSqlite(sql)) yield* withSqliteContext(sql, "canopy.thread_provider_switch", row.id, update);
      else {
        yield* sql`SELECT set_config('canopy.thread_provider_switch',${row.id},true)`;
        yield* update;
      }

      if (intent?.worktreeSwitch) {
        // Follow-ups queued during an earlier profile change can still name that same profile's old binding.
        yield* sql`UPDATE turns SET input=json_set(input,'$.providerSelection.bindingId',${row.id}),revision=revision+1
          WHERE thread_id=${thread.id} AND status='queued' AND rewind_id IS NULL
            AND input->>'$.providerSelection.bindingId'=${intent.sourceBindingId}
            AND input->>'$.providerSelection.provider'=${intent.provider}
            AND input->>'$.providerSelection.profileId'=${intent.profileId}`;
      } else yield* switchNativeGoal(sql, thread, row, ready.providerThreadId);
    } else {
      yield* settleFailedGoalSwitch(sql, thread.id);
      yield* store.failTurn(row.id, error, "platform", result.errorCode || "PROVIDER_SWITCH_FAILED");
      yield* sql`UPDATE thread_provider_switches SET state='failed',error=${error} WHERE id=${row.id}`;
    }

    return { threadId: thread.id, turnId: row.id, ok };
  });
}
