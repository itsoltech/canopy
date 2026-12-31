import { threadTaskItems } from "@canopy/domain/background-tasks";
import { threadCacheTail } from "@canopy/client-state/thread-cache-tail";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { loadThreadItem } from "@canopy/domain/thread-content";
import { Code } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
import { Effect } from "effect";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { ItemStatus, Provider, ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { prependThreadPage } from "@canopy/domain/history-pages";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, startTestGateway } from "./support/gateway.ts";

async function first(
  gateway: Pick<Awaited<ReturnType<typeof startTestGateway>>, "api">,
  input: MessageInitShape<typeof ui.WatchThreadRequestSchema>,
) {
  const abort = new AbortController();

  try {
    for await (const update of gateway.api.watchThread(input, { signal: abort.signal, timeoutMs: 5000 }))
      if (update.change.case === "snapshot") return update.change.value;
    throw new Error("Missing history window");
  } finally {
    abort.abort();
  }
}

describe("independent turn and item windows over gRPC", () => {
  let a: Awaited<ReturnType<typeof startTestGateway>>;
  let b: Awaited<ReturnType<typeof startTestGateway>>;
  let local: ReturnType<typeof linkedComputers>;
  let home: ReturnType<typeof linkedComputers>;
  let thread: string;
  let remote: string;
  let node: string;

  beforeAll(async () => {
    a = await startTestGateway({ role: "desktop" });
    b = await startTestGateway({ role: "desktop" });
    const project = (await b.api.createProject({ name: "Independent history windows" })).project!.id;

    const workspace = (
      await b.api.createWorkspace({ projectId: project, workerId: b.workerId, rootPath: "/repo/windows" })
    ).workspace!.id;

    thread = (await b.api.createThread({ projectId: project, workspaceId: workspace, provider: Provider.CODEX }))
      .thread!.id;
    const turnIds = Array.from({ length: 80 }, () => crypto.randomUUID());
    await b.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 80; n++) {
              yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
                VALUES(${turnIds[n - 1]!},${thread},${n},'completed','user',${b.userId},'{}',${n * 2 - 1},${n * 2})`;
            }

            for (let n = 1; n <= 160; n++) {
              const itemId = `item-${n}`;
              const turnId = turnIds[Math.floor((n - 1) / 2)]!;
              const content = JSON.stringify({ itemId, agentMessage: { text: "Saved message" } });
              yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
                VALUES(${thread},${itemId},${turnId},'agentMessage','completed',${content},${n},${n})`;
            }
          }),
        ),
      ),
    );

    const options = (gateway: typeof a) => ({
      store: new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey),
      core: gateway.core,
      host: "127.0.0.1",
      serve: remoteServe(uiHandlers(gateway.core)),
    });

    local = linkedComputers(options(a));
    home = linkedComputers(options(b));
    a.core.computers = local;
    b.core.computers = home;
    await local.start();
    await home.start();
    await home.pair(local.addresses[0]!, (await local.createPairing()).code);
    node = home.hello().nodeId;
    remote = qualifyId(thread, node);
    expect(
      await eventually(
        async () =>
          (
            await local.store.query<{ count: number }>(
              `SELECT count(*) AS count FROM thread_range_entities
              WHERE owner_user_id=$1 AND origin_node_id=$2 AND thread_id=$3 AND kind IN ('turn','item')`,
              [a.userId, node, thread],
            )
          )[0]!.count,
        (count) => count === 240,
        10_000,
      ),
    ).toBe(240);
  }, 20_000);

  afterAll(async () => {
    await local?.close();
    await home?.close();
    await a?.close();
    await b?.close();
  });

  test("sequence resume preserves supporting turns outside the primary turn page", async () => {
    let state = await first(b, { threadId: thread, sequence: true, pageSize: 24 });
    expect(state.items.length).toBe(128);
    expect(state.turns.length).toBe(64);
    await b.api.updateThread({ threadId: thread, title: "Window retained" });
    const abort = new AbortController();

    try {
      for await (const update of b.api.watchThread(
        { threadId: thread, sequence: true, syncCursor: state.syncCursor },
        { signal: abort.signal, timeoutMs: 5000 },
      )) {
        state = applyThreadUpdate(state, update);

        if (state.thread?.title === "Window retained") break;
      }
    } finally {
      abort.abort();
    }

    expect(state.items.length).toBe(128);
    expect(state.turns.length).toBe(64);
  });

  async function allHistory(gateway: typeof a, id: string) {
    let state = await first(gateway, { threadId: id, sequence: true, pageSize: 8 });
    expect(state.cursor.startsWith("range:")).toBe(true);
    expect(state.items.length).toBe(48);
    expect(state.historyHasMore).toBe(true);

    for (let page = 0; page < 12 && (state.historyHasMore || state.historyItemsHasMore); page++) {
      const next = await first(gateway, {
        threadId: id,
        sequence: true,
        pageSize: 8,
        beforeTurnId: state.historyBeforeTurnId,
        beforeItemId: state.historyBeforeItemId,
        historyVersion: state.historyVersion,
      });

      expect(next.historyReset).toBe(false);
      expect(next.items.length).toBeLessThanOrEqual(48);
      state = prependThreadPage(state, next);
    }

    expect(state.historyHasMore).toBe(false);
    expect(state.historyItemsHasMore).toBe(false);
    expect(state.items.length).toBe(160);
    expect(state.turns.length).toBe(80);
  }

  test("local history retains exhausted item anchors until turn paging finishes", async () => {
    await allHistory(b, thread);
  });

  test("an unreachable home retains bounded cached items and independent page boundaries", async () => {
    await home.close();
    expect(await eventually(async () => !local.reachable().includes(node), Boolean)).toBe(true);
    await allHistory(a, remote);
  });
});

