import { activeAction, detachDatabaseScope, runDatabase, withActionScope } from "../src/database-runner.ts";
import type { CoreServices } from "../src/core/core-context.ts";
import { BotStore } from "../src/bots/store.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { AgentToolCallSchema, PermissionMode, Provider, ui } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ActionContext } from "../src/core/action-context.ts";
import { memoryFor, type MemoryScope } from "../src/memory/store.ts";
import { GatewayCore } from "../src/core/core.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { AgentBusStore, GatewayStore } from "../src/store/index.ts";

const file = join(tempDir("canopy-bus-sqlite-"), "gateway.sqlite");
const env = { CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") };
let runtime: ReturnType<typeof gatewayRuntime>;
let peer: ReturnType<typeof gatewayRuntime>;
const id = () => Bun.randomUUIDv7();

const bus = <A, E>(work: (s: AgentBusStore["Service"]) => Effect.Effect<A, E, GatewayStore>) =>
  runtime.runPromise(AgentBusStore.use(work));

async function setupOwner(status: "running" | "completed" = "completed") {
  const user = id(),
    worker = id(),
    project = id(),
    workspace = id(),
    parent = id(),
    turn = id();

  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${user}, ${user + "@example.org"},'owner','user')`;
          yield* sql`INSERT INTO workers(id,name,owner_user_id,credential_hash) VALUES(${worker},'worker',${user},'h')`;
          yield* sql`INSERT INTO projects(id,name,owner_user_id,slug) VALUES(${project},'project',${user},${project})`;
          yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(${workspace},${project},${worker},'/repo')`;
          yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,worker_id,workspace_id,cwd,settings,status,provider_thread_id)
      VALUES(${parent},${project},${user},'main',${parent},'worker','codex',${worker},${workspace},'/repo','{"permissionMode":"FULL_AUTO"}','idle','parent-session')`;
          yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,started_at,last_seq,permission_mode,thread_permission_mode)
      VALUES(${turn},${parent},1,'user',${user},'{}',${status},${new Date()},1,'READ_ONLY','FULL_AUTO')`;
        }),
      ),
    ),
  );

  return { user, worker, parent, turn, project, workspace };
}

const request = (threadId: string, turnId: string, toolName: string, args: JsonValue, callId = id()) =>
  create(AgentToolCallSchema, { threadId, turnId, callId, toolName, argumentsJson: JSON.stringify(args) });

beforeAll(async () => {
  await bootstrapSqlite({ sqlitePath: file });
  runtime = gatewayRuntime(env);
  peer = gatewayRuntime(env);
});

afterAll(async () => {
  await peer?.dispose();
  await runtime?.dispose();
});

test("independent actions queued by a timer and a microtask commit after the caller rolls back", async () => {
  const actions = new ActionContext(runtime);
  const sql = await runtime.runPromise(SqlClient.SqlClient);
  await actions.run(sql`CREATE TEMP TABLE action_writes(name TEXT)`);
  const after: string[] = [];
  const jobs: Promise<void>[] = [];
  const attempted = Promise.withResolvers<void>();

  const write = (name: string) => {
    const job = (async () => {
      expect(actions.inTransaction()).toBe(false);
      expect(
        actions.defer(() => {
          after.push("inherited");
        }),
      ).toBe(false);
      await actions.transaction(async () => {
        expect(await actions.run(sql`SELECT name FROM action_writes WHERE name='outer'`)).toEqual([]);
        await actions.run(sql`INSERT INTO action_writes VALUES (${name})`);
        actions.defer(() => {
          after.push(name);
        });
      });
    })();

    jobs.push(job);

    if (jobs.length === 2) attempted.resolve();
  };

  await expect(
    actions.transaction(async () => {
      await actions.run(sql`INSERT INTO action_writes VALUES ('outer')`);
      actions.defer(() => {
        after.push("outer");
      });
      queueMicrotask(() => {
        void detachDatabaseScope(() => write("microtask"));
      });
      detachDatabaseScope(() =>
        setTimeout(() => {
          void write("timer");
        }, 0),
      );
      await attempted.promise;
      expect(after).toEqual([]);
      throw new Error("rollback caller");
    }),
  ).rejects.toThrow("rollback caller");
  await Promise.all(jobs);
  expect(after.sort()).toEqual(["microtask", "timer"]);
  expect(await actions.run(sql`SELECT name FROM action_writes ORDER BY name`.values)).toEqual([
    ["microtask"],
    ["timer"],
  ]);
});

