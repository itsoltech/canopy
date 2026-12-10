import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Layer, ManagedRuntime } from "effect";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { gatewayServices } from "../runtime.ts";
import { ComputerStore } from "./store.ts";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { Routes } from "./routes.ts";
import { validateMoveContent } from "./move-validation.ts";
import { ActionContext } from "../core/action-context.ts";
import {
  applyBot,
  freezeThread,
  exportThread,
  unfreezeSource,
  commitSource,
  decideTarget,
  exportBot,
  freezeBot,
  moveRow,
  payloadOf,
  stage,
} from "./move-state.ts";

function home() {
  const file = join(tempDir("canopy-computer-move-"), "gateway.sqlite");
  const owner = crypto.randomUUID();
  const key = Buffer.alloc(32);
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);

  const runtime = () => ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));

  return Object.assign(() => new ComputerStore(runtime(), owner, key), { runtime, owner, key });
}

test("a pairing code admits only one competing connection and retains its grant and route order", async () => {
  const open = home();
  const first = open();
  const second = open();

  try {
    const local = await first.identity();
    const remote = await generateIdentity();

    const hello = create(link.NodeHelloSchema, {
      nodeId: remote.nodeId,
      name: "Remote",
      addresses: ["https://remote.test"],
    });

    const invite = await first.invitation(local.fingerprint, [], false);
    const secret = invite.code.replaceAll("-", "").slice(local.fingerprint.length);
    const attempts = await Promise.allSettled([first, second].map((s) => s.pair(secret, hello, remote.certificate)));
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(String(attempts.find((a) => a.status === "rejected")?.reason)).toContain("already used");
    const routes = new Routes(second);
    await routes.add(remote.nodeId, ["https://manual.test"], "manual");
    await routes.success(remote.nodeId, "https://manual.test", 10);
    expect((await first.peer(remote.nodeId))?.share_config).toBe(false);
    expect((await first.peer(remote.nodeId))?.addresses).toEqual(["https://manual.test", "https://remote.test"]);
  } finally {
    await first.runtime.dispose();
    await second.runtime.dispose();
  }
});

test("a committed bot move survives restart and preserves the exact read boundary across sequence renumbering", async () => {
  const from = home()();
  const target = home();
  let to = target();
  const bot = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const id = crypto.randomUUID();
  const sourceNode = "a".repeat(64);
  const targetHome = { nodeId: "b".repeat(64), name: "B" };
  const seen = 9007199254740992n;

  try {
    await from.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance,last_read_seq) VALUES($1,$2,'test',$3,'codex','native',$4)",
      [bot, from.owner, JSON.stringify({ name: "Bot", provider: "PROVIDER_CODEX", providerInstance: "native" }), seen],
    );
    await from.query(
      "INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES($1,$2,'turn','input','completed')",
      [turn, bot],
    );

    for (const [seq, message] of [
      [seen, "summary"],
      [seen + 1n, "unread"],
    ] as const)
      await from.query(
        "INSERT INTO bot_messages(id,bot_id,turn_id,seq,message_key,sender_id,recipient_id,text,messenger_label,messenger_body) VALUES($1,$2,$3,$4,$5,'user',$2,$5,'Canopy · from Slack','original message')",
        [crypto.randomUUID(), bot, turn, seq, message],
      );
    const request = crypto.randomUUID();
    await from.query(
      "INSERT INTO bot_history_resets(id,bot_id,request_id,cutoff_seq,lease_until) VALUES($1,$2,$3,$4,'9999-12-31T23:59:59.000000Z')",
      [turn, bot, request, seen],
    );
    expect((await freezeBot(from, { moveId: id, botId: bot, target: targetHome.nodeId })).error).toContain(
      "summarizing",
    );
    await from.query("UPDATE bot_history_resets SET lease_until=NULL WHERE id=$1", [turn]);
    await from.query("UPDATE bots SET history_generation=$1 WHERE id=$2", [turn, bot]);
    expect((await freezeBot(from, { moveId: id, botId: bot, target: targetHome.nodeId })).error).toBe("");

    const transfer = create(link.MovePrepareSchema, {
      moveId: id,
      kind: "bot",
      itemId: bot,
      bot: await exportBot(from, bot, "A", sourceNode),
    });

    validateMoveContent(transfer);
    expect(await stage(to, sourceNode, transfer, {}, [])).toBe("prepared");
    expect(await commitSource(from, (await moveRow(from, id))!, targetHome, sourceNode)).toBe("committed");
    expect(await decideTarget(to, sourceNode, id, "commit")).toBe("committed");
    await to.runtime.dispose();
    to = target();
    const record = (await moveRow(to, id))!;
    const restored = await payloadOf(to, record);
    await applyBot(to, record, targetHome, restored.bot!);
    await applyBot(to, record, targetHome, restored.bot!);
    expect((await moveRow(to, id))?.state).toBe("done");
    expect(
      await to.query(
        "SELECT b.history_generation,r.request_id,CAST(r.cutoff_seq AS TEXT) AS cutoff FROM bots b JOIN bot_history_resets r ON r.bot_id=b.id WHERE b.id=$1 AND r.lease_until IS NULL",
        [bot],
      ),
    ).toEqual([{ history_generation: turn, request_id: request, cutoff: String(seen) }]);
    expect(
      await to.query(
        "SELECT text,messenger_label,messenger_body FROM bot_messages WHERE bot_id=$1 AND seq>(SELECT last_read_seq FROM bots WHERE id=$1) ORDER BY seq",
        [bot],
      ),
    ).toEqual([{ text: "unread", messenger_label: "Canopy · from Slack", messenger_body: "original message" }]);
    expect(await to.query("SELECT count(*) AS n FROM bot_messages WHERE bot_id=$1", [bot])).toEqual([{ n: 2 }]);
  } finally {
    await from.runtime.dispose();
    await to.runtime.dispose();
  }
});

