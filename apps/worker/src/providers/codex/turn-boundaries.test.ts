import { expect, test } from "bun:test";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolResultSchema,
  GoalDirective,
  InteractionKind,
  InteractionResponseSchema,
  ItemStatus,
  MentionKind,
  PermissionMode,
  Provider,
  ThreadSpecSchema,
  TurnEndSource,
  TurnOrigin,
  TurnOutcome,
  UserInputSchema,
  type AgentToolCall,
  type InteractionRequest,
  type ThreadEvent,
} from "@canopy/contracts";
import { PROCESS_LIMITS, processGovernor } from "@canopy/process-governor";
import { tempDirs, waitForProcessStopped } from "@canopy/testing";
import { Effect, Fiber, Layer, Schema } from "effect";
import { Journal, JournalError } from "../../journal/index.ts";
import { decodeJsonObject } from "../json.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexThreads, type CodexThreadsOptions } from "./threads.ts";

const temp = tempDirs();

function fixture(
  events: ThreadEvent[],
  logs: string[],
  options: Partial<
    Pick<
      CodexThreadsOptions,
      "publish" | "recordEvent" | "interact" | "callTool" | "allowProviderTurn" | "localMcpServers"
    >
  > = {},
  rollout?: string,
) {
  const root = temp("canopy-codex-turn-boundaries-");
  const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["codex"] }])[0]!.resolved!;

  return CodexThreads.layer({
    launch: {
      command: [process.execPath, join(import.meta.dir, "fixtures/turn-boundaries.ts")],
      env: { PATH: process.env["PATH"], CODEX_HOME: root, ...(rollout && { CANOPY_TEST_ROLLOUT: rollout }) },
    },
    clientVersion: "test",
    profile: () => profile,
    publish: (event) => events.push(event),
    log: (message) => logs.push(message),
    interact: async () => create(InteractionResponseSchema, { allow: false }),
    callTool: async () => create(AgentToolResultSchema, { isError: true }),
    ...(rollout && { rolloutPollMs: 10 }),
    ...options,
  }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db"))));
}

const spec = () =>
  create(ThreadSpecSchema, {
    threadId: Bun.randomUUIDv7(),
    cwd: "/repo",
    provider: Provider.CODEX,
    providerProfileId: "native",
    permissionMode: PermissionMode.ASK,
  });

function jsonReplies(events: ThreadEvent[]) {
  return events.flatMap(({ body }) =>
    body.case === "itemCompleted" && body.value.item?.content.case === "agentMessage"
      ? [decodeJsonObject(JSON.parse(body.value.item.content.value.text))]
      : [],
  );
}

function finished(events: ThreadEvent[], turnId: string) {
  return Effect.gen(function* () {
    while (!events.some((e) => e.turnId === turnId && e.body.case === "turnFinished")) yield* Effect.sleep("5 millis");
  }).pipe(Effect.timeout("5 seconds"));
}

