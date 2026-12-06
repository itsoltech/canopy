import { databaseNow } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { trustedBotRun } from "./trusted-bot-run.ts";
import { sharedBotTurn } from "./shared-origin.ts";
import type { BotTurn } from "../bots/types.ts";
import { Invalid } from "../store/errors.ts";
import { ownerModule } from "../store/module-access.ts";

/** Enforce the live bot, owner, lease and conversation provenance again at the point of use. */
export function requireMessagingTurn(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return sql<{
    owner_access: boolean;
    shared: boolean;
  }>`SELECT ${trustedBotRun(sql)} AS owner_access, ${sharedBotTurn(sql)} AS shared
    FROM bot_turns t JOIN bots b ON b.id=t.bot_id
    WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND b.owner_user_id=${owner}
      AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
      AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND ${ownerModule(sql, owner, "bots")}`.pipe(
    Effect.flatMap(([row]) =>
      row?.owner_access || row?.shared
        ? Effect.succeed(Boolean(row.owner_access))
        : Effect.fail(new Invalid("This tool requires an active conversation with this bot.")),
    ),
  );
}
