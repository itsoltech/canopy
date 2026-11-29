import { execFile } from "node:child_process";
import { appendFileSync, existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { TestPostgres } from "@canopy/db/testing";
import { freePort } from "../../../apps/desktop/src/runtime/config.ts";
import { testDatabase, testDatabasePool } from "../../../packages/db/src/testing-server.ts";

const exec = promisify(execFile);

/** A fresh local cluster for the hosted macOS runner, which has no Docker daemon. */
export async function nativePostgres(dir: string): Promise<TestPostgres> {
  const data = join(dir, "pgdata");
  const pwfile = join(dir, "init-password");
  writeFileSync(pwfile, "test\n", { mode: 0o600 });

  try {
    await exec(
      "initdb",
      [
        "-D",
        data,
        "-U",
        "postgres",
        "--encoding=UTF8",
        "--locale=C",
        "--no-sync",
        "--auth-local=reject",
        "--auth-host=scram-sha-256",
        `--pwfile=${pwfile}`,
      ],
      { timeout: 120_000 },
    );
  } finally {
    unlinkSync(pwfile);
  }

  const port = await freePort();
  appendFileSync(
    join(data, "postgresql.conf"),
    `\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nport = ${port}\n`,
  );

  const stop = async () => {
    if (existsSync(join(data, "postmaster.pid")))
      await exec("pg_ctl", ["-D", data, "-w", "-t", "15", "-m", "fast", "stop"], { timeout: 20_000 });
  };

  try {
    await exec("pg_ctl", ["-D", data, "-l", join(dir, "postgres.log"), "-w", "-t", "25", "start"], { timeout: 30_000 });

    // Keep sessions across cold simulator startup so the first Device RPC can reuse an authenticated connection.
    const pool = { minConnections: 4, connectTimeout: "60 seconds" } as const;

    return { layer: testDatabase(port, "postgres", pool), poolLayer: testDatabasePool(port, "postgres", pool), stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