test("bot input wakes the queue only after the accepting transaction commits", async () => {
  const { user } = await setupOwner();
  const core = new GatewayCore({ runtime, instanceId: id(), userId: user });
  const actions = new ActionContext(runtime);
  const observed: string[][] = [];
  const sql = await actions.run(SqlClient.SqlClient);

  const bots = core.bots;
  core.linkedAgents.tick = async () => {
    const rows = await runDatabase(runtime, sql<{ name: string }>`SELECT name FROM bot_wakes`);
    observed.push(rows.map((row) => row.name));
  };

  await actions.run(sql`CREATE TEMP TABLE bot_wakes(name TEXT)`);
  await expect(
    actions.transaction(async () => {
      await actions.run(sql`INSERT INTO bot_wakes VALUES ('cancelled')`);
      bots.dispatchInput();
      throw new Error("cancel input");
    }),
  ).rejects.toThrow("cancel input");
  await actions.transaction(async () => {
    await actions.run(sql`INSERT INTO bot_wakes VALUES ('accepted')`);
    bots.dispatchInput();
    expect(bots.idle).toBe(true);
  });
  await bots.stop();
  expect(observed).toEqual([["accepted"]]);
});

test("a callback inheriting a closed action waits for the enclosing SQLite commit", async () => {
  const sql = await runtime.runPromise(SqlClient.SqlClient);
  const entered = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();

  const { result } = await runtime.runPromise(
    sql.withTransaction(
      Effect.gen(function* () {
        const context = yield* Effect.context<CoreServices>();
        yield* sql`CREATE TEMP TABLE close_window(id INTEGER)`;

        const pending = yield* Effect.promise(() =>
          withActionScope(
            runtime,
            {
              open: true,
              run: Effect.runPromiseWith(context),
              after: [],
            },
            async () => ({
              result: closed.promise.then(() => {
                expect(activeAction(runtime)).toBeUndefined();
                const read = runDatabase(runtime, sql`SELECT id FROM close_window`.values);
                entered.resolve();

                return read;
              }),
            }),
          ),
        );

        closed.resolve();
        yield* Effect.promise(() => entered.promise);
        yield* sql`INSERT INTO close_window VALUES (42)`;

        return pending;
      }),
    ),
  );

  expect(await result).toEqual([[42]]);
});

