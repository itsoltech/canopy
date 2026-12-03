import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Layer, ManagedRuntime } from "effect";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { GatewayStore } from "./store.ts";
import { storeHooksLayer } from "../store-hooks.ts";

test("SQLite worker config rotates the global secret independently and retains exact version after reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-worker-config-"));
  const file = join(dir, "gateway.sqlite");

  const owner = Bun.randomUUIDv7(),
    worker = Bun.randomUUIDv7();

  const open = () =>
    ManagedRuntime.make(
      GatewayStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer), Layer.provideMerge(sqliteLayer(file))),
    );

  const writer = open(),
    reader = open();

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker','test-hash',?)").run(
      worker,
      owner,
    );
    db.query("INSERT INTO worker_configs(worker_id,version,config,updated_by) VALUES(?,9007199254740992,'{}',?)").run(
      worker,
      owner,
    );

    const put = (scope: string | null, plaintext: string) =>
      writer.runPromise(
        GatewayStore.use((s) => s.putSecret({ ownerUserId: scope, name: "fixture", plaintext, createdBy: owner })),
      );

    const global = await put(null, "test-old");
    const personal = await put(owner, "test-personal");
    expect(await put(null, "test-rotated")).toBe(global);
    expect(personal).not.toBe(global);
    expect(
      await writer.runPromise(
        GatewayStore.use((s) =>
          s.setWorkerConfig(worker, { profiles: [{ id: "global" }, { id: "personal" }] }, owner, { global, personal }),
        ),
      ),
    ).toBe(9007199254740993n);
    await writer.dispose();
    const config = await reader.runPromise(GatewayStore.use((s) => s.workerConfig(worker)));
    expect(config?.version).toBe(9007199254740993n);
    expect(config?.profiles.map((p) => p.apiKey)).toEqual(["test-rotated", "test-personal"]);
    expect(
      db.query<{ config: string }, [string]>("SELECT config FROM worker_configs WHERE worker_id=?").get(worker)!.config,
    ).not.toContain("test-");
  } finally {
    await Promise.all([writer.dispose(), reader.dispose()]);
    rmSync(dir, { recursive: true, force: true });
  }
});
