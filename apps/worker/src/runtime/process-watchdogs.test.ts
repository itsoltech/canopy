import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  PermissionMode,
  Provider,
  StartWatchdogSchema,
  StopWatchdogSchema,
  ThreadSpecSchema,
  WatchdogEventSchema,
  WelcomeSchema,
  type WatchdogEvent,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { Journal } from "../journal/index.ts";
import { HostContext } from "./host-context.ts";
import { HostState } from "./host-state.ts";
import { inspectPid } from "./process-watchdog-pid.ts";

const temp = tempDirs();

function createFixture(mode = PermissionMode.FULL_ACCESS) {
  const dataDir = realpathSync(temp("canopy-wd-"));
  const cwd = realpathSync.native(temp("canopy-wd-work-"));
  const configPath = join(realpathSync(temp("canopy-wd-cfg-")), "worker.toml");
  writeFileSync(configPath, "fixture", { mode: 0o600 });
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));
  const state = new HostState({ runtime, dataDir, configPath, clientVersion: "test" });
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });
  const events: WatchdogEvent[] = [];
  const waiters: Array<() => void> = [];

  state.link = {
    welcome: create(WelcomeSchema),
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: Promise.resolve({}),
    close: () => {},
    send(payload) {
      if (payload.case === "watchdogEvent") {
        events.push(create(WatchdogEventSchema, payload.value));

        for (const wake of waiters.splice(0)) wake();
      }
    },
  };

  const threadId = crypto.randomUUID();
  const turnId = crypto.randomUUID();

  const spec = create(ThreadSpecSchema, {
    threadId,
    cwd,
    provider: Provider.CLAUDE,
    permissionMode: mode,
  });

  state.cwds.set(threadId, cwd);
  state.threadProviders.set(threadId, Provider.CLAUDE);
  ctx.shells.prepare(spec, turnId, mode, state.turnAdmissions.current(threadId));
  state.running.add(`${threadId}/${turnId}`);

  async function waitForEvent(predicate: (event: WatchdogEvent) => boolean, timeoutMs = 8_000): Promise<WatchdogEvent> {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
      const hit = events.find(predicate);

      if (hit) return hit;

      if (Date.now() >= deadline) throw new Error("Timed out waiting for watchdog event");

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(200, Math.max(10, deadline - Date.now())));
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  return {
    ctx,
    threadId,
    turnId,
    events,
    waitForEvent,
    async dispose() {
      await ctx.watchdogs.shutdown("worker_shutdown");
      await ctx.shells.close();
      await runtime.dispose();
    },
  };
}

describe("worker ProcessWatchdogsRuntime", () => {
  test("command watchdog triggers on stdout_match across chunks and stops owned process on one-shot", async () => {
    const fx = createFixture();

    try {
      const watchdogId = crypto.randomUUID();

      const started = await fx.ctx.watchdogs.start(
        create(StartWatchdogSchema, {
          watchdogId,
          threadId: fx.threadId,
          turnId: fx.turnId,
          targetKind: "command",
          command: `bun -e "process.stdout.write('REA'); setTimeout(() => { process.stdout.write('DY_NOW\\n'); }, 80); setTimeout(() => {}, 30000);"`,
          triggerOn: ["stdout_match", "exit"],
          pattern: "READY_NOW",
          matchMode: "substring",
          debounceMs: 200,
          maxTriggers: 1,
          cooldownSeconds: 1,
          expiresAtMs: BigInt(Date.now() + 30_000),
        }),
      );

      expect(started.pid).toBeGreaterThan(0);
      const hit = await fx.waitForEvent((e) => e.watchdogId === watchdogId && e.trigger === "stdout_match");
      expect(hit.kind).toBe("ended");
      expect(hit.matchedLine).toContain("READY_NOW");
      expect(fx.ctx.watchdogs.activeIds()).not.toContain(watchdogId);
    } finally {
      await fx.dispose();
    }
  });

  test("command watchdog triggers on stdout_change after debounce and supports exit code", async () => {
    const fx = createFixture();

    try {
      const watchdogId = crypto.randomUUID();
      await fx.ctx.watchdogs.start(
        create(StartWatchdogSchema, {
          watchdogId,
          threadId: fx.threadId,
          turnId: fx.turnId,
          targetKind: "command",
          command: `bun -e "console.log('signal-1'); setTimeout(() => process.exit(7), 450);"`,
          triggerOn: ["stdout_change", "exit"],
          debounceMs: 200,
          maxTriggers: 2,
          cooldownSeconds: 1,
          expiresAtMs: BigInt(Date.now() + 30_000),
        }),
      );

      const changed = await fx.waitForEvent((e) => e.watchdogId === watchdogId && e.trigger === "stdout_change");
      expect(changed.kind).toBe("triggered");
      expect(changed.outputTail).toContain("signal-1");

      const exited = await fx.waitForEvent((e) => e.watchdogId === watchdogId && e.trigger === "exit");
      expect(exited.kind).toBe("ended");
      expect(exited.exitCode).toBe(7);
    } finally {
      await fx.dispose();
    }
  });

  test("pid watchdog detects external process exit and cancelling never kills external process", async () => {
    const fx = createFixture();
    const shortChild = spawn(process.execPath, ["-e", "setTimeout(() => process.exit(0), 250)"], { stdio: "ignore" });
    const longChild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });

    try {
      const exitWatchId = crypto.randomUUID();
      await fx.ctx.watchdogs.start(
        create(StartWatchdogSchema, {
          watchdogId: exitWatchId,
          threadId: fx.threadId,
          turnId: fx.turnId,
          targetKind: "pid",
          pid: shortChild.pid!,
          triggerOn: ["exit"],
          maxTriggers: 1,
          cooldownSeconds: 1,
          expiresAtMs: BigInt(Date.now() + 30_000),
        }),
      );

      const ended = await fx.waitForEvent((e) => e.watchdogId === exitWatchId && e.kind === "ended");
      expect(ended.trigger).toBe("exit");

      const cancelWatchId = crypto.randomUUID();
      await fx.ctx.watchdogs.start(
        create(StartWatchdogSchema, {
          watchdogId: cancelWatchId,
          threadId: fx.threadId,
          turnId: fx.turnId,
          targetKind: "pid",
          pid: longChild.pid!,
          triggerOn: ["exit"],
          maxTriggers: 1,
          cooldownSeconds: 1,
          expiresAtMs: BigInt(Date.now() + 30_000),
        }),
      );

      await fx.ctx.watchdogs.stop(
        create(StopWatchdogSchema, { watchdogId: cancelWatchId, threadId: fx.threadId, reason: "cancelled" }),
      );
      expect(inspectPid(longChild.pid!).status).toBe("alive");
    } finally {
      shortChild.kill("SIGKILL");
      longChild.kill("SIGKILL");
      await fx.dispose();
    }
  });

  test("pid watchdog is rejected in sandboxed Full auto mode", async () => {
    const fx = createFixture(PermissionMode.FULL_AUTO);

    try {
      await expect(
        fx.ctx.watchdogs.start(
          create(StartWatchdogSchema, {
            watchdogId: crypto.randomUUID(),
            threadId: fx.threadId,
            turnId: fx.turnId,
            targetKind: "pid",
            pid: process.pid,
            triggerOn: ["exit"],
            maxTriggers: 1,
            cooldownSeconds: 1,
            expiresAtMs: BigInt(Date.now() + 30_000),
          }),
        ),
      ).rejects.toThrow();
    } finally {
      await fx.dispose();
    }
  });
});