test("a missing live end is recovered once from its own complete rollout record while Codex stays loaded", async () => {
  const events: ThreadEvent[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  const path = join(temp("canopy-live-end-"), "rollout.jsonl");

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      const journal = yield* Journal;
      yield* threads.create(thread);
      const input = create(UserInputSchema, { text: "Finish in rollout" });
      const native = yield* threads.startTurn(thread, turnId, input);

      while (
        !events.some(
          (e) =>
            e.turnId === turnId && e.body.case === "itemStarted" && e.body.value.item?.itemId === "background-command",
        )
      )
        yield* Effect.sleep("5 millis");

      const end = JSON.stringify({ type: "event_msg", payload: { type: "task_complete", turn_id: native } });

      const records = [
        { type: "event_msg", payload: { type: "task_complete", turn_id: "different" } },
        { type: "turn_context", payload: { turn_id: native } },
        {
          type: "event_msg",
          payload: {
            type: "item_completed",
            turn_id: native,
            item: { type: "AgentMessage", id: "answer", content: [{ type: "Text", text: "Recovered reply" }] },
          },
        },
        {
          type: "response_item",
          payload: { type: "custom_tool_call", call_id: "cell", name: "exec", input: "text(1)" },
        },
      ];

      appendFileSync(path, records.map((r) => JSON.stringify(r)).join("\n") + "\n" + end);

      while (!events.some((e) => e.rawJson.includes("rawResponseItem/completed"))) yield* Effect.sleep("5 millis");
      expect(threads.running(thread.threadId)).toBe(true);
      expect(yield* threads.startTurn(thread, turnId, input)).toBe(native);
      appendFileSync(path, "\n");
      yield* finished(events, turnId);
      expect(threads.running(thread.threadId)).toBe(false);
      expect(yield* journal.openTurns()).toEqual([]);
      expect(yield* threads.startTurn(thread, turnId, input)).toBe(native);

      expect(threads.backgroundTasks().get(thread.threadId)).toEqual(["background-process"]);
      expect(
        events.some((e) => e.body.case === "itemCompleted" && e.body.value.item?.itemId === "background-command"),
      ).toBe(false);

      // The next command also triggers a late native completion of the recovered turn.
      const next = Bun.randomUUIDv7();
      yield* threads.startTurn(thread, next, create(UserInputSchema, { text: "Next" }));
      yield* finished(events, next);
      const own = events.filter((e) => e.turnId === turnId);
      expect(own.filter((e) => e.body.case === "turnStarted")).toHaveLength(1);
      expect(own.flatMap((e) => (e.body.case === "turnFinished" ? [e.body.value] : []))).toMatchObject([
        { outcome: TurnOutcome.COMPLETED, providerTurnRef: native },
      ]);
      expect(own.filter((e) => e.body.case === "itemCompleted" && e.body.value.item?.itemId === "answer")).toHaveLength(
        1,
      );
      expect(events.filter((e) => e.turnId === next && e.body.case === "turnStarted")).toHaveLength(1);
    }).pipe(Effect.provide(fixture(events, [], {}, path)), Effect.scoped, Effect.timeout("5 seconds")),
  );
});

test("Codex drops the Desktop discovery process when the turn ends while the thread stays loaded", async () => {
  const events: ThreadEvent[] = [];
  const thread = spec();
  thread.localMcpTools = [AgentTool.DESKTOP];
  const path = join(temp("canopy-codex-desktop-"), "events.jsonl");

  const layer = fixture(events, [], {
    localMcpServers: () => [
      {
        name: "agent_desktop",
        command: process.execPath,
        args: [join(import.meta.dir, "../../agent-tools-mcp/fixtures/server.ts"), path, "--session", thread.threadId],
        scope: { tool: AgentTool.DESKTOP, session: thread.threadId },
        idleTimeoutMs: 60_000,
      },
    ],
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);

      const started = Schema.decodeUnknownSync(Schema.Struct({ event: Schema.Literal("started"), pid: Schema.Number }))(
        JSON.parse(readFileSync(path, "utf8")),
      );

      const turnId = Bun.randomUUIDv7();
      yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Continue" }));
      yield* finished(events, turnId);
      yield* Effect.promise(() => waitForProcessStopped(started.pid));
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
}, 10_000);

test("Codex's native blocking request sends its full question to the interaction broker and receives the answer", async () => {
  const events: ThreadEvent[] = [];
  const requests: InteractionRequest[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  const answers = { format: { answers: ["PNG"] } };

  const layer = fixture(events, [], {
    interact: async (request) => {
      requests.push(request);

      return create(InteractionResponseSchema, { requestId: request.requestId, answerJson: JSON.stringify(answers) });
    },
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);
      yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Ask for a format" }));
      yield* finished(events, turnId);
    }).pipe(Effect.provide(layer), Effect.scoped),
  );

  expect(requests).toMatchObject([
    {
      threadId: thread.threadId,
      kind: InteractionKind.QUESTION,
      itemId: "format-call",
      toolName: "request_user_input",
    },
  ]);
  expect(JSON.parse(requests[0]!.requestJson)).toMatchObject({
    isBlocking: true,
    questions: [
      {
        id: "format",
        header: "Format",
        question: "Which output format?",
        isOther: true,
        isSecret: false,
        options: [
          { label: "PNG", description: "Lossless image" },
          { label: "JPEG", description: "Smaller file" },
        ],
      },
    ],
  });

  expect(jsonReplies(events)).toEqual([{ answers }]);
});

