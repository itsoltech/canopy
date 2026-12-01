import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { SqlClient } from "effect/sql";
import { startTestGateway, eventually, type TestGateway } from "./support/gateway.ts";

describe.skipIf(!dockerAvailable)("local thread durable liveness", () => {
  let gateway: TestGateway;
  let thread: string;
  let project: string;

  beforeAll(async () => {
    gateway = await startTestGateway({ watchProbeMs: 100 });
    project = (await gateway.api.createProject({ name: "Local project" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/local" })
    ).workspace!.id;

    thread = (
      await gateway.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        title: "Before",
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
  });
  afterAll(async () => {
    await gateway?.close();
  });

  test("an open local watch recovers a missed finish and metadata fan-out without reopening the UI", async () => {
    const abort = new AbortController();
    let snapshot: ui.ThreadSnapshot | undefined;
    let error: unknown;
    let syncing = 0;

    const read = (async () => {
      try {
        for await (const update of gateway.api.watchThread(
          { threadId: thread, incremental: true, pageSize: 24 },
          { signal: abort.signal },
        )) {
          if (update.syncing) syncing++;
          snapshot = applyThreadUpdate(snapshot, update);
        }
      } catch (cause) {
        if (!abort.signal.aborted) error = cause;
      }
    })();

    const publish = gateway.core.hub.publishThread.bind(gateway.core.hub);

    try {
      expect(
        await eventually(
          async () => snapshot?.thread?.title,
          (value) => value === "Before",
        ),
      ).toBe("Before");
      gateway.worker.holdTurns = true;

      const turn = (
        await gateway.api.sendMessage({ threadId: thread, text: "Hold the turn", clientRequestId: crypto.randomUUID() })
      ).turn!;

      expect(
        await eventually(
          async () => snapshot?.thread?.status,
          (value) => value === "running",
        ),
      ).toBe("running");
      gateway.core.hub.publishThread = () => {};

      await gateway.api.updateThread({ threadId: thread, title: "After missed fan-out" });
      gateway.worker.finish(thread, turn.id);
      expect(
        await eventually(
          async () =>
            snapshot?.thread?.status === "idle" &&
            snapshot?.thread?.title === "After missed fan-out" &&
            snapshot.turns.some((t) => t.id === turn.id && t.status === "completed"),
          Boolean,
          5000,
        ),
      ).toBe(true);
      expect(syncing).toBeGreaterThan(0);
      expect(error).toBeUndefined();
    } finally {
      gateway.core.hub.publishThread = publish;
      gateway.worker.holdTurns = false;
      abort.abort();
      await read;
    }
  }, 10_000);

  test("an open local watch recovers project secret changes when the Hub misses them", async () => {
    const name = "WATCH_TEST";
    const requestId = Bun.randomUUIDv7();
    const abort = new AbortController();
    const publish = gateway.core.hub.publishThread;

    const runSql = <A extends object>(text: string, ...params: string[]) =>
      gateway.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, params)));

    const revisions = () =>
      runSql<{ revision: string; entity_id: string | null }>(
        `SELECT revision::text,entity_id FROM computer_thread_changes
         WHERE owner_user_id=$1::uuid AND thread_id=$2::uuid AND entity_kind='thread_controls' ORDER BY revision`,
        gateway.userId,
        thread,
      );

    await gateway.api.putProjectSecret({ projectId: project, name, value: `synthetic-${requestId}` });
    gateway.core.hub.publishThread = (id, update) => {
      if (update.change.case !== "secret") publish.call(gateway.core.hub, id, update);
    };

    gateway.worker.holdTurns = true;
    let turnId: string | undefined;
    let snapshot: ui.ThreadSnapshot | undefined;
    let failure: unknown;

    const read = (async () => {
      try {
        for await (const update of gateway.api.watchThread(
          { threadId: thread, incremental: true },
          { signal: abort.signal },
        ))
          snapshot = applyThreadUpdate(snapshot, update);
      } catch (error) {
        if (!abort.signal.aborted) failure = error;
      }
    })();

    const waitForSecret = (status: string) =>
      eventually(
        async () => snapshot?.secrets.find((entry) => entry.requestId === requestId),
        (entry) => entry?.status === status,
        2000,
      );

    try {
      expect(
        await eventually(
          async () => snapshot?.thread?.id,
          (id) => id === thread,
          2000,
        ),
      ).toBe(thread);
      const { turn } = await gateway.api.sendMessage({ threadId: thread, text: "Hold for the lease watch" });
      turnId = turn!.id;
      expect(
        await eventually(
          async () => snapshot?.turns.find((entry) => entry.id === turnId)?.status,
          (status) => status === "running",
          2000,
        ),
      ).toBe("running");
      await runSql(
        `INSERT INTO project_secret_leases(id,owner_user_id,project_id,thread_id,turn_id,worker_id,worker_epoch,name)
         SELECT $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,c.worker_id,c.epoch,$6
         FROM worker_connections c WHERE c.worker_id=$7::uuid`,
        requestId,
        gateway.userId,
        project,
        thread,
        turnId,
        name,
        gateway.workerId,
      );
      expect(await waitForSecret("saved")).toMatchObject({ projectSecret: name, status: "saved" });
      const beforeAck = await revisions();
      expect(beforeAck).toEqual([{ revision: expect.any(String), entity_id: null }]);

      await runSql(
        `UPDATE project_secret_leases SET last_delivery_at=now(),applied_revision=revision,file_path='/private/synthetic'
         WHERE id=$1::uuid`,
        requestId,
      );
      expect(await revisions()).toEqual(beforeAck);

      await gateway.api.deleteProjectSecret({ projectId: project, name });
      expect(await waitForSecret("revoked")).toMatchObject({ projectSecret: name, status: "revoked" });
      expect(await revisions()).toHaveLength(2);
      expect(failure).toBeUndefined();
    } finally {
      abort.abort();
      gateway.core.hub.publishThread = publish;
      gateway.worker.holdTurns = false;

      if (turnId) gateway.worker.finish(thread, turnId);
      await read;
    }
  }, 10_000);
});

