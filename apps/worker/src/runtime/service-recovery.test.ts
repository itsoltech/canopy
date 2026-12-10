import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BackgroundTaskKind, ItemStatus, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { Journal } from "../journal/index.ts";
import { registerTranscriptReader } from "../providers/transcript-readers.ts";
import { WorkerHost } from "./host.ts";

const directory = tempDirs();
const invocation = "a".repeat(32);
const replacement = "b".repeat(32);

test("a crash during an update shutdown keeps the reason for the unfinished background task", async () => {
  const dir = directory("canopy-update-shutdown-recovery-");
  const path = join(dir, "journal.db");
  const previous = ManagedRuntime.make(Journal.layer(path));

  try {
    await previous.runPromise(
      Journal.use((j) =>
        j.append("thread", {
          body: {
            case: "itemStarted",
            value: {
              item: {
                itemId: "bg:worker-update-fixture",
                status: ItemStatus.IN_PROGRESS,
                content: { case: "backgroundTask", value: { taskId: "fixture", kind: BackgroundTaskKind.PROCESS } },
              },
            },
          },
        }),
      ),
    );
    await previous.runPromise(Journal.use((j) => j.beginShutdown(true)));
  } finally {
    await previous.dispose();
  }

  const runtime = ManagedRuntime.make(Journal.layer(path));
  const host = new WorkerHost({ runtime, dataDir: dir, clientVersion: "test" });

  try {
    expect(await host.recover()).toMatchObject({ tasks: 1 });
    expect(await host.recover()).toMatchObject({ tasks: 0 });
    const pending = await runtime.runPromise(Journal.use((j) => j.pending(new Map())));
    const ended = pending.flatMap((e) => (e.body.case === "itemCompleted" ? [e.body.value.item] : []));
    expect(ended).toMatchObject([
      {
        status: ItemStatus.INTERRUPTED,
        content: { case: "backgroundTask", value: { stopReason: "worker_update" } },
      },
    ]);
  } finally {
    await host.close();
    await runtime.dispose();
  }
});

async function startTurn(path: string, serviceInvocation: string, turnId: string) {
  const runtime = ManagedRuntime.make(Journal.layer(path, false, serviceInvocation));

  try {
    await runtime.runPromise(
      Journal.use((j) => j.append("thread", { turnId, body: { case: "turnStarted", value: {} } })),
    );
    await runtime.runPromise(Journal.use((j) => j.ack("thread", 99n)));
  } finally {
    await runtime.dispose();
  }
}

async function restart(dir: string, serviceInvocation: string) {
  const runtime = ManagedRuntime.make(Journal.layer(join(dir, "journal.db"), false, serviceInvocation));
  const host = new WorkerHost({ runtime, dataDir: dir, clientVersion: "test" });

  try {
    await host.recover();
    const pending = await runtime.runPromise(Journal.use((j) => j.pending(new Map())));
    expect((await host.recover()).turns).toBe(0);

    return pending.flatMap((event) =>
      event.body.case === "turnFinished"
        ? [
            {
              turnId: event.turnId,
              source: event.body.value.source,
              outcome: event.body.value.outcome,
              reason: event.body.value.reason,
              ...(event.body.value.workerOomRecovery && { workerOomRecovery: true }),
            },
          ]
        : [],
    );
  } finally {
    await host.close();
    await runtime.dispose();
  }
}

