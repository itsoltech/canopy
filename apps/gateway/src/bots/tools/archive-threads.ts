import { isSqlite, rowLock, uuidSet } from "../storage.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { ARCHIVE_SIDE_THREADS, authorizeArchiveSelection } from "../../store/thread-lifecycle.ts";
import { botHasFullAccess } from "../approval-admission.ts";
import { define, label, object, strings, type PlatformTool, type ToolContext } from "./shared.ts";

interface Target {
  id: string;
  title: string;
  parent_thread_id: string | null;
}

function targetIds(c: ToolContext) {
  const ids = c.list("thread_ids")?.map((id) => id.toLowerCase());

  if (!ids?.length || ids.some((id) => !isUuid(id)) || new Set(ids).size !== ids.length)
    throw new Invalid("Choose a list of distinct thread IDs from this computer.");

  return ids;
}

/** Execution locks the rows before rechecking access. A moved thread keeps its original ID in the approval. */
function archiveTargets(c: ToolContext, ids: string[], lock = false) {
  const owner = c.host.userId;

  return c.host.actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const targets = yield* sql<Target>`SELECT t.id, t.title, t.parent_thread_id FROM threads t
        JOIN projects p ON p.id = t.project_id AND p.owner_user_id = t.owner_user_id AND p.archived_at IS NULL
        WHERE t.owner_user_id = ${owner} AND t.id IN (${uuidSet(sql, ids)}) AND t.deleted_at IS NULL
          AND t.archived_at IS NULL AND t.moved_to IS NULL
        ORDER BY t.depth, t.id ${lock ? rowLock(sql, sql`FOR NO KEY UPDATE OF t`) : sql``}`;

      if (targets.length !== ids.length)
        return yield* Effect.fail(
          new Invalid("Some selected threads are unavailable. Refresh the list and try again."),
        );
      const roots = targets.filter((t) => !t.parent_thread_id).map((t) => t.id);

      const additional = yield* sql`SELECT 1 FROM threads WHERE owner_user_id = ${owner}
        AND parent_thread_id IN (${uuidSet(sql, roots)}) AND deleted_at IS NULL AND archived_at IS NULL
        AND NOT (id IN (${uuidSet(sql, ids)})) LIMIT 1`;

      if (additional.length) return yield* Effect.fail(new Invalid(ARCHIVE_SIDE_THREADS));

      return targets;
    }),
  );
}

function requireBatchApproval(c: ToolContext) {
  return c.host.actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const [row] = yield* sql<{ approved: boolean | number | null }>`SELECT CASE WHEN a.id IS NOT NULL THEN
          a.turn_id = t.turn_id AND a.bot_id = ${c.turn.bot_id} AND a.kind = 'approval'
          AND a.status = 'approved' AND a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL END AS approved
        FROM bot_tool_calls t LEFT JOIN bot_approvals a ON a.id = t.id
        WHERE t.id = ${c.call.id} AND t.turn_id = ${c.turn.id}
          AND t.tool ->> 'source' = 'platform' AND t.tool ->> 'name' = 'archive_threads'
          AND ${
            isSqlite(sql)
              ? sql`canopy_json_equal(t.arguments, ${JSON.stringify(c.args)})`
              : sql`t.arguments = ${JSON.stringify(c.args)}`
          }`;

      const allowed =
        row === undefined
          ? false
          : row.approved !== null
            ? Boolean(row.approved)
            : yield* botHasFullAccess(sql, c.host.userId, c.turn.bot_id);

      if (!allowed) return yield* Effect.fail(new Invalid("Approve this list to archive the selected threads."));
    }),
  );
}

export const archiveThreads: PlatformTool = {
  ...define(
    "archive_threads",
    "Threads: archive an explicit list of local threads in one action with one approval. Use for bulk archive requests. List thread IDs first, and include any active side threads that archiving a selected main thread would also archive. If a side thread is outside the requested scope, leave its main thread out. Use a single call for the whole selection, up to 200 threads.",
    object({ thread_ids: { ...strings, minItems: 1, uniqueItems: true } }, ["thread_ids"]),
    "Archiving threads",
    (c) =>
      c.action(async () => {
        const ids = targetIds(c);
        await requireBatchApproval(c);
        const targets = await archiveTargets(c, ids, true);
        await c.host.authorizeThreadCall(c.turn, c.call);
        const authorize = authorizeArchiveSelection(new Set(ids));
        const roots = new Set(targets.filter((t) => !t.parent_thread_id).map((t) => t.id));

        for (const target of targets) {
          // The main thread archives its direct side threads in the same transaction.
          if (target.parent_thread_id && roots.has(target.parent_thread_id)) continue;
          await c.host.archiveThread(target.id, true, "user", authorize);
        }

        return { thread_ids: ids, archived: true };
      }),
    "approval",
  ),
  async prepare(c) {
    const targets = await archiveTargets(c, targetIds(c));
    const action = `Archive ${targets.length} ${targets.length === 1 ? "thread" : "threads"}`;

    const list = targets.map(({ id, title }) => {
      const name = label(title, "Untitled thread").replace(/[\\`*_<>[\]~]/g, "\\$&");

      return `- “${name}” (${id})`;
    });

    return { prompt: [`Needs approval · ${action}`, ...list].join("\n") };
  },
};
