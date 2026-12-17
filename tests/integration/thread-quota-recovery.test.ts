import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  ItemStatus,
  PermissionMode,
  Provider,
  ProviderUsageReportSchema,
  type ProviderUsageWindowSchema,
  TurnEndSource,
  TurnOutcome,
  type ui,
} from "@canopy/contracts";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { SqlClient } from "effect/sql";
import { SERVICE_TIERS_CAPABILITY, WORKER_COLD_START } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

async function thread(gateway: ScriptedTestGateway, name = "Quota recovery") {
  const projectId = (await gateway.api.createProject({ name })).project!.id;

  const workspaceId = (await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo" }))
    .workspace!.id;

  const threadId = (await gateway.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
  const read = () => gateway.api.getThread({ threadId });
  expect((await eventually(read, (result) => result.thread?.status === "idle")).thread?.status).toBe("idle");

  return threadId;
}

function turns(gateway: ScriptedTestGateway, threadId: string) {
  return gateway.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));
}

function send(gateway: ScriptedTestGateway, threadId: string, text: string) {
  return gateway.api.sendMessage({ threadId, text }).then((response) => response.turn!);
}

function reportFailure(gateway: ScriptedTestGateway, threadId: string, turnId: string, reset: number) {
  return gateway.worker.emit(threadId, turnId, {
    case: "turnFinished",
    value: {
      outcome: TurnOutcome.FAILED,
      source: TurnEndSource.HARNESS,
      errorCode: `usage_limit:five_hour:${reset / 1000}`,
      reason: "Usage limit reached",
    },
  });
}

const window = (reset: number, usedPercent = 100) => ({
  key: "five_hour",
  windowMinutes: 300,
  reached: usedPercent === 100,
  usedPercent,
  resetsAt: timestampFromMs(reset),
});

async function report(
  gateway: ScriptedTestGateway,
  observed: number,
  windows: MessageInitShape<typeof ProviderUsageWindowSchema>[],
) {
  const configVersion = (await gateway.api.getOverview({})).workers.find(
    (worker) => worker.id === gateway.workerId,
  )!.configVersion;

  gateway.worker.link.send({
    case: "providerUsage",
    value: create(ProviderUsageReportSchema, {
      provider: Provider.CODEX,
      profileId: "native",
      configVersion,
      accountKey: "a".repeat(64),
      snapshot: {
        observedAt: timestampFromMs(observed),
        windows,
      },
    }),
  });
  const read = async () => (await gateway.core.usage.read()).get(`${gateway.workerId}/${Provider.CODEX}/native`);
  const seen = await eventually(read, (value) => value?.observedAt?.seconds === BigInt(observed / 1000));
  expect(seen?.observedAt?.seconds).toBe(BigInt(observed / 1000));
}

