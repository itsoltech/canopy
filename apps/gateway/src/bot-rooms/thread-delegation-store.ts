import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { projectInBotScope, storedBotProjectIds } from "../bots/project-scope.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { botConfiguration } from "../bots/store-views.ts";
import { jsonRows } from "../bots/storage.ts";
import { GatewayStore } from "../store/store.ts";
import type { BotRow } from "../bots/types.ts";
import {
  invalid,
  isDenied,
  jobById,
  jobScope,
  roomJobAuthority,
  transaction,
  type DiscussionRow,
  type RoomRow,
  type RoomSql,
} from "./access.ts";
import { addEntry, closeCollection, maybeClose } from "./discussion.ts";

/** Workspace access belongs to the individual bot performing the owner's assignment. */
export function roomWorkspaceGrant(sql: RoomSql, owner: string, bot: string, workspace: string | null) {
  return Effect.gen(function* () {
    if (!workspace) return;

    const [row] = yield* sql<Pick<BotRow, "configuration"> & { project_id: string }>`
      SELECT b.configuration,w.project_id FROM project_workspaces w JOIN projects p ON p.id=w.project_id
      JOIN bots b ON b.id=${bot} AND b.owner_user_id=p.owner_user_id
      WHERE w.id=${workspace} AND w.archived_at IS NULL AND p.owner_user_id=${owner}
        AND p.kind='project' AND NOT p.config_deleted AND p.archived_at IS NULL AND ${botThreadConnection(sql, owner)}
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL`.pipe(jsonRows(sql, "configuration"));

    if (!row || !projectInBotScope(storedBotProjectIds(row.configuration), row.project_id)) return;

    return { workspaceId: workspace, projectId: row.project_id, configuration: botConfiguration(row) };
  });
}

export function roomWorkspaceTask(owner: string, jobId: string, now: number) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const { r, d, j } = yield* roomJobAuthority(sql, owner, jobId);

      if (d.status !== "collecting" || d.deadline_ms <= now || j.role === "synthesis" || j.role === "reply")
        return yield* invalid("Workspace delegation is closed for this discussion.");

      const grant = yield* roomWorkspaceGrant(sql, owner, j.bot_id, d.workspace_id);

      const [row] = yield* sql<{ text: string }>`SELECT text FROM bot_room_entries
        WHERE id=${d.id} AND room_id=${r.id} AND epoch=${r.epoch} AND author_bot_id IS NULL`;

      if (!grant || !row) return yield* invalid("The selected workspace is unavailable to this bot.");

      return {
        ...grant,
        question: row.text,
        botId: j.bot_id,
        // Branches inherit this audience. Each delegation can have a different bot and project.
        audience: `room:${r.id}:${r.epoch}:${j.id}`,
        discussionId: d.id,
      };
    }),
  );
}

export function previousWorkspaceTask(discussion: string, job: string) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const [prior] = yield* sql<{ job_id: string; thread_id: string; turn_id: string }>`
      SELECT job_id,thread_id,turn_id FROM bot_room_thread_delegations WHERE discussion_id=${discussion}`;

      if (!prior) return;

      if (prior.job_id !== job) return yield* invalid("A workspace thread was already started for this discussion.");

      return { thread_id: prior.thread_id, turn_id: prior.turn_id, status: "accepted" };
    }),
  );
}

export function attachWorkspaceTask(
  owner: string,
  job: string,
  discussion: string,
  thread: string,
  botId: string,
  question: string,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const note =
      "Workspace request shared by the group owner. Only the execution status is reported automatically to the group.";

    const turn = yield* GatewayStore.use((s) =>
      s.enqueueTurn({
        userId: owner,
        threadId: thread,
        clientRequestId: `room:${job}`,
        text: question,
        permissionMode: "READ_ONLY",
        input: {
          note,
          message: question,
          text: `${note}\n\n${question}`,
          roomDelegatingBotId: botId,
          permissionCeiling: "read_only",
        },
      }),
    );

    yield* sql`INSERT INTO bot_room_thread_delegations (job_id,discussion_id,thread_id,turn_id) VALUES(${job},${discussion},${thread},${turn.id})`;
  });
}

function currentDelegation(sql: RoomSql, owner: string, jobId: string) {
  return Effect.gen(function* () {
    const j = yield* jobById(sql, owner, jobId);
    const { r, d } = yield* jobScope(sql, owner, j);

    if (["cancelled", "failed", "expired"].includes(j.status)) return yield* invalid("The group assignment ended.");

    const grant = yield* roomWorkspaceGrant(sql, owner, j.bot_id, d.workspace_id);

    if (!grant) return yield* invalid("The shared workspace is unavailable.");

    const [workspace] = yield* sql`SELECT 1 FROM project_workspaces w JOIN threads t
      ON t.workspace_id=w.id AND t.worker_id=w.worker_id AND t.project_id=w.project_id
      JOIN bot_room_thread_delegations k ON k.thread_id=t.id AND k.job_id=${jobId}
      WHERE w.id=${d.workspace_id} AND t.owner_user_id=${owner} AND w.project_id=${grant.projectId}
      AND t.cwd=w.root_path AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.moved_to IS NULL`;

    if (!workspace) return yield* invalid("The shared workspace is unavailable.");

    return { r, d, j };
  });
}

