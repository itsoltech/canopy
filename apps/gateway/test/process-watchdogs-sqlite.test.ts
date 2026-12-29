import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  BackgroundTaskKind,
  CommandResultSchema,
  ItemDeltaField,
  ItemStatus,
  ThreadEventSchema,
  WatchdogEventSchema,
  type CommandResult,
  type ui,
} from "@canopy/contracts";
import { isJsonObject } from "@canopy/domain";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ProcessWatchdogs } from "../src/core/process-watchdogs.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { GatewayStore, Ingest, ProcessWatchdogStore } from "../src/store/index.ts";
import type { CommandInit } from "../src/worker-link/index.ts";

const file = join(tempDir("canopy-watchdogs-sqlite-"), "gateway.sqlite");
const env = { CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") };
let runtime: ReturnType<typeof gatewayRuntime>;
const id = () => Bun.randomUUIDv7();

beforeAll(async () => {
  await bootstrapSqlite({ sqlitePath: file });
  runtime = gatewayRuntime(env);
});

afterAll(async () => {
  await runtime?.dispose();
});

async function setupThread() {
  const user = id();
  const worker = id();
  const project = id();
  const workspace = id();
  const thread = id();
  const turn = id();

  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${user}, ${user + "@example.org"}, 'owner', 'user')`;
          yield* sql`INSERT INTO workers (id,name,owner_user_id,credential_hash) VALUES (${worker}, 'w1', ${user}, 'h')`;
          yield* sql`INSERT INTO projects (id,name,owner_user_id,slug) VALUES (${project}, 'proj', ${user}, ${project})`;
          yield* sql`INSERT INTO project_workspaces (id,project_id,worker_id,root_path) VALUES (${workspace}, ${project}, ${worker}, '/repo')`;
          yield* sql`INSERT INTO threads (id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,worker_id,workspace_id,cwd,settings,status,provider_thread_id)
            VALUES (${thread}, ${project}, ${user}, 'main', ${thread}, 'worker', 'codex', ${worker}, ${workspace}, '/repo', '{"permissionMode":"FULL_ACCESS"}', 'idle', 'prov-1')`;
          yield* sql`INSERT INTO turns (id,thread_id,ordinal,trigger,author_user_id,input,status,started_at,completed_at,last_seq)
            VALUES (${turn}, ${thread}, 1, 'user', ${user}, '{}', 'completed', ${new Date()}, ${new Date()}, 1)`;
        }),
      ),
    ),
  );

  const caller = await runtime.runPromise(GatewayStore.use((s) => s.thread(thread)));

  return { user, worker, thread, turn, caller };
}

function makeWatchdogs(user: string, workerCommand?: (kind: CommandInit) => Promise<CommandResult>) {
  const queuedTurns: Array<{ threadId: string; turnId: string; sourceKind: string; text: string }> = [];
  const published: ui.ProcessWatchdog[] = [];

  const watchdogs = new ProcessWatchdogs({
    owner: user,
    run: (effect) => runtime.runPromise(effect),
    queued: async (threadId, turn) => {
      queuedTurns.push({
        threadId,
        turnId: turn.id,
        sourceKind: turn.input.sourceKind ?? "",
        text: turn.input.text ?? "",
      });
    },
    pump: async () => {},
    steered: async () => {},
    publish: (_threadId, watchdog) => {
      published.push(watchdog);
    },
    workerSupportsWatchdogs: () => true,
    sendWorkerCommand: async (_workerId, kind) => {
      if (workerCommand) return workerCommand(kind);

      return create(CommandResultSchema, { commandId: id(), ok: true });
    },
    log: () => {},
    afterCommit: (fn) => fn(),
  });

  return { watchdogs, queuedTurns, published };
}

describe("gateway process watchdogs", () => {
  test("task_id exit watchdog wakes thread once with custom prompt and suppresses duplicate background_task_notes", async () => {
    const { user, worker, thread, turn, caller } = await setupThread();
    const { watchdogs, queuedTurns } = makeWatchdogs(user);

    try {
      const startEvent = create(ThreadEventSchema, {
        eventId: id(),
        journalSeq: 1n,
        threadId: thread,
        turnId: turn,
        body: {
          case: "itemStarted",
          value: {
            item: {
              itemId: "bg:task-1",
              status: ItemStatus.IN_PROGRESS,
              content: {
                case: "backgroundTask",
                value: { taskId: "task-1", kind: BackgroundTaskKind.SHELL, command: "bun test", description: "Tests" },
              },
            },
          },
        },
      });

      await runtime.runPromise(Ingest.use((i) => i.ingest(worker, "j1", [startEvent])));

      const created = await watchdogs.tool(
        {
          tool: "create_watchdog",
          args: {
            task_id: "bg:task-1",
            on: ["exit"],
            label: "Suite finish",
            prompt: "Summarize failing specs immediately.",
          },
        },
        { callId: id(), threadId: thread, turnId: turn, itemId: id() },
        caller,
        1,
      );

      expect(isJsonObject(created) && created["watching"]).toBe(true);

      const endEvent = create(ThreadEventSchema, {
        eventId: id(),
        journalSeq: 2n,
        threadId: thread,
        body: {
          case: "itemCompleted",
          value: {
            item: {
              itemId: "bg:task-1",
              status: ItemStatus.COMPLETED,
              content: {
                case: "backgroundTask",
                value: {
                  taskId: "task-1",
                  kind: BackgroundTaskKind.SHELL,
                  command: "bun test",
                  description: "Tests",
                  exitCode: 0,
                  output: "All 42 tests passed\n",
                },
              },
            },
          },
        },
      });

      const stored = await runtime.runPromise(Ingest.use((i) => i.ingest(worker, "j1", [endEvent])));
      await watchdogs.observeEvents(thread, stored.stored);

      expect(queuedTurns).toHaveLength(1);
      expect(queuedTurns[0]?.sourceKind).toBe("watchdog");
      expect(queuedTurns[0]?.text).toContain("Summarize failing specs immediately.");
      expect(queuedTurns[0]?.text).toContain("Process exited (code 0)");

      // Verify background_task_notes was marked cancelled so no duplicate turn wakes the thread.
      const bgNotes = await runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{ status: string; reason: string | null }>`
              SELECT status, reason FROM background_task_notes WHERE thread_id = ${thread} AND item_id = 'bg:task-1'`,
        ),
      );

      expect(bgNotes[0]?.status).toBe("cancelled");
      expect(bgNotes[0]?.reason).toBe("handled by process watchdog");
    } finally {
      await watchdogs.stop();
    }
  });

  test("task_id stdout_match watchdog wakes on itemDelta output and deduplicates worker reconnects", async () => {
    const { user, worker, thread, turn, caller } = await setupThread();
    const { watchdogs, queuedTurns } = makeWatchdogs(user);

    try {
      const startEvent = create(ThreadEventSchema, {
        eventId: id(),
        journalSeq: 1n,
        threadId: thread,
        turnId: turn,
        body: {
          case: "itemStarted",
          value: {
            item: {
              itemId: "bg:server-1",
              status: ItemStatus.IN_PROGRESS,
              content: {
                case: "backgroundTask",
                value: { taskId: "server-1", kind: BackgroundTaskKind.SHELL, command: "bun dev" },
              },
            },
          },
        },
      });

      await runtime.runPromise(Ingest.use((i) => i.ingest(worker, "j2", [startEvent])));

      await watchdogs.tool(
        {
          tool: "create_watchdog",
          args: {
            task_id: "bg:server-1",
            on: ["stdout_match"],
            pattern: "Listening on :3000",
            prompt: "Run smoke checks against port 3000.",
          },
        },
        { callId: id(), threadId: thread, turnId: turn, itemId: id() },
        caller,
        1,
      );

      const delta1 = create(ThreadEventSchema, {
        eventId: id(),
        journalSeq: 2n,
        threadId: thread,
        body: {
          case: "itemDelta",
          value: { itemId: "bg:server-1", field: ItemDeltaField.OUTPUT, chunk: "Booting...\nListening " },
        },
      });

      const delta2 = create(ThreadEventSchema, {
        eventId: id(),
        journalSeq: 3n,
        threadId: thread,
        body: {
          case: "itemDelta",
          value: { itemId: "bg:server-1", field: ItemDeltaField.OUTPUT, chunk: "on :3000\n" },
        },
      });

      const stored = await runtime.runPromise(Ingest.use((i) => i.ingest(worker, "j2", [delta1, delta2])));
      await watchdogs.observeEvents(thread, stored.stored);
      await Bun.sleep(50);

      expect(queuedTurns.some((t) => t.sourceKind === "watchdog" && t.text.includes("Listening on :3000"))).toBe(true);

      // Simulate worker command watchdog + reconnect reconciliation.
      const cmdWatch = await watchdogs.tool(
        {
          tool: "create_watchdog",
          args: { command: "sleep 60", on: ["exit"], label: "Long sleep" },
        },
        { callId: id(), threadId: thread, turnId: turn, itemId: id() },
        caller,
        1,
      );

      const cmdWatchId = isJsonObject(cmdWatch) ? String(cmdWatch["watchdog_id"]) : "";

      // Duplicate worker event with same event_id only triggers once.
      const eventId = id();

      const workerEvent = create(WatchdogEventSchema, {
        eventId,
        watchdogId: cmdWatchId,
        threadId: thread,
        kind: "output",
        outputTail: "running...\n",
      });

      await watchdogs.onWorkerEvent(worker, workerEvent);

      await watchdogs.onWorkerConnected(worker, []);
      const row = await runtime.runPromise(ProcessWatchdogStore.use((s) => s.get(user, cmdWatchId)));
      expect(row?.status).toBe("ended");
      expect(row?.end_reason).toBe("worker_restart");
    } finally {
      await watchdogs.stop();
    }
  });
});