test("quota failure queues one continuation before prompts and survives a gateway restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-quota-recovery-"));
  const file = join(directory, "gateway.sqlite");
  const key = randomBytes(32);
  let now = Math.floor(Date.now() / 1000) * 1000;
  const reset = now + 60_000;
  const options = { quotaClock: () => now };
  let gateway: ScriptedTestGateway | undefined;

  try {
    gateway = await openScriptedSqliteTestGateway(file, key, options);
    const first = gateway;
    first.worker.holdTurns = true;
    const threadId = await thread(first);
    const sessionId = (await first.api.getThread({ threadId })).thread!.providerThreadId;
    const original = await send(first, threadId, "Review the changes");

    const started = await eventually(
      () => turns(first, threadId),
      (state) => state[0]?.status === "running",
    );

    expect(started[0]?.id).toBe(original.id);
    const before = await send(first, threadId, "Check the docs");

    const failure = reportFailure(first, threadId, original.id, reset);

    const failed = await eventually(
      () => turns(first, threadId),
      (state) => state[0]?.status === "failed",
    );

    const continuation = failed.find((turn) => turn.trigger === "recovery");
    expect(continuation).toMatchObject({ status: "queued", resumes_turn_id: original.id });
    first.worker.link.send({ case: "threadEvent", value: failure });
    const after = await send(first, threadId, "Summarize the result");
    expect(await turns(first, threadId).then((rows) => rows.map((row) => row.id))).toEqual([
      original.id,
      continuation!.id,
      before.id,
      after.id,
    ]);

    await first.close();
    gateway = undefined;

    const resumed = await openScriptedSqliteTestGateway(
      file,
      key,
      { ...options, worker: { resumeJournal: true } },
      first,
    );

    gateway = resumed;
    resumed.worker.holdTurns = true;

    await resumed.core.usage.pumpDue();
    expect(resumed.worker.inputs.get(threadId)).toBeUndefined();
    expect((await turns(resumed, threadId)).slice(1).map((turn) => turn.dispatched)).toEqual([false, false, false]);

    now = reset + 1000;
    await Promise.all([resumed.core.usage.pumpDue(), resumed.core.usage.pumpDue()]);

    const recovering = await eventually(
      () => turns(resumed, threadId),
      (state) => state[1]?.status === "running",
    );

    expect(recovering[1]?.id).toBe(continuation!.id);
    expect(resumed.worker.commands.find((command) => command.case === "startTurn")?.value).toMatchObject({
      thread: { threadId, providerThreadId: sessionId },
      input: { text: "Continue", authorUserId: "" },
    });

    resumed.worker.finish(threadId, continuation!.id);

    const next = await eventually(
      () => turns(resumed, threadId),
      (state) => state[2]?.status === "running",
    );

    expect(next[2]?.id).toBe(before.id);
    resumed.worker.finish(threadId, before.id);

    const last = await eventually(
      () => turns(resumed, threadId),
      (state) => state[3]?.status === "running",
    );

    expect(last[3]?.id).toBe(after.id);
    expect(resumed.worker.inputs.get(threadId)).toEqual(["Continue", "Check the docs", "Summarize the result"]);
    resumed.worker.finish(threadId, after.id);
    expect(
      (
        await eventually(
          () => turns(resumed, threadId),
          (state) => state[3]?.status === "completed",
        )
      )[3]?.status,
    ).toBe("completed");
  } finally {
    await gateway?.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);

test("a one-turn permission override cannot authorize a continuation, but the next prompt still waits", async () => {
  let now = Math.floor(Date.now() / 1000) * 1000;
  const reset = now + 60_000;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => now });

  try {
    gateway.worker.holdTurns = true;
    const threadId = await thread(gateway);

    const { turn } = await gateway.api.sendMessage({
      threadId,
      text: "Review with one-time automatic approvals",
      permissionMode: PermissionMode.FULL_AUTO,
    });

    expect(
      (
        await eventually(
          () => turns(gateway, threadId),
          (state) => state[0]?.status === "running",
        )
      )[0]?.status,
    ).toBe("running");
    expect(gateway.worker.turnModes.get(turn!.id)).toEqual({
      thread: PermissionMode.ASK,
      turn: PermissionMode.FULL_AUTO,
    });

    reportFailure(gateway, threadId, turn!.id, reset);
    expect(
      (
        await eventually(
          () => turns(gateway, threadId),
          (state) => state[0]?.status === "failed",
        )
      )[0]?.status,
    ).toBe("failed");
    const queued = await send(gateway, threadId, "Review with thread permissions");
    expect(queued).toMatchObject({ status: "queued", dispatched: false });
    expect(await turns(gateway, threadId).then((rows) => rows.map((row) => row.id))).toEqual([turn!.id, queued.id]);

    gateway.worker.holdTurns = false;
    now = reset + 1000;
    await gateway.core.usage.pumpDue();

    const done = await eventually(
      () => turns(gateway, threadId),
      (state) => state[1]?.status === "completed",
    );

    expect(done[1]).toMatchObject({ id: queued.id, status: "completed" });
    expect(gateway.worker.turnModes.get(queued.id)?.turn).toBe(PermissionMode.ASK);
  } finally {
    await gateway.close();
  }
}, 20_000);