test("Codex delivers form prompts and choices without private metadata, defaults or hidden values", async () => {
  const events: ThreadEvent[] = [];
  const requests: InteractionRequest[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  const content = { format: "PNG" };

  const layer = fixture(events, [], {
    interact: async (request) => {
      requests.push(request);

      return create(InteractionResponseSchema, { requestId: request.requestId, answerJson: JSON.stringify(content) });
    },
  });

  const form = {
    mode: "form",
    message: "Choose an image format",
    _meta: { private: "excluded" },
    requestedSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          title: "Format",
          enum: ["PNG", "JPEG"],
          default: "excluded",
          extra: { private: "excluded" },
        },
      },
      required: ["format"],
    },
  };

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);
      yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Elicit " + JSON.stringify(form) }));
      yield* finished(events, turnId);
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
  expect(requests).toMatchObject([{ kind: InteractionKind.ELICITATION, toolName: "mcp_elicitation", turnId }]);
  expect(JSON.parse(requests[0]!.requestJson)).toMatchObject({
    message: "Choose an image format",
    requestedSchema: {
      properties: { format: { type: "string", title: "Format", enum: ["PNG", "JPEG"] } },
      required: ["format"],
    },
  });
  expect(requests[0]!.requestJson).not.toContain("excluded");
  expect(jsonReplies(events)).toEqual([{ action: "accept", content }]);
});

for (const journalFails of [false, true])
  test(`Codex spawn_thread ${journalFails ? "fails when its start cannot be published" : "waits for its own turn start"}`, async () => {
    const events: ThreadEvent[] = [];
    const calls: { call: AgentToolCall; startPublished: boolean }[] = [];
    const thread = { ...spec(), enableAgentBus: true };
    const turnId = Bun.randomUUIDv7();
    const recordingStart = Promise.withResolvers<void>();
    const releaseStart = Promise.withResolvers<void>();

    const layer = fixture(events, [], {
      recordEvent: (journal, threadId, init) => {
        const append = journal.append(threadId, init);

        if (init.body?.case !== "turnStarted") return append;
        recordingStart.resolve();

        return Effect.promise(() => releaseStart.promise).pipe(
          Effect.andThen(
            journalFails
              ? Effect.fail(new JournalError({ operation: "append", cause: "fixture write failure" }))
              : append,
          ),
        );
      },
      callTool: async (call) => {
        const startPublished = events.some(
          (event) => event.turnId === call.turnId && event.body.case === "turnStarted",
        );

        calls.push({ call, startPublished });

        return create(AgentToolResultSchema, { content: "Child created" });
      },
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const threads = yield* CodexThreads;
        yield* threads.create(thread);

        const start = yield* Effect.forkScoped(
          threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Spawn a helper" })),
        );

        try {
          yield* Effect.promise(() => recordingStart.promise).pipe(Effect.timeout("5 seconds"));
          // The fixture sends the spawn request on the same connection before answering the steer.
          yield* threads.steer(thread.threadId, turnId, "spawn-steer", create(UserInputSchema, { text: "Delegate" }));
          expect(calls).toHaveLength(0);
        } finally {
          releaseStart.resolve();
        }

        yield* Fiber.join(start);
        yield* finished(events, turnId);
      }).pipe(Effect.provide(layer), Effect.scoped),
    );

    if (journalFails) expect(calls).toHaveLength(0);
    else
      expect(calls).toMatchObject([
        {
          call: { toolName: "spawn_thread", threadId: thread.threadId, turnId, itemId: "spawn-item" },
          startPublished: true,
        },
      ]);

    expect(jsonReplies(events)).toMatchObject([{ success: !journalFails }]);
  });

