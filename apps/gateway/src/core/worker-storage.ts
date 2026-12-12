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
    for (const [id, key] of pending.keys) connection.storageCleanupDeferred.set(key, id);
    connection.storageCleanupPending = undefined;
  }

  const options = core[coreState].options;

  const { scopes, cursor, remaining, attempted, exhausted } = await runDatabase(
    options.runtime,
    purgedWorkerStorage(options.userId, connection.workerId, {
      cursor: connection.storageCursor,
      ready: connection.storageCleanupReady,
      supportsAntigravity: connection.hello.capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY),
      supportsSwitch: connection.hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY),
      supportsAcp: connection.hello.capabilities.includes(ACP_THREADS_CAPABILITY),
    }),
  );

  connection.storageCursor = cursor;

  for (const key of attempted) connection.storageCleanupReady.delete(key);

  for (const [key, id] of remaining) connection.storageCleanupReady.set(key, id);

  if (!scopes.length) {
    // Let later candidates run before retrying unresolved configuration or import roots.
    if (exhausted) {
      for (const [key, id] of connection.storageCleanupDeferred) connection.storageCleanupReady.set(key, id);
      connection.storageCleanupDeferred.clear();
    }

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
    if (completed.has(id)) connection.storageCleanupDeferred.delete(key);
    else connection.storageCleanupDeferred.set(key, id);
  }

  connection.storageCleanupPending = undefined;
}
