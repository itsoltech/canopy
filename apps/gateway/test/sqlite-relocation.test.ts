import { expect, test } from "bun:test";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { abortFence, commitSourceFence, readFence, requestDrain } from "../src/migration/relocation-fence.ts";
import { RelocationRuntime } from "../src/migration/relocation-fence-runtime.ts";
import { acquireSqliteLifecycle } from "../src/migration/sqlite-lifecycle.ts";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";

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
    {
      using db = openRelocationDatabase(path);

      const owner = randomUUID(),
        bot = randomUUID(),
        reset = randomUUID();

      db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
      db.query(
        "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'bot','{}','codex','native')",
      ).run(bot, owner);
      db.query(
        "INSERT INTO bot_history_resets(id,bot_id,request_id,cutoff_seq,lease_until) VALUES(?,?,?,1,'9999-12-31T23:59:59.000000Z')",
      ).run(reset, bot, reset);
      expect(await guard.refresh()).toBe(false);
      expect(await guard.claimShutdown()).toBe(false);
      db.query("UPDATE bot_history_resets SET lease_until='2000-01-01T00:00:00.000000Z' WHERE id=?").run(reset);
    }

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
