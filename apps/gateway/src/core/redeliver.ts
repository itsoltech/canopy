import { coreState } from "./core-context.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import type { PendingCommand } from "../store/outbox.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { coreDeliver } from "./core-commands.ts";
import { coreLog, coreRun } from "./core-broadcast.ts";

const replaying = new WeakSet<WorkerConnection>();
const replayingCleanup = new WeakSet<WorkerConnection>();

export async function coreRedeliver(hostContext: GatewayCore, workerId: string, cleanupOnly = false): Promise<void> {
  if (hostContext[coreState].actions.defer(() => coreRedeliver(hostContext, workerId, cleanupOnly))) return;
  const connection = hostContext.link.connections.get(workerId);

  if (!connection?.isOpen) return;
  // A batch of starts may be waiting for the ACKs that interrupt/unload will unblock.
  const cleanup = cleanupOnly || replaying.has(connection);
  const running = cleanup ? replayingCleanup : replaying;

  if (running.has(connection)) return;
  running.add(connection);

  const readPage = (after?: string) => coreRun(hostContext, (s) => s.pendingCommands(workerId, after, cleanup));

  const observePage = (page: PendingCommand[]) => {
    hostContext.diagnostics.collector.measure(26, page.length);
    hostContext.diagnostics.collector.measure(27, page[0] ? Math.max(0, Date.now() - page[0].createdAt.getTime()) : 0);
  };

  // Return after dispatching the first batch so the worker event loop can start immediately.
  // A bounded SQL page amortizes reads; ACKs/disconnects free each 64-command batch.
  const drain = async (page: PendingCommand[]) => {
    observePage(page);

    while (page.length && connection?.isOpen && hostContext.link.connections.get(workerId) === connection) {
      const after = page.at(-1)!.command.commandId;

      for (let offset = 0; offset < page.length; offset += 64) {
        if (!connection.isOpen || hostContext.link.connections.get(workerId) !== connection) return;
        await Promise.all(
          page
            .slice(offset, offset + 64)
            .map((pending) =>
              ["rewindThread", "unloadThread", "switchThreadBranch", "pullThreadOrigin"].includes(
                pending.command.kind.case ?? "",
              ) || pending.expiresAt.getTime() > Date.now()
                ? coreDeliver(hostContext, workerId, pending.command)
                : undefined,
            ),
        );
      }

      if (!connection.isOpen || hostContext.link.connections.get(workerId) !== connection) return;
      page = await readPage(after);
      observePage(page);
    }
  };

  try {
    const first = await readPage();
    void detachDatabaseScope(() =>
      drain(first)
        .catch(() => coreLog(hostContext, `outbox redelivery of ${workerId} will retry on heartbeat or reconnect`))
        .finally(() => running.delete(connection)),
    );
  } catch (error) {
    running.delete(connection);
    throw error;
  }
}
