import { randomBytes } from "node:crypto";
import type { Client } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { migrate } from "@canopy/db";
import type { TestPostgres } from "@canopy/db/testing";
import type { GatewayCore } from "@canopy/gateway/core";
import { GatewayStore } from "@canopy/gateway/store";
import { Layer, ManagedRuntime } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { DatabaseMonitor, bindDatabaseMonitor, observedSql } from "../../../apps/gateway/src/diagnostics/database.ts";
import { gatewayServices } from "../../../apps/gateway/src/runtime.ts";
import type { CoreRuntime } from "../../../apps/gateway/src/core/core-context.ts";
import { startGatewayRpc, type GatewayRpcOptions } from "./gateway-rpc.ts";
import { connectScriptedWorkers } from "./scripted-gateway-workers.ts";
import type { ScriptedWorker, ScriptedWorkerOptions } from "./scripted-worker.ts";

export { SERVICE_TOKEN } from "./gateway-rpc.ts";

export * from "./scripted-worker.ts";

export type TestRuntime = CoreRuntime;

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
  readonly pg: TestPostgres;
  close(keepDatabase?: boolean): Promise<void>;
}

/** Starts PostgreSQL, the gateway (UI API + worker link on one server) and a connected worker "laptop" (root /repo). */
export async function startTestGateway(
  options: GatewayRpcOptions & {
    worker?: ScriptedWorkerOptions;
    postgres?: TestPostgres;
    storage?: { pg: TestPostgres; secretsKey: Buffer; workerId: string; workerCredential: string };
  } = {},
): Promise<TestGateway> {
  const pg =
    options.storage?.pg ??
    options.postgres ??
    (await (await import("@canopy/db/testing")).startPostgres({ migrated: true }));

  const secretsKey = options.storage?.secretsKey ?? randomBytes(32);
  const monitor = options.diagnostics ? new DatabaseMonitor() : undefined;

  const database: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> = monitor
    ? observedSql(monitor).pipe(Layer.provideMerge(pg.poolLayer))
    : pg.layer;

  const auditDirectory = process.env["CANOPY_SQL_AUDIT_DIR"];

  const audit = auditDirectory
    ? await (await import("../../../scripts/bench/test-audit.ts")).testAudit(database, auditDirectory)
    : undefined;

  const measured = audit?.layer ?? database;

  const runtime: TestRuntime = ManagedRuntime.make(gatewayServices(secretsKey).pipe(Layer.provideMerge(measured)));

  if (monitor) bindDatabaseMonitor(runtime, monitor);

  await runtime.runPromise(migrate);
  audit?.start();
  const userId = await runtime.runPromise(GatewayStore.use((s) => s.ensureUser("dev@localhost", "Dev")));

  const rpc = await startGatewayRpc(runtime, userId, secretsKey, options);

  try {
    const { disconnect, ...workers } = await connectScriptedWorkers(
      runtime,
      rpc,
      userId,
      options.worker,
      options.storage,
    );

    return {
      pg,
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

          if (!keepDatabase) await pg.stop();
          await audit?.flush();
        }
      },
    };
  } catch (error) {
    await rpc.close();
    await runtime.dispose();

    if (!options.storage && !options.postgres) await pg.stop();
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