test("a bot action savepoint sees outer writes and only publishes effects of committed actions", async () => {
  const { user } = await setupOwner();
  const actions = new ActionContext(runtime);
  const sql = await actions.run(SqlClient.SqlClient);
  const bot = id();
  await actions.run(sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
    VALUES(${bot},${user},'create','{}','codex','native')`);
  await actions.run(BotStore.use((store) => store.enqueue(user, bot, "nested", id())));
  const turn = (await actions.run(BotStore.use((store) => store.claim(user))))!;

  const call = await actions.run(
    BotStore.use((store) =>
      store.planCall(turn, id(), { source: "platform", name: "create_project", parameters: {}, description: "" }, {}),
    ),
  );

  const after: string[] = [];
  await actions.transaction(async () => {
    await actions.run(sql`CREATE TEMP TABLE nested_writes(name TEXT)`);
    await actions.run(sql`INSERT INTO nested_writes VALUES ('outer')`);
    await expect(
      actions.action(turn, call, async () => {
        expect(await actions.run(sql`SELECT name FROM nested_writes`.values)).toEqual([["outer"]]);
        actions.defer(() => {
          after.push("rolled back");
        });
        await actions.run(sql`INSERT INTO nested_writes VALUES ('rolled back')`);
        throw new Error("discard savepoint");
      }),
    ).rejects.toThrow("discard savepoint");
    await actions.action(turn, call, async () => {
      expect(await actions.run(sql`SELECT name FROM nested_writes`.values)).toEqual([["outer"]]);
      actions.defer(async () => {
        expect(activeAction(runtime)).toBeUndefined();
        expect(actions.inTransaction()).toBe(false);
        expect(await actions.run(sql`SELECT name FROM nested_writes ORDER BY name`.values)).toEqual([
          ["inner"],
          ["outer"],
        ]);
        after.push("committed");
      });
      await actions.run(sql`INSERT INTO nested_writes VALUES ('inner')`);

      return "stored";
    });
    expect(after).toEqual([]);
  });
  expect(after).toEqual(["committed"]);
});

test("a rolled-back action cannot publish its memory search index under a reused SQLite revision", async () => {
  const { project, user } = await setupOwner();
  const actions = new ActionContext(runtime);
  const memory = memoryFor(runtime);
  const scope: MemoryScope = { kind: "project", projectId: project };
  const search = async () => (await memory.search(user, [scope], ["handover"])).map((note) => note.body);

  await expect(
    actions.transaction(async () => {
      await memory.save(user, scope, { title: "handover", body: "uncommitted" });
      expect(await search()).toEqual(["uncommitted"]);
      throw new Error("cancel handover");
    }),
  ).rejects.toThrow("cancel handover");
  await memory.save(user, scope, { title: "handover", body: "committed" });
  expect(await search()).toEqual(["committed"]);
});

test("a child inherits the calling turn's ceiling and only one completion is delivered across gateways", async () => {
  const own = await setupOwner();
  const foreign = await setupOwner();
  const core = new GatewayCore({ runtime, instanceId: id(), userId: own.user });
  const source = { threadId: own.parent, turnId: own.turn, callId: id(), itemId: "spawn" };
  const caller = await runtime.runPromise(GatewayStore.use((s) => s.thread(own.parent)));

  const child = await bus((s) =>
    s.spawn({
      source,
      caller,
      args: { title: "Child", prompt: "work", permission_mode: "full_auto" },
      hops: 1,
      target: { harness: "codex", instance: "native", model: "", effort: "" },
    }),
  );

  expect(child.thread.settings.permissionMode).toBe("READ_ONLY");
  expect(child.turn.input.message).toBe("work");

  const denied = await core.bus.handle(
    request(own.parent, own.turn, "get_thread", { thread_id: foreign.parent }),
    own.worker,
  );

  expect(denied.isError).toBe(true);
  expect(denied.resultJson).toContain("not found");

  const replay = await core.bus.handle(
    request(own.parent, own.turn, "spawn_thread", { title: "Child", prompt: "work" }, source.callId),
    own.worker,
  );

  expect(JSON.parse(replay.resultJson)).toEqual(child.result);
  const message = "finish 🦉";
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE turns SET status='failed',error='stopped' WHERE id=${child.turn.id}`;

          for (const [seq, text] of [message, " \n "].entries())
            yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
        VALUES(${child.thread.id},${"message" + seq},${child.turn.id},'agent_message','completed',${JSON.stringify({ agentMessage: { text } })},${seq + 1},${seq + 1})`;
        }),
      ),
    ),
  );
  expect(await bus((s) => s.dueNotifications(foreign.user, child.turn.id))).toHaveLength(0);
  expect(await bus((s) => s.dueNotifications(own.user, child.turn.id))).toMatchObject([
    { lastMessage: message, lastMessageLength: message.length },
  ]);

  const deliver = AgentBusStore.use((s) =>
    s.deliverNotification(own.user, source.callId, { note: "Report", message }, "failed"),
  );

  const results = await Promise.all([runtime.runPromise(deliver), peer.runPromise(deliver)]);
  const reports = results.flatMap((r) => (r?.turn ? [r.turn] : []));
  expect(reports.map((r) => r.provider_session_id)).toEqual(["parent-session"]);
  const report = reports[0]!;
  const turns = await peer.runPromise(GatewayStore.use((store) => store.turnsOf(own.parent, [own.turn, report.id])));
  expect(turns.map((t) => [t.id, t.source_kind, t.source_thread_id, t.source_status])).toEqual([
    [own.turn, null, null, null],
    [report.id, "report", child.thread.id, "failed"],
  ]);

  const read = request(own.parent.toUpperCase(), own.turn.toUpperCase(), "get_thread", {
    thread_id: child.thread.id.toUpperCase(),
  });

  const summary = await core.bus.handle(read, own.worker);
  expect(JSON.parse(summary.resultJson)).toMatchObject({ last_message: message, last_turn: { status: "failed" } });
  expect(
    await peer.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`SELECT notify_status,u.withdrawn FROM agent_bus_calls c JOIN turns u ON u.id=c.notified_turn_id WHERE c.id=${source.callId}`,
      ),
    ),
  ).toEqual([{ notify_status: "consumed_by_read", withdrawn: "consumed" }]);
  expect((await core.bus.handle(read, own.worker)).resultJson).toBe(summary.resultJson);
});

test("a persisted wait releases delivery at expiry and keeps its original deadline across retries", async () => {
  const own = await setupOwner("running");
  const caller = await runtime.runPromise(GatewayStore.use((s) => s.thread(own.parent)));

  const child = await bus((s) =>
    s.spawn({
      source: { threadId: own.parent, turnId: own.turn, callId: id(), itemId: "spawn" },
      caller,
      args: { title: "Child", prompt: "work", notify: false },
      hops: 1,
      target: { harness: "codex", instance: "native", model: "", effort: "" },
    }),
  );

  const source = { threadId: own.parent, turnId: own.turn, callId: id(), itemId: "wait" };
  const args = { thread_ids: [child.thread.id], timeout_seconds: 60 };
  const started = await bus((s) => s.beginWait(source, args));
  expect(await peer.runPromise(AgentBusStore.use((s) => s.beginWait(source, { ...args, timeout_seconds: 5 })))).toEqual(
    started,
  );

  const send = (prompt: string) =>
    peer.runPromise(
      AgentBusStore.use((s) =>
        s.send({
          source: { threadId: child.thread.id, turnId: child.turn.id, callId: id(), itemId: "message" },
          caller: child.thread,
          args: { thread_id: own.parent.toUpperCase(), prompt, notify: false },
          hops: 2,
        }),
      ),
    );

  const queued = await send("reply while waiting");
  expect(queued.turn).toMatchObject({ thread_id: own.parent, input: { message: "reply while waiting" } });
  const core = new GatewayCore({ runtime, instanceId: id(), userId: own.user });

  const read = await core.bus.handle(
    request(own.parent, own.turn, "get_thread", { thread_id: child.thread.id }),
    own.worker,
  );

  expect(JSON.parse(read.resultJson)).toMatchObject({
    messages: [{ text: "reply while waiting", thread_id: child.thread.id }],
  });
  expect(await bus((s) => s.messages(own.parent, [child.thread.id]))).toEqual([]);
  await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`UPDATE agent_bus_calls SET created_at='2000-01-01T00:00:00.000123Z' WHERE id=${source.callId}`,
    ),
  );
  expect((await send("reply after deadline")).steerId).toBeDefined();
});

test("idle polls finish during a competing write and pick up due work after commit", async () => {
  const own = await setupOwner();
  const due = new Date("2025-01-01T00:00:00Z");
  const future = new Date("2099-01-01T00:00:00Z");

  const schedule = await bus((s) =>
    s.createUserSchedule({
      userId: own.user,
      schedule: {
        threadId: own.parent,
        kind: "once",
        runAt: future,
        nextRunAt: future,
        timezone: "UTC",
        prompt: "wake",
        hops: 0,
      },
    }),
  );

  const claim = () => bus((s) => s.claimDueSchedules("scheduler", due, 60, 1, own.user));
  const expire = () => runtime.runPromise(GatewayStore.use((s) => s.expireThreadSnoozes(own.user)));

  await peer.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE schedules SET next_run_at=${due} WHERE id=${schedule.id}`;
          yield* sql`UPDATE threads SET snoozed=true,snoozed_until=${due} WHERE id=${own.parent}`;
          expect(yield* Effect.promise(claim)).toEqual([]);
          expect(yield* Effect.promise(expire)).toEqual([]);
        }),
      ),
    ),
  );

  expect((await claim()).map((row) => row.id)).toEqual([schedule.id]);
  expect((await expire()).map((row) => row.id)).toEqual([own.parent]);
  expect(await expire()).toEqual([]);
});

