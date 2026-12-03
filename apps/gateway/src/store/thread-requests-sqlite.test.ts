import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { InteractionKind, InteractionRequestSchema } from "@canopy/contracts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Layer, ManagedRuntime } from "effect";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { GatewayStore } from "./store.ts";
import { storeHooksLayer } from "../store-hooks.ts";
import { threadRequestSnapshot } from "./thread-request-snapshot.ts";

test("SQLite approval polling detects same-sequence item edits, redacts output and checks the owner on resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-request-revision-"));
  const file = join(dir, "gateway.sqlite");

  const runtime = ManagedRuntime.make(
    GatewayStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer), Layer.provideMerge(sqliteLayer(file))),
  );

  const owner = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    thread = Bun.randomUUIDv7(),
    request = Bun.randomUUIDv7();

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','project')").run(project, owner);
    db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
      VALUES(?,?,?,?,'main','gateway','anthropic','idle')`).run(thread, thread, project, owner);

    const command = (name: string) =>
      JSON.stringify({ commandExecution: { command: name, output: "stored private output" } });

    db.query(`INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
      VALUES(?,'cmd','command_execution','in_progress',?,1,1)`).run(thread, command("before"));

    const permission = create(InteractionRequestSchema, {
      requestId: request.toUpperCase(),
      threadId: thread.toUpperCase(),
      itemId: "cmd",
      kind: InteractionKind.PERMISSION,
      requestJson: "{}",
    });

    const record = () => runtime.runPromise(GatewayStore.use((store) => store.recordInteraction(permission)));
    expect((await record()).requestId).toBe(request);
    expect((await record()).threadId).toBe(thread);
    const read = (user: string, rev?: string) => runtime.runPromise(threadRequestSnapshot(user, thread, rev));
    const emptyThread = Bun.randomUUIDv7();
    db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
      VALUES(?,?,?,?,'main','gateway','anthropic','idle')`).run(emptyThread, emptyThread, project, owner);
    expect((await runtime.runPromise(GatewayStore.use((s) => s.thread(emptyThread)))).pending_interactions).toBe(0);
    const first = await read(owner);
    expect(first?.snapshot.interactions.map((i) => i.requestId)).toEqual([request]);
    expect(first?.snapshot.items[0]?.item?.content).toMatchObject({
      case: "commandExecution",
      value: { command: "before", output: "" },
    });
    expect(await read(owner, first!.revision)).toBeUndefined();
    const denial = await read(Bun.randomUUIDv7(), first!.revision).then(() => "", String);
    expect(denial).toContain("Thread not found");
    db.query("UPDATE thread_items SET content=? WHERE thread_id=? AND item_id='cmd'").run(command("after"), thread);
    const changed = await read(owner, first!.revision);
    expect(changed?.snapshot.items[0]?.item?.content).toMatchObject({
      case: "commandExecution",
      value: { command: "after", output: "" },
    });
    db.query("UPDATE interaction_requests SET tool_name='updated' WHERE id=?").run(request);
    expect((await read(owner, changed!.revision))?.snapshot.interactions[0]?.toolName).toBe("updated");
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
