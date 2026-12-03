/** Effects after a committed ingest are repaired per thread instead of failing the ingest (docs/durability.md). */
import { expect, test } from "bun:test";
import type { JsonValue } from "@bufbuild/protobuf";
import { BackgroundTaskKind, ItemStatus, Provider } from "@canopy/contracts";
import { measureKey } from "@canopy/domain/diagnostics";
import { SqlClient } from "effect/sql";
import { emptyRepairPlan, type ThreadRepairPlan } from "../../apps/gateway/src/core/thread-repair.ts";
import { ThreadRepairs, threadRepairs } from "../../apps/gateway/src/core/thread-repairs.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

const execute = (gw: ScriptedTestGateway, statement: string) =>
  gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe(statement)));

/** A held first turn and a second message queued behind it, with StartTurn writes failing like a busy database. */
async function queuedBehindHeldTurn(gw: ScriptedTestGateway) {
  const project = (await gw.api.createProject({ name: "Post-ingest repair" })).project!;

  const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" }))
    .workspace!;

  const thread = (
    await gw.api.createThread({ projectId: project.id, workspaceId: workspace.id, provider: Provider.CODEX })
  ).thread!;

  await eventually(
    () => gw.api.getThread({ threadId: thread.id }),
    (r) => r.thread?.status === "idle",
  );
  gw.worker.holdTurns = true;

  const send = async (text: string) =>
    (await gw.api.sendMessage({ threadId: thread.id, text, clientRequestId: crypto.randomUUID() })).turn!;

  const first = await send("First");
  await eventually(async () => gw.worker.started.has(first.id), Boolean);
  const second = await send("Second");

  await execute(
    gw,
    "CREATE TRIGGER fail_turn_start BEFORE INSERT ON worker_commands WHEN NEW.kind = 'startTurn' BEGIN SELECT RAISE(ABORT, 'fixture: database busy'); END",
  );

  return { threadId: thread.id, first: first.id, second: second.id };
}

const failedEffects = (logs: string[], threadId: string) =>
  eventually(
    async () => logs.filter((m) => m.startsWith("post-ingest effects failed:") && m.includes(`thread ${threadId}`)),
    (found) => found.length > 0,
  );

/** How many post-ingest effect failures the diagnostics counter (52) recorded. */
const effectFailures = (gw: ScriptedTestGateway) =>
  gw.core.diagnostics.collector.minutes
    .between(0, Infinity)
    .reduce((sum, slot) => sum + (slot.measures?.get(measureKey(52))?.events ?? 0n), 0n);

test("a failed queue start after a committed turn end keeps the ack and is repaired without a sweep", async () => {
  const logs: string[] = [];

  const gw = await startScriptedSqliteTestGateway({
    log: (message) => logs.push(message),
    threadRepairDelaysMs: [20, 40, 80, 160, 320, 640, 1_280],
  });

  try {
    const { threadId, first, second } = await queuedBehindHeldTurn(gw);
    const finished = gw.worker.finish(threadId, first);

    expect(await failedEffects(logs, threadId)).toHaveLength(1);
    expect(
      await eventually(
        async () => effectFailures(gw),
        (count) => count > 0n,
      ),
    ).toBe(1n);
    expect(
      await eventually(
        async () => gw.worker.acks.get(threadId),
        (seq) => seq === finished.journalSeq,
      ),
    ).toBe(finished.journalSeq);
    expect(logs.filter((m) => m.startsWith("worker events not stored:"))).toEqual([]);
    expect(gw.worker.started.has(second)).toBe(false);

    await execute(gw, "DROP TRIGGER fail_turn_start");
    expect(await eventually(async () => gw.worker.started.has(second), Boolean)).toBe(true);
    // The pass goes on after StartTurn (bus reports, notes); it ends with its log and an empty schedule.
    expect(
      await eventually(
        async () => [
          logs.includes(`thread ${threadId} repaired after failed post-ingest effects`),
          threadRepairs(gw.core).pending,
        ],
        ([repaired, pending]) => repaired === true && pending === 0,
      ),
    ).toEqual([true, 0]);

    // The worker re-sends the acknowledged turn end (e.g. after a lost ack): stored once, acknowledged again.
    gw.worker.acks.delete(threadId);
    gw.worker.link.send({ case: "threadEvent", value: finished });
    expect(
      await eventually(
        async () => gw.worker.acks.get(threadId),
        (seq) => seq === finished.journalSeq,
      ),
    ).toBe(finished.journalSeq);

    const ends = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ n: number }>`SELECT COUNT(*) AS n FROM thread_events WHERE event_id = ${finished.eventId}`,
      ),
    );

    expect(Number(ends[0]?.n)).toBe(1);

    const starts = gw.worker.commands.flatMap((c) => (c.case === "startTurn" ? [c.value.turnId] : []));

    expect(starts).toEqual([first, second]);
    expect(logs.filter((m) => m.startsWith("worker events not stored:"))).toEqual([]);
    expect(logs.filter((m) => m.startsWith("post-ingest effects failed:"))).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 20_000);