test("an edited and re-leased schedule fires once with its exact occurrence and stamped turn", async () => {
  const own = await setupOwner();
  const foreign = await setupOwner();
  const core = new GatewayCore({ runtime, instanceId: id(), userId: own.user });
  const other = new GatewayCore({ runtime: peer, instanceId: id(), userId: foreign.user });
  const call = request(own.parent, own.turn, "schedule_wakeup", { delay_seconds: 3600, prompt: "initial" });
  const created = await core.bus.handle(call, own.worker);
  expect(created.isError, created.resultJson).toBe(false);
  const { schedule_id: scheduleId } = JSON.parse(created.resultJson);
  const row = await bus((s) => s.schedule(scheduleId));
  expect(row.version).toBe(1);
  await expect(peer.runPromise(AgentBusStore.use((s) => s.cancelSchedule(scheduleId, foreign.parent)))).rejects.toThrow(
    "schedule not found",
  );

  expect(await other.listSchedules(create(ui.ListSchedulesRequestSchema, { threadId: own.parent }))).toEqual([]);
  const due = new Date(row.next_run_at!);

  const edited = await bus((s) =>
    s.updateSchedule({
      scheduleId,
      expectedVersion: row.version,
      userId: own.user,
      schedule: {
        threadId: own.parent,
        kind: "once",
        prompt: "edited",
        runAt: due,
        nextRunAt: due,
        hops: 1,
        timezone: "UTC",
      },
    }),
  );

  expect(edited.version).toBe(2);
  const occurrence = due.toISOString().replace("Z", "123Z");
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) => sql`UPDATE schedules SET occurrence_at=${occurrence} WHERE id=${scheduleId}`),
  );
  expect(await bus((s) => s.claimDueSchedules("foreign", due, 1, 1, foreign.user))).toEqual([]);
  const [stale] = await bus((s) => s.claimDueSchedules("first", due, 1, 1, own.user));
  const later = new Date(due.getTime() + 1001);

  const [claim] = await peer.runPromise(
    AgentBusStore.use((s) => s.claimDueSchedules("replacement", later, 60, 1, own.user)),
  );

  expect(claim?.version).toBe(edited.version);

  const fire = (schedule: typeof edited) =>
    AgentBusStore.use((s) =>
      s.fireSchedule({
        schedule,
        input: { note: "Scheduled", message: schedule.prompt },
        run: true,
        nextRunAt: undefined,
        eligibleWorkerIds: [],
        now: later,
      }),
    );

  expect(await runtime.runPromise(fire(stale!))).toEqual({ threadId: "" });
  const winners = await Promise.all([runtime.runPromise(fire(claim!)), peer.runPromise(fire(claim!))]);
  expect(winners.flatMap((r) => (r.turn ? [r.turn.provider_session_id] : []))).toEqual(["parent-session"]);

  const [done] = await core.listSchedules(
    create(ui.ListSchedulesRequestSchema, { threadId: own.parent, includeFinished: true }),
  );

  expect(done?.recentRuns[0]?.scheduledFor?.nanos).toBe(due.getUTCMilliseconds() * 1_000_000 + 123_000);
  expect(done).toMatchObject({
    runs: 1,
    status: "completed",
    version: 3,
    recentRuns: [{ number: 1, outcome: "started" }],
  });
  expect(
    await peer.runPromise(
      SqlClient.SqlClient.use((sql) => sql`SELECT scheduled_for FROM schedule_runs WHERE schedule_id=${scheduleId}`),
    ),
  ).toEqual([{ scheduled_for: occurrence }]);
});

