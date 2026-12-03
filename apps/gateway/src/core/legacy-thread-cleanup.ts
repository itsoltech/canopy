import { advanceCleanupAttempt, lockLegacyCleanup } from "../store/legacy-thread-cleanup.ts";
import { withSqlTransaction } from "../store/transaction.ts";
import { GoalDirective } from "@canopy/contracts";
import { Effect } from "effect";
import { GatewayStore } from "../store/index.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** Older workers accept UnloadThread but may leave native goals and background processes running.
 * Execute their existing stop controls under the durable unload intent, before new work may enter.
 */
export async function stopLegacyThreadWork(core: GatewayCore, connection: WorkerConnection, commandId: string) {
  if (connection.hello.capabilities.includes("thread_resource_cleanup_v1")) return;
  const { actions } = core[coreState];

  const work = await actions.run(
    withSqlTransaction(
      Effect.gen(function* () {
        const target = yield* lockLegacyCleanup(commandId, connection.workerId);

        if (!target) return;
        const { thread_id: threadId, goal_id: goalId, attempt } = target;
        const prefix = `${commandId}/${attempt}`;

        const thread = goalId
          ? yield* GatewayStore.use((s) => Effect.map(s.thread(threadId), s.threadSpec))
          : undefined;

        const replies = target.tasks.map((taskId) =>
          connection
            .sendCommand({ case: "stopTask", value: { threadId, taskId } }, 10_000, `${prefix}/stop/${taskId}`)
            .then(
              (r) => r.ok,
              () => undefined,
            ),
        );

        if (goalId && thread)
          replies.push(
            connection
              .sendCommand(
                { case: "setGoal", value: { threadId, goalId, thread, directive: GoalDirective.PAUSE } },
                10_000,
                `${prefix}/pause/${goalId}`,
              )
              .then(
                (r) => r.ok || /no (?:active )?goal|goal (?:does not exist|not found)/i.test(r.errorMessage),
                () => undefined,
              ),
          );

        return { attempt, replies, through: target.through };
      }),
    ),
  );

  if (!work) return;
  const results = await Promise.all(work.replies);

  // Reuse the ID across a lost ACK. An explicit refusal can be cached by the worker, so retry it under a new ID.
  if (results.includes(false) && !results.includes(undefined)) {
    await actions.run(advanceCleanupAttempt(commandId, work.attempt));
  }

  // A legacy unload may have let the replayed journal advance during the ACK. In that case the caller
  // rereads the task list before admitting resumed work, reusing confirmed worker command IDs.
  return results.every(Boolean) ? work.through : false;
}