for (const journalFails of [false, true])
  test(`a resumed command echo ${journalFails ? "blocks tools on journal failure" : "confirms the turn before dynamic and MCP calls"} when turn/started is late`, async () => {
    const events: ThreadEvent[] = [];

    const thread = {
      ...spec(),
      enableAgentBus: true,
      enableThreadShell: true,
      enableSshShell: true,
      providerThreadId: "resumed-agent",
      cwd: temp("canopy-shell-workspace-"),
    };

    const turnId = Bun.randomUUIDv7();
    const calls: { call: AgentToolCall; started: boolean; current?: () => boolean }[] = [];

    const layer = fixture(events, [], {
      recordEvent: (journal, threadId, init) => {
        if (journalFails && init.body?.case === "turnStarted")
          return Effect.fail(new JournalError({ operation: "append", cause: "fixture write failure" }));

        return journal.append(threadId, init);
      },
      callTool: async (call, _signal, _admitted, current) => {
        const started = events.some((event) => event.turnId === turnId && event.body.case === "turnStarted");
        calls.push({ call, started, ...(current && { current }) });

        if (call.toolName === "thread_shell")
          return create(AgentToolResultSchema, { content: "Exit code 1\nShell: bash\nready", isError: true });

        if (call.toolName === "ssh_shell")
          return create(AgentToolResultSchema, { content: "Exit code 0\nSSH ops@worker.example:2222\n1.2.3" });

        return create(AgentToolResultSchema, { content: "[]" });
      },
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const threads = yield* CodexThreads;
        yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "List after resume" }));
        yield* threads.steer(
          thread.threadId,
          turnId,
          Bun.randomUUIDv7(),
          create(UserInputSchema, { text: "Check progress" }),
        );
        yield* finished(events, turnId);

        for (const { call, current } of calls) {
          if (call.toolName === "thread_shell" || call.toolName === "ssh_shell") expect(current?.()).toBe(false);
          else expect(current).toBeUndefined();
        }
      }).pipe(Effect.provide(layer), Effect.scoped),
    );

    const input = events.findIndex(
      ({ body }) =>
        body.case === "itemCompleted" &&
        body.value.item?.content.case === "userMessage" &&
        body.value.item.content.value.clientId === turnId,
    );

    expect(input).toBeGreaterThan(0);

    const rejected = { error: { code: -32602, message: expect.stringContaining("only through Canopy MCP") } };
    expect(jsonReplies(events)).toMatchObject([{ thread_shell: rejected, ssh_shell: rejected }]);

    if (journalFails) {
      expect(calls).toEqual([]);

      return;
    }

    expect(events[input - 1]?.body.case).toBe("turnStarted");
    expect(calls.sort((a, b) => a.call.toolName.localeCompare(b.call.toolName))).toMatchObject([
      { call: { toolName: "list_threads", turnId, threadId: thread.threadId }, started: true },
      { call: { toolName: "ssh_shell", turnId, threadId: thread.threadId }, started: true },
      { call: { toolName: "start_thread", turnId, threadId: thread.threadId }, started: true },
      { call: { toolName: "thread_shell", turnId, threadId: thread.threadId }, started: true },
    ]);

    for (const { name, args, command, exitCode, output } of [
      {
        name: "thread_shell",
        args: { command: "printf 'ready'\nfalse", reset: true, timeout_ms: 5000 },
        command: "printf 'ready'\nfalse",
        exitCode: 1,
        output: "Exit code 1\nShell: bash\nready",
      },
      {
        name: "ssh_shell",
        args: {
          action: "run",
          target: "ops@worker.example:2222",
          session_id: "fixture-session",
          expected_cwd: "/srv/app",
          command: "cat version.txt",
        },
        command: 'SSH ops@worker.example:2222 "/srv/app" $ cat version.txt',
        exitCode: 0,
        output: "Exit code 0\nSSH ops@worker.example:2222\n1.2.3",
      },
    ]) {
      const shell = calls.find(({ call }) => call.toolName === name)!.call;
      expect(JSON.parse(shell.argumentsJson)).toEqual(args);
      expect(
        events.flatMap(({ body }) =>
          (body.case === "itemStarted" || body.case === "itemCompleted") && body.value.item?.itemId === shell.itemId
            ? [body.value.item]
            : [],
        ),
      ).toMatchObject([
        { status: ItemStatus.IN_PROGRESS, content: { case: "commandExecution", value: { command } } },
        { status: ItemStatus.COMPLETED, content: { case: "commandExecution", value: { command, exitCode, output } } },
      ]);
    }

    expect(events.filter((event) => event.body.case === "turnStarted")).toMatchObject([
      { turnId, body: { value: { origin: TurnOrigin.COMMAND, providerTurnRef: "requested-1" } } },
    ]);
  });