test("SQLite gRPC pages include int64 endpoints, continue through ties and seal post-checkpoint edits", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("canopy-sequence-window-"), "gateway.sqlite"), randomBytes(32));

  const project = crypto.randomUUID(),
    thread = crypto.randomUUID(),
    turn = crypto.randomUUID(),
    foreign = crypto.randomUUID();

  const max = (1n << 63n) - 1n,
    base = 9007199254740993n;

  const viewer = new AbortController();

  try {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const other = crypto.randomUUID(),
              foreignProject = crypto.randomUUID();

            yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${other},'foreign@example.test','Other','user')`;
            yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Home','home',${gw.userId}),(${foreignProject},'Foreign','foreign',${other})`;
            yield* sql`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
        VALUES(${thread},${project},${thread},${gw.userId},'main','gateway','openai','idle'),
        (${foreign},${foreignProject},${foreign},${other},'main','gateway','openai','idle')`;
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq) VALUES(${turn},${thread},1,'completed','user',${gw.userId},'{}',1,1)`;
            const ids = JSON.stringify(Array.from({ length: 34 }, () => crypto.randomUUID()));
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input)
              SELECT value,${thread},key+2,'queued','user',${gw.userId},'{}' FROM json_each(${ids})`;
            yield* sql`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at)
              SELECT ${thread},key+1,value,'worker','notice','{"notice":{}}','2026-01-01T00:00:00.000000Z' FROM json_each(${ids})`;

            for (const [index, pos] of [
              base,
              base + 1n,
              base + 1n,
              base + 2n,
              base + 3n,
              base + 4n,
              base + 5n,
              max,
            ].entries()) {
              const id = "item-" + index,
                content = JSON.stringify({ itemId: id, agentMessage: { text: "Message " + index } });

              yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
          VALUES(${thread},${id},${turn},'agentMessage','completed',${content},${pos},${pos})`;
            }
          }),
        ),
      ),
    );
    const request = { threadId: thread, sequence: true, pageSize: 1 };
    const watching = gw.api.watchThread(request, { signal: viewer.signal })[Symbol.asyncIterator]();
    const firstPage = await watching.next();

    if (firstPage.done || firstPage.value.change.case !== "snapshot")
      throw new Error("Missing initial SQLite history window");
    const window = firstPage.value.change.value;
    expect(new Set(window.notices.map((n) => n.seq))).toEqual(
      new Set(Array.from({ length: 32 }, (_, i) => BigInt(i + 3))),
    );
    expect(window.turns.filter((t) => t.status === "queued").map((t) => t.ordinal)).toEqual(
      Array.from({ length: 32 }, (_, i) => i + 2),
    );
    expect(window.items.map((i) => [i.item?.itemId, i.firstSeq])).toEqual([
      ["item-2", base + 1n],
      ["item-3", base + 2n],
      ["item-4", base + 3n],
      ["item-5", base + 4n],
      ["item-6", base + 5n],
      ["item-7", max],
    ]);
    expect(window.historyBeforeItemId).toBe("item-2");

    const previous = await first(gw, {
      ...request,
      beforeItemId: window.historyBeforeItemId,
      beforeTurnId: turn,
      historyVersion: window.historyVersion,
    });

    expect(previous.items.map((i) => i.item?.itemId)).toEqual(["item-0", "item-1"]);
    expect(previous.turns.filter((t) => t.status !== "queued").map((t) => t.id)).toEqual([turn]);
    expect(previous.historyItemsHasMore).toBe(false);
    const missing = await first(gw, { ...request, beforeItemId: "unknown" });
    expect(missing.items.map((i) => i.firstSeq)).toEqual(window.items.map((i) => i.firstSeq));
    await expect(first(gw, { ...request, threadId: foreign })).rejects.toMatchObject({ code: Code.NotFound });
    const body = "Committed edit ".repeat(2900);
    const updated = JSON.stringify({ itemId: "item-7", agentMessage: { text: body } });
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE thread_items SET content=${updated} WHERE thread_id=${thread} AND item_id='item-7'`,
      ),
    );
    // The first viewer keeps the window cache alive. A DB writer can commit without
    // publishing to this process's Hub, so a second viewer must revalidate the head.
    const refreshed = await first(gw, request);
    const ref = refreshed.items.at(-1)?.contentRef;

    if (!ref) throw new Error("Missing expanded-content reference after editing an active window");
    expect(refreshed.syncCursor!.appliedSeq).toBeGreaterThan(window.syncCursor!.appliedSeq);

    const resolved = await loadThreadItem(
      ref,
      (offset, length) => gw.api.getThreadSyncContent({ threadId: thread, sha256: ref.sha256, offset, length }),
      viewer.signal,
    );

    expect(resolved.content).toMatchObject({ case: "agentMessage", value: { text: body } });
    const stop = new AbortController();

    try {
      let edited: ui.ThreadSyncRecord | undefined;

      for await (const update of gw.api.watchThread(
        { ...request, syncCursor: window.syncCursor },
        { signal: stop.signal, timeoutMs: 4000 },
      )) {
        if (update.change.case !== "batch") continue;
        edited = update.change.value.records.find((r) => r.key === "item:item-7");

        if (edited) break;
      }

      expect(edited).toMatchObject({
        position: max,
        content: { sha256: ref.sha256 },
        value: { case: "item", value: { item: { itemId: "item-7" } } },
      });
      expect(edited!.seq).toBeGreaterThan(window.syncCursor!.appliedSeq);
    } finally {
      stop.abort();
    }
  } finally {
    viewer.abort();
    await gw.close();
  }
}, 10000);

