import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { DOCKER_POOL_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { InvalidError } from "../errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import type { ManagedAccess } from "./driver.ts";
import type { PoolStore } from "./store.ts";

export function hostOnline(store: PoolStore, id: string) {
  const connection = store.core.link.connections.get(id);

  return Boolean(connection?.isOpen && connection.hello.capabilities.includes(DOCKER_POOL_CAPABILITY));
}

export async function dockerWorkers(store: PoolStore, id?: string) {
  const rows = await store.actions.run(
    SqlClient.SqlClient.use((sql) =>
      isSqlite(sql)
        ? sql<{ id: string; name: string }>`
  SELECT w.id,w.name FROM workers w WHERE w.owner_user_id=${store.owner}
    AND w.archived_at IS NULL AND w.revoked_at IS NULL AND json_extract(w.capabilities,'$.dockerPool')=1
    AND NOT EXISTS(SELECT 1 FROM worker_pool_leases l WHERE l.worker_id=w.id)
    ${id === undefined ? sql`` : sql`AND w.id=${id}`}
    ORDER BY w.name,w.id`
        : Effect.succeed([]),
    ),
  );

  return rows.map(({ id, name }) => create(ui.PoolDockerWorkerSchema, { id, name, online: hostOnline(store, id) }));
}

export function dockerAvailable(store: PoolStore, access?: ManagedAccess) {
  return (
    access?.infrastructure !== "docker" ||
    access.settings["dockerHost"] !== "worker" ||
    hostOnline(store, access.settings["workerId"]!)
  );
}

export function requireRemoteDocker() {
  if (process.platform === "win32")
    throw new InvalidError(
      "Remote Docker needs a Linux or macOS gateway. Choose the gateway or an existing worker instead.",
    );
}

export async function validateDockerHost(store: PoolStore, access?: ManagedAccess, online = false) {
  if (access?.infrastructure !== "docker") return;
  const mode = access.settings["dockerHost"];

  if (mode === "ssh" || mode === "tls") requireRemoteDocker();

  if (mode !== "worker") return;
  const id = access.settings["workerId"];

  if (!id || !(await dockerWorkers(store, id)).length)
    throw new InvalidError("Choose a permanent worker you own that supports Docker pools.");

  if (online && !hostOnline(store, id))
    throw new InvalidError("The Docker host worker is offline. Reconnect it and try again.");
}