function workspaceTurnCanContinue(status: string, discussion: DiscussionRow, now: number) {
  // A turn that has already started can return a late status. Closing collection cancels unseen work.
  return (
    status === "running" || (status === "queued" && discussion.status === "collecting" && discussion.deadline_ms > now)
  );
}

export interface ActiveWorkspaceDelegation {
  jobId: string;
  botId: string;
}

export function activeWorkspaceDelegations(sql: RoomSql, r: RoomRow) {
  return Effect.gen(function* () {
    const active = new Map<string, ActiveWorkspaceDelegation>();

    if (r.archived) return active;

    const candidates = yield* sql<{ job_id: string; status: string }>`
      SELECT k.job_id,u.status FROM bot_room_thread_delegations k
      JOIN bot_room_jobs j ON j.id=k.job_id AND j.discussion_id=k.discussion_id
      JOIN threads t ON t.id=k.thread_id AND t.owner_user_id=${r.owner_user_id}
      JOIN turns u ON u.id=k.turn_id AND u.thread_id=t.id
      WHERE j.room_id=${r.id} AND j.epoch=${r.epoch} AND k.settled=0
        AND u.status IN ('queued','running') AND u.rewind_id IS NULL`;

    const now = Date.now();

    for (const candidate of candidates) {
      const scope = yield* currentDelegation(sql, r.owner_user_id, candidate.job_id).pipe(
        Effect.catchIf(isDenied, () => Effect.succeed(undefined)),
      );

      if (scope && workspaceTurnCanContinue(candidate.status, scope.d, now)) {
        active.set(scope.d.id, { jobId: scope.j.id, botId: scope.j.bot_id });
      }
    }

    return active;
  });
}

export function roomWorkspaceTurnCurrent(owner: string, turnId: string, placement?: { workerId: string; cwd: string }) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const [link] = yield* sql<{
        job_id: string;
        status: string;
      }>`SELECT k.job_id,u.status FROM bot_room_thread_delegations k JOIN threads t ON t.id=k.thread_id
      JOIN turns u ON u.id=k.turn_id AND u.thread_id=t.id
      WHERE k.turn_id=${turnId} AND NOT k.settled
      ${placement ? sql`AND t.worker_id=${placement.workerId} AND t.cwd=${placement.cwd}` : sql``}`;

      if (!link) return false;
      const { d } = yield* currentDelegation(sql, owner, link.job_id);

      return workspaceTurnCanContinue(link.status, d, Date.now());
    }),
  ).pipe(Effect.catchIf(isDenied, () => Effect.succeed(false)));
}

/** A terminal status proves only that the turn ended. Never copy a private transcript, filename or command output. */
export function settleWorkspaceReports(owner: string, now: number) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const pending = yield* sql<{
        turn_id: string;
        thread_id: string;
        job_id: string;
        status: string;
        discarded: number;
      }>`
      SELECT u.id AS turn_id,t.id AS thread_id,k.job_id,u.status,
        (u.rewind_id IS NOT NULL OR t.deleted_at IS NOT NULL OR t.archived_at IS NOT NULL) AS discarded
      FROM bot_room_thread_delegations k JOIN turns u ON u.id=k.turn_id AND u.thread_id=k.thread_id
      JOIN threads t ON t.id=k.thread_id AND t.owner_user_id=${owner}
      WHERE NOT k.settled AND (u.status NOT IN ('running','queued') OR u.rewind_id IS NOT NULL
       OR t.deleted_at IS NOT NULL OR t.archived_at IS NOT NULL) LIMIT 64`;

      for (const row of pending) {
        const scope = yield* currentDelegation(sql, owner, row.job_id).pipe(
          Effect.catchIf(isDenied, () => Effect.succeed(undefined)),
        );

        if (scope?.d.status === "collecting" && now >= scope.d.deadline_ms)
          yield* closeCollection(sql, scope.r, scope.d);

        const report =
          scope && !row.discarded
            ? yield* addEntry(sql, scope.r, {
                kind: "workspace_report",
                discussionId: scope.d.id,
                workId: row.job_id,
                text: `Workspace thread ${row.thread_id}, turn ${row.turn_id}: ${row.status}. Open the thread to inspect its findings.`,
              })
            : undefined;

        yield* sql`UPDATE bot_room_thread_delegations SET settled=1,report_entry_id=${report?.id ?? null} WHERE job_id=${row.job_id}`;

        if (scope) yield* maybeClose(sql, scope.r, scope.d.id, now);
      }
    }),
  );
}
