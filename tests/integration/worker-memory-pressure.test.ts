import { expect, test } from "bun:test";
import { Provider, WorkerState } from "@canopy/contracts";
import { memoryPressure, MEMORY_PRESSURE_POLICY } from "../../packages/process-governor/src/windows-memory-pressure.ts";
import { eventually } from "./support/gateway.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";

test("memory pressure keeps a start in the outbox and permits Stop until the host recovers", async () => {
  const GiB = 1024 ** 3;
  const { sampleMs, releaseHoldMs } = MEMORY_PRESSURE_POLICY;
  let now = 0;
  let blocked = false;
  let observed = false;

  const fixture = await startSqliteInstanceFixture({
    workerOptions: {
      memoryPressure: memoryPressure(
        () => {
          if (blocked) observed = true;

          return {
            physicalAvailable: 8 * GiB,
            physicalTotal: 16 * GiB,
            commitHeadroom: blocked ? 0 : 8 * GiB,
            commitLimit: 16 * GiB,
          };
        },
        () => {},
        { now: () => now },
      ),
    },
  });

  try {
    await fixture.save(Provider.CODEX, "memory");
    const active = await fixture.thread(Provider.CODEX);
    const waiting = await fixture.thread(Provider.CODEX);
    const first = await fixture.send(active.id, "HOLD:memory");

    const running = await eventually(
      async () => fixture.host.runningTurns().map((turn) => turn.turnId),
      (ids) => ids.includes(first.id),
    );

    expect(running).toContain(first.id);
    blocked = true;
    now += sampleMs;
    const deferred = await fixture.send(waiting.id, "START_AFTER_PRESSURE");

    // Nothing has been signaled to the gateway yet. The already-running harness must be fenced on the worker.
    expect(await eventually(async () => observed, Boolean)).toBe(true);

    const report = async (memoryPressure: boolean) => {
      fixture.workerLink.send({
        case: "heartbeat",
        value: { state: WorkerState.ACTIVE, memoryPressure: fixture.host.memoryPressure },
      });

      const state = await eventually(
        async () => (await fixture.gw.api.getOverview({})).workers.find((worker) => worker.id === fixture.workerId),
        (worker) => worker?.memoryPressure === memoryPressure,
      );

      expect(state?.memoryPressure).toBe(memoryPressure);
    };

    await report(true);

    const command = () =>
      fixture.query<{ id: string; status: string }>(
        "SELECT id, status FROM worker_commands WHERE turn_id=$1 AND kind='startTurn'",
        [deferred.id],
      );

    const pending = await command();
    expect(pending).toEqual([{ id: expect.any(String), status: "delivered" }]);
    expect(
      fixture.inputs().some((input) => input.parts.some((part) => part.text?.includes("START_AFTER_PRESSURE"))),
    ).toBe(false);

    await fixture.gw.api.interruptThread({ threadId: active.id });
    expect((await fixture.finished(active.id, first.id)).status).toBe("interrupted");

    // Once the gateway knows the host is pressured, it should keep later work unsent.
    const queued = await fixture.send(active.id, "QUEUED_DURING_PRESSURE");

    const secondCommand = () =>
      fixture.query<{ id: string; status: string }>(
        "SELECT id, status FROM worker_commands WHERE turn_id=$1 AND kind='startTurn'",
        [queued.id],
      );

    const unsent = await eventually(secondCommand, (rows) => rows.length > 0);

    expect(unsent).toEqual([{ id: expect.any(String), status: "pending" }]);
    const later = await fixture.send(active.id, "QUEUED_AFTER_CANCELLATION");
    expect((await fixture.gw.api.deleteQueuedTurn({ turnId: queued.id })).turn?.status).toBe("cancelled");
    expect(await eventually(secondCommand, (rows) => rows[0]?.status === "expired")).toEqual([
      { id: unsent[0]!.id, status: "expired" },
    ]);

    await fixture.restartGateway();
    await fixture.reconnect();

    const restored = await eventually(
      async () => (await fixture.gw.api.getOverview({})).workers.find((worker) => worker.id === fixture.workerId),
      (worker) => worker?.online === true && worker.memoryPressure,
    );

    expect(restored).toMatchObject({ online: true, memoryPressure: true });

    blocked = false;
    now += 60_000;
    await report(true); // The first healthy sample after a gap only starts the hold.
    now += releaseHoldMs;
    await report(false);

    expect((await fixture.finished(waiting.id, deferred.id)).status).toBe("completed");
    expect((await fixture.finished(active.id, later.id)).status).toBe("completed");
    expect(await eventually(command, (rows) => rows[0]?.status === "completed")).toEqual([
      { id: pending[0]!.id, status: "completed" },
    ]);
    expect(
      fixture.inputs().filter((input) => input.parts.some((part) => part.text?.includes("START_AFTER_PRESSURE"))),
    ).toHaveLength(1);
    expect(
      fixture.inputs().some((input) => input.parts.some((part) => part.text?.includes("QUEUED_DURING_PRESSURE"))),
    ).toBe(false);
  } finally {
    await fixture.close();
  }
}, 20_000);