test("an idle prompt waits for the account window and rechecks an extended reset at admission", async () => {
  let now = Math.floor(Date.now() / 1000) * 1000;
  const initialReset = now + 60_000;
  const laterReset = initialReset + 60_000;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => now });

  try {
    const threadId = await thread(gateway);
    await report(gateway, now, [window(initialReset)]);
    const held = await send(gateway, threadId, "Review after the reset");
    expect(held).toMatchObject({ status: "queued", dispatched: false });

    now = initialReset + 1000;
    await report(gateway, now, [window(laterReset)]);
    await gateway.core.usage.pumpDue();
    expect((await turns(gateway, threadId)).map((turn) => [turn.id, turn.dispatched])).toEqual([[held.id, false]]);

    now = laterReset + 1000;
    await gateway.core.usage.pumpDue();

    const done = await eventually(
      () => turns(gateway, threadId),
      (state) => state[0]?.status === "completed",
    );

    expect(done[0]).toMatchObject({ id: held.id, status: "completed" });
    expect(gateway.worker.inputs.get(threadId)).toEqual(["Review after the reset"]);
  } finally {
    await gateway.close();
  }
}, 20_000);

test.each([
  { windowTime: "unchanged", offset: 0 },
  { windowTime: "changed", offset: 3_600_000 },
])(
  "manual quota renewal resumes the thread when the reset time is $windowTime",
  async ({ offset }) => {
    let now = Math.floor(Date.now() / 1000) * 1000;
    const reset = now + 2 * 3_600_000;
    const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => now });

    try {
      gateway.worker.holdTurns = true;
      const threadId = await thread(gateway);
      const original = await send(gateway, threadId, "Review the changes");
      const read = () => turns(gateway, threadId);

      expect((await eventually(read, (rows) => rows[0]?.status === "running"))[0]?.status).toBe("running");
      reportFailure(gateway, threadId, original.id, reset);
      const waiting = await eventually(read, (rows) => rows[1]?.resume_reason === "provider_quota");
      expect(waiting[1]).toMatchObject({ status: "queued", resumes_turn_id: original.id });
      const later = await send(gateway, threadId, "Summarize your findings");
      expect(later).toMatchObject({ status: "queued", dispatched: false });

      // A cached healthy measurement received after the failure still predates it.
      await report(gateway, now - 60_000, [window(reset, 0)]);
      await gateway.core.usage.pumpDue();
      expect((await read())[1]).toMatchObject({ status: "queued", dispatched: false });

      now = Math.ceil(Date.now() / 1000) * 1000 + 1000;
      const weekly = { ...window(reset), key: "seven_day", windowMinutes: 10080 };
      await report(gateway, now, [{ ...weekly, reached: false, usedPercent: 0 }]);
      await gateway.core.usage.pumpDue();
      expect((await read())[1]).toMatchObject({ status: "queued", dispatched: false });

      now += 1000;
      await report(gateway, now, [window(reset + offset, 0), weekly]);
      await gateway.core.usage.pumpDue();
      expect((await read())[1]).toMatchObject({ status: "queued", dispatched: false });

      now += 1000;
      await report(gateway, now, [window(reset + offset, 0), { ...weekly, reached: false, usedPercent: 0 }]);
      await gateway.core.usage.pumpDue();
      const resumed = await eventually(read, (rows) => rows[1]?.status === "running");
      expect(resumed[1]).toMatchObject({ id: waiting[1]!.id, status: "running" });
      expect(now).toBeLessThan(reset);
      expect(gateway.worker.inputs.get(threadId)).toEqual(["Review the changes", "Continue"]);

      gateway.worker.holdTurns = false;
      gateway.worker.finish(threadId, resumed[1]!.id);
      expect((await eventually(read, (rows) => rows[2]?.status === "completed"))[2]).toMatchObject({
        id: later.id,
        status: "completed",
      });
      expect(gateway.worker.inputs.get(threadId)).toEqual([
        "Review the changes",
        "Continue",
        "Summarize your findings",
      ]);
    } finally {
      await gateway.close();
    }
  },
  20_000,
);