test("foreground sequence watches recover running tasks beyond the timeline on open and resume", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("canopy-task-window-"), "gateway.sqlite"), randomBytes(32), {
    watchProbeMs: 30,
  });

  const project = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const request = { threadId, sequence: true, includeRunningTasks: true };
  const ids = Array.from({ length: 17 }, (_, index) => "task-" + index);
  const viewer = new AbortController();

  const running = (state: ui.ThreadSnapshot) =>
    threadTaskItems(state)
      .filter((entry) => entry.item?.status === ItemStatus.IN_PROGRESS)
      .map((entry) => entry.item?.itemId);

  try {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Tasks','tasks',${gw.userId})`;
            yield* sql`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
        VALUES(${threadId},${project},${threadId},${gw.userId},'main','gateway','openai','idle')`;
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
        VALUES(${turn},${threadId},1,'completed','user',${gw.userId},'{}',1,18)`;
            yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
        SELECT ${threadId},value,${turn},'background_task','in_progress',
          json_object('itemId',value,'status',1,'backgroundTask',json_object('taskId',value,'output',${"x".repeat(9000)})),key+1,key+1
        FROM json_each(${JSON.stringify(ids)})`;
            yield* sql`WITH RECURSIVE seq(n) AS (SELECT 18 UNION ALL SELECT n+1 FROM seq WHERE n<160)
        INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
        SELECT ${threadId},'msg-'||n,'agent_message','completed',
          json_object('itemId','msg-'||n,'agentMessage',json_object('text','ok')),n,n FROM seq`;
          }),
        ),
      ),
    );

    async function open(pageSize: number, cached?: ui.ThreadSnapshot) {
      let state = cached;
      const abort = new AbortController();

      try {
        for await (const update of gw.api.watchThread(
          { ...request, pageSize, syncCursor: cached?.syncCursor },
          { signal: abort.signal, timeoutMs: 4000 },
        )) {
          if (cached) expect(update.change.case).not.toBe("snapshot");

          if (update.change.case === "runningTasks")
            expect(toBinary(ui.ThreadUpdateSchema, update).length).toBeLessThan(65536);
          state = applyThreadUpdate(state, update);

          if (update.change.case === "batch" && update.change.value.caughtUp) return state;
        }

        throw new Error("Missing live checkpoint");
      } finally {
        abort.abort();
      }
    }

    const phone = await open(12);
    expect(phone.items.length).toBe(72);
    expect(phone.historyBeforeItemId).toBe("msg-89");
    expect(running(phone)).toEqual(ids);
    const desktop = await open(24);
    expect(desktop.items.length).toBe(128);
    expect(desktop.historyBeforeItemId).toBe("msg-33");
    expect(running(desktop)).toEqual(ids);
    const cached = threadCacheTail(desktop);
    expect(running(cached)).toEqual([]);
    const resumed = await open(24, cached);
    expect(running(resumed)).toEqual(ids);

    const older = await first(gw, {
      ...request,
      pageSize: 24,
      beforeItemId: resumed.historyBeforeItemId,
      beforeTurnId: turn,
      historyVersion: resumed.historyVersion,
    });

    expect(older.items.length).toBe(32);
    expect(running(prependThreadPage(resumed, older))).toEqual(ids);

    let state = resumed;

    for await (const update of gw.api.watchThread(
      { ...request, syncCursor: resumed.syncCursor },
      { signal: viewer.signal, timeoutMs: 4000 },
    )) {
      state = applyThreadUpdate(state, update);

      if (update.change.case !== "batch" || !update.change.value.caughtUp) continue;

      if (update.change.value.records.length) break;
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE thread_items
        SET status='interrupted',last_seq=161,content=json_set(content,'$.status',5,'$.backgroundTask.stopReason','stopped_by_user')
        WHERE thread_id=${threadId} AND type='background_task'`,
        ),
      );
    }

    expect(running(state)).toEqual([]);
    expect(threadTaskItems(state)[0]?.item?.status).toBe(ItemStatus.INTERRUPTED);
    expect(running(prependThreadPage(state, older))).toEqual([]);
    const settled = await open(24, state);
    expect(threadTaskItems(settled)).toEqual([]);
    expect(running(await open(24, resumed))).toEqual([]);

    // A task started while disconnected is both in the reconnect list and in the cursor replay.
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
        VALUES(${threadId},'new-task','background_task','in_progress',
          '{"itemId":"new-task","status":1,"backgroundTask":{"taskId":"new"}}',162,162)`,
      ),
    );
    expect(running(await open(24, settled))).toEqual(["new-task"]);
  } finally {
    viewer.abort();
    await gw.close();
  }
}, 10000);
