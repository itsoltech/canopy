import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { projectInBotScope, readBotProjectIds } from "../bots/project-scope.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import { rowLock } from "../store/storage-sql.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** Local send-only authority. Execution holds the fenced bot lease across this check and admission. */
export async function canSendToProjectThread(core: GatewayCore, turn: BotTurn, threadId: string) {
  if (!isUuid(threadId)) return false;
  const { actions, options } = core[coreState];

  return actions.run(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const scope = yield* readBotProjectIds(sql, options.userId, turn.bot_id);

        const [target] = yield* sql<{ project_id: string }>`SELECT t.project_id FROM threads t
        JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.archived_at IS NULL
          AND p.kind='project'
        WHERE t.id=${threadId} AND t.owner_user_id=${options.userId}
          AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
        ${rowLock(sql, sql`FOR UPDATE OF t FOR SHARE OF p`)}`;

        return !!target && projectInBotScope(scope, target.project_id);
      }),
    ),
  );
}