test("manual renewal also releases a prompt that never started", async () => {
  let now = Math.floor(Date.now() / 1000) * 1000;
  const reset = now + 2 * 3_600_000;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => now });

  try {
    const threadId = await thread(gateway);
    await report(gateway, now, [window(reset)]);
    const queued = await send(gateway, threadId, "Review after the reset");
    expect(queued).toMatchObject({ status: "queued", dispatched: false });

    now += 1000;
    await report(gateway, now, [window(reset, 0)]);
    await gateway.core.usage.pumpDue();

    const done = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[0]?.status === "completed",
    );

    expect(done[0]).toMatchObject({ id: queued.id, status: "completed" });
    expect(gateway.worker.inputs.get(threadId)).toEqual(["Review after the reset"]);
  } finally {
    await gateway.close();
  }
}, 20_000);

async function acceptedBeforeStart(gateway: ScriptedTestGateway, threadId: string) {
  gateway.worker.handlers.set("startTurn", (_, reply) => reply(true));
  const original = await send(gateway, threadId, "Continue");

  const receipt = () =>
    gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ status: string }>`SELECT status FROM worker_commands WHERE turn_id=${original.id} AND kind='startTurn'`,
      ),
    );

  expect((await eventually(receipt, (rows) => rows[0]?.status === "completed"))[0]?.status).toBe("completed");
  gateway.worker.handlers.delete("startTurn");
  expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(true);

  return original.id;
}

test("live work after a lost turnStarted clears Starting on the sequence watch", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  const abort = new AbortController();

  try {
    const threadId = await thread(gateway, "Missing start");
    const turnId = await acceptedBeforeStart(gateway, threadId);
    const waiting = await send(gateway, threadId, "Next");
    let state: ui.ThreadSnapshot | undefined;

    for await (const update of gateway.api.watchThread(
      { threadId, sequence: true, pageSize: 24 },
      { signal: abort.signal, timeoutMs: 5000 },
    )) {
      state = applyThreadUpdate(state, update);

      if (update.change.case === "snapshot") {
        expect(state.turns[0]).toMatchObject({ id: turnId, status: "queued", dispatched: true });
        gateway.worker.emit(threadId, turnId, {
          case: "itemCompleted",
          value: {
            item: {
              itemId: "compact",
              status: ItemStatus.COMPLETED,
              content: { case: "contextCompaction", value: {} },
            },
          },
        });
        continue;
      }

      if (update.change.case !== "batch" || !update.change.value.caughtUp) continue;
      const latest = state.items.at(-1)?.item?.itemId;

      if (latest === "command") break;

      if (latest === "compact") {
        expect(state.turns[0]?.status).toBe("queued");
        expect(state.thread?.turnStarting).toBe(true);
        gateway.worker.emit(threadId, turnId, {
          case: "itemStarted",
          value: {
            item: {
              itemId: "command",
              status: ItemStatus.IN_PROGRESS,
              content: { case: "commandExecution", value: { command: "bun test" } },
            },
          },
        });
      }
    }

    expect(state?.items.map((entry) => entry.item?.itemId)).toEqual(["compact", "command"]);
    expect(state?.turns[0]).toMatchObject({ id: turnId, status: "running" });
    expect(state?.turns[0]?.startedAt).toBeDefined();
    expect(state?.thread).toMatchObject({ status: "running", turnStarting: false });
    expect(state?.turns[1]).toMatchObject({ id: waiting.id, status: "queued", dispatched: false });
    gateway.worker.emit(threadId, turnId, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });

    const done = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[1]?.status === "completed",
    );

    expect(done.map((row) => row.status)).toEqual(["completed", "completed"]);
    expect(gateway.worker.inputs.get(threadId)).toEqual(["Next"]);
  } finally {
    abort.abort();
    await gateway.close();
  }
}, 15_000);