test("failed outer work rolls back the scheduled thread, turn, command and occurrence together", async () => {
  const own = await setupOwner();
  const due = new Date();

  const schedule = await bus((s) =>
    s.createUserSchedule({
      userId: own.user,
      schedule: {
        threadId: "",
        kind: "once",
        prompt: "work",
        runAt: due,
        nextRunAt: due,
        hops: 0,
        timezone: "UTC",
        newThread: create(ui.NewThreadScheduleSchema, {
          projectId: own.project,
          workspaceId: own.workspace,
          placement: "specific",
          workspaceMode: ui.WorkspaceMode.CHECKOUT,
          provider: Provider.CODEX,
          permissionMode: PermissionMode.ASK,
        }),
      },
    }),
  );

  const [claim] = await bus((s) => s.claimDueSchedules("scheduler", due, 60, 1, own.user));

  const fire = AgentBusStore.use((s) =>
    s.fireSchedule({
      schedule: claim!,
      input: { note: "Scheduled", message: "work" },
      eligibleWorkerIds: [own.worker],
      now: due,
      run: true,
      nextRunAt: undefined,
    }),
  );

  const aborted = await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql
        .withTransaction(
          fire.pipe(
            Effect.flatMap((result) =>
              result.created ? Effect.fail("abort after creating thread") : Effect.fail("missing thread"),
            ),
          ),
        )
        .pipe(Effect.flip),
    ),
  );

  expect(aborted).toBe("abort after creating thread");

  const persisted = SqlClient.SqlClient.use(
    (sql) => sql`SELECT
    (SELECT count(*) FROM threads WHERE schedule_id=${schedule.id}) AS threads,
    (SELECT count(*) FROM turns WHERE schedule_id=${schedule.id}) AS turns,
    (SELECT count(*) FROM worker_commands w JOIN threads t ON t.id=w.thread_id WHERE t.schedule_id=${schedule.id}) AS commands,
    (SELECT count(*) FROM schedule_runs WHERE schedule_id=${schedule.id}) AS runs`,
  );

  expect(await peer.runPromise(persisted)).toEqual([{ threads: 0, turns: 0, commands: 0, runs: 0 }]);
  expect((await peer.runPromise(fire)).created?.thread.worker_id).toBe(own.worker);
  expect(await runtime.runPromise(persisted)).toEqual([{ threads: 1, turns: 1, commands: 1, runs: 1 }]);
});