test("a native Codex wake-up spawns from its own published turn while another turn is being admitted", async () => {
  const events: ThreadEvent[] = [];
  const thread = { ...spec(), enableAgentBus: true };
  const commandTurn = Bun.randomUUIDv7();
  const spawned = Promise.withResolvers<string>();

  const layer = fixture(events, [], {
    callTool: async (call) => {
      const start = events.find(
        ({ turnId, body }) =>
          turnId === call.turnId && body.case === "turnStarted" && body.value.providerTurnRef === "wake-1",
      );

      spawned.resolve(start?.turnId ?? "");

      return create(AgentToolResultSchema, { content: "Child created" });
    },
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);
      yield* threads.startTurn(thread, commandTurn, create(UserInputSchema, { text: "WAKE: Spawn a helper" }));
      const wakeTurn = yield* Effect.promise(() => spawned.promise).pipe(Effect.timeout("5 seconds"));
      expect(wakeTurn).not.toBe("");
      expect(wakeTurn).not.toBe(commandTurn);
      yield* finished(events, wakeTurn);
      yield* finished(events, commandTurn);
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
});

test("a goal that starts during preparation keeps its turn until the queued command can retry", async () => {
  const events: ThreadEvent[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  const input = create(UserInputSchema, { text: "Continue" });
  const wake = Promise.withResolvers<string>();

  const layer = fixture(events, [], {
    publish(event) {
      events.push(event);

      if (event.body.case === "turnStarted" && event.body.value.providerTurnRef === "goal") wake.resolve(event.turnId);
    },
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);
      yield* threads.setGoal(thread, GoalDirective.RUN, "Review", 0n);

      const failure = yield* threads
        .startTurn(thread, turnId, input, {
          model: "",
          effort: "",
          connectorsReady: async () => {
            // Trigger the native wake after admission and wait until the worker has published it.
            await Effect.runPromise(threads.listModels("native"));
            await wake.promise;
          },
        })
        .pipe(Effect.flip, Effect.timeout("5 seconds"));

      expect(failure.message).toBe("a turn of this thread is already running");
      const goalTurnId = yield* Effect.promise(() => wake.promise);
      yield* threads.setGoal(thread, GoalDirective.CLEAR, "", 0n);
      yield* finished(events, goalTurnId);
      expect(yield* threads.startTurn(thread, turnId, input)).toBe("requested-1");
      yield* finished(events, turnId);
      expect(events.flatMap((e) => (e.body.case === "turnStarted" ? [e.turnId] : []))).toEqual([goalTurnId, turnId]);
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
});

test("the update fence rejects a new Codex wake-up while an admitted turn finishes", async () => {
  const events: ThreadEvent[] = [];

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      const thread = spec();
      const turnId = Bun.randomUUIDv7();
      yield* threads.create(thread);
      yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "WAKE: Complete an admitted turn" }));
      yield* finished(events, turnId);

      expect(events.flatMap((event) => (event.body.case === "turnStarted" ? [event.turnId] : []))).toEqual([turnId]);
    }).pipe(Effect.provide(fixture(events, [], { allowProviderTurn: () => false })), Effect.scoped),
  );
});