test("a quota end without turnStarted releases Starting and holds later prompts until reset", async () => {
  let now = Math.floor(Date.now() / 1000) * 1000;
  const reset = now + 60_000;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => now });

  try {
    const threadId = await thread(gateway);
    const original = await acceptedBeforeStart(gateway, threadId);
    const first = await send(gateway, threadId, "Review");
    const second = await send(gateway, threadId, "Summarize");
    const end = reportFailure(gateway, threadId, original, reset);
    gateway.worker.link.send({ case: "threadEvent", value: end });
    const read = () => turns(gateway, threadId);
    const held = await eventually(read, (rows) => Boolean(rows[1]?.quota_wait_until));
    expect(held[1]?.quota_wait_until).toBeTruthy();
    expect(held.map((row) => [row.id, row.status])).toEqual([
      [original, "failed"],
      [first.id, "queued"],
      [second.id, "queued"],
    ]);
    expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(false);
    expect(gateway.worker.inputs.get(threadId)).toBeUndefined();

    now = reset + 1000;
    await Promise.all([gateway.core.usage.pumpDue(), gateway.core.usage.pumpDue()]);
    expect((await eventually(read, (rows) => rows[2]?.status === "completed"))[2]?.status).toBe("completed");
    expect(gateway.worker.inputs.get(threadId)).toEqual(["Review", "Summarize"]);
  } finally {
    await gateway.close();
  }
}, 20_000);

test("only a cold worker releases a lost Codex admission and pending journal results take precedence", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  let worker = gateway.worker;

  const reconnect = async (capabilities: string[], threads: { threadId: string; lastSeq: bigint }[] = []) => {
    await disconnectWorker(gateway, worker);
    worker = await gateway.connect(gateway.workerId, gateway.workerCredential, undefined, {
      resumeJournal: true,
      hello: { capabilities, threads },
    });
  };

  try {
    const threadId = await thread(gateway);
    const replay = await thread(gateway, "Pending outcome");
    const diagnostic = await thread(gateway, "Pending notice");
    const original = await acceptedBeforeStart(gateway, threadId);
    const recorded = await acceptedBeforeStart(gateway, replay);
    const missing = await acceptedBeforeStart(gateway, diagnostic);
    const queued = await send(gateway, threadId, "Next");
    const capabilities = ["running_turns", SERVICE_TIERS_CAPABILITY];
    await reconnect(capabilities);
    // An ACK on this link comes after the gateway has processed Hello.
    const marker = worker.emit(threadId, original, { case: "notice", value: { message: "Waiting" } });
    expect(
      await eventually(
        async () => worker.acks.get(threadId),
        (seq) => seq === marker.journalSeq,
      ),
    ).toBe(marker.journalSeq);
    expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(true);
    expect(worker.inputs.get(threadId)).toBeUndefined();

    const pending = [replay, diagnostic].map((id) => ({
      threadId: id,
      lastSeq: worker.link.welcome.persisted.find((cursor) => cursor.threadId === id)!.lastSeq + 1n,
    }));

    await reconnect([...capabilities, WORKER_COLD_START], pending);

    const done = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[1]?.status === "completed",
    );

    expect(done.map((row) => [row.id, row.status])).toEqual([
      [original, "interrupted"],
      [queued.id, "completed"],
    ]);
    expect(worker.inputs.get(threadId)).toEqual(["Next"]);
    expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(false);
    expect((await gateway.api.getThread({ threadId: replay })).thread?.turnStarting).toBe(true);
    expect((await gateway.api.getThread({ threadId: diagnostic })).thread?.turnStarting).toBe(true);
    worker.emit(diagnostic, missing, { case: "notice", value: { message: "Waiting" } });
    expect(
      (
        await eventually(
          () => turns(gateway, diagnostic),
          (rows) => rows[0]?.status === "interrupted",
        )
      )[0]?.status,
    ).toBe("interrupted");
    worker.emit(replay, recorded, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    expect(
      (
        await eventually(
          () => turns(gateway, replay),
          (rows) => rows[0]?.status === "completed",
        )
      )[0]?.status,
    ).toBe("completed");
  } finally {
    await gateway.close();
  }
}, 20_000);

