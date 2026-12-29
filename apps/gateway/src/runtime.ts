import { sqliteLayer, sqliteReadConnections, type SqliteObservation } from "@canopy/db/sqlite-client";
import { gatewayInstallationId } from "./sqlite-migrate.ts";
import { PgClient, PgPool } from "@effect/sql-pg";
import { POSTGRES_MAX_MESSAGE_BYTES } from "@canopy/db";
import { Effect, Layer, ManagedRuntime, Redacted } from "effect";
import type { SqlClient, SqlConnection, SqlError } from "effect/sql";
import { DatabaseMonitor, bindDatabaseMonitor, observedReserve, observedSql } from "./diagnostics/database.ts";
import { observedBorrow } from "./diagnostics/database-borrow.ts";
import { observed, ObservedConnection } from "./diagnostics/database-connection.ts";
import { databaseUrl } from "@canopy/db/database-credentials";
import { selectedMigration } from "./migrate-cli.ts";
import { BotStore } from "./bots/store.ts";
import { MessengerStore } from "./messengers/store.ts";
import { ConnectorStore } from "./connectors/store.ts";
import { GitHubStore } from "./github/store.ts";
import { storeHooksLayer } from "./store-hooks.ts";
import {
  AgentBusStore,
  AttachmentStore,
  BackgroundTaskStore,
  GatewayStore,
  PrCheckWatchStore,
  ProcessWatchdogStore,
  GoalStore,
  Ingest,
  loadSecretsKeyRing,
  ModelStore,
  InstanceStore,
  QueueStore,
  SecretsKeyRing,
  SettingsStore,
  SteerStore,
} from "./store/index.ts";

/** Database-backed services of the gateway, shared by main.ts and cli.ts. */
export function gatewayRuntime(
  env: Readonly<Record<string, string | undefined>>,
  options: { databaseDiagnostics?: boolean } = {},
) {
  const keys = loadSecretsKeyRing(env);
  const monitor = new DatabaseMonitor();
  const measured = databaseLayer(env, monitor, options.databaseDiagnostics !== false);

  const runtime = ManagedRuntime.make(gatewayServices(keys).pipe(Layer.provideMerge(measured)));
  bindDatabaseMonitor(runtime, monitor);

  return runtime;
}

function databaseLayer(
  env: Readonly<Record<string, string | undefined>>,
  monitor: DatabaseMonitor,
  measure: boolean,
): Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> {
  const path = env["CANOPY_SQLITE_PATH"];

  if (path) {
    if (!gatewayInstallationId(env, path)) throw new Error("The gateway SQLite database is not ready.");
    monitor.configureSqlite(sqliteReadConnections(path));
    const connections = new WeakMap<SqlConnection.Connection, ObservedConnection>();

    const observe: SqliteObservation = {
      workerCapacity: (capacity) => monitor.workerCapacity(capacity),
      budgetExceeded: () => monitor.collector?.measure(56, 1),
      reserve: (acquire, pool) => observedReserve(acquire, monitor, pool),
      borrow: (borrow, pool) =>
        observedBorrow(
          (use) =>
            borrow((connection) => {
              let wrapped = connections.get(connection);

              if (!wrapped) {
                wrapped = new ObservedConnection(connection, monitor);
                connections.set(connection, wrapped);
              }

              return use(wrapped);
            }),
          monitor,
          pool,
        ),
      transaction: (work) => observed(monitor, "transaction", work),
    };

    return sqliteLayer(path, { existing: true, ...(measure && { observe }) });
  }

  const config = {
    url: Redacted.make(databaseUrl(env)),
    applicationName: "canopy-gateway",
    maxMessageSize: POSTGRES_MAX_MESSAGE_BYTES,
  };

  return measure
    ? observedSql(monitor).pipe(Layer.provideMerge(Layer.effect(PgPool.PgPool, PgPool.make(config))))
    : PgClient.layer(config);
}

/** Shared service composition for the application and opt-in database benchmarks. */
export function gatewayServices(keys: Buffer | SecretsKeyRing) {
  const ring = SecretsKeyRing.from(keys);
  // Only ring-sealed columns (docs/secrets.md) see the whole ring; the rest keeps CANOPY_SECRETS_KEY.
  const secretsKey = ring.root;

  return Layer.mergeAll(
    GatewayStore.layer(ring),
    Ingest.layer,
    AgentBusStore.layer,
    SettingsStore.layer,
    ModelStore.layer,
    SteerStore.layer,
    QueueStore.layer,
    GoalStore.layer,
    InstanceStore.layer(secretsKey),
    AttachmentStore.layer,
    BackgroundTaskStore.layer,
    PrCheckWatchStore.layer,
    ProcessWatchdogStore.layer,
    BotStore.layer(secretsKey),
    MessengerStore.layer(secretsKey),
    ConnectorStore.layer(secretsKey),
    GitHubStore.layer(secretsKey),
  ).pipe(Layer.provideMerge(storeHooksLayer));
}

export type GatewayRuntime = ReturnType<typeof gatewayRuntime>;

/** Applies pending migrations (development; production runs them as a separate deploy step). */
export async function migrateDatabase(
  runtime: GatewayRuntime,
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<string[]> {
  if (env["CANOPY_SQLITE_PATH"]) return [];
  const applied = await runtime.runPromise(selectedMigration(env));

  return applied.map(([id, name]) => `${id}_${name}`);
}

export const ensureDevUser = (runtime: GatewayRuntime, email: string) =>
  runtime.runPromise(GatewayStore.use((s) => s.ensureUser(email, email.split("@")[0] ?? "dev")));

/** CANOPY_NETWORK_PORT: a server (container) fixes the network access port it publishes.
 * Unset = the port chosen in the app (docs/network-access.md). */
export function networkPort(env: Readonly<Record<string, string | undefined>>) {
  const value = env["CANOPY_NETWORK_PORT"];

  if (!value) return undefined;
  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("CANOPY_NETWORK_PORT must be a port number from 1 to 65535");

  return port;
}

/** The web BFF's origin (CANOPY_WEB_ORIGIN): what HTTPS over Tailscale forwards to. The desktop sets it. */
export function webOrigin(env: Readonly<Record<string, string | undefined>>) {
  const value = env["CANOPY_WEB_ORIGIN"];

  if (!value) return undefined;
  const url = URL.parse(value);

  if (!url || !/^https?:$/.test(url.protocol) || url.origin !== value.replace(/\/$/, ""))
    throw new Error("CANOPY_WEB_ORIGIN must be an origin like http://127.0.0.1:3000");

  return url.origin;
}

export { Effect };