test("rolling back a frozen thread restores the original schedule instant after restarting the source", async () => {
  const open = home();
  let store = open();
  const project = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const workspace = crypto.randomUUID();
  const schedule = crypto.randomUUID();
  const move = crypto.randomUUID();
  const at = "2030-10-12T02:03:04.123456Z";

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'A','a')", [project, store.owner]);
    await store.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES($1,$2,'worker','hash')", [
      worker,
      store.owner,
    ]);
    await store.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/src')", [
      workspace,
      project,
      worker,
    ]);
    await store.query(
      "INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider,worker_id,workspace_id,cwd,settings) VALUES($1,$2,$3,$1,'main','worker','codex',$4,$5,'/src',$6)",
      [thread, project, store.owner, worker, workspace, JSON.stringify({ model: "a" })],
    );
    await store.query(
      "INSERT INTO schedules(id,thread_id,created_by_user_id,project_id,kind,prompt,run_at,next_run_at) VALUES($1,$2,$3,$4,'once','run',$5,$5)",
      [schedule, thread, store.owner, project, at],
    );
    const frozen = await freezeThread(store, { moveId: move, threadId: thread, target: "b".repeat(64), placement: {} });
    expect(frozen.error).toBe("");
    expect(await store.query("SELECT status,next_run_at FROM schedules WHERE id=$1", [schedule])).toEqual([
      { status: "paused", next_run_at: null },
    ]);
    await store.runtime.dispose();
    store = open();
    const decision = (await moveRow(store, move))!;

    const transfer = await exportThread(
      store,
      async () => create(ui.ThreadSnapshotSchema),
      decision.frozen.family!,
      decision.frozen,
      "Source",
    );

    expect(JSON.parse(transfer.threads[0]!.schedulesJson[0]!)).toMatchObject({ status: "active", next_run_at: at });
    expect(await unfreezeSource(store, move, "Link closed", "aborted")).toBe("aborted");
    expect(await store.query("SELECT status,next_run_at FROM schedules WHERE id=$1", [schedule])).toEqual([
      { status: "active", next_run_at: at },
    ]);
    expect(await store.query("SELECT moved_to FROM threads WHERE id=$1", [thread])).toEqual([{ moved_to: null }]);
  } finally {
    await store.runtime.dispose();
  }
});

test("linked peer lookups see an uncommitted admission and lose it on rollback", async () => {
  const open = home();
  const runtime = open.runtime();
  const store = new ComputerStore(runtime, open.owner, open.key);
  const actions = new ActionContext(runtime);
  store.actions = actions;

  try {
    await expect(
      actions.transaction(async () => {
        await store.query(
          "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES($1,'peer','Remote','cert','fp')",
          [store.owner],
        );
        expect((await store.peer("peer"))?.name).toBe("Remote");
        throw new Error("cancel admission");
      }),
    ).rejects.toThrow("cancel admission");
    expect(await store.peer("peer")).toBeUndefined();
  } finally {
    await store.runtime.dispose();
  }
});