test.skipIf(process.platform !== "linux")(
  "recovery reports a manager-confirmed OOM only for the matching turn",
  async () => {
    const dir = directory("canopy-service-recovery-");
    const path = join(dir, "journal.db");
    // A worker from before this field was introduced left an open turn.
    const legacy = new Database(path);
    legacy.exec(`CREATE TABLE open_turns (thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, PRIMARY KEY (thread_id, turn_id));
               INSERT INTO open_turns VALUES ('thread', 'legacy')`);
    legacy.close();
    await startTurn(path, invocation, "active");

    const command = join(dir, "journalctl");
    writeFileSync(command, '#!/bin/sh\nprintf "%s\\n" "$@" > "$0.args"\nprintf "oom-kill\\n"\n', { mode: 0o700 });
    const previousPath = process.env["PATH"];
    process.env["PATH"] = `${dir}:${previousPath ?? ""}`;

    try {
      const interrupted = { outcome: TurnOutcome.INTERRUPTED, source: TurnEndSource.SYSTEM };
      expect(await restart(dir, replacement)).toEqual([
        { turnId: "legacy", ...interrupted, reason: "worker restarted mid-turn" },
        {
          turnId: "active",
          ...interrupted,
          reason: "the worker service stopped because of memory pressure",
          workerOomRecovery: true,
        },
      ]);
      const args = readFileSync(`${command}.args`, "utf8").trim().split("\n");
      const groups = [args.slice(args.indexOf("_PID=1"), args.indexOf("+")), args.slice(args.indexOf("+") + 1)];
      const failure = ["MESSAGE_ID=d9b373ed55a64feb8242e02dbe79a49c", "UNIT_RESULT=oom-kill"];
      expect(groups[0]).toEqual(["_PID=1", "UNIT=canopy-worker.service", `INVOCATION_ID=${invocation}`, ...failure]);
      expect(groups[1]).toEqual([
        `_UID=${process.getuid?.()}`,
        `_SYSTEMD_UNIT=user@${process.getuid?.()}.service`,
        "_SYSTEMD_USER_UNIT=init.scope",
        "_COMM=systemd",
        "USER_UNIT=canopy-worker.service",
        `USER_INVOCATION_ID=${invocation}`,
        ...failure,
      ]);

      await startTurn(path, replacement, "no-access");
      writeFileSync(command, '#!/bin/sh\nprintf "oom-kill\\n"\nexit 1\n');
      expect(await restart(dir, invocation)).toEqual([
        { turnId: "no-access", ...interrupted, reason: "worker restarted mid-turn" },
      ]);
    } finally {
      if (previousPath === undefined) delete process.env["PATH"];
      else process.env["PATH"] = previousPath;
    }
  },
);

test("a second worker within the same service invocation fences a later OOM even if recovery crashes", async () => {
  const dir = directory("canopy-same-invocation-");
  const path = join(dir, "journal.db");
  await startTurn(path, invocation, "previous-process");

  const second = ManagedRuntime.make(Journal.layer(path, false, invocation));

  try {
    expect(await second.runPromise(Journal.use((j) => j.openTurns()))).toEqual([
      { threadId: "thread", turnId: "previous-process", items: [], interruptRequested: false },
    ]);
  } finally {
    await second.dispose(); // Process disappeared before it could finish recovery.
  }

  expect(await restart(dir, replacement)).toEqual([
    {
      turnId: "previous-process",
      outcome: TurnOutcome.INTERRUPTED,
      source: TurnEndSource.SYSTEM,
      reason: "worker restarted mid-turn",
    },
  ]);
});

test("restart dispatches an open harness to its registered transcript reader", async () => {
  const dir = directory("canopy-adapter-recovery-");
  const path = join(dir, "journal.db");
  const id = "test-adapter";
  writeFileSync(join(dir, "transcript"), "old\nrecovered answer");
  // A valid Claude transcript at the same location must never settle the unregistered adapter's turn.
  mkdirSync(join(dir, "projects", "workspace"), { recursive: true });
  writeFileSync(
    join(dir, "projects", "workspace", "session.jsonl"),
    'old\n{"type":"assistant","message":{"stop_reason":"end_turn"}}\n',
  );
  await Effect.runPromise(
    Journal.use((j) =>
      Effect.gen(function* () {
        for (const [turnId, harness] of [
          ["known", id],
          ["unknown", "unregistered"],
        ] as const) {
          yield* j.append("thread", { turnId, body: { case: "turnStarted", value: {} } });
          yield* j.noteHarness("thread", turnId, {
            harness,
            transcript: dir,
            offset: 4,
            sessionId: "session",
            providerTurn: "native",
          });
        }
      }),
    ).pipe(Effect.provide(Journal.layer(path))),
  );

  const unregister = registerTranscriptReader(id, async (harness, platformTurn) => {
    const text = await Bun.file(join(harness.transcript, "transcript")).slice(harness.offset).text();

    return {
      items: [],
      end: {
        outcome: TurnOutcome.COMPLETED,
        source: TurnEndSource.HARNESS,
        reason: [platformTurn, harness.sessionId, harness.providerTurn, text].join("/"),
      },
    };
  });

  try {
    expect(await restart(dir, "")).toEqual([
      {
        turnId: "known",
        outcome: TurnOutcome.COMPLETED,
        source: TurnEndSource.HARNESS,
        reason: "known/session/native/recovered answer",
      },
      {
        turnId: "unknown",
        outcome: TurnOutcome.INTERRUPTED,
        source: TurnEndSource.SYSTEM,
        reason: "worker restarted mid-turn",
      },
    ]);
  } finally {
    unregister();
  }
});