test("a completed Codex turn rejects late Stop and steer locally without interrupting the provider", async () => {
  const events: ThreadEvent[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      const thread = spec();
      const turnId = Bun.randomUUIDv7();
      yield* threads.create(thread);
      yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Complete before Stop" }));
      yield* finished(events, turnId);
      const stopped = yield* threads.interrupt(thread.threadId, turnId).pipe(Effect.flip);
      expect(stopped.message).toBe("turn is not running here");

      const steered = yield* threads
        .steer(thread.threadId, turnId, "late-note", create(UserInputSchema, { text: "Background task ended" }))
        .pipe(Effect.flip);

      expect(steered.code).toBe("STEER_NOT_RUNNING");
      expect(events.filter((e) => e.body.case === "turnFinished")).toHaveLength(1);
      expect(events.some((e) => e.body.case === "notice")).toBe(false);
    }).pipe(Effect.provide(fixture(events, [])), Effect.scoped),
  );
});

test("Codex keeps the original prompt and steer through a failed journal append and late echo replays", async () => {
  const events: ThreadEvent[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  const inputId = Bun.randomUUIDv7();
  const prompt = create(UserInputSchema, { text: "Wait for a steer" });

  const steer = create(UserInputSchema, {
    text: "Read @file",
    mentions: [{ kind: MentionKind.FILE, name: "file", start: 5, end: 10 }],
  });

  let failed = false;

  const layer = fixture(events, [], {
    recordEvent: (journal, threadId, init) => {
      const content = init.body?.case === "itemCompleted" && init.body.value.item?.content;

      if (!failed && content && content.case === "userMessage" && content.value.clientId === inputId) {
        failed = true;

        return Effect.fail(new JournalError({ operation: "append", cause: "fixture write failure" }));
      }

      return journal.append(threadId, init);
    },
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      yield* threads.create(thread);

      const native = yield* threads.startTurn(thread, turnId, prompt, {
        model: "",
        effort: "",
        connectorNote: "[canopy] Connector is now available.",
      });

      yield* threads.steer(thread.threadId, turnId, inputId, steer);

      // The fixture sends the idle notification after the last duplicate.
      while (!events.some((event) => event.body.case === "activity")) yield* Effect.sleep("5 millis");
      expect(threads.running(thread.threadId)).toBe(false);
      expect(yield* threads.startTurn(thread, turnId, prompt)).toBe(native);
      yield* threads.steer(thread.threadId, turnId, inputId, steer);
    }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("5 seconds")),
  );

  const echoes = events.flatMap((event) => {
    const body = event.body;

    if (body.case !== "itemStarted" && body.case !== "itemCompleted") return [];
    const content = body.value.item?.content;

    return content?.case === "userMessage" ? [{ turnId: event.turnId, kind: body.case, ...content.value }] : [];
  });

  expect(failed).toBe(true);
  const original = { turnId, clientId: turnId, text: prompt.text, mentions: [] };
  const steered = { turnId, clientId: inputId, text: steer.text, mentions: steer.mentions };
  expect(echoes).toHaveLength(4);
  expect(echoes).toMatchObject([
    { ...original, kind: "itemStarted" },
    { ...steered, kind: "itemStarted" },
    { ...original, kind: "itemCompleted" },
    { ...steered, kind: "itemCompleted" },
  ]);
});