async function disconnectWorker(gateway: ScriptedTestGateway, worker = gateway.worker) {
  worker.link.close();
  expect(
    await eventually(
      async () => gateway.core.online.has(gateway.workerId),
      (online) => !online,
    ),
  ).toBe(false);
}

async function expireStart(gateway: ScriptedTestGateway, id: string, expected: "pending" | "delivered") {
  const starts = await gateway.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql<{ status: string }>`
      UPDATE worker_commands SET expires_at='2000-01-01T00:00:00.000000Z'
      WHERE turn_id=${id} AND kind='startTurn' RETURNING status`,
    ),
  );

  expect(starts.map((row) => row.status)).toEqual([expected]);
}

const resumeCapabilities = ["running_turns", SERVICE_TIERS_CAPABILITY];

test("an expired unsent start keeps its turn, files and place on reconnect", async () => {
  const gateway = await startScriptedSqliteTestGateway();

  try {
    const threadId = await thread(gateway);

    const file = (await gateway.api.uploadAttachment({ name: "note.txt", data: new TextEncoder().encode("note") }))
      .attachment!;

    await disconnectWorker(gateway);
    const first = (await gateway.api.sendMessage({ threadId, text: "Read this", attachmentIds: [file.id] })).turn!;
    const next = await send(gateway, threadId, "Summarize");
    await expireStart(gateway, first.id, "pending");

    const worker = await gateway.connect(gateway.workerId, gateway.workerCredential, undefined, {
      resumeJournal: true,
      hello: { capabilities: resumeCapabilities },
    });

    const done = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[1]?.status === "completed",
    );

    expect(done.map((row) => [row.id, row.status])).toEqual([
      [first.id, "completed"],
      [next.id, "completed"],
    ]);
    expect(worker.attachments.get(first.id)?.map((file) => file.attachmentId)).toEqual([file.id]);
    expect(worker.inputs.get(threadId)).toEqual([expect.stringContaining("Read this"), "Summarize"]);
    expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(false);
  } finally {
    await gateway.close();
  }
}, 20_000);

async function deliveredWithoutReceipt(gateway: ScriptedTestGateway, threadId: string) {
  const received = Promise.withResolvers<void>();
  gateway.worker.handlers.set("startTurn", () => received.resolve());
  const first = await send(gateway, threadId, "Already sent");
  await received.promise;
  gateway.worker.handlers.delete("startTurn");
  await expireStart(gateway, first.id, "delivered");
  const second = await send(gateway, threadId, "Next");
  expect(second.dispatched).toBe(false);

  return { first, second };
}

