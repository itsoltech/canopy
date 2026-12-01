import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { computerLink as link } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { qualifyId } from "@canopy/domain/computers";
import { tempDir } from "@canopy/testing";
import { Layer, ManagedRuntime, Schema } from "effect";
import { createSqliteSchema } from "../../packages/db/src/sqlite-schema/index.ts";
import { gatewayServices } from "../../apps/gateway/src/runtime.ts";
import { GatewayCore } from "../../apps/gateway/src/core/core.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { linkedMessage } from "../../apps/gateway/src/computers/remote.ts";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { linkedComputers } from "./support/computers.ts";
import { eventually } from "./support/gateway.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { workerRecordRows } from "../../apps/gateway/src/api/worker-records.ts";
import { localProjectIds } from "../../apps/gateway/src/api/routed-config.ts";

const receipt = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      thread_id: Schema.String,
      turn_id: Schema.String,
      machine: Schema.String,
      target_kind: Schema.String,
    }),
  ),
);

function home(share = false) {
  const file = join(tempDir("canopy-linked-sqlite-"), "gateway.sqlite");
  const owner = crypto.randomUUID();
  const foreign = crypto.randomUUID();
  const key = Buffer.alloc(32);
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  const bot = crypto.randomUUID();
  const foreignBot = crypto.randomUUID();

  for (const [user, id] of [
    [owner, bot],
    [foreign, foreignBot],
  ] as const) {
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?, 'Owner','user')").run(
      user,
      user + "@test.local",
    );
    db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(?,?,'test',?,'codex','native')`).run(
      id,
      user,
      JSON.stringify({ name: "Bot", provider: "PROVIDER_CODEX", providerInstance: "native" }),
    );
  }

  return () => {
    const runtime = ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));
    const core = new GatewayCore({ role: "desktop", runtime, instanceId: crypto.randomUUID(), userId: owner });
    const store = new ComputerStore(runtime, owner, key);

    const computers = linkedComputers({
      core,
      store,
      ...(share && { shared: {} }),
      host: "127.0.0.1",
      heartbeatMs: 100,
      serve: remoteServe(uiHandlers(core), core),
    });

    core.computers = computers;
    core.network = computers.options.network;

    return {
      core,
      bot,
      foreignBot,
      store,
      computers,
      close: async () => {
        await computers.close();
        core.secrets.stop();
        await core.diagnostics.stop();
        await runtime.dispose();
      },
    };
  };
}

async function offlineThread(store: ComputerStore) {
  const project = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const workspace = crypto.randomUUID();
  const thread = crypto.randomUUID();
  await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Project','project')", [
    project,
    store.owner,
  ]);
  await store.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES($1,$2,'Offline','unused')", [
    worker,
    store.owner,
  ]);
  await store.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/src')", [
    workspace,
    project,
    worker,
  ]);
  await store.query(
    `INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider,worker_id,workspace_id,cwd)
    VALUES($1,$2,$3,$1,'main','worker','codex',$4,$5,'/src')`,
    [thread, project, store.owner, worker, workspace],
  );

  return thread;
}

test("pinned SQLite homes admit a linked bot turn for its owner and replay the same receipt after restart", async () => {
  const a = home()();
  const open = home();
  let b = open();

  try {
    await a.computers.start();
    await b.computers.start();
    const peer = b.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);

    const connected = async () =>
      expect(
        await eventually(
          async () =>
            a.computers.reachable().includes(peer) && b.computers.reachable().includes(a.computers.hello().nodeId),
          Boolean,
          10000,
        ),
      ).toBe(true);

    await connected();

    const call = async (target: string, id: string, kind: "bot" | "thread" = "bot") => {
      const request = create(link.LinkedAgentCallSchema, {
        operation: "send",
        callId: id,
        actorId: a.bot,
        actorKind: "bot",
        hops: 1,
        argumentsJson: JSON.stringify({ target, target_kind: kind, prompt: "from another computer" }),
      });

      for await (const response of a.computers.remote(
        peer,
        link.LinkedAgentsService.method.callAgentBus,
        request,
        AbortSignal.timeout(5000),
      )) {
        return receipt(linkedMessage(link.LinkedAgentResultSchema, response).resultJson);
      }

      throw new Error("Missing linked agent receipt");
    };

    const offline = await offlineThread(b.store);
    await expect(call(offline, crypto.randomUUID(), "thread")).rejects.toThrow("The target worker is offline");
    expect(await b.store.query("SELECT id FROM turns WHERE thread_id=$1", [offline])).toHaveLength(0);

    const denied = crypto.randomUUID();
    await expect(call(b.foreignBot, denied)).rejects.toThrow("bot not found");
    expect(await b.store.query("SELECT id FROM bot_turns WHERE bot_id=$1", [b.foreignBot])).toHaveLength(0);
    expect(await b.store.query("SELECT call_id FROM computer_agent_calls WHERE call_id=$1", [denied])).toHaveLength(0);
    const id = crypto.randomUUID();
    const admitted = await call(b.bot, id);
    expect(admitted.thread_id).toBe(qualifyId(b.bot, peer));
    await b.close();
    b = open();
    await b.computers.start();
    expect(b.computers.hello().nodeId).toBe(peer);
    await connected();
    expect(await call(b.bot, id)).toEqual(admitted);
    const turns = await b.store.query<{ id: string }>("SELECT id FROM bot_turns WHERE bot_id=$1", [b.bot]);
    expect(turns).toHaveLength(1);
    expect(qualifyId(turns[0]!.id, peer)).toBe(admitted.turn_id);
    expect(
      await b.store.query("SELECT call_id FROM computer_agent_calls WHERE call_id=$1 AND owner_user_id=$2", [
        id,
        b.store.owner,
      ]),
    ).toHaveLength(1);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 30000);

test("routed configuration reads see uncommitted project IDs and exact remote worker revisions", async () => {
  const b = home(true)();
  const project = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const revision = 9007199254740993n;

  try {
    await b.computers.start();
    await expect(
      b.core[coreState].actions.transaction(async () => {
        await b.store.query(
          "INSERT INTO config_items(owner_user_id,kind,global_id,local_id,revision) VALUES($1,'project',$2,$2,1)",
          [b.store.owner, project],
        );
        const name = { value: "Laptop", hlc: "1.0", prev: "" };
        await b.store.query(
          "INSERT INTO config_items(owner_user_id,kind,global_id,home_node_id,fields,revision) VALUES($1,'worker',$2,$3,$4,$5)",
          [b.store.owner, worker, "f".repeat(64), JSON.stringify({ name }), revision],
        );
        expect((await localProjectIds(b.core)).has(project)).toBe(true);
        const record = (await workerRecordRows(b.core)).find((r) => r.global_id === worker);
        expect(record?.fields["name"]).toEqual(name);
        expect(record?.revision).toBe(revision.toString());
        throw new Error("cancel configuration admission");
      }),
    ).rejects.toThrow("cancel configuration admission");
    expect((await localProjectIds(b.core)).has(project)).toBe(false);
    expect(await workerRecordRows(b.core)).toHaveLength(0);
  } finally {
    await b.close();
  }
});