test("closing the gateway cancels a scheduled thread repair", async () => {
  const logs: string[] = [];
  const delay = 500;

  const gw = await startScriptedSqliteTestGateway({
    log: (message) => logs.push(message),
    threadRepairDelaysMs: [delay],
  });

  let closed = false;

  try {
    const { threadId, first } = await queuedBehindHeldTurn(gw);
    gw.worker.finish(threadId, first);
    await failedEffects(logs, threadId);
    const scheduled = performance.now();

    expect(threadRepairs(gw.core).pending).toBe(1);
    const before = logs.length;
    await gw.close();
    closed = true;
    expect(threadRepairs(gw.core).pending).toBe(0);

    // Past the repair's due time: a timer left behind would run against the disposed runtime and log.
    await Bun.sleep(Math.max(0, scheduled + delay + 200 - performance.now()));
    expect(logs.slice(before).filter((m) => m.includes("repair"))).toEqual([]);
  } finally {
    if (!closed) await gw.close();
  }
}, 20_000);

const turnsOf = (gw: ScriptedTestGateway, threadId: string) =>
  gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{ id: string; status: string; trigger: string }>`
          SELECT id, status, trigger FROM turns WHERE thread_id = ${threadId} ORDER BY ordinal`,
    ),
  );

const noteSteers = (gw: ScriptedTestGateway, threadId: string) =>
  gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{ id: string; status: string }>`
          SELECT id, status FROM turn_steers WHERE thread_id = ${threadId} AND background_note ORDER BY created_at`,
    ),
  );

const steerCommands = (gw: ScriptedTestGateway, threadId: string) =>
  gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{ id: string }>`
          SELECT id FROM worker_commands WHERE thread_id = ${threadId} AND kind = 'steerTurn' ORDER BY created_at`,
    ),
  );

async function newThread(gw: ScriptedTestGateway, title: string, initialMessage?: string) {
  const project = (await gw.api.createProject({ name: title })).project!;

  const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" }))
    .workspace!;

  return (
    await gw.api.createThread({
      projectId: project.id,
      workspaceId: workspace.id,
      provider: Provider.CODEX,
      title,
      ...(initialMessage && { initialMessage }),
    })
  ).thread!.id;
}

test("a committed report whose caller's queue start failed is started by the child's repair", async () => {
  const logs: string[] = [];

  const gw = await startScriptedSqliteTestGateway({
    log: (message) => logs.push(message),
    threadRepairDelaysMs: [20, 40, 80, 160, 320, 640, 1_280],
  });

  try {
    gw.worker.holdTurns = true;
    const parentId = await newThread(gw, "Parent", "delegate");

    const [parentTurn] = await eventually(
      () => turnsOf(gw, parentId),
      (rows) => rows[0]?.status === "running",
    );

    const spawned = await gw.worker.callTool({
      threadId: parentId,
      turnId: parentTurn!.id,
      tool: "spawn_thread",
      args: { title: "Child", prompt: "read file", notify: true } satisfies JsonValue,
    });

    expect(spawned.isError).toBe(false);
    const child = JSON.parse(spawned.resultJson) as { thread_id: string; turn_id: string };
    await eventually(async () => gw.worker.started.has(child.turn_id), Boolean);

    gw.worker.holdTurns = false;
    gw.worker.finish(parentId, parentTurn!.id);
    await eventually(
      () => turnsOf(gw, parentId),
      (rows) => rows.every((r) => r.status === "completed"),
    );

    // Only the caller's StartTurn fails: the report turn is committed, its wake-up is not.
    await execute(
      gw,
      `CREATE TRIGGER fail_parent_start BEFORE INSERT ON worker_commands WHEN NEW.kind = 'startTurn' AND lower(NEW.thread_id) = lower('${parentId}') BEGIN SELECT RAISE(ABORT, 'fixture: database busy'); END`,
    );
    gw.worker.finish(child.thread_id, child.turn_id, "child result");
    await failedEffects(logs, child.thread_id);

    const queued = await turnsOf(gw, parentId);

    expect(queued.map((t) => [t.trigger, t.status])).toEqual([
      ["user", "completed"],
      ["agent_bus", "queued"],
    ]);

    await execute(gw, "DROP TRIGGER fail_parent_start");

    const reported = await eventually(
      () => turnsOf(gw, parentId),
      (rows) => rows[1]?.status === "completed",
    );

    expect(reported[1]).toMatchObject({ trigger: "agent_bus", status: "completed" });
  } finally {
    await gw.close();
  }
}, 20_000);