test("a report-only advisor turn cannot acquire its parent thread's mutation permissions", async () => {
  const own = await setupOwner();
  const review = id();
  await runtime.runPromise(
    SqlClient.SqlClient.use(
      (
        sql,
      ) => sql`INSERT INTO turns(id,thread_id,ordinal,trigger,status,hops,input,permission_mode,thread_permission_mode,started_at)
    VALUES(${review},${own.parent},2,'advisor_review','running',1,'{"advisorReportOnly":true}','FULL_AUTO','FULL_AUTO',${new Date()})`,
    ),
  );
  const source = { threadId: own.parent, turnId: review, callId: id(), itemId: "review" };
  const evidence = await bus((s) => s.facts({ source, targetIds: [] }));
  expect(evidence.facts.callerPermissionMode).toBe("read_only");
  const core = new GatewayCore({ runtime, instanceId: id(), userId: own.user });

  const result = await core.bus.handle(
    request(own.parent, review, "schedule_wakeup", { delay_seconds: 3600, prompt: "follow up" }),
    own.worker,
  );

  expect(result.content).toContain("can only report findings");
  expect(await bus((s) => s.listSchedules(own.parent))).toEqual([]);
});

test("concurrent agent requests cannot spend the last schedule slot twice", async () => {
  const own = await setupOwner();
  const due = new Date(Date.now() + 3600_000);

  const createSchedule = () =>
    AgentBusStore.use((s) =>
      s.createSchedule({
        source: { threadId: own.parent, turnId: own.turn, callId: id(), itemId: "wake" },
        tool: "schedule_wakeup",
        args: { delay_seconds: 3600, prompt: "work" },
        schedule: {
          threadId: own.parent,
          kind: "once",
          prompt: "work",
          runAt: due,
          nextRunAt: due,
          hops: 1,
          timezone: "UTC",
        },
      }),
    );

  for (let i = 0; i < 9; i++) await runtime.runPromise(createSchedule());
  const attempts = await Promise.allSettled([runtime.runPromise(createSchedule()), peer.runPromise(createSchedule())]);
  expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const refusal = attempts.find((x) => x.status === "rejected");
  expect(String(refusal?.reason)).toContain("schedule limit (10)");

  const calls = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql`SELECT count(*) AS n FROM agent_bus_calls WHERE source_thread_id=${own.parent} AND tool='schedule_wakeup' AND status='completed'`,
    ),
  );

  expect(calls).toEqual([{ n: 10 }]);
  expect(await bus((s) => s.listSchedules(own.parent))).toHaveLength(10);
});
