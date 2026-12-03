import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { callRows, rowLock } from "./storage.ts";
import { Invalid, RequestExpired } from "../store/errors.ts";
import type { BotCore } from "./store-queue.ts";
import type { BotTurn, StoredCall, ToolResult } from "./types.ts";
import { authorizeThreadAction } from "./thread-access.ts";
import { checkBotProjectMutation } from "./project-targets.ts";
import { activeChannelTurn, lockChannelAccount } from "../messengers/conversation-access.ts";
import { SLACK_SUBSCRIPTION_POST_TOOL } from "../messengers/direct-slack-post.ts";
import { DISCORD_SUBSCRIPTION_POST_TOOL } from "../messengers/discord-text.ts";
import { TELEGRAM_SUBSCRIPTION_POST_TOOL } from "../messengers/telegram-text.ts";
import { recordDirectPost } from "../messengers/store-activity.ts";

function requireWaitingHarness(sql: SqlClient.SqlClient, turnId: string) {
  return Effect.gen(function* () {
    const ended = yield* sql`SELECT turn_id FROM bot_harness_turns WHERE turn_id = ${turnId} AND outcome IS NOT NULL`;

    if (ended.length) return yield* Effect.fail(new RequestExpired());
  });
}

function requireExternalSource(sql: SqlClient.SqlClient, turn: BotTurn) {
  return Effect.gen(function* () {
    if (!turn.conversation_id) return;
    yield* lockChannelAccount(sql, turn.conversation_id);

    if (!(yield* activeChannelTurn(sql, turn.id)))
      return yield* Effect.fail(new Invalid("External conversation is unavailable"));
  });
}

function admitPlatformAction(
  sql: SqlClient.SqlClient,
  core: BotCore,
  turn: BotTurn,
  call: StoredCall,
  projectScope?: readonly string[],
  owner?: string,
) {
  return Effect.gen(function* () {
    yield* authorizeThreadAction(sql, turn.bot_id, call);
    yield* core.fenced(turn, owner);
    yield* checkBotProjectMutation(sql, turn, call, projectScope);
  });
}

function saveRemoteResult(
  sql: SqlClient.SqlClient,
  core: BotCore,
  turn: BotTurn,
  call: StoredCall,
  result: ToolResult,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* core.fenced(turn);
      // A platform action may have committed before its post-commit dispatch failed.
      // Its durable result wins over a later transport error or stale executor result.
      yield* sql`UPDATE bot_tool_calls SET status = 'completed', result = ${JSON.stringify(result)} WHERE id = ${call.id} AND turn_id = ${turn.id} AND status NOT IN ('completed','interrupted')`;

      if (
        call.tool.source === "platform" &&
        [SLACK_SUBSCRIPTION_POST_TOOL, DISCORD_SUBSCRIPTION_POST_TOOL, TELEGRAM_SUBSCRIPTION_POST_TOOL].includes(
          call.tool.name,
        )
      )
        yield* recordDirectPost(sql, turn.id, call.id);

      return (yield* sql<StoredCall>`SELECT * FROM bot_tool_calls WHERE id = ${call.id} AND turn_id = ${turn.id}`.pipe(
        callRows(sql),
      ))[0]!.result;
    }),
  );
}

function markRemoteCall(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall, linked: boolean) {
  return Effect.gen(function* () {
    const started = yield* sql`UPDATE bot_tool_calls SET status = 'running', linked_remote = ${linked}
        WHERE id = ${call.id} AND turn_id = ${turn.id} AND status = 'pending' RETURNING id`;

    if (!started.length) return yield* Effect.fail(new RequestExpired());
  });
}

function startRemoteCall(
  sql: SqlClient.SqlClient,
  core: BotCore,
  turn: BotTurn,
  call: StoredCall,
  linked: boolean,
  projectScope?: readonly string[],
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* admitPlatformAction(sql, core, turn, call, projectScope);
      yield* requireExternalSource(sql, turn);
      yield* requireWaitingHarness(sql, turn.id);

      yield* markRemoteCall(sql, turn, call, linked);
    }),
  );
}

/** A remote effect or paid generation may already have happened before a crash. */
export function interruptRemoteCalls(sql: SqlClient.SqlClient, turnId: string) {
  return sql`UPDATE bot_tool_calls SET status='interrupted',
    result='{"error":"interrupted: gateway restarted during remote call; outcome unknown; do not retry without user confirmation"}'
    WHERE turn_id=${turnId} AND status='running'
      AND (tool->>'source'='mcp' OR linked_remote
        OR (tool->>'source'='platform' AND tool->>'name' IN ('write_file', 'delete_file', 'preview_skill', ${SLACK_SUBSCRIPTION_POST_TOOL}, ${TELEGRAM_SUBSCRIPTION_POST_TOOL}, ${DISCORD_SUBSCRIPTION_POST_TOOL})))`;
}

export function platformActions(sql: SqlClient.SqlClient, core: BotCore) {
  // Both phases lock and authorize in the same order. Only a terminal receipt can skip execution.
  const checkAction = <A>(turn: BotTurn, call: StoredCall, owner?: string) =>
    Effect.gen(function* () {
      yield* admitPlatformAction(sql, core, turn, call, undefined, owner);

      const [saved] = yield* sql<StoredCall>`SELECT * FROM bot_tool_calls WHERE id=${call.id}
        AND turn_id=${turn.id} ${rowLock(sql)}`.pipe(callRows(sql));

      if (!saved) return yield* Effect.fail(new RequestExpired());

      if (saved.status === "completed" || saved.status === "interrupted") {
        // SAFETY: this receipt belongs to the same turn and planned call as the typed executor.
        return { result: saved.result as A };
      }

      yield* requireWaitingHarness(sql, turn.id);
      yield* requireExternalSource(sql, turn);

      return undefined;
    });

  return {
    admitWorkerAction: <A>(turn: BotTurn, call: StoredCall, owner: string) =>
      Effect.gen(function* () {
        const saved = yield* checkAction<A>(turn, call, owner);

        if (!saved && (call.tool.name === "write_file" || call.tool.name === "delete_file"))
          yield* markRemoteCall(sql, turn, call, false);

        return saved;
      }),
    action: <A, E, R>(turn: BotTurn, call: StoredCall, effect: Effect.Effect<A, E, R>, owner?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const saved = yield* checkAction<A>(turn, call, owner);

          if (saved) return saved.result;
          const result = yield* effect;
          yield* sql`UPDATE bot_tool_calls SET status='completed', result=${JSON.stringify(result ?? null)}
            WHERE id=${call.id} AND turn_id=${turn.id}`;

          return result;
        }),
      ),
    remoteStarted: (turn: BotTurn, call: StoredCall, linked = false, projectScope?: readonly string[]) =>
      startRemoteCall(sql, core, turn, call, linked, projectScope),
    remoteResult: (turn: BotTurn, call: StoredCall, result: ToolResult) =>
      saveRemoteResult(sql, core, turn, call, result),
  };
}