for (const lost of [false, true])
  test(`a retry keeps its user message short when the provider session is ${lost ? "lost" : "resumed"}`, async () => {
    const events: ThreadEvent[] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const journal = yield* Journal;
        const threads = yield* CodexThreads;
        const thread = { ...spec(), providerThreadId: lost ? "missing-rollout" : "saved-session" };
        const request = "Finish the deployment and check the completed steps";
        yield* journal.rememberRequest(thread.threadId, request);
        const recoveryContext = yield* journal.recoveryInstructions(thread.threadId);
        const turnId = Bun.randomUUIDv7();
        yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "Continue" }), {
          model: "",
          effort: "",
          recoveryContext,
        });
        yield* finished(events, turnId);

        const messages = events.flatMap((event) =>
          event.turnId === turnId && event.body.case === "itemCompleted" ? [event.body.value.item?.content] : [],
        );

        const inputs = messages.flatMap((content) => (content?.case === "userMessage" ? [content.value.text] : []));
        expect(inputs).toEqual(["Continue"]);
        expect(inputs.join("\n")).not.toContain(request);
        const answer = messages.find((content) => content?.case === "agentMessage");
        const text = answer?.case === "agentMessage" ? answer.value.text : "";
        expect(text).toContain("[Create the PR](canopy:reply)");
        expect(text.includes(request)).toBe(lost);

        if (lost) {
          expect(recoveryContext).toContain(JSON.stringify(request));
          expect(text).toContain(recoveryContext);
        }
      }).pipe(Effect.provide(fixture(events, [])), Effect.scoped),
    );
  });

test("Codex binds a prompt to its RPC response across native wake-ups and late events", async () => {
  const events: ThreadEvent[] = [];
  const logs: string[] = [];
  let active = () => false;
  const activeWhileJournaling: boolean[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      active = () => threads.hasActiveTurns();
      const thread = spec();
      yield* threads.create(thread);
      const first = Bun.randomUUIDv7();
      yield* threads.startTurn(thread, first, create(UserInputSchema, { text: "rebuild the landing page" }));
      yield* finished(events, first);
      expect(threads.backgroundTasks().get(thread.threadId)).toEqual(["background-process"]);

      const next = Bun.randomUUIDv7();
      const text = "WAKE: publish the new page for the team";
      const providerTurn = yield* threads.startTurn(thread, next, create(UserInputSchema, { text }));
      yield* finished(events, next);
      const starts = events.filter((e) => e.body.case === "turnStarted");
      const requested = starts.find((e) => e.turnId === next);
      expect(requested?.body.case === "turnStarted" && requested.body.value).toMatchObject({
        providerTurnRef: providerTurn,
        origin: TurnOrigin.COMMAND,
      });
      const wake = starts.find((e) => e.body.case === "turnStarted" && e.body.value.providerTurnRef === "wake-2");
      expect(wake?.turnId).not.toBe(next);
      expect(wake?.body.case === "turnStarted" && wake.body.value.origin).toBe(TurnOrigin.PROVIDER);
      expect(
        events.flatMap((e) =>
          e.turnId === next && e.body.case === "itemCompleted" ? [e.body.value.item?.content] : [],
        ),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ case: "userMessage", value: expect.objectContaining({ clientId: next, text }) }),
          expect.objectContaining({ case: "agentMessage", value: expect.objectContaining({ text: `Echo: ${text}` }) }),
        ]),
      );
      expect(events.filter((e) => e.turnId === next && e.body.case === "turnFinished")).toHaveLength(1);
      expect(
        events.some(
          (e) =>
            e.turnId === first &&
            e.body.case === "itemCompleted" &&
            e.body.value.item?.content.case === "agentMessage" &&
            e.body.value.item.content.value.text.startsWith("Late summary"),
        ),
      ).toBe(true);
      expect(logs).toHaveLength(1);
      expect(JSON.parse(logs[0]!)).toMatchObject({
        event: "codex_late_turn_event",
        threadId: thread.threadId,
        turnId: first,
        providerTurnId: "requested-1",
      });
      expect(logs.join("\n")).not.toContain(text);
      expect(activeWhileJournaling.length).toBeGreaterThan(0);
      expect(activeWhileJournaling.every(Boolean)).toBe(true);
    }).pipe(
      Effect.provide(
        fixture(events, logs, {
          recordEvent: (journal, threadId, init) => {
            if (init.body?.case === "turnFinished") activeWhileJournaling.push(active());

            return journal.append(threadId, init);
          },
        }),
      ),
      Effect.scoped,
    ),
  );
});

