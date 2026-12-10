import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import { checkLocalBotProjectTargets, type BotProjectTargets } from "./project-targets.ts";
import { rowLock } from "./storage.ts";
import type { StoredCall } from "./types.ts";

export const botProjectIds = (owner: string, botId: string) =>
  SqlClient.SqlClient.use((sql) => readBotProjectIds(sql, owner, botId));

export const checkBotProjectTargets = (
  owner: string,
  botId: string,
  call: StoredCall,
  scope: readonly string[],
  targets: BotProjectTargets,
) => SqlClient.SqlClient.use((sql) => checkLocalBotProjectTargets(sql, owner, botId, call, scope, targets));

/** Local send-only authority: the target thread is locked with its project for the caller's admission. */
export function projectThreadInBotScope(owner: string, botId: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scope = yield* readBotProjectIds(sql, owner, botId);

    const [target] = yield* sql<{ project_id: string }>`SELECT t.project_id FROM threads t
        JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.archived_at IS NULL
          AND p.kind='project'
        WHERE t.id=${threadId} AND t.owner_user_id=${owner}
          AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
        ${rowLock(sql, sql`FOR UPDATE OF t FOR SHARE OF p`)}`;

    return !!target && projectInBotScope(scope, target.project_id);
  });
}
