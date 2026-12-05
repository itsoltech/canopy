import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { coreRedeliver } from "../core/redeliver.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { commandEnqueue } from "../store/outbox.ts";
import { databaseNow } from "../store/storage-sql.ts";
import { roomWorkspaceTurnCurrent, settleWorkspaceReports } from "./thread-delegation-store.ts";

/** Cancel only the delegated turn. A later owner turn in the same workspace thread is independent. */
function revokedWorkspaceTasks(owner: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const running = yield* sql<{ thread_id: string; turn_id: string; worker_id: string; status: string }>`
      SELECT k.thread_id,k.turn_id,t.worker_id,u.status FROM bot_room_thread_delegations k
      JOIN threads t ON t.id=k.thread_id AND t.owner_user_id=${owner}
      JOIN turns u ON u.id=k.turn_id AND u.thread_id=t.id
      WHERE NOT k.settled AND u.status IN ('queued','running')`;

        const workers = new Set<string>();

        for (const job of running) {
          if (yield* roomWorkspaceTurnCurrent(owner, job.turn_id)) continue;

          yield* sql`UPDATE bot_room_thread_delegations SET settled=1 WHERE turn_id=${job.turn_id}`;
          yield* sql`UPDATE worker_commands SET status='expired',completed_at=${databaseNow(sql)}
        WHERE turn_id=${job.turn_id} AND kind='startTurn' AND status IN ('pending','delivered')`;
          yield* sql`UPDATE turns SET status='cancelled',completed_at=${databaseNow(sql)} WHERE id=${job.turn_id} AND status='queued'`;

          yield* commandEnqueue(sql)({
            workerId: job.worker_id,
            threadId: job.thread_id,
            turnId: job.turn_id,
            ttlSeconds: 86400,
            command: { kind: { case: "interruptTurn", value: { threadId: job.thread_id, turnId: job.turn_id } } },
          });
          workers.add(job.worker_id);
        }

        return workers;
      }),
    ),
  );
}

export async function reconcileRoomWorkspaceTasks(core: GatewayCore) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  const workers = await actions.run(revokedWorkspaceTasks(userId));

  for (const id of workers) await coreRedeliver(core, id);
  await actions.run(settleWorkspaceReports(userId, core.bots.now().getTime()));
}
