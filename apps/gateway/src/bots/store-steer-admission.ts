import { isSqlite } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { activeChannelTurn, lockChannelAccount } from "../messengers/conversation-access.ts";
import { lockModuleAdmission } from "../store/module-access.ts";
import { BotStore } from "./store.ts";

export interface SteerTarget {
  owner: string;
  workerId: string;
  botId: string;
  turnId: string;
}

/**
 * Admit a steer to a running harness turn: the module stays connected, the worker still runs the turn and a
 * channel turn is still active outside channel context. `admit` runs inside the same transaction.
 */
export function admitBotSteer<A>({ owner, workerId, botId, turnId }: SteerTarget, admit: () => A | undefined) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* lockModuleAdmission(sql, owner);

        if (!(yield* BotStore.use((s) => s.harnessAuthorized(owner, workerId, botId, turnId)))) return undefined;

        const [turn] = yield* sql<{ conversation_id: string | null }>`
            SELECT conversation_id FROM bot_turns WHERE id=${turnId}`;

        if (turn?.conversation_id) {
          yield* lockChannelAccount(sql, turn.conversation_id);

          if (!(yield* activeChannelTurn(sql, turnId))) return undefined;

          const context =
            yield* sql`SELECT 1 FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id
              WHERE c.id=${turn.conversation_id} AND r.channel_context AND ${isSqlite(sql) ? sql`c.channel_id IN (SELECT value FROM json_each(r.channel_ids))` : sql`c.channel_id=ANY(r.channel_ids)`}`;

          if (context.length) return undefined;
        }

        return admit();
      }),
    );
  });
}