const exactSteer = "abcd0000-0000-4000-8000-000000000001";

function seedInheritedSteers(sql: SqlClient.SqlClient, source: string, turn: string, owner: string) {
  const otherSteer = "abcd0000-0000-4000-8000-000000000002";

  return Effect.gen(function* () {
    yield* sql`INSERT INTO turn_steers(id,thread_id,turn_id,input,status,author_user_id)
      VALUES(${exactSteer},${source},${turn},'{}','delivered',${owner}),(${otherSteer},${source},${turn},'{}','delivered',${owner})`;
    const message = (itemId: string, clientId: string) => JSON.stringify({ itemId, userMessage: { clientId } });
    yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES(${source},'exact',${turn},'userMessage','completed',${message("exact", exactSteer)},4,4),
            (${source},'different-case',${turn},'userMessage','completed',${message("different-case", otherSteer.toUpperCase())},5,5)`;
  });
}

test("an open SQLite watch recovers an inherited edit across an exact journal revision without a Hub event", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("canopy-watch-fork-"), "gateway.sqlite"), randomBytes(32), {
    watchProbeMs: 30,
  });

  const project = crypto.randomUUID(),
    source = crypto.randomUUID(),
    fork = crypto.randomUUID();

  const turn = crypto.randomUUID(),
    later = crypto.randomUUID(),
    hidden = crypto.randomUUID(),
    rewind = crypto.randomUUID();

  const base = 9007199254740993n;
  const item = (id: string, msg: string) => JSON.stringify({ itemId: id, agentMessage: { text: msg } });
  const stop = new AbortController();

  try {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Fork','fork',${gw.userId})`;
            yield* sql`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,title,kind,runtime,provider,status)
        VALUES(${source},${project},${source},${gw.userId},'Parent','main','gateway','openai','idle')`;
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
        VALUES(${hidden},${source},1,'completed','user',${gw.userId},'{}',1,3),(${turn},${source},2,'completed','user',${gw.userId},'{}',4,5),(${later},${source},3,'completed','user',${gw.userId},'{}',6,10)`;
            yield* sql`INSERT INTO thread_rewinds(id,thread_id,owner_user_id,turn_id,client_request_id,status,command_id,source_provider_thread_id,completed_seq,restored_seq)
        VALUES(${rewind},${source},${gw.userId},${hidden},'rewind','restored',${crypto.randomUUID()},'session',4,9)`;
            yield* sql`INSERT INTO thread_rewind_turns(rewind_id,turn_id) VALUES(${rewind},${hidden})`;
            yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
        SELECT ${source},'hidden-'||value,${hidden},'agentMessage','completed',json_object('itemId','hidden-'||value,'agentMessage',json_object('text','Hidden at fork point')),3,3
        FROM json_each('[1,2,3,4,5,6]')`;
            yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
        VALUES(${source},'kept',${turn},'agentMessage','completed',${item("kept", "Before")},2,2),
        (${source},'later',${later},'agentMessage','completed',${item("later", "Excluded")},7,7)`;
            yield* sql`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,title,kind,runtime,provider,status,fork_source_thread_id,fork_after_turn_id)
        VALUES(${fork},${project},${fork},${gw.userId},'Fork','main','gateway','openai','idle',${source},${turn})`;
            yield* seedInheritedSteers(sql, source, turn, gw.userId);
          }),
        ),
      ),
    );
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE computer_thread_clock SET revision=${base} WHERE owner_user_id=${gw.userId}`,
      ),
    );
    const sequenceStop = new AbortController();

    try {
      for await (const update of gw.api.watchThread(
        { threadId: fork.toUpperCase(), sequence: true, pageSize: 1 },
        { signal: sequenceStop.signal, timeoutMs: 4000 },
      )) {
        if (update.change.case !== "snapshot") continue;
        expect(update.change.value.items.map((i) => i.item?.itemId)).toEqual(["kept", "exact", "different-case"]);
        expect(update.change.value.steers.map((s) => s.id)).toEqual([exactSteer]);
        expect(update.change.value.turns.map((t) => t.id)).toEqual([turn]);
        expect(update.change.value.historyHasMore).toBe(false);
        expect(update.change.value.historyItemsHasMore).toBe(false);
        break;
      }
    } finally {
      sequenceStop.abort();
    }

    let snapshots = 0,
      syncing = 0;

    for await (const update of gw.api.watchThread(
      { threadId: fork.toUpperCase(), incremental: true, pageSize: 8 },
      { signal: stop.signal, timeoutMs: 4000 },
    )) {
      if (update.syncing) syncing++;

      if (update.change.case !== "snapshot") continue;
      const snapshot = update.change.value;
      expect(snapshot.items.map((i) => i.item?.itemId)).toEqual(["kept", "exact", "different-case"]);
      snapshots++;
      const content = snapshot.items[0]?.item?.content;

      if (snapshots === 1) {
        expect(content).toMatchObject({ case: "agentMessage", value: { text: "Before" } });
        expect(snapshot.cursor.split(":")[1]).toBe(base.toString());
        await gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) =>
              sql`UPDATE thread_items SET content=${item("kept", "After")} WHERE thread_id=${source} AND item_id='kept'`,
          ),
        );
      } else {
        expect(content).toMatchObject({ case: "agentMessage", value: { text: "After" } });
        expect(BigInt(snapshot.cursor.split(":")[1]!)).toBeGreaterThan(base);
        break;
      }
    }

    expect(snapshots).toBe(2);
    expect(syncing).toBeGreaterThan(0);
  } finally {
    stop.abort();
    await gw.close();
  }
}, 10000);
