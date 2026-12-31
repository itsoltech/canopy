import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, ThreadEventSchema, TurnOutcome, computerLink as link } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { pruneDatabase } from "../../apps/gateway/src/maintenance/prune.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { ThreadMirror } from "../../apps/gateway/src/computers/mirror.ts";
import { commitMirrorUpdate, registerMirrorGeneration } from "../../apps/gateway/src/computers/mirror-persistence.ts";
import { startTestGateway, type TestGateway } from "./support/gateway.ts";

describe("bounded database retention preserves durable state", () => {
  let gateway: TestGateway;
  let thread: string;
  const firstCommandId = crypto.randomUUID();
  const samplePayload = new Uint8Array([0x0a, 0x00]);
  const emptyPayload = new Uint8Array();

  const query = <T extends object = Record<string, string>>(text: string, args: readonly unknown[] = []) =>
    gateway.core.linkedAgents.query<T>(text, [...args]);

  const due = () =>
    query(
      "UPDATE database_maintenance SET next_run_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') WHERE owner_user_id=$1",
      [gateway.userId],
    );

  const prune = async () => {
    await due();

    return gateway.runtime.runPromise(pruneDatabase(gateway.userId));
  };

  beforeAll(async () => {
    gateway = await startTestGateway();
    const project = (await gateway.api.createProject({ name: "Retention" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/retention" })
    ).workspace!.id;

    thread = (
      await gateway.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
  }, 60_000);
  afterAll(async () => {
    await gateway?.close();
  });

  test("terminal command payloads compact in batches across restart, keeping receipts and live commands", async () => {
    const liveIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const liveStatuses = ["pending", "delivered", "completed"] as const;
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 300; n++) {
              const id = n === 1 ? firstCommandId : crypto.randomUUID();
              yield* sql`INSERT INTO worker_commands(id,worker_id,thread_id,kind,payload,status,completed_at,expires_at,result)
                VALUES(${id},${gateway.workerId},${thread},'unloadThread',${samplePayload},'completed',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-8 days'),strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 day'),'{"receipt":true}')`;
            }

            for (let i = 0; i < 3; i++) {
              yield* sql`INSERT INTO worker_commands(id,worker_id,thread_id,kind,payload,status,completed_at,expires_at)
                VALUES(${liveIds[i]!},${gateway.workerId},${thread},'unloadThread',${samplePayload},${liveStatuses[i]!},strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 day'))`;
            }
          }),
        ),
      ),
    );
    await prune();
    expect(
      (
        await query<{ n: number }>(
          "SELECT count(*) n FROM worker_commands WHERE thread_id=$1 AND payload_pruned_at IS NOT NULL",
          [thread],
        )
      )[0]?.n,
    ).toBe(256);
    const foreign = crypto.randomUUID();
    await query("INSERT INTO users(id,email,display_name,role) VALUES($1,$2,'Synthetic','user')", [
      foreign,
      `${foreign}@example.test`,
    ]);
    await gateway.runtime.runPromise(pruneDatabase(foreign));
    expect(
      (
        await query<{ n: number }>(
          "SELECT count(*) n FROM worker_commands WHERE thread_id=$1 AND payload_pruned_at IS NOT NULL",
          [thread],
        )
      )[0]?.n,
    ).toBe(256);

    const storage = {
      db: gateway.db,
      secretsKey: gateway.secretsKey,
      workerId: gateway.workerId,
      workerCredential: gateway.workerCredential,
    };

    await gateway.close(true);
    gateway = await startTestGateway({ storage });
    await prune();
    expect(
      (
        await query<{ n: number }>(
          "SELECT count(*) n FROM worker_commands WHERE thread_id=$1 AND payload_pruned_at IS NOT NULL AND result->'receipt'='true'",
          [thread],
        )
      )[0]?.n,
    ).toBe(300);
    expect(
      (
        await query<{ n: number }>(
          "SELECT count(*) n FROM worker_commands WHERE id IN (SELECT value FROM json_each($1)) AND length(payload)=2 AND payload_pruned_at IS NULL",
          [JSON.stringify(liveIds)],
        )
      )[0]?.n,
    ).toBe(3);
  }, 30_000);

  test("rollback restores both pruning and the durable next-run marker", async () => {
    await query("UPDATE worker_commands SET payload=$2,payload_pruned_at=NULL WHERE id=$1", [
      firstCommandId,
      samplePayload,
    ]);
    await due();
    await expect(
      gateway.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* pruneDatabase(gateway.userId);

              return yield* Effect.fail(new Error("crash before commit"));
            }),
          );
        }),
      ),
    ).rejects.toThrow("crash before commit");
    expect(
      (
        await query<{ payload_pruned_at: string | null }>("SELECT payload_pruned_at FROM worker_commands WHERE id=$1", [
          firstCommandId,
        ])
      )[0]?.payload_pruned_at,
    ).toBeNull();
    expect(
      Boolean(
        (
          await query<{ due: number }>(
            "SELECT next_run_at<=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') AS due FROM database_maintenance WHERE owner_user_id=$1",
            [gateway.userId],
          )
        )[0]?.due,
      ),
    ).toBe(true);
  });

  test("journal batches retain the resume window without changing its epoch, head or user history", async () => {
    const owner = crypto.randomUUID();
    await query("INSERT INTO users(id,email,display_name,role) VALUES($1,$2,'Synthetic','user')", [
      owner,
      `${owner}@example.test`,
    ]);
    await query("INSERT INTO computer_thread_clock(owner_user_id,revision) VALUES($1,10300)", [owner]);
    await query(
      `WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM series WHERE n < 10300)
       INSERT INTO computer_thread_changes(owner_user_id,revision) SELECT $1,n FROM series`,
      [owner],
    );

    const before = (await query("SELECT epoch,revision FROM computer_thread_clock WHERE owner_user_id=$1", [owner]))[0];

    await gateway.runtime.runPromise(pruneDatabase(owner));
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM computer_thread_changes WHERE owner_user_id=$1", [owner]))[0]
        ?.n,
    ).toBe(10044);
    await query(
      "UPDATE database_maintenance SET next_run_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') WHERE owner_user_id=$1",
      [owner],
    );
    await gateway.runtime.runPromise(pruneDatabase(owner));
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM computer_thread_changes WHERE owner_user_id=$1", [owner]))[0]
        ?.n,
    ).toBe(10000);
    expect(
      (await query("SELECT epoch,revision FROM computer_thread_clock WHERE owner_user_id=$1", [owner]))[0],
    ).toEqual(before);
  });

  test("raw bot events prune only behind durable ACKs; terminal replay keeps its projection immutable", async () => {
    const bot = crypto.randomUUID();
    const turn = crypto.randomUUID();
    const command = crypto.randomUUID();
    await query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES($1,$2,$1,'{}','codex','native')",
      [bot, gateway.userId],
    );
    await query(
      "INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES($1,$2,$1,'synthetic','completed')",
      [turn, bot],
    );
    await query(
      "INSERT INTO worker_commands(id,worker_id,kind,payload,expires_at) VALUES($1,$2,'runBotTurn',$3,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 day'))",
      [command, gateway.workerId, emptyPayload],
    );
    await query(
      "INSERT INTO bot_harness_turns(turn_id,bot_id,worker_id,command_id,outcome,text,finished_at) VALUES($1,$2,$3,$4,1,'durable answer',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-8 days'))",
      [turn, bot, gateway.workerId, command],
    );
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 300; n++) {
              yield* sql`INSERT INTO bot_harness_events(event_id,turn_id,worker_id,journal_id,journal_seq,payload)
                VALUES(${crypto.randomUUID()},${turn},${gateway.workerId},'retention',${n},${emptyPayload})`;
            }
          }),
        ),
      ),
    );
    // An older unacknowledged journal must neither be deleted nor starve eligible turns.
    const blocked = crypto.randomUUID();
    const blockedCommand = crypto.randomUUID();
    await query(
      "INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES($1,$2,$1,'synthetic','completed')",
      [blocked, bot],
    );
    await query(
      "INSERT INTO worker_commands(id,worker_id,kind,payload,expires_at) VALUES($1,$2,'runBotTurn',$3,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 day'))",
      [blockedCommand, gateway.workerId, emptyPayload],
    );
    await query(
      "INSERT INTO bot_harness_turns(turn_id,bot_id,worker_id,command_id,outcome,finished_at) VALUES($1,$2,$3,$4,1,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-9 days'))",
      [blocked, bot, gateway.workerId, blockedCommand],
    );
    await query(
      "INSERT INTO bot_harness_events(event_id,turn_id,worker_id,journal_id,journal_seq,payload) VALUES($1,$2,$3,'unacknowledged',1,$4)",
      [crypto.randomUUID(), blocked, gateway.workerId, emptyPayload],
    );

    const replay = create(ThreadEventSchema, {
      eventId: crypto.randomUUID(),
      threadId: bot,
      turnId: turn,
      journalSeq: 300n,
      body: { case: "turnFinished", value: { outcome: TurnOutcome.FAILED } },
    });

    expect(await gateway.core.bots.run((s) => s.harnessEvent(gateway.workerId, "retention", replay))).toBe(true);
    await prune();
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM bot_harness_events WHERE turn_id=$1", [turn]))[0]?.n,
    ).toBe(44);
    await prune();
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM bot_harness_events WHERE turn_id=$1", [turn]))[0]?.n,
    ).toBe(0);
    replay.journalSeq = 500n;
    expect(await gateway.core.bots.run((s) => s.harnessEvent(gateway.workerId, "retention", replay))).toBe(true);
    expect((await gateway.core.bots.run((s) => s.harnessCursors(gateway.workerId, "retention")))[0]?.lastSeq).toBe(
      500n,
    );
    expect((await gateway.core.bots.run((s) => s.harnessTurn(turn)))?.text).toBe("durable answer");
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM bot_harness_events WHERE turn_id=$1", [turn]))[0]?.n,
    ).toBe(0);
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM bot_harness_events WHERE turn_id=$1", [blocked]))[0]?.n,
    ).toBe(1);
  });

  test("active and live staging generations survive, expired generations are fenced and removed in batches", async () => {
    const node = "retention-peer";
    await query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES($1,$2,'Synthetic','c','f')",
      [gateway.userId, node],
    );
    await query("INSERT INTO computer_mirror_state(owner_user_id,origin_node_id) VALUES($1,$2)", [
      gateway.userId,
      node,
    ]);
    const mirror = new ThreadMirror(new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey));
    const state = (await mirror.state(node))!;
    const staging = crypto.randomUUID();
    expect(await gateway.runtime.runPromise(registerMirrorGeneration(gateway.userId, node, staging, state))).toBe(true);
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 300; n++) {
              yield* sql`INSERT INTO computer_mirror_threads(owner_user_id,origin_node_id,generation,thread_id,snapshot,thread_metadata)
                VALUES(${gateway.userId},${node},${staging},${crypto.randomUUID()},${emptyPayload},${emptyPayload})`;
            }
          }),
        ),
      ),
    );
    await prune();
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM computer_mirror_threads WHERE generation=$1", [staging]))[0]
        ?.n,
    ).toBe(300);
    await query(
      "UPDATE computer_mirror_generations SET lease_until=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 second') WHERE generation=$1",
      [staging],
    );

    const committed = await commitMirrorUpdate(
      gateway.runtime,
      gateway.userId,
      node,
      staging,
      state,
      create(link.MirrorUpdateSchema, { commit: true, cursor: `${crypto.randomUUID()}:1` }),
      null,
    );

    expect(committed).toBe(false);
    await prune();
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM computer_mirror_threads WHERE generation=$1", [staging]))[0]
        ?.n,
    ).toBe(44);
    await prune();
    expect(
      (await query<{ n: number }>("SELECT count(*) n FROM computer_mirror_threads WHERE generation=$1", [staging]))[0]
        ?.n,
    ).toBe(0);
    expect((await mirror.state(node))?.generation).toBe(state.generation);
  });
});
