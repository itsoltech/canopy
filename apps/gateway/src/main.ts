// tsyringe (through @peculiar/x509) needs the Reflect polyfill first. The gateway below is a dynamic import, so the
// bundler wraps it lazily and runs ESM dependencies before CJS ones: x509's own `import "reflect-metadata"` comes
// too late there. Loaded eagerly here, in the entry, it is in place before any of the gateway runs.
import "reflect-metadata";

import { gatewayDatabaseEnvironment } from "./database-path.ts";

const command = Bun.argv[2];
const env = gatewayDatabaseEnvironment(Bun.env);
const oneShot = command === "healthcheck" || command === "service" || Bun.argv.includes("--version");

if (command === "migrate" || command === "migration" || command === "storage" || command === "secrets")
  await import("./sqlite-native.ts");

// Neither `canopy-gateway web` (the web alone, src/web/serve.ts) nor the supervisor of a standalone binary loads the
// gateway: the supervisor stays a small watchdog process next to the one process that runs gateway and web.
if (command === "migrate") {
  if (Bun.argv.length === 3) await checkSqliteUpgrade("migrate");

  const { migrateCli } = await import("./migrate-cli.ts");

  process.exit(await migrateCli(Bun.argv.slice(3), env));
} else if (command === "migration") {
  const { migrationCli } = await import("./migration-cli.ts");

  process.exit(await migrationCli(Bun.argv.slice(3), env));
} else if (command === "storage") {
  const { storageCli } = await import("./storage-cli.ts");

  process.exit(await storageCli(Bun.argv.slice(3), env));
} else if (command === "secrets") {
  const { secretsCli } = await import("./secrets-cli.ts");

  process.exit(await secretsCli(Bun.argv.slice(3), env));
} else if (command === "web") {
  const { serveEmbeddedWeb } = await import("./web/serve.ts");
  const code = await serveEmbeddedWeb();

  if (code !== undefined) process.exit(code);
} else {
  const { installKind, superviseBinary } = await import("@canopy/updater");

  if (!oneShot && installKind() === "binary" && !process.env["CANOPY_SUPERVISED"])
    process.exit(
      await superviseBinary({ binaryPath: process.execPath, args: Bun.argv.slice(2), log: (m) => console.warn(m) }),
    );

  if (!oneShot) {
    await import("./sqlite-native.ts");
    await checkSqliteUpgrade("serve");
  }

  await import("./gateway.ts");
}

async function checkSqliteUpgrade(operation: "migrate" | "serve") {
  const path = env["CANOPY_SQLITE_PATH"];

  if (!path) return;
  const { protectGatewaySqliteUpgrade } = await import("./updates/sqlite-upgrade.ts");

  try {
    await protectGatewaySqliteUpgrade(env, path, operation);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not prepare the gateway database upgrade.");
    process.exit(1);
  }
}