/** A held turn of a new idle thread, the items of its background tasks and the steers its worker got. */
async function heldBackgroundTurn(gw: ScriptedTestGateway) {
  const threadId = await newThread(gw, "Background");
  await eventually(
    () => gw.api.getThread({ threadId }),
    (r) => r.thread?.status === "idle",
  );
  gw.worker.holdTurns = true;
  const turn = (await gw.api.sendMessage({ threadId, text: "work", clientRequestId: crypto.randomUUID() })).turn!;
  await eventually(async () => gw.worker.started.has(turn.id), Boolean);

  const task = (itemId: string, status: ItemStatus) => ({
    itemId,
    status,
    content: {
      case: "backgroundTask" as const,
      value: {
        taskId: itemId,
        processId: itemId,
        kind: BackgroundTaskKind.PROCESS,
        command: "python3 train.py",
        startedInTurnId: turn.id,
        ...(status === ItemStatus.COMPLETED && { exitCode: 0 }),
      },
    },
  });

  const steers = () =>
    gw.worker.commands.flatMap((c) =>
      c.case === "steerTurn" ? [{ id: c.value.inputId, turnId: c.value.turnId, text: c.value.input?.text ?? "" }] : [],
    );

  return { threadId, turn, task, steers };
}

test("two dropped background-note steers are delivered again without a delivery waiting for itself", async () => {
  const logs: string[] = [];
  const gw = await startScriptedSqliteTestGateway({ log: (message) => logs.push(message) });
  let closed = false;

  try {
    // Steers reach the worker but never join the turn: they are undelivered when it ends.
    gw.worker.handlers.set("steerTurn", () => undefined);
    const { threadId, turn, task, steers } = await heldBackgroundTurn(gw);

    for (const itemId of ["bg:a", "bg:b"])
      gw.worker.emit(threadId, turn.id, { case: "itemStarted", value: { item: task(itemId, ItemStatus.IN_PROGRESS) } });

    for (const [index, itemId] of ["bg:a", "bg:b"].entries()) {
      gw.worker.emit(threadId, "", { case: "itemCompleted", value: { item: task(itemId, ItemStatus.COMPLETED) } });
      expect(
        await eventually(
          async () => steers().length,
          (count) => count === index + 1,
        ),
      ).toBe(index + 1);
    }

    // Two distinct steers, one note each, both for the running turn and both undelivered when it ends.
    const sent = steers();

    expect(new Set(sent.map((x) => x.id)).size).toBe(2);
    expect(sent.map((x) => [x.turnId, x.text.includes("bg:a"), x.text.includes("bg:b")])).toEqual([
      [turn.id, true, false],
      [turn.id, false, true],
    ]);

    gw.worker.finish(threadId, turn.id);

    // Both notes reach the agent again: in the note turn's input or a steer into it.
    const delivered = await eventually(
      async () => {
        const noteTurns = (await turnsOf(gw, threadId)).filter(
          (t) => t.trigger === "background_task" && gw.worker.started.has(t.id),
        );

        const texts = [
          ...noteTurns.map((t) => gw.worker.started.get(t.id)?.text ?? ""),
          ...steers().flatMap((x) => (noteTurns.some((t) => t.id === x.turnId) ? [x.text] : [])),
        ].join("\n");

        return ["bg:a", "bg:b"].filter((id) => texts.includes(id));
      },
      (found) => found.length === 2,
    );

    expect(delivered).toEqual(["bg:a", "bg:b"]);
    const before = logs.length;
    await gw.close();
    closed = true;
    expect(logs.slice(before).filter((m) => /not delivered|background notes|disposed|failed/i.test(m))).toEqual([]);
  } finally {
    if (!closed) await gw.close();
  }
}, 20_000);

