import { databaseNow } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import type { BotTurn } from "../bots/types.ts";
import { ownerModule } from "../store/module-access.ts";
import { trustedBotRun } from "./trusted-bot-run.ts";

export { ownerBotInput } from "./owner-input.ts";

/** Administration needs a run authorized by the owner and the live turn's lease. */
export function requireOwnerBotTurn(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: Pick<BotTurn, "id" | "bot_id" | "lease_token">,
) {
  return sql`SELECT t.id FROM bot_turns t JOIN bots b ON b.id=t.bot_id
      WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND b.owner_user_id=${owner}
        AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
        AND ${ownerModule(sql, owner, "bots")} AND ${trustedBotRun(sql)}`.pipe(
    Effect.flatMap((rows) =>
      rows.length ? Effect.void : Effect.fail(new Invalid("This action requires owner permissions for this run.")),
    ),
  );
}
