import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { freePort } from "./config.ts";
import { prepareLocalDatabase, type LocalDatabaseOptions } from "./local-database.ts";
import { localGatewayClient, localGatewayEnvironment, localGatewayTarget } from "./gateway-env.ts";
import { gatewayLiveness } from "./liveness.ts";
import { retireImportedPostgresLater } from "./postgres-retirement.ts";
import { until } from "./process.ts";

interface LocalServices extends LocalDatabaseOptions {
  webOrigin: string;
}

export async function startLocalServices(options: LocalServices) {
  const { directory, paths, secrets, env, supervisor, signal } = options;
  const database = await prepareLocalDatabase(options);
  const port = await freePort();
  const { target, certFile, keyFile } = await localGatewayTarget(directory, port, secrets.serviceToken);
  signal.throwIfAborted();
  supervisor.start({
    name: "gateway",
    command: paths.bun,
    args: [paths.gateway],
    cwd: dirname(paths.gateway),
    env: localGatewayEnvironment(env, secrets, {
      database,
      port,
      webOrigin: options.webOrigin,
      certFile,
      keyFile,
    }),
    restart: "continuous",
  });
  const probe = gatewayLiveness(target);
  await until(
    async () => {
      await probe();

      return true;
    },
    60_000,
    () => !signal.aborted,
  );

  if (database.engine === "sqlite") retireImportedPostgresLater(directory, options);
  const workerDirectory = join(directory, "local-worker");
  let token: string | undefined;

  if (!existsSync(join(workerDirectory, "worker.json")))
    token = (await localGatewayClient(target).createWorkerEnrollment({ name: `Canopy · ${hostname()}` })).token;

  return { target, workerDirectory, token, database };
}
