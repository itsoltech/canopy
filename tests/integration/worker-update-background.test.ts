import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ItemStatus, Provider } from "@canopy/contracts";
import { Journal } from "@canopy/worker/journal";
import { eventually, watchUntil } from "./support/gateway.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";

/** Linux start time identifies this child even if the kernel has reused its PID. Zombies have stopped executing. */
async function runningSince(pid: string): Promise<string | undefined> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

    return fields[0] === "Z" || fields[0] === "X" ? undefined : fields[19];
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && (cause.code === "ENOENT" || cause.code === "ESRCH"))
      return undefined;
    throw cause;
  }
}

test.skipIf(process.platform !== "linux").each(["binary-update", "desktop-update"] as const)(
  "%s gives tracked Codex jobs TERM, kills the job that stays alive, and replays both ends",
  async (mode) => {
    const graceMs = 1_000;
    const f = await startSqliteInstanceFixture({ workerOptions: { updateBackgroundGraceMs: graceMs } });

    try {
      await f.save(Provider.CODEX, "update-background");
      const thread = await f.thread(Provider.CODEX);
      const turn = await f.send(thread.id, "FIXTURE_WORKER_UPDATE");

      expect((await f.finished(thread.id, turn.id)).status).toBe("completed");

      const open = await f.workerRuntime.runPromise(Journal.use((j) => j.openBackgroundTasks()));

      const tasks = open.flatMap(({ threadId, item }) =>
        threadId === thread.id && item.content.case === "backgroundTask"
          ? [{ id: item.itemId, command: item.content.value.command, pid: item.content.value.processId }]
          : [],
      );

      expect(tasks.map((task) => task.command).sort()).toEqual(["term-aware", "term-ignoring"]);

      const children = await Promise.all(
        tasks.map(async (task) => ({ ...task, started: await runningSince(task.pid) })),
      );

      expect(children.every((child) => child.started)).toBe(true);

      if (mode === "desktop-update") {
        const held = await f.send(thread.id, "HOLD:desktop-update");

        const running = await eventually(
          async () => f.host.runningTurns().some((turn) => turn.turnId === held.id),
          (active) => active,
        );

        expect(running).toBe(true);
        f.host.setUpdateDraining(true);
        expect(f.host.updateIdle()).toBe(false);
        await f.release("desktop-update");
        expect((await f.finished(thread.id, held.id)).status).toBe("completed");
        expect(
          await eventually(
            async () => f.host.updateIdle(),
            (idle) => idle,
          ),
        ).toBe(true);

        // A failed install can still resume the worker at this point.
        f.host.setUpdateDraining(false);

        for (const { pid, started } of children) expect(await runningSince(pid)).toBe(started);
        f.host.setUpdateDraining(true);
      }

      await f.disconnect();
      const shuttingDownAt = performance.now();
      expect(await f.host.shutdown(mode)).toBe(2);
      expect(performance.now() - shuttingDownAt).toBeGreaterThanOrEqual(graceMs);

      const readReceipt = (name: string) => Bun.file(join(f.dir, "repo", name));

      expect(await readReceipt("term-aware.term").text()).toBe("SIGTERM");
      expect(await readReceipt("term-ignoring.term").text()).toBe("SIGTERM");
      expect(await readReceipt("term-aware.exit").text()).toBe("0");

      for (const { pid, started } of children) {
        const stillRunning = await eventually(
          async () => (await runningSince(pid)) === started,
          (running) => !running,
        );

        expect(stillRunning).toBe(false);
      }

      expect(await readReceipt("term-ignoring.exit").exists()).toBe(false);

      const pending = await f.workerRuntime.runPromise(Journal.use((j) => j.pending(new Map())));

      const ends = pending.flatMap((e) => {
        if (e.threadId !== thread.id || e.body.case !== "itemCompleted") return [];
        const item = e.body.value.item;

        return item?.content.case === "backgroundTask" ? [item] : [];
      });

      expect(ends.map((item) => item.itemId).sort()).toEqual(tasks.map((task) => task.id).sort());

      for (const item of ends)
        expect(item).toMatchObject({
          status: ItemStatus.INTERRUPTED,
          content: { case: "backgroundTask", value: { stopReason: "worker_update", endedAt: expect.anything() } },
        });

      expect(
        ends.find((item) => item.itemId === tasks.find((task) => task.command === "term-aware")?.id),
      ).toMatchObject({ content: { case: "backgroundTask", value: { exitCode: 0 } } });
      expect(await f.workerRuntime.runPromise(Journal.use((j) => j.openBackgroundTasks()))).toEqual([]);

      await f.restartWorker();

      const threadState = await eventually(
        () => f.gw.api.getThread({ threadId: thread.id }),
        ({ thread }) => thread?.backgroundTasks === 0,
      );

      expect(threadState.thread?.backgroundTasks).toBe(0);

      const updates = await watchUntil(f.gw.api, thread.id, (rows) => rows.some((r) => r.change.case === "snapshot"));
      const snapshot = updates.find((r) => r.change.case === "snapshot")?.change;
      const replayed = snapshot?.case === "snapshot" ? snapshot.value.items : [];

      expect(
        replayed.flatMap(({ item }) =>
          item?.content.case === "backgroundTask" ? [{ id: item.itemId, reason: item.content.value.stopReason }] : [],
        ),
      ).toEqual(expect.arrayContaining(tasks.map(({ id }) => ({ id, reason: "worker_update" }))));
    } finally {
      await f.close();
    }
  },
  30_000,
);
