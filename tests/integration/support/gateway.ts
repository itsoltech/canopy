import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer, sqliteReadConnections } from "@canopy/db/sqlite-client";
import type { GatewayCore } from "@canopy/gateway/core";
import { Layer, ManagedRuntime } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { DatabaseMonitor, bindDatabaseMonitor } from "../../../apps/gateway/src/diagnostics/database.ts";
import {
  ensureDevUser,
  gatewayRuntime,
  gatewayServices,
  type GatewayRuntime,
} from "../../../apps/gateway/src/runtime.ts";
import type { CoreRuntime } from "../../../apps/gateway/src/core/core-context.ts";
import { startGatewayRpc, type GatewayRpcOptions } from "./gateway-rpc.ts";
import { connectScriptedWorkers } from "./scripted-gateway-workers.ts";
import type { ScriptedWorker, ScriptedWorkerOptions } from "./scripted-worker.ts";

export { SERVICE_TOKEN } from "./gateway-rpc.ts";

export * from "./scripted-worker.ts";

export type TestRuntime = CoreRuntime;

export interface TestDatabase {
  readonly path: string;
  readonly directory: string;
  readonly layer: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>;
  stop(): Promise<void>;
}

/** Creates a bootstrapped on-disk SQLite test database in a temporary directory. */
export async function startTestDatabase(): Promise<TestDatabase> {
  const directory = await mkdtemp(join(tmpdir(), "canopy-test-gateway-"));
  const path = join(directory, "gateway.sqlite");

  try {
    await bootstrapSqlite({ sqlitePath: path });

    return {
      path,
      directory,
      layer: sqliteLayer(path, { existing: true }),
      stop: () => rm(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export interface ScriptedTestGateway {
  readonly runtime: TestRuntime;
  readonly core: GatewayCore;
  readonly api: Client<typeof ui.GatewayService>;
  readonly grpcUrl: string;
  readonly userId: string;
  /** CANOPY_SECRETS_KEY of this gateway (linked computers re-encrypt shared secrets with their own). */
  readonly secretsKey: Buffer;
  readonly worker: ScriptedWorker;
  readonly workerId: string;
  /** Ephemeral credential for reconnecting the fixture's primary worker after a gateway restart. */
  readonly workerCredential: string;
  /** Registers another worker; optional roots exercise compatibility with stored old configs. */
  addWorker(name: string, allowedRoots?: string[]): Promise<{ workerId: string; credential: string }>;
  /** Connects a scripted worker; closed with the gateway. */
  connect(workerId: string, credential: string, os?: string, options?: ScriptedWorkerOptions): Promise<ScriptedWorker>;
  close(): Promise<void>;
}

export interface TestGateway extends ScriptedTestGateway {
  readonly db: TestDatabase;
  close(keepDatabase?: boolean): Promise<void>;
}

/** Starts SQLite, the gateway (UI API + worker link on one server) and a connected worker "laptop" (root /repo). */
export async function startTestGateway(
  options: GatewayRpcOptions & {
    worker?: ScriptedWorkerOptions;
    database?: TestDatabase;
    storage?: { db: TestDatabase; secretsKey: Buffer; workerId: string; workerCredential: string };
  } = {},
): Promise<TestGateway> {
  const owned = !options.storage && !options.database;
  const db = options.storage?.db ?? options.database ?? (await startTestDatabase());
  const secretsKey = options.storage?.secretsKey ?? randomBytes(32);

  const auditDirectory = process.env["CANOPY_SQL_AUDIT_DIR"];

  const audit = auditDirectory
    ? await (await import("../../../scripts/bench/test-audit.ts")).testAudit(db.layer, auditDirectory)
    : undefined;

  let runtime: GatewayRuntime;

  try {
    if (audit) {
      runtime = ManagedRuntime.make(gatewayServices(secretsKey).pipe(Layer.provideMerge(audit.layer)));

      if (options.diagnostics) {
        const monitor = new DatabaseMonitor();
        monitor.configureSqlite(sqliteReadConnections(db.path));
        bindDatabaseMonitor(runtime, monitor);
      }
    } else {
      runtime = gatewayRuntime(
        { CANOPY_SQLITE_PATH: db.path, CANOPY_SECRETS_KEY: secretsKey.toString("base64") },
        { databaseDiagnostics: Boolean(options.diagnostics) },
      );
    }
  } catch (error) {
    if (owned) await db.stop();
    await audit?.flush();
    throw error;
  }

  try {
    audit?.start();
    const userId = await ensureDevUser(runtime, "dev@localhost");

    const rpc = await startGatewayRpc(runtime, userId, secretsKey, {
      ...options,
      sqlitePath: options.sqlitePath ?? db.path,
    });

    try {
      const { disconnect, ...workers } = await connectScriptedWorkers(
        runtime,
        rpc,
        userId,
        options.worker,
        options.storage,
      );

      return {
        db,
        runtime,
        ...rpc,
        userId,
        secretsKey,
        ...workers,
        close: async (keepDatabase = false) => {
          try {
            await rpc.close(disconnect);
          } finally {
            await runtime.dispose();

            if (!keepDatabase) await db.stop();
            await audit?.flush();
          }
        },
      };
    } catch (error) {
      await rpc.close();
      throw error;
    }
  } catch (error) {
    await runtime.dispose();

    if (owned) await db.stop();
    await audit?.flush();
    throw error;
  }
}

/** Collects WatchThread updates until the predicate holds (10 s at most by default). */
export async function watchUntil(
  api: Client<typeof ui.GatewayService>,
  threadId: string,
  done: (updates: ui.ThreadUpdate[]) => boolean,
  onUpdate?: (u: ui.ThreadUpdate) => void,
  timeoutMs = 10_000,
): Promise<ui.ThreadUpdate[]> {
  const controller = new AbortController();
  const updates: ui.ThreadUpdate[] = [];
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for await (const update of api.watchThread({ threadId }, { signal: controller.signal })) {
      updates.push(update);
      onUpdate?.(update);

      if (done(updates)) break;
    }
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }

  return updates;
}

/** Agent messages in a list of updates (snapshot items and live events). */
export const answers = (updates: ui.ThreadUpdate[]) =>
  [
    ...updates.flatMap((u) => (u.change.case === "snapshot" ? u.change.value.items.map((i) => i.item) : [])),
    ...updates.flatMap((u) =>
      u.change.case === "event" && u.change.value.event?.body.case === "itemCompleted"
        ? [u.change.value.event.body.value.item]
        : [],
    ),
  ].flatMap((item) => (item?.content.case === "agentMessage" ? [item.content.value.text] : []));

/** Message of the error a call fails with ("" if it succeeds). `await expect(p).rejects` hangs on Connect calls in Bun 1.4. */
export const failure = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "",
    (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  );
