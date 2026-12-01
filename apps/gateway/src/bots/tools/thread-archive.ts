import { uuidSet } from "../storage.ts";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { authorizeBotThreadCall } from "../../core/bot-thread-audience.ts";
import { coreState } from "../../core/core-context.ts";
import { coreArchiveThread } from "../../core/core-threads.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { archiveChildren } from "../../store/thread-lifecycle.ts";
import { bool, define, json, label, object, str, type PlatformTool, type ToolContext } from "./shared.ts";

/** The target passed the normal access check. A cascade can use its exception only within the same project and audience. */
function botCreatedArchiveTargets(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  target: string,
  ids: readonly string[],
) {
  return sql<{ eligible: boolean }>`SELECT count(*) = CAST(${ids.length} AS INT) AS eligible
    FROM threads root JOIN threads t ON t.id IN (${uuidSet(sql, ids)})
    JOIN bot_started_threads s ON s.thread_id = t.id AND s.bot_id = ${botId}
    WHERE root.id = ${target} AND root.owner_user_id = ${owner}
      AND t.owner_user_id = root.owner_user_id AND t.project_id IS NOT DISTINCT FROM root.project_id
      AND t.memory_audience = root.memory_audience AND t.deleted_at IS NULL AND t.moved_to IS NULL`.pipe(
    Effect.map(([row]) => row!.eligible),
  );
}

async function prepareArchive({ core, options, turn, call, string, flag }: ToolContext) {
  if (call.has_approval || flag("archived") === false) return;
  const target = string("thread_id");

  if (!isUuid(target) || (core.computers && core.computers.redirects.map("thread", target) !== target)) return;
  const owner = options.userId;

  const eligible = await core[coreState].actions.run(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const [thread] = yield* sql<{ parent_thread_id: string | null; archived_at: Date | null }>`
          SELECT parent_thread_id, archived_at FROM threads
          WHERE id = ${target} AND owner_user_id = ${owner} AND deleted_at IS NULL AND moved_to IS NULL`;

        if (!thread) return false;

        const children =
          thread.parent_thread_id || thread.archived_at ? [] : yield* archiveChildren(sql, owner, target, true);

        return yield* botCreatedArchiveTargets(sql, owner, turn.bot_id, target, [
          target,
          ...children.map((child) => child.id),
        ]);
      }),
    ),
  );

  return eligible ? { approvalExempt: true } : undefined;
}

async function archive({ core, options, turn, call, string, flag, action }: ToolContext) {
  const target = string("thread_id");
  const archived = flag("archived") !== false;

  return action(async () => {
    await authorizeBotThreadCall(core, turn, call);
    await coreArchiveThread(core, target, archived, "user", (sql, ids) =>
      Effect.gen(function* () {
        const [card] = yield* sql<{ approved: boolean }>`SELECT
            kind = 'approval' AND status = 'approved' AND answered_at IS NOT NULL AND allowed_by_rule IS NULL AS approved
            FROM bot_approvals WHERE id = ${call.id} AND turn_id = ${turn.id} AND bot_id = ${turn.bot_id}`;

        const eligible = card
          ? card.approved
          : archived && (yield* botCreatedArchiveTargets(sql, options.userId, turn.bot_id, target, ids));

        if (!eligible)
          return yield* Effect.fail(new Invalid("This change needs approval. Request it again for a new decision."));
      }),
    );

    return json(ui.ThreadSchema, await core.getThread(target));
  });
}

export const archiveThreadTool: PlatformTool = {
  ...define(
    "archive_thread",
    "Threads: archive (default) or unarchive a single thread with the UI's cascade rules. Archiving interrupts work and cancels queued turns/schedules. You can archive without approval if you created every affected thread and still have access. Other requests require approval. Use archive_threads for a request to archive multiple threads with one decision.",
    object({ thread_id: str, archived: bool }, ["thread_id"]),
    (args) => `${args["archived"] === false ? "Restoring" : "Archiving"} ${label(args["thread_name"], "a thread")}`,
    archive,
    "approval",
  ),
  prepare: prepareArchive,
};
