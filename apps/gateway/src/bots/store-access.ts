import { currentOwnerAccess, lostContext } from "../messengers/run-context-grant.ts";
import { jsonObjectFunction, turnRows, botRows, rowLock, databaseNow, uuidSet } from "./storage.ts";
import { create } from "@bufbuild/protobuf";
import { bots, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import { connectorStore } from "../connectors/store.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { fenceBotWorkerCommands } from "../store/module-worker-commands.ts";
import { decryptSecret } from "@canopy/db/secrets";
import { Invalid, NotFound } from "../store/store.ts";
import { stoppedRoutineActivity } from "./routine-activity.ts";
import { handoffStore } from "./handoffs.ts";
import type { BotRow, BotTurn, McpConnection } from "./types.ts";
import { botSelect } from "./store-views.ts";

/** Ownership, liveness and lease checks every bot operation starts from, and the bot's MCP connections. */
export function botAccess(sql: SqlClient.SqlClient, key: Buffer) {
  const handoffs = handoffStore(sql);

  const connections = connectorStore(sql, key);

  const owned = (user: string, id: string, lock = false) =>
    sql<BotRow>`SELECT ${botSelect(sql)} FROM bots b WHERE b.id=${id} AND b.owner_user_id=${user}
      AND b.deleted_at IS NULL ${lock ? rowLock(sql, sql`FOR UPDATE OF b`) : sql``}`
      .pipe(botRows(sql))
      .pipe(Effect.flatMap((rows) => (rows[0] ? Effect.succeed(rows[0]) : Effect.fail(new NotFound("bot not found")))));

  const changed = (id: string) =>
    sql`UPDATE bots SET revision = revision + 1, updated_at = ${databaseNow(sql)} WHERE id = ${id}`;

  const requireEnabled = (user: string) =>
    lockedOwnerModule(sql, user, "bots").pipe(
      Effect.flatMap((enabled) => (enabled ? Effect.void : Effect.fail(new Invalid(moduleDisabledMessage("bots"))))),
    );

  const active = (user: string, id: string, lock = false) =>
    owned(user, id, lock).pipe(
      Effect.flatMap((row) =>
        row.archived_at
          ? Effect.fail(new Invalid("this bot is archived; unarchive it first"))
          : // Frozen for a move to another computer (docs/linked-computers.md, stage 8): nothing new starts here.
            row.moved_to
            ? Effect.fail(new Invalid("this bot is moving to another computer"))
            : Effect.succeed(row),
      ),
    );

  const stopTurns = (user: string, id: string, reason: string) =>
    Effect.gen(function* () {
      const workers = yield* fenceBotWorkerCommands(sql, user, id);
      yield* sql`UPDATE bot_harness_turns SET outcome = ${TurnOutcome.INTERRUPTED}, source = ${TurnEndSource.SYSTEM},
        reason = ${reason}, finished_at = ${databaseNow(sql)} WHERE bot_id = ${id} AND outcome IS NULL`;

      const stopped = yield* sql<{
        id: string;
      }>`UPDATE bot_turns SET status = 'interrupted', finished_at = ${databaseNow(sql)}, lease_token = NULL, lease_until = NULL WHERE bot_id = ${id} AND status IN ('queued','running','waiting') RETURNING id`;

      yield* stoppedRoutineActivity(
        sql,
        stopped.map((turn) => turn.id),
      );
      yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)} WHERE bot_id = ${id} AND status = 'pending'`;
      yield* sql`UPDATE bot_thread_watches SET delivered = true WHERE bot_id = ${id} AND NOT delivered`;
      yield* sql`UPDATE bot_tool_calls SET status = 'interrupted', result = ${jsonObjectFunction(sql)}('error',
        CASE WHEN status = 'running' THEN 'Interrupted during execution. The outcome is unknown. Ask before retrying.' ELSE CAST(${reason} AS TEXT) END)
        WHERE turn_id IN (${uuidSet(
          sql,
          stopped.map((turn) => turn.id),
        )}) AND status IN ('pending','running')`;

      return workers;
    });

  const lease = (turn: BotTurn, expectedOwner?: string) =>
    Effect.gen(function* () {
      const owner = (yield* sql<{
        owner_user_id: string;
      }>`SELECT owner_user_id FROM bots WHERE id=${turn.bot_id}`)[0];

      if (!owner || (expectedOwner !== undefined && owner.owner_user_id !== expectedOwner))
        return yield* Effect.fail(new Invalid("bot lease lost"));
      yield* requireEnabled(owner.owner_user_id);

      // Lifecycle operations and claim() lock bot -> turn. Writers must use that order too,
      // so an archive cannot deadlock with a checkpoint, self-edit or finishing response.
      const bot =
        yield* sql`SELECT id FROM bots WHERE id = ${turn.bot_id} AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL ${rowLock(sql)}`;

      if (!bot.length) return yield* Effect.fail(new Invalid("bot lease lost"));

      const rows =
        yield* sql<BotTurn>`SELECT *, CAST(slack_context_epoch AS TEXT) AS slack_context_epoch FROM bot_turns WHERE id = ${turn.id} AND lease_token = ${turn.lease_token}
      AND bot_id = ${turn.bot_id} AND status = 'running' AND lease_until > ${databaseNow(sql)} ${rowLock(sql)}`.pipe(
          turnRows(sql),
        );

      return rows[0] ?? (yield* Effect.fail(new Invalid("bot lease lost")));
    });

  const fenced = (turn: BotTurn, expectedOwner?: string) =>
    Effect.gen(function* () {
      const live = yield* lease(turn, expectedOwner);

      if (live.ownerContext && !(yield* currentOwnerAccess(sql, turn.id))) return yield* Effect.fail(lostContext());

      return live;
    });

  const secret = (user: string, id: string) =>
    sql<{
      ciphertext: Uint8Array;
    }>`SELECT ciphertext FROM secrets WHERE id = ${id} AND (owner_user_id = ${user} OR owner_user_id IS NULL)`.pipe(
      Effect.flatMap((r) =>
        r[0] ? Effect.succeed(decryptSecret(key, r[0].ciphertext)) : Effect.fail(new NotFound("secret not found")),
      ),
    );

  const server = (user: string, id: string) => connections.owned(user, id);

  const resolvedServer = (user: string, id: string) =>
    Effect.gen(function* () {
      const row = yield* server(user, id);
      const value = yield* connections.credentials(row);

      return { ...row, enabled: row.status === "connected", headers: value.headers ?? {} } satisfies McpConnection;
    });

  const servers = (user: string) =>
    Effect.gen(function* () {
      const accounts = yield* connections.views(yield* connections.list(user, { connectorType: "custom" }, true));

      return accounts.map((account) =>
        create(bots.BotMcpServerSchema, {
          id: account.id,
          name: account.name,
          url: account.url,
          transport: account.transport,
          enabled: account.status === "connected",
          headerNames: account.headerNames,
          botIds: account.botIds,
        }),
      );
    });

  return {
    requireEnabled,
    handoffs,
    connections,
    owned,
    changed,
    active,
    stopTurns,
    fenced,
    lease,
    secret,
    server,
    resolvedServer,
    servers,
  };
}

export type BotAccess = ReturnType<typeof botAccess>;
