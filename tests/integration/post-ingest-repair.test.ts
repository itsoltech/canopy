/** Effects after a committed ingest are repaired per thread instead of failing the ingest (docs/durability.md). */
import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { threadRepairs } from "../../apps/gateway/src/core/thread-repairs.ts";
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
        async () => gw.worker.acks.get(threadId),
        (seq) => seq === finished.journalSeq,
      ),
    ).toBe(finished.journalSeq);
    expect(logs.filter((m) => m.startsWith("worker events not stored:"))).toEqual([]);
    expect(gw.worker.started.has(second)).toBe(false);

    await execute(gw, "DROP TRIGGER fail_turn_start");
    expect(await eventually(async () => gw.worker.started.has(second), Boolean)).toBe(true);
    expect(logs).toContain(`thread ${threadId} repaired after failed post-ingest effects`);
    expect(threadRepairs(gw.core).pending).toBe(0);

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
