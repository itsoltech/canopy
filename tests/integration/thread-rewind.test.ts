import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, isMessage } from "@bufbuild/protobuf";
import {
  CommandResultSchema,
  ListGitRefsSchema,
  MentionKind,
  Provider,
  RewindThreadSchema,
  UsageScope,
  TurnOutcome,
  ui,
  type RewindThread,
} from "@canopy/contracts";
import { GatewayStore, AgentBusStore } from "@canopy/gateway/store";
import { coreDeliver } from "../../apps/gateway/src/core/core-commands.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, failure, startTestGateway, type TestGateway } from "./support/gateway.ts";
import { mp4 } from "./support/video-fixtures.ts";

describe("in-place durable thread rewind", () => {
  let gw: TestGateway;
  let projectId: string;
  let workspaceId: string;
  const commands: RewindThread[] = [];

  const installRewind = () =>
    gw.worker.handlers.set("rewindThread", (value, reply) => {
      if (!isMessage(value, RewindThreadSchema)) throw new Error("expected rewind command");
      commands.push(value);
      reply(true, {
        rewind: {
          providerThreadId: value.restoreProviderThreadId || Bun.randomUUIDv7(),
          providerBindingId: value.thread?.providerBindingId ?? "",
          filesAvailable: value.thread?.provider === Provider.CLAUDE,
          files: ["src/app.ts"],
        },
      });
    });

  const history = (thread: string) =>
    gw.runtime.runPromise(
      GatewayStore.use((store) =>
        Effect.gen(function* () {
          const snapshot = yield* store.snapshot(thread);

          return { ...snapshot, thread: yield* store.thread(thread) };
        }),
      ),
    );

  const waitTurn = (thread: string, count: number) =>
    eventually(
      () => history(thread),
      (snapshot) => snapshot.turns.filter((turn) => turn.status === "completed").length >= count,
    );

  const createThread = async (provider = Provider.CODEX) => {
    const thread = (
      await gw.api.createThread({
        projectId,
        workspaceId,
        provider,
        title: "Rewind",
        clientRequestId: Bun.randomUUIDv7(),
        initialMessage: "APPLE",
      })
    ).thread!;

    await waitTurn(thread.id, 1);

    for (const text of ["BANANA", "CHERRY"]) {
      await gw.api.sendMessage({ threadId: thread.id, text, clientRequestId: Bun.randomUUIDv7() });
      await waitTurn(thread.id, text === "BANANA" ? 2 : 3);
    }

    return thread;
  };

  beforeAll(async () => {
    gw = await startTestGateway({
      worker: {
        claude: true,
        hello: {
          capabilities: [
            "thread_rewind_v1",
            "thread_worktree_switch_v1",
            "git_worktree_discovery",
            "thread_provider_switch_v1",
          ],
        },
      },
    });
    installRewind();
    projectId = (await gw.api.createProject({ name: "Rewind" })).project!.id;
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/rewind" }))
      .workspace!.id;
  }, 60_000);
  afterAll(async () => {
    await gw?.close();
  });

  test("goal and schedule boundaries refuse rewind, and pending rewinds fence concurrent mutations", async () => {
    const goalThread = await createThread();
    await gw.api.setGoal({ threadId: goalThread.id, action: "set", objective: "Keep working" });
    expect(
      await failure(
        gw.api.prepareThreadRewind({ threadId: goalThread.id, turnId: (await history(goalThread.id)).turns[0]!.id }),
      ),
    ).toContain("goal or scheduled");
    await gw.api.setGoal({ threadId: goalThread.id, action: "clear" });

    const scheduled = await createThread();

    const schedule = (
      await gw.api.createSchedule({
        threadId: scheduled.id,
        prompt: "later",
        when: { case: "cron", value: "0 9 * * *" },
        timezone: "UTC",
      })
    ).schedule!;

    expect(
      await failure(
        gw.api.prepareThreadRewind({ threadId: scheduled.id, turnId: (await history(scheduled.id)).turns[0]!.id }),
      ),
    ).toContain("goal or scheduled");
    await gw.api.setScheduleStatus({ scheduleId: schedule.id, status: "cancelled" });

    const thread = await createThread();
    const target = (await history(thread.id)).turns[1]!;

    const pending = await gw.runtime.runPromise(
      GatewayStore.use((store) =>
        store.beginRewind(
          gw.userId,
          create(ui.ThreadRewindRequestSchema, { threadId: thread.id, turnId: target.id, clientRequestId: "fence" }),
        ),
      ),
    );

    expect(await failure(gw.api.setGoal({ threadId: thread.id, action: "set", objective: "racing" }))).toContain(
      "rewinding",
    );

    const archive = await gw.runtime.runPromise(
      GatewayStore.use((store) => store.setThreadArchived(gw.userId, thread.id, true)).pipe(Effect.exit),
    );

    expect(archive._tag).toBe("Failure");
    const cursor = (await history(thread.id)).lastSeq;
    gw.worker.emit(thread.id, Bun.randomUUIDv7(), { case: "turnStarted", value: { providerTurnRef: "unadmitted" } });
    await eventually(
      () => history(thread.id),
      (state) => state.lastSeq > cursor,
    );

    if (pending.command) await coreDeliver(gw.core, gw.workerId, pending.command);
    expect(
      (await gw.api.getThreadRewind({ threadId: thread.id, rewindId: pending.operation.id })).draft?.messageText,
    ).toBe("BANANA");

    // A late source call cannot commit a mutation after its turn was superseded.
    const late = await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql`INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,tool,arguments,status)
        VALUES(${Bun.randomUUIDv7()},${thread.id},${target.id},'send_message','{}','completed')`;
      }).pipe(Effect.exit),
    );

    expect(late._tag).toBe("Failure");
  });

  test("Undo refuses automation and active children started after rewind, before another user turn", async () => {
    for (const boundary of ["goal", "schedule", "child"]) {
      const thread = await createThread();
      const target = (await history(thread.id)).turns[1]!;

      const result = await gw.api.rewindThread({
        threadId: thread.id,
        turnId: target.id,
        clientRequestId: `undo-${boundary}`,
      });

      let childId = "";

      try {
        if (boundary === "goal")
          await gw.api.setGoal({ threadId: thread.id, action: "set", objective: "New work after rewind" });
        else if (boundary === "schedule")
          await gw.api.createSchedule({
            threadId: thread.id,
            prompt: "later",
            when: { case: "cron", value: "0 9 * * *" },
            timezone: "UTC",
          });
        else {
          gw.worker.holdTurns = true;
          childId = (
            await gw.api.createThread({
              projectId,
              workspaceId,
              parentThreadId: thread.id,
              provider: Provider.CODEX,
              initialMessage: "Child work after rewind",
              clientRequestId: "undo-child",
            })
          ).thread!.id;
          await eventually(
            () => history(childId),
            (state) => state.turns.some((turn) => turn.status === "running"),
          );
        }

        expect(await failure(gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: result.rewindId }))).toContain(
          boundary === "child" ? "active subagents" : "goal or scheduled",
        );
        expect((await history(thread.id)).turns[1]!.rewind_id).toBe(result.rewindId);
        expect((await history(thread.id)).thread.rewind_pending_id).toBeNull();
      } finally {
        gw.worker.holdTurns = false;

        if (childId) await gw.api.interruptThread({ threadId: childId });
      }
    }
  });

  test("a failed native rewind keeps history visible and permits a fresh attempt", async () => {
    const thread = await createThread();
    const before = await history(thread.id);
    gw.worker.handlers.set("rewindThread", (_value, reply) => reply(false, { errorMessage: "checkpoint unavailable" }));

    try {
      const result = await gw.api.rewindThread({
        threadId: thread.id,
        turnId: before.turns[1]!.id,
        clientRequestId: "failed",
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain("checkpoint");
      const after = await history(thread.id);
      expect(after.thread.provider_thread_id).toBe(before.thread.provider_thread_id);
      expect(after.thread.rewind_pending_id).toBeNull();
      expect(after.turns.every((turn) => !turn.rewind_id)).toBe(true);
    } finally {
      installRewind();
    }
  });

  for (const provider of [Provider.CODEX, Provider.CLAUDE])
    test(`${Provider[provider]} preserves history, replaces the native prefix, and supports undo`, async () => {
      const thread = await createThread(provider);
      const before = await history(thread.id);
      const target = before.turns[1]!;
      const preview = await gw.api.prepareThreadRewind({ threadId: thread.id, turnId: target.id });
      expect(preview.messages).toBe(2);
      expect(preview.filesAvailable).toBe(provider === Provider.CLAUDE);
      const request = { threadId: thread.id, turnId: target.id, clientRequestId: Bun.randomUUIDv7() };
      const result = await gw.api.rewindThread(request);
      expect(result.status).toBe("completed");
      expect(result.draft?.messageText).toBe("BANANA");
      const command = commands.at(-1)!;
      expect(command.sourceProviderThreadId).toBe(before.thread.provider_thread_id!);
      expect(command.afterProviderTurnRef).toBe(before.turns[0]!.provider_turn_ref!);
      expect(command.restoreFiles).toBe(false);
      expect(command.cancelledTurnIds).toEqual(before.turns.slice(1).map((turn) => turn.id));
      const rewound = await history(thread.id);
      expect(rewound.thread.id).toBe(thread.id);
      expect(rewound.thread.provider_thread_id).not.toBe(before.thread.provider_thread_id);
      expect(rewound.turns.map((turn) => Boolean(turn.rewind_id))).toEqual([false, true, true]);
      expect(rewound.items.length).toBe(before.items.length);
      expect(rewound.lastSeq).toBeGreaterThan(before.lastSeq);
      expect((await gw.api.rewindThread(request)).rewindId).toBe(result.rewindId);

      const modelHistory = await gw.runtime.runPromise(
        AgentBusStore.use((store) =>
          store.readThread({
            threadId: thread.id,
            afterSeq: 0,
            limit: 100,
            view: "messages",
          }),
        ),
      );

      expect(JSON.stringify(modelHistory.result)).not.toContain("BANANA");
      expect(JSON.stringify(modelHistory.result)).not.toContain("CHERRY");
      const restored = await gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: result.rewindId });
      expect(restored.status).toBe("restored");
      const after = await history(thread.id);
      expect(after.thread.provider_thread_id).toBe(before.thread.provider_thread_id);
      expect(after.turns.every((turn) => !turn.rewind_id)).toBe(true);
    });

  test("Claude retains the switched worktree across rewind and Undo and fences earlier file checkpoints", async () => {
    const thread = await createThread(Provider.CLAUDE);
    const threadId = thread.id;
    const before = await history(threadId);
    const earlier = before.turns[0]!.id;
    const cwd = before.thread.cwd!;
    const destination = `${cwd}-feature`;

    const worktrees = [
      { path: cwd, branch: "main", headCommit: "a".repeat(40) },
      { path: destination, branch: "feature", headCommit: "a".repeat(40) },
    ];

    gw.worker.handlers.set("listGitRefs", (value, reply) => {
      if (!isMessage(value, ListGitRefsSchema)) throw new Error("expected listGitRefs command");
      const checkout = worktrees.find((tree) => tree.path === value.repoPath);
      reply(true, {
        gitRefs: {
          isRepo: Boolean(checkout),
          repoRoot: checkout?.path ?? "",
          worktrees: checkout && !value.branchesOnly ? worktrees : [],
        },
      });
    });
    gw.worker.holdTurns = true;

    try {
      const switching = (await gw.api.sendMessage({ threadId, text: "Switch", clientRequestId: "switch" })).turn!;
      await eventually(
        () => history(threadId),
        (state) => state.turns.some((t) => t.id === switching.id && t.status === "running"),
      );
      const request = { threadId, turnId: switching.id, clientRequestId: "rewind-switch", stopRunning: true };
      expect((await gw.api.prepareThreadRewind(request)).filesAvailable).toBe(true);

      const switched = await gw.worker.callTool({
        threadId,
        turnId: switching.id,
        tool: "switch_worktree",
        args: { path: destination, continuation: "Continue" },
      });

      expect(switched.content).toContain(destination);
      expect(switched.isError).toBe(false);
      gw.worker.finish(threadId, switching.id);

      const running = await eventually(
        () => history(threadId),
        (state) => state.turns.some((t) => t.trigger === "agent_bus" && t.status === "running"),
      );

      const continuation = running.turns.find((t) => t.trigger === "agent_bus")!;
      const seen = commands.length;

      for (const turnId of [earlier, switching.id]) {
        const preview = await gw.api.prepareThreadRewind({ threadId, turnId });
        expect(preview.filesAvailable).toBe(false);
        expect(preview.filesDetail).toContain("switched worktrees");
        expect(preview.running).toBe(true);
      }

      expect(await failure(gw.api.rewindThread({ ...request, restoreFiles: true }))).toContain("switched worktrees");
      expect(commands).toHaveLength(seen);
      const edit = await gw.api.rewindThread(request);
      expect(edit.status).toBe("completed");
      expect(commands.at(-1)?.cancelledTurnIds).toContain(continuation.id);
      expect((await gw.api.prepareThreadRewind({ threadId, turnId: earlier })).filesAvailable).toBe(false);
      const undo = await gw.api.restoreThreadRewind({ threadId, rewindId: edit.rewindId });
      expect(undo.status).toBe("restored");
      expect(commands.at(-1)).toMatchObject({
        thread: { cwd: destination },
        restoreProviderThreadId: before.thread.provider_thread_id,
        restoreFiles: false,
        checkpointId: "",
      });
      const restored = await history(threadId);
      expect(restored.thread.cwd).toBe(destination);
      expect(restored.turns.find((t) => t.id === continuation.id)).toMatchObject({
        status: "interrupted",
        rewind_id: null,
      });

      gw.worker.holdTurns = false;

      const next = (await gw.api.sendMessage({ threadId, text: "New checkout", clientRequestId: "after-switch" }))
        .turn!;

      await eventually(
        () => history(threadId),
        (state) => state.turns.some((t) => t.id === next.id && t.status === "completed"),
      );
      expect((await gw.api.prepareThreadRewind({ threadId, turnId: next.id })).filesAvailable).toBe(true);

      const applied = await gw.api.rewindThread({
        threadId,
        turnId: next.id,
        clientRequestId: "restore-in-new-worktree",
        restoreFiles: true,
      });

      expect(applied.status).toBe("completed");
      expect(commands.at(-1)).toMatchObject({
        thread: { cwd: destination },
        restoreFiles: true,
        checkpointId: next.id,
      });
    } finally {
      gw.worker.holdTurns = false;
      gw.worker.handlers.delete("listGitRefs");
    }
  });

  test("new turns use only the replacement session; repeated rewinds use original boundary sessions", async () => {
    const thread = await createThread();
    const before = await history(thread.id);

    const result = await gw.api.rewindThread({
      threadId: thread.id,
      turnId: before.turns[1]!.id,
      clientRequestId: "edit",
    });

    const replacement = (await history(thread.id)).thread.provider_thread_id;
    await gw.api.sendMessage({ threadId: thread.id, text: "BLUEBERRY", clientRequestId: "edited" });
    await waitTurn(thread.id, 4);
    const start = gw.worker.commands.findLast((command) => command.case === "startTurn");
    expect(start?.case === "startTurn" && start.value.thread?.providerThreadId).toBe(replacement!);
    expect(await failure(gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: result.rewindId }))).toContain(
      "before another turn",
    );
    const latest = (await history(thread.id)).turns.at(-1)!;
    await gw.api.rewindThread({ threadId: thread.id, turnId: latest.id, clientRequestId: "repeat" });
    expect(commands.at(-1)!.sourceProviderThreadId).toBe(before.thread.provider_thread_id!);
    expect(commands.at(-1)!.afterProviderTurnRef).toBe(before.turns[0]!.provider_turn_ref!);
  });

  test("title regeneration cannot replay the cached context of a rewound message", async () => {
    const thread = await createThread();
    const before = await history(thread.id);
    await gw.runtime.runPromise(GatewayStore.use((store) => store.beginTitle(thread.id, false, "APPLE")));
    await gw.api.rewindThread({
      threadId: thread.id,
      turnId: before.turns[0]!.id,
      clientRequestId: "title-context",
    });
    expect(await failure(gw.api.regenerateTitle({ threadId: thread.id }))).toContain("send a message");
    await gw.api.sendMessage({ threadId: thread.id, text: "PEAR", clientRequestId: "new-title-context" });
    await waitTurn(thread.id, 4);
    await gw.api.regenerateTitle({ threadId: thread.id });

    const generated = await eventually(
      async () => gw.worker.commands.findLast((command) => command.case === "generateText"),
      (command) => command?.case === "generateText" && command.value.prompt.includes("PEAR"),
    );

    expect(generated?.case === "generateText" && generated.value.prompt).not.toContain("APPLE");
  });

  test("intent survives a gateway restart past its outbox TTL and a duplicate result commits once", async () => {
    const thread = await createThread();
    const before = await history(thread.id);

    const started = await gw.runtime.runPromise(
      GatewayStore.use((store) =>
        store.beginRewind(
          gw.userId,
          create(ui.ThreadRewindRequestSchema, {
            threadId: thread.id,
            turnId: before.turns[1]!.id,
            clientRequestId: "crash",
          }),
        ),
      ),
    );

    expect(await failure(gw.api.sendMessage({ threadId: thread.id, text: "late", clientRequestId: "late" }))).toContain(
      "rewinding",
    );

    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE worker_commands SET expires_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 second')
          WHERE id=${started.operation.command_id}`;
        // A pending rewind created before per-provider receipts still completes and can be undone after upgrade.
        yield* sql`UPDATE thread_rewinds SET source_binding=NULL,replacement_binding=NULL WHERE id=${started.operation.id}`;
      }),
    );

    const storage = {
      db: gw.db,
      secretsKey: gw.secretsKey,
      workerId: gw.workerId,
      workerCredential: gw.workerCredential,
    };

    await gw.close(true);
    gw = await startTestGateway({
      storage,
      worker: { claude: true, hello: { capabilities: ["thread_rewind_v1", "thread_provider_switch_v1"] } },
    });
    installRewind();

    // Reconnect can have delivered the saved intent before the fixture handler was installed; explicitly redeliver it.
    if (started.command) await coreDeliver(gw.core, gw.workerId, started.command);
    await eventually(
      () => history(thread.id),
      (snapshot) => !snapshot.thread.rewind_pending_id,
    );
    const after = await history(thread.id);
    expect(after.turns.slice(1).every((turn) => turn.rewind_id === started.operation.id)).toBe(true);

    const replay = await gw.runtime.runPromise(
      GatewayStore.use((store) =>
        store.completeRewind(
          started.operation.command_id,
          create(CommandResultSchema, { ok: true, rewind: { providerThreadId: after.thread.provider_thread_id! } }),
        ),
      ),
    );

    expect(replay).toBeUndefined();
    expect((await history(thread.id)).lastSeq).toBe(after.lastSeq);
    expect(after.thread.provider_binding_id).toBeNull();
    const undo = await gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: started.operation.id });
    expect(undo.status).toBe("restored");
    const restored = await history(thread.id);
    expect(restored.thread.provider_thread_id).toBe(before.thread.provider_thread_id);
    expect(restored.thread.provider_binding_id).toBeTruthy();
  });

  test("Grok refuses preview and rewind through gRPC without creating a pending operation", async () => {
    const thread = await gw.runtime.runPromise(
      GatewayStore.use((store) =>
        store.createThread(
          gw.userId,
          create(ui.CreateThreadRequestSchema, { projectId, workspaceId, provider: Provider.GROK }),
        ),
      ),
    );

    const request = { threadId: thread.id, turnId: Bun.randomUUIDv7(), clientRequestId: "grok-unavailable" };
    expect(await failure(gw.api.prepareThreadRewind(request))).toContain("not available for this agent");
    expect(await failure(gw.api.rewindThread(request))).toContain("not available for this agent");
    expect((await history(thread.id)).thread.rewind_pending_id).toBeNull();
  });

  test("unknown owners, inherited turns and old workers are refused before writing an intent", async () => {
    const thread = await createThread();
    const turns = (await history(thread.id)).turns;

    const ownerResult = await gw.runtime.runPromise(
      GatewayStore.use((store) =>
        store.beginRewind(
          Bun.randomUUIDv7(),
          create(ui.ThreadRewindRequestSchema, {
            threadId: thread.id,
            turnId: turns[0]!.id,
            clientRequestId: "foreign",
          }),
        ),
      ).pipe(
        // Inspect the boundary error without losing the test runtime.
        Effect.flip,
      ),
    );

    expect(ownerResult.message).toContain("not found");
    const old = await gw.addWorker("old");
    await gw.connect(old.workerId, old.credential);

    const workspace = (await gw.api.createWorkspace({ projectId, workerId: old.workerId, rootPath: "/repo/old" }))
      .workspace!;

    const oldThread = (
      await gw.api.createThread({
        projectId,
        workspaceId: workspace.id,
        provider: Provider.CODEX,
        initialMessage: "old",
        clientRequestId: "old",
      })
    ).thread!;

    await waitTurn(oldThread.id, 1);
    expect(
      await failure(
        gw.api.prepareThreadRewind({ threadId: oldThread.id, turnId: (await history(oldThread.id)).turns[0]!.id }),
      ),
    ).toContain("Update");
  });

  test("rewind restores fresh attachment bindings, quotes and mention ranges into an editable draft", async () => {
    const thread = await createThread();

    const file = (
      await gw.api.uploadAttachment({
        name: "notes.txt",
        data: new TextEncoder().encode("notes"),
      })
    ).attachment!;

    const clip = (await gw.api.uploadAttachment({ name: "clip.mp4", data: mp4 })).attachment!;

    const sent = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "Read [notes.txt]",
        clientRequestId: "rich",
        attachmentIds: [file.id, clip.id],
        quotes: [{ text: "quoted passage", sourceKind: "agent_message" }],
        mentions: [
          { kind: MentionKind.ATTACHMENT, name: file.id, label: file.name, source: "file", start: 5, end: 16 },
        ],
      })
    ).turn!;

    await waitTurn(thread.id, 4);
    const result = await gw.api.rewindThread({ threadId: thread.id, turnId: sent.id, clientRequestId: "rich-edit" });
    expect(result.draft?.messageText).toBe("Read [notes.txt]");
    expect(result.draft?.quotes[0]?.text).toBe("quoted passage");
    const newFile = result.draft!.attachments[0]!;
    const newClip = result.draft!.attachments[1]!;

    expect(newFile.id).not.toBe(file.id);
    expect(newClip.id).not.toBe(clip.id);
    expect(result.draft!.mentions[0]?.name).toBe(newFile.id);

    const resent = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: result.draft!.messageText,
        clientRequestId: "rich-resend",
        attachmentIds: [newFile.id, newClip.id],
        quotes: result.draft!.quotes,
        mentions: result.draft!.mentions,
      })
    ).turn!;

    expect(resent.attachments.find((attachment) => attachment.id === newClip.id)).toMatchObject({
      kind: "video",
      durationMs: 2000,
      width: clip.width,
      height: clip.height,
      sha256: clip.sha256,
      hasThumbnail: true,
    });
    await waitTurn(thread.id, 5);
  });

  test("Stop and edit fences the running suffix and cancels pending queue and steers", async () => {
    const thread = await createThread();
    const target = (await history(thread.id)).turns[1]!;
    gw.worker.holdTurns = true;

    try {
      await gw.api.sendMessage({ threadId: thread.id, text: "running", clientRequestId: "running" });
      await eventually(
        () => history(thread.id),
        (snapshot) => snapshot.turns.some((turn) => turn.status === "running"),
      );

      const queued = (await gw.api.sendMessage({ threadId: thread.id, text: "queued", clientRequestId: "queued" }))
        .turn!;

      expect(
        await failure(gw.api.rewindThread({ threadId: thread.id, turnId: target.id, clientRequestId: "without-stop" })),
      ).toContain("Stop");

      const result = await gw.api.rewindThread({
        threadId: thread.id,
        turnId: target.id,
        clientRequestId: "stop-edit",
        stopRunning: true,
      });

      expect(result.status).toBe("completed");
      const after = await history(thread.id);
      expect(after.turns.find((turn) => turn.id === queued.id)?.status).toBe("cancelled");
      expect(after.turns.every((turn) => turn.status !== "running")).toBe(true);
      const old = after.turns.find((turn) => turn.input.text === "running")!;
      gw.worker.emit(thread.id, old.id, { case: "turnStarted", value: { providerTurnRef: "late" } });
      await eventually(
        () => history(thread.id),
        (snapshot) => snapshot.lastSeq > after.lastSeq,
      );
      expect((await history(thread.id)).turns.find((turn) => turn.id === old.id)?.status).toBe("interrupted");
    } finally {
      gw.worker.holdTurns = false;
    }
  });

  test.each([
    { initial: Provider.CODEX, next: Provider.CLAUDE, source: "codex", target: "claude" },
    { initial: Provider.CLAUDE, next: Provider.CODEX, source: "claude", target: "codex" },
  ])(
    "fork, edit and Undo preserve historical $source and active $target bindings",
    async ({ initial, next, source, target }) => {
      const thread = await createThread(initial);
      const original = await history(thread.id);
      const old = original.turns[1]!;
      const providerThreadId = Bun.randomUUIDv7();
      gw.worker.handlers.set("prepareThreadProvider", (_value, reply) =>
        reply(true, { preparedThreadProvider: { providerThreadId, resumed: false } }),
      );

      const switched = await gw.api.switchThreadProvider({
        expectedProvider: initial,
        expectedProviderThreadId: original.thread.provider_thread_id!,
        provider: next,
        message: { threadId: thread.id, text: "Continue here", clientRequestId: "switch-for-rewind" },
      });

      await waitTurn(thread.id, 4);
      const current = await gw.api.getThread({ threadId: thread.id });
      expect(current.thread).toMatchObject({ provider: next, providerThreadId, canSwitchProvider: true });
      const state = await history(thread.id);
      expect(state.turns.map((row) => [row.provider, row.provider_profile_id])).toEqual([
        [source, "native"],
        [source, "native"],
        [source, "native"],
        [target, "native"],
      ]);

      const changes = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT content->>'$.modelChange.previousProvider' AS previousProvider,
            content->>'$.modelChange.provider' AS provider,
            content->>'$.modelChange.previousProfileId' AS previousProfileId,
            content->>'$.modelChange.profileId' AS profileId FROM thread_items
            WHERE thread_id=${thread.id} AND turn_id=${switched.turn!.id} AND type='model_change'`,
        ),
      );

      expect(changes).toEqual([
        {
          previousProvider: `PROVIDER_${source.toUpperCase()}`,
          provider: `PROVIDER_${target.toUpperCase()}`,
          previousProfileId: "native",
          profileId: "native",
        },
      ]);
      const preview = await gw.api.prepareThreadRewind({ threadId: thread.id, turnId: old.id });
      expect(preview.filesAvailable).toBe(initial === Provider.CLAUDE);
      const boundary = await gw.api.prepareThreadRewind({ threadId: thread.id, turnId: switched.turn!.id });
      expect(boundary.filesAvailable).toBe(false);
      expect(boundary.filesDetail).toContain("different provider profiles");

      const fork = await gw.api.createThread({
        forkThreadId: thread.id,
        forkAtTurnId: old.id,
        clientRequestId: `fork-historical-${source}`,
      });

      expect(fork.thread?.provider).toBe(initial);

      const command = await eventually(
        async () =>
          gw.worker.commands.find(
            (cmd) => cmd.case === "createThread" && cmd.value.thread?.threadId === fork.thread?.id,
          ),
        (value) => value !== undefined,
      );

      expect(command?.case === "createThread" && command.value.fork?.sourceProviderThreadId).toBe(
        original.thread.provider_thread_id!,
      );

      // A replayed end with a fresh event id still belongs to the historical turn. Moving its last_seq
      // past the existing fork's cutoff would silently remove this message from the fork's native prefix.
      gw.worker.emit(
        thread.id,
        old.id,
        {
          case: "turnFinished",
          value: { outcome: TurnOutcome.FAILED, reason: "late old end" },
        },
        "",
      );
      gw.worker.emit(thread.id, old.id, {
        case: "usageUpdated",
        value: {
          usage: { scope: UsageScope.TURN, model: "old-observation", inputTokens: 123n },
          contextUsage: { usedTokens: 88123n },
        },
      });

      const counters = await eventually(
        () =>
          gw.runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) =>
                sql<{
                  provider: string;
                }>`SELECT provider FROM usage_counters WHERE thread_turn_id=${old.id} AND model='old-observation'`,
            ),
          ),
        (rows) => rows.length === 1,
      );

      expect(counters).toEqual([{ provider: source }]);

      const evidence = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT kind FROM thread_events
        WHERE thread_id=${thread.id} AND turn_id=${old.id} AND raw->>'$.turnFinished.reason'='late old end'`,
        ),
      );

      expect(evidence).toEqual([{ kind: "provider_raw" }]);
      expect((await history(thread.id)).turns.find((t) => t.id === old.id)).toMatchObject({
        status: "completed",
      });
      expect((await history(fork.thread!.id)).turns.map((t) => t.id)).toContain(old.id);
      expect((await gw.api.getThread({ threadId: thread.id })).thread?.contextUsage?.usedTokens).not.toBe(88123n);

      const rewind = await gw.api.rewindThread({
        threadId: thread.id,
        turnId: old.id,
        clientRequestId: "historical-rewind",
        restoreFiles: initial === Provider.CLAUDE,
      });

      const [cmd] = commands.slice(-1);
      expect(cmd).toMatchObject({
        thread: { provider: initial, providerThreadId: original.thread.provider_thread_id! },
        expectedProviderBindingId: current.thread!.providerBindingId,
        restoreFiles: initial === Provider.CLAUDE,
        checkpointSessionId: old.provider_session_id!,
        sourceProviderThreadId: original.thread.provider_thread_id!,
        afterProviderTurnRef: original.turns[0]!.provider_turn_ref!,
      });
      const rewound = await gw.api.getThread({ threadId: thread.id });
      expect(rewound.thread?.provider).toBe(initial);
      expect(rewound.thread?.providerBindingId).not.toBe(current.thread?.providerBindingId);
      await gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: rewind.rewindId });
      expect(commands.at(-1)).toMatchObject({
        thread: { provider: next },
        expectedProviderBindingId: rewound.thread!.providerBindingId,
        restoreProviderThreadId: providerThreadId,
      });
      const restored = await gw.api.getThread({ threadId: thread.id });
      expect(restored.thread).toMatchObject({ provider: next, providerThreadId });
      expect(restored.thread?.providerBindingId).not.toBe(current.thread?.providerBindingId);
    },
  );

  test("existing forks retain their prefix and new forks omit messages rewound before their boundary", async () => {
    const thread = await createThread();
    const before = await history(thread.id);

    const fork = (
      await gw.api.createThread({
        forkThreadId: thread.id,
        forkAtTurnId: before.turns[2]!.id,
        provider: Provider.CODEX,
        clientRequestId: "fork-before",
      })
    ).thread!;

    await gw.api.rewindThread({ threadId: thread.id, turnId: before.turns[1]!.id, clientRequestId: "fork-rewind" });
    expect((await history(fork.id)).turns.map((turn) => turn.input.text)).toEqual(["APPLE", "BANANA", "CHERRY"]);
    expect(await failure(gw.api.prepareThreadRewind({ threadId: fork.id, turnId: before.turns[0]!.id }))).toContain(
      "own",
    );

    const sent = (await gw.api.sendMessage({ threadId: thread.id, text: "BLUEBERRY", clientRequestId: "fork-new" }))
      .turn!;

    await waitTurn(thread.id, 4);

    const newer = (
      await gw.api.createThread({
        forkThreadId: thread.id,
        forkAtTurnId: sent.id,
        provider: Provider.CODEX,
        clientRequestId: "fork-after",
      })
    ).thread!;

    expect((await history(newer.id)).turns.map((turn) => turn.input.text)).toEqual(["APPLE", "BLUEBERRY"]);
  });
});
