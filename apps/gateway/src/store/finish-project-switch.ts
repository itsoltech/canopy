import { TurnEndSource, TurnOutcome, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queueWorktreeContinuation } from "./worktree-session.ts";
import { callerMode, thread } from "./agent-bus-queries.ts";
import { Invalid, NotFound } from "./errors.ts";
import { switchThreadWorktree } from "./thread-worktree-switch.ts";

interface ProjectSwitch {
  id: string;
  sourceCwd: string;
  sourceWorktree: string | null;
  projectId: string;
  workspaceId: string;
  root: string;
  cwd: string;
  worktree: string | null;
  continuation: string;
  hops: number;
}

/** Called only for a verified worker completion of a still-running turn, under the ingest lock. */
export function finishProjectSwitch(
  sql: SqlClient.SqlClient,
  event: ThreadEvent,
  source: { owner: string; workerId: string },
) {
  return Effect.gen(function* () {
    const { threadId, turnId, body } = event;

    if (body.case !== "turnFinished" || body.value.outcome !== TurnOutcome.COMPLETED) return { event };

    const [request] = yield* sql<ProjectSwitch>`SELECT id,hops,arguments->>'continuation' AS continuation,
      result->>'source_cwd' AS sourceCwd, result->>'source_worktree_id' AS sourceWorktree,
      result->>'project_id' AS projectId, result->>'workspace_id' AS workspaceId,
      result->>'workspace_root' AS root, result->>'destination_cwd' AS cwd, nullif(result->>'worktree_id','') AS worktree
      FROM agent_bus_calls WHERE source_thread_id=${threadId} AND source_turn_id=${turnId}
        AND tool='switch_worktree' AND status='completed' AND result->>'destination_cwd' IS NOT NULL
        AND hops IS NOT NULL AND arguments->>'continuation' IS NOT NULL`;

    if (!request) return { event };

    // The call is a receipt for preparation only. A stale destination must never run the
    // continuation in the old checkout or prevent the worker's terminal event from being acknowledged.
    const move = Effect.gen(function* () {
      const current = yield* thread(sql, threadId);
      const permissionCeiling = yield* callerMode(sql, { threadId, turnId }, current);

      const changed = yield* switchThreadWorktree({
        owner: source.owner,
        workerId: source.workerId,
        threadId,
        turnId,
        expectedCwd: request.sourceCwd,
        expectedWorktreeId: request.sourceWorktree,
        projectWorkspaceId: request.workspaceId,
        pendingCallId: request.id,
        destinationProjectId: request.projectId,
        expectedWorkspaceRoot: request.root,
        destinationWorktreeId: request.worktree,
        expectedDestinationCwd: request.cwd,
      });

      const projectTurnId = yield* queueWorktreeContinuation(sql, turnId, {
        threadId,
        trigger: "agent_bus",
        callId: request.id,
        hops: request.hops,
        input: {
          note: `[canopy] This thread switched projects. Continue in ${changed.cwd}. Read the new project’s instructions before editing. Earlier edits remain in the previous directory. Leave them there.`,
          message: request.continuation,
          permissionCeiling,
        },
      });

      return { event, projectTurnId };
    });

    return yield* sql.withTransaction(move).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchIf(
        (error): error is Invalid | NotFound => error instanceof Invalid || error instanceof NotFound,
        (error) => {
          const failed: ThreadEvent = {
            ...event,
            body: {
              case: "turnFinished",
              value: {
                ...body.value,
                outcome: TurnOutcome.FAILED,
                source: TurnEndSource.PLATFORM,
                reason: `Canopy couldn’t switch projects. ${error.message}`,
                errorCode: "PROJECT_SWITCH_FAILED",
              },
            },
          };

          return Effect.succeed({ event: failed });
        },
      ),
    );
  });
}