test("a note steer whose send failed is sent again by the repair under its own id", async () => {
  const logs: string[] = [];

  const gw = await startScriptedSqliteTestGateway({
    log: (message) => logs.push(message),
    threadRepairDelaysMs: [20, 40, 80, 160, 320, 640, 1_280],
  });

  try {
    const { threadId, turn, task, steers } = await heldBackgroundTurn(gw);
    gw.worker.emit(threadId, turn.id, { case: "itemStarted", value: { item: task("bg:a", ItemStatus.IN_PROGRESS) } });

    // The note steer commits ("steering"), its SteerTurn command does not.
    await execute(
      gw,
      "CREATE TRIGGER fail_steer BEFORE INSERT ON worker_commands WHEN NEW.kind = 'steerTurn' BEGIN SELECT RAISE(ABORT, 'fixture: database busy'); END",
    );
    gw.worker.emit(threadId, "", { case: "itemCompleted", value: { item: task("bg:a", ItemStatus.COMPLETED) } });
    await failedEffects(logs, threadId);

    // The note steer is committed and pending; only its command is missing.
    const [noteSteer, ...others] = await noteSteers(gw, threadId);

    expect(others).toEqual([]);
    expect(noteSteer?.status).toBe("pending");

    // Deliveries pick only waiting notes: the repair fails until its steer is sent, it does not end as repaired.
    expect(
      await eventually(
        async () => logs.filter((m) => m.startsWith(`thread ${threadId} repair failed, retrying`)).length,
        (count) => count >= 2,
      ),
    ).toBeGreaterThanOrEqual(2);
    expect(logs).not.toContain(`thread ${threadId} repaired after failed post-ingest effects`);
    expect(steers()).toEqual([]);

    await execute(gw, "DROP TRIGGER fail_steer");

    // The worker gets that same steer: its command and input carry the committed steer's id.
    const sent = await eventually(
      async () => steers(),
      (received) => received.length > 0,
    );

    expect(sent.map((x) => [x.id.toLowerCase(), x.turnId, x.text.includes("bg:a")])).toEqual([
      [noteSteer!.id.toLowerCase(), turn.id, true],
    ]);
    expect((await steerCommands(gw, threadId)).map((c) => c.id.toLowerCase())).toEqual([noteSteer!.id.toLowerCase()]);
    await eventually(
      async () => logs.includes(`thread ${threadId} repaired after failed post-ingest effects`),
      Boolean,
    );
    expect((await turnsOf(gw, threadId)).map((t) => t.trigger)).toEqual(["user"]);
  } finally {
    await gw.close();
  }
}, 20_000);

const plan = (...turns: string[]): ThreadRepairPlan => {
  const value = emptyRepairPlan();

  for (const id of turns) value.turns.add(id);

  return value;
};

test("work scheduled during the last failing repair attempt gets attempts of its own", async () => {
  const calls: string[][] = [];
  const last = Promise.withResolvers<void>();

  const repairs = new ThreadRepairs(
    {
      repair: async (_, value) => {
        calls.push([...value.turns]);

        if (calls.length === 1) throw new Error("busy");

        if (calls.length === 2) return last.promise;
      },
      log: () => undefined,
    },
    [5, 5],
  );

  repairs.schedule("thread", plan("first"));
  await eventually(
    async () => calls.length,
    (n) => n === 2,
  );
  repairs.schedule("thread", plan("second"));
  last.reject(new Error("still busy"));

  expect(
    await eventually(
      async () => calls.length,
      (n) => n === 3,
    ),
  ).toBe(3);
  expect(calls[2]?.toSorted()).toEqual(["first", "second"]);
  expect(
    await eventually(
      async () => repairs.pending,
      (n) => n === 0,
    ),
  ).toBe(0);
  await repairs.stop();
});

test("stop waits for the running repair and schedules nothing after it", async () => {
  let calls = 0;
  const running = Promise.withResolvers<void>();

  const repairs = new ThreadRepairs(
    {
      repair: () => {
        calls++;

        return running.promise;
      },
      log: () => undefined,
    },
    [5, 5],
  );

  repairs.schedule("thread", plan("turn"));
  await eventually(
    async () => calls,
    (n) => n === 1,
  );

  let stopped = false;

  const stopping = repairs.stop().then(() => {
    stopped = true;
  });

  await Bun.sleep(20);
  expect(stopped).toBe(false);
  repairs.schedule("thread", plan("late"));
  running.reject(new Error("runtime closing"));
  await stopping;
  await Bun.sleep(20);
  expect([calls, repairs.pending]).toEqual([1, 0]);
});