test.each([
  { prompt: "LIMIT_BEFORE_START", code: "process_exit" },
  { prompt: "LIMIT_AT_EXIT", code: "usageLimitExceeded" },
])("Codex exit settles an accepted command before turn/started once with $code", async ({ prompt, code }) => {
  const events: ThreadEvent[] = [];
  const thread = spec();
  const turnId = Bun.randomUUIDv7();
  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      const journal = yield* Journal;
      const earlier = Bun.randomUUIDv7();
      yield* threads.create(thread);
      yield* threads.startTurn(thread, earlier, create(UserInputSchema, { text: "First request" }));
      yield* finished(events, earlier);

      const input = create(UserInputSchema, { text: prompt });
      const accepted = yield* threads.startTurn(thread, turnId, input);
      const own = () => events.filter((event) => event.turnId === turnId);

      while (!own().some((event) => event.body.case === "notice")) yield* Effect.sleep("5 millis");
      expect(own().map((event) => event.body.case)).toEqual(["notice"]);
      expect(threads.running(thread.threadId)).toBe(true);
      expect(yield* threads.startTurn(thread, turnId, input)).toBe(accepted);
      expect(yield* journal.openTurns()).toMatchObject([{ threadId: thread.threadId, turnId }]);

      // The fixture exits on this independent RPC, after we observed the admission and diagnostic.
      yield* threads.listModels("native").pipe(Effect.ignore);

      while (!threads.failure() || threads.running(thread.threadId)) yield* Effect.sleep("5 millis");
      expect(own().map((event) => event.body.case)).toEqual(["notice", "turnFinished"]);
      expect(own().at(-1)?.body.value).toMatchObject({
        outcome: TurnOutcome.FAILED,
        source: TurnEndSource.HARNESS,
        errorCode: code,
      });
      expect(events.filter((event) => event.turnId === earlier && event.body.case === "turnFinished")).toHaveLength(1);
      expect(yield* journal.openTurns()).toEqual([]);
      expect(yield* journal.hasStartedTurn(thread.threadId, turnId)).toBe(true);
    }).pipe(Effect.provide(fixture(events, [])), Effect.scoped, Effect.timeout("5 seconds")),
  );
});

test("Codex releases buffered native events after a failed start and accepts input with all harness slots occupied", async () => {
  const events: ThreadEvent[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;
      const thread = spec();
      yield* threads.create(thread);
      const rejected = Bun.randomUUIDv7();

      const failure = yield* threads
        .startTurn(thread, rejected, create(UserInputSchema, { text: "FAIL_START" }))
        .pipe(Effect.flip);

      expect(failure.operation).toBe("turn/start");
      expect(events.some((e) => e.turnId === rejected)).toBe(false);
      const wake = events.find((e) => e.body.case === "turnStarted");
      expect(wake?.body.case === "turnStarted" && wake.body.value.origin).toBe(TurnOrigin.PROVIDER);
      expect(events.some((e) => e.turnId === wake?.turnId && e.body.case === "turnFinished")).toBe(true);

      const release: (() => void)[] = [];

      try {
        const active = processGovernor.snapshot().byKind["harness"] ?? 0;

        for (let i = active; i < PROCESS_LIMITS.harness; i++) release.push(processGovernor.reserve("harness"));
        const turnId = Bun.randomUUIDv7();
        yield* threads.startTurn(thread, turnId, create(UserInputSchema, { text: "new request while saturated" }));
        yield* finished(events, turnId);
        expect(
          events.some(
            (e) =>
              e.turnId === turnId &&
              e.body.case === "itemCompleted" &&
              e.body.value.item?.content.case === "agentMessage" &&
              e.body.value.item.content.value.text === "Echo: new request while saturated",
          ),
        ).toBe(true);
      } finally {
        for (const done of release) done();
      }
    }).pipe(Effect.provide(fixture(events, [])), Effect.scoped),
  );
});
