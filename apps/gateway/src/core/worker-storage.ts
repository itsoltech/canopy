import { runDatabase } from "../database-runner.ts";
import {
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { harnessOf } from "@canopy/domain/harnesses";
import { purgedWorkerStorage } from "../store/worker-storage.ts";
import type { ThreadStorageCleanupReply } from "@canopy/contracts";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import type { WorkerConnection } from "../worker-link/index.ts";

export async function offerWorkerStorage(core: GatewayCore, connection: WorkerConnection) {
  if (!connection.hello.capabilities.includes("thread_storage_cleanup_v1")) return;
  const pending = connection.storageCleanupPending;

  if (pending && Date.now() - pending.sentAt < 30_000) return;

  if (pending) {
    for (const key of pending.keys.values()) connection.storageCleanupDeferred.add(key);
    connection.storageCleanupPending = undefined;
  }

  const options = core[coreState].options;

  const scopes = await runDatabase(
    options.runtime,
    purgedWorkerStorage(
      options.userId,
      connection.workerId,
      [...connection.storageCleaned],
      [...connection.storageCleanupDeferred],
      connection.hello.capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY),
      connection.hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY),
      connection.hello.capabilities.includes(ACP_THREADS_CAPABILITY),
    ),
  );

  if (!scopes.length) {
    // A deferred batch gets one round out of the way for later candidates. If it is the only work left, retry it on
    // the next heartbeat after configuration/import ownership may have changed.
    connection.storageCleanupDeferred.clear();

    return;
  }

  if (core.link.connections.get(connection.workerId) !== connection || !connection.isOpen) return;
  const requestId = Bun.randomUUIDv7();
  connection.storageCleanupPending = {
    requestId,
    keys: new Map(scopes.map((s) => [s.threadId, `${s.threadId}:${harnessOf(s.provider)}:${s.providerProfileId}`])),
    sentAt: Date.now(),
  };
  connection.send({ case: "threadStorageCleanup", value: { requestId, scopes } });
}

export function completeWorkerStorage(connection: WorkerConnection, reply: ThreadStorageCleanupReply) {
  const pending = connection.storageCleanupPending;

  if (!pending || pending.requestId !== reply.requestId) return;
  const completed = new Set(reply.completedThreadIds);

  for (const [id, key] of pending.keys) {
    if (completed.has(id)) {
      connection.storageCleaned.add(key);
      connection.storageCleanupDeferred.delete(key);
    } else connection.storageCleanupDeferred.add(key);
  }

  connection.storageCleanupPending = undefined;
}
