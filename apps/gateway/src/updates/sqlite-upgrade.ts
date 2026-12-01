import { awaitsStartup, beginGatewaySqliteUpgrade, installKind, readUpdateRecord } from "@canopy/updater";
import { trySqliteLifecycle } from "../migration/sqlite-lifecycle.ts";
import { CANOPY_VERSION } from "@canopy/domain/release/version";

/** Enter the one-time PG -> SQLite phase before loading the gateway or running its external migrator.
 * The old resident supervisor restarts its child directly, bypassing systemd's pre-start migrator. */
export async function protectGatewaySqliteUpgrade(
  env: NodeJS.ProcessEnv,
  path: string,
  operation: "migrate" | "serve",
  binary = { kind: installKind(), path: process.execPath, version: CANOPY_VERSION },
) {
  if (binary.kind !== "binary") return;
  const record = await readUpdateRecord(binary.path);

  if (!awaitsStartup(record) || record.version !== binary.version || record.previousGatewayDatabase === "sqlite")
    return;

  // A concurrent pre-start migrator and gateway can both observe "restarting". Serialize the reread
  // and rename so a delayed writer cannot replace a later success or a newly staged command.
  if (!(await markDatabaseUpgrade(binary.path, binary.version))) return;
  const { preparePublishedGatewaySqlite } = await import("../sqlite-migrate.ts");

  if (await preparePublishedGatewaySqlite(env, path)) return;

  if (operation === "serve" && (env["CANOPY_MIGRATE"] ?? "1") !== "1")
    throw new Error(
      "SQLite import is pending. Run canopy-gateway migrate with the migration credentials before starting this gateway.",
    );

  if (!env["CANOPY_DATABASE_URL"])
    throw new Error("The PostgreSQL source is required to upgrade this gateway to SQLite.");
}

async function markDatabaseUpgrade(path: string, version: string) {
  for (;;) {
    using lock = trySqliteLifecycle(path + ".update");

    if (lock) return await beginGatewaySqliteUpgrade(path, version);
    await Bun.sleep(25);
  }
}
