import { expect, test } from "bun:test";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { abortFence, commitSourceFence, readFence, requestDrain } from "../src/migration/relocation-fence.ts";
import { RelocationRuntime } from "../src/migration/relocation-fence-runtime.ts";
import { acquireSqliteLifecycle } from "../src/migration/sqlite-lifecycle.ts";

const temp = tempDirs();

test("SQLite keeps offline operations exclusive across startup, shutdown claims, abort and committed fences", async () => {
  const path = join(temp("canopy-sqlite-relocation-"), "gateway.sqlite");
  const env = { CANOPY_SQLITE_PATH: path };
  await bootstrapSqlite({ sqlitePath: path });

  {
    using _offline = acquireSqliteLifecycle(path);
    await expect(RelocationRuntime.open(env)).rejects.toThrow("database is in use");
  }

  const guard = await RelocationRuntime.open(env);
  const operation = randomUUID();

  try {
    expect(() => acquireSqliteLifecycle(path)).toThrow("database is in use");
    await expect(RelocationRuntime.open(env)).rejects.toThrow("database is in use");
    await requestDrain(env, operation);
    await expect(requestDrain(env, randomUUID())).rejects.toThrow("different operation");
    expect(await guard.refresh()).toBe(true);
    expect(await readFence(env)).toEqual({ operationId: operation, state: "draining" });
    expect(await abortFence(env, operation)).toEqual({ shuttingDown: false });
    expect(await guard.claimShutdown()).toBe(false);
    await requestDrain(env, operation);
    await guard.refresh();
    expect(await guard.claimShutdown()).toBe(true);
    expect(await abortFence(env, operation)).toEqual({ shuttingDown: true });
    expect(await abortFence(env, operation)).toEqual({ shuttingDown: true });
    await requestDrain(env, operation);
  } finally {
    await guard.close();
  }

  expect(await readFence(env)).toEqual({ operationId: operation, state: "drained" });
  await expect(RelocationRuntime.open(env)).rejects.toThrow("startup blocked by a relocation fence");
  await commitSourceFence(env, operation);
  expect(await readFence(env)).toEqual({ operationId: operation, state: "committed" });
  await expect(abortFence(env, operation)).rejects.toThrow("cannot be cleared");
});