test("expired delivery waits for a cold, idle worker and replay without repeating the input", async () => {
  const gateway = await startScriptedSqliteTestGateway();

  try {
    const threadId = await thread(gateway);
    const replay = await thread(gateway, "Recorded outcome");
    const active = await thread(gateway, "Live work");
    const lost = await deliveredWithoutReceipt(gateway, threadId);
    const recorded = await deliveredWithoutReceipt(gateway, replay);
    const live = await deliveredWithoutReceipt(gateway, active);
    const legacy = await thread(gateway, "Unknown delivery");
    const unknown = await deliveredWithoutReceipt(gateway, legacy);
    // Older outboxes did not record an epoch before sending a pending command.
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`
      UPDATE worker_commands SET status='pending',delivered_epoch=NULL
        WHERE turn_id=${unknown.first.id} AND kind='startTurn'`,
      ),
    );
    await disconnectWorker(gateway);

    const warm = await gateway.connect(gateway.workerId, gateway.workerCredential, undefined, {
      resumeJournal: true,
      hello: { capabilities: resumeCapabilities },
    });

    const barrier = warm.emit(threadId, lost.first.id, { case: "notice", value: { message: "Connected" } });
    expect(
      await eventually(
        async () => warm.acks.get(threadId),
        (seq) => seq === barrier.journalSeq,
      ),
    ).toBe(barrier.journalSeq);
    expect((await turns(gateway, threadId))[0]?.status).toBe("queued");
    expect(warm.inputs.size).toBe(0);
    expect((await turns(gateway, legacy))[0]?.status).toBe("queued");
    const through = warm.link.welcome.persisted.find((cursor) => cursor.threadId === replay)!.lastSeq + 2n;
    await disconnectWorker(gateway, warm);

    const worker = await gateway.connect(gateway.workerId, gateway.workerCredential, undefined, {
      resumeJournal: true,
      hello: {
        capabilities: [...resumeCapabilities, WORKER_COLD_START],
        runningTurns: [{ threadId: active, turnId: live.first.id }],
        threads: [
          { threadId: replay, lastSeq: through },
          { threadId, lastSeq: barrier.journalSeq + 1n },
        ],
      },
    });

    worker.holdTurns = true;
    const partial = worker.emit(replay, recorded.first.id, { case: "notice", value: { message: "Replaying" } });
    expect(
      await eventually(
        async () => worker.acks.get(replay),
        (seq) => seq === partial.journalSeq,
      ),
    ).toBe(through - 1n);

    for (const id of [threadId, replay, active]) {
      expect((await turns(gateway, id)).map((row) => [row.status, row.dispatched])).toEqual([
        ["queued", true],
        ["queued", false],
      ]);
    }

    expect(worker.inputs.has(threadId)).toBe(false);
    expect(worker.inputs.has(replay)).toBe(false);

    worker.emit(replay, recorded.first.id, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    worker.emit(threadId, lost.first.id, { case: "notice", value: { message: "Caught up" } });

    const result = await eventually(
      () => turns(gateway, replay),
      (rows) => rows[1]?.status === "running",
    );

    expect(result.map((row) => [row.id, row.status])).toEqual([
      [recorded.first.id, "completed"],
      [recorded.second.id, "running"],
    ]);

    const released = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[1]?.status === "running",
    );

    expect(released.map((row) => [row.id, row.status])).toEqual([
      [lost.first.id, "interrupted"],
      [lost.second.id, "running"],
    ]);
    expect(released[0]?.interrupt_source).toBe("system");
    expect(released[0]?.input.text).toBe("Already sent");
    expect((await gateway.api.getThread({ threadId })).thread?.turnStarting).toBe(false);

    // A delayed start cannot supersede newer work. Its actual outcome replaces the provisional interruption.
    worker.emit(threadId, lost.first.id, { case: "turnStarted", value: { providerTurnRef: "late" } });
    worker.emit(threadId, lost.first.id, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });

    const late = await eventually(
      () => turns(gateway, threadId),
      (rows) => rows[0]?.status === "completed",
    );

    expect(late.map((row) => row.status)).toEqual(["completed", "running"]);
    expect((await gateway.api.getThread({ threadId })).thread?.status).toBe("running");
    expect(worker.inputs.get(threadId)).toEqual(["Next"]);
    expect(worker.inputs.get(replay)).toEqual(["Next"]);
    expect(worker.inputs.has(active)).toBe(false);

    const legacyResult = await eventually(
      () => turns(gateway, legacy),
      (rows) => rows[1]?.started_at != null,
    );

    expect(legacyResult[0]?.status).toBe("interrupted");
    expect(worker.inputs.get(legacy)).toEqual(["Next"]);
    expect((await turns(gateway, active))[0]?.status).toBe("queued");
  } finally {
    await gateway.close();
  }
}, 20_000);
