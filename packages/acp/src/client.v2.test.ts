import { expect, spyOn, test } from "bun:test";
import { waitForProcessStopped } from "@canopy/testing";
import {
  AcpClient,
  sessionSelect,
  type AcpOptions,
  type PermissionRequest,
  type PermissionResult,
  type PromptEvent,
} from "./index.ts";

const unboundedFixture = (options?: Partial<AcpOptions>) =>
  new AcpClient({
    executable: process.execPath,
    args: [import.meta.dir + "/fixtures/v2-agent.ts"],
    preferV2: true,
    requestTimeoutMs: 3000,
    ...options,
  });

const fixture = (options?: Partial<AcpOptions>) => unboundedFixture({ promptTimeoutMs: 3000, ...options });

const submit = (client: AcpClient, input: string) => client.prompt("created", [{ type: "text", text: input }]);

const collect = async (events: AsyncIterable<PromptEvent>) => {
  const result: PromptEvent[] = [];

  for await (const event of events) result.push(event);

  return result;
};

test("Preview negotiates capabilities and sends distinct create, replay and reattach requests", async () => {
  await using client = fixture();
  const info = await client.initialize();
  expect(info).toMatchObject({
    protocolVersion: 2,
    agentInfo: { name: "test-preview" },
    authMethods: [{ id: "device" }],
    agentCapabilities: {
      promptCapabilities: { image: true, embeddedContext: false },
      mcpCapabilities: { http: true, stdio: true },
    },
  });
  expect(client.canRestore).toBe(true);
  await client.authenticate("device");

  const session = await client.newSession(import.meta.dir, [
    { name: "local", command: process.execPath, args: ["--version"], env: [] },
    { type: "http", name: "http", url: "http://localhost/tools", headers: [] },
  ]);

  expect(sessionSelect(session, "model")).toEqual({
    id: "agent-model-id",
    currentValue: "small",
    options: [
      { value: "small", name: "Small" },
      { value: "large", name: "Large" },
    ],
  });
  // The setup response and a newer config snapshot arrive in one write. Synchronize before selecting.
  await client.request("_fixture/sync", {});
  await client.setModel(session.sessionId, "large");
  expect((await client.loadSession("with-replay", import.meta.dir)).sessionId).toBe("with-replay");
  const restored = await client.restoreSession("without-replay", import.meta.dir);
  expect(restored.sessionId).toBe("without-replay");
  expect(sessionSelect(restored, "model")?.currentValue).toBe("large");
});

test("acceptance and foreground idle in either order yield all message and tool updates exactly once", async () => {
  const observed: string[] = [];
  await using client = fixture({ onToolCall: (id, tool) => observed.push(`${id}/${tool.toolCallId}`) });
  await client.initialize();
  await client.newSession(import.meta.dir);

  for (const input of ["normal", "late-ack"]) {
    const events = await collect(submit(client, input));
    expect(events).toEqual([
      {
        type: "update",
        update: { sessionUpdate: "agent_message", messageId: "a", content: [{ type: "text", text: "First draft" }] },
      },
      { type: "update", update: { sessionUpdate: "agent_message", messageId: "a", content: null } },
      {
        type: "update",
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "a",
          content: { type: "text", text: "Final answer" },
        },
      },
      { type: "update", update: { sessionUpdate: "tool_call", toolCallId: "file", title: "Report", kind: "edit" } },
      {
        type: "update",
        update: {
          sessionUpdate: "tool_call_content_chunk",
          toolCallId: "file",
          content: { type: "diff", changes: [{ operation: "modify", path: "/work/report" }] },
        },
      },
      { type: "update", update: { sessionUpdate: "tool_call_update", toolCallId: "file", status: "completed" } },
      { type: "complete", stopReason: input === "normal" ? "end_turn" : "max_tokens", usage: { outputTokens: 7 } },
    ]);
  }

  expect(observed).toEqual(["created/file", "created/file"]);
  expect(await collect(submit(client, "early-preview"))).toEqual([{ type: "complete", stopReason: "end_turn" }]);
});

test("a tool permission inherits the displayed operation and returns the chosen rejection ID", async () => {
  const seen: PermissionRequest[] = [];

  await using client = fixture({
    callbacks: {
      requestPermission: async (request) => {
        seen.push(request);

        return {
          outcome: {
            outcome: "selected",
            optionId: request.options.find((option) => option.kind === "reject_once")!.optionId,
          },
        };
      },
    },
  });

  await client.initialize();
  const events = await collect(submit(client, "permission"));
  expect(events.at(-1)).toEqual({ type: "complete", stopReason: "end_turn" });
  expect(seen).toMatchObject([
    {
      sessionId: "created",
      title: "Write notes?",
      toolCall: { toolCallId: "call", title: "Edit notes", kind: "edit", rawInput: { file: "notes" } },
      options: [{ optionId: "yes:once" }, { optionId: "reject:once" }],
    },
  ]);
  expect((await collect(submit(client, "ambiguous-choice"))).at(-1)).toEqual({
    type: "complete",
    stopReason: "end_turn",
  });
  expect(seen).toHaveLength(1);
});

test("peer cancellation targets one incoming request while another permission can still be rejected", async () => {
  const abort = Promise.withResolvers<void>();
  const remaining = Promise.withResolvers<PermissionResult>();
  const commands: PermissionRequest[] = [];
  let second: AbortSignal | undefined;

  await using client = fixture({
    callbacks: {
      requestPermission: async (request, signal) => {
        commands.push(request);

        if (request.toolCall.toolCallId === "c10") {
          signal.addEventListener("abort", () => abort.resolve(), { once: true });

          return new Promise<PermissionResult>(() => {});
        }

        second = signal;

        return remaining.promise;
      },
    },
  });

  await client.initialize();

  const turn = collect(
    client.prompt("created", [
      { type: "text", text: "selective-cancel" },
      { type: "text", text: import.meta.dir },
    ]),
  );

  await Promise.race([
    abort.promise,
    turn.then(() => {
      throw new Error("Turn ended before permission cancellation");
    }),
  ]);
  expect(second?.aborted).toBe(false);
  expect(commands.map((r) => r.toolCall.rawInput)).toEqual([
    { command: "pwd", cwd: import.meta.dir },
    { command: "pwd", cwd: import.meta.dir },
  ]);
  remaining.resolve({ outcome: { outcome: "selected", optionId: "reject:once" } });
  expect(await turn).toEqual([{ type: "complete", stopReason: "end_turn" }]);
});

test("Stop handles cancellation before acceptance and cancellation while awaiting a permission", async () => {
  const opened = Promise.withResolvers<AbortSignal>();

  await using client = fixture({
    callbacks: {
      requestPermission: async (_request, signal) => {
        opened.resolve(signal);

        return new Promise<PermissionResult>(() => {});
      },
    },
  });

  await client.initialize();
  const held = collect(submit(client, "before-accept"));
  await client.cancel("created");
  expect(await held).toEqual([{ type: "complete", stopReason: "cancelled" }]);

  const active = collect(submit(client, "cancel-permission"));

  const signal = await Promise.race([
    opened.promise,
    active.then(() => {
      throw new Error("Turn ended before permission request");
    }),
  ]);

  await client.cancel("created");
  expect((await active).at(-1)).toEqual({ type: "complete", stopReason: "cancelled" });
  expect(signal.aborted).toBe(true);
});

test("the deadline covers missing idle after acceptance", async () => {
  await using client = fixture({ promptTimeoutMs: 250 });
  await client.initialize();
  const turn = submit(client, "hang-after-ack");
  expect((await turn.next()).value).toMatchObject({
    type: "update",
    update: { content: { type: "text", text: "Accepted" } },
  });
  await expect(turn.next()).rejects.toThrow("timed out waiting for idle");
});

test("omitting promptTimeoutMs does not arm a deadline across acceptance or idle", async () => {
  await using client = unboundedFixture();
  await client.initialize();
  await client.newSession(import.meta.dir);

  const timers = spyOn(globalThis, "setTimeout");

  try {
    for (const input of ["normal", "late-ack"]) {
      const events = await collect(submit(client, input));
      expect(events.at(-1)).toEqual({
        type: "complete",
        stopReason: input === "normal" ? "end_turn" : "max_tokens",
        usage: { outputTokens: 7 },
      });
    }

    expect(timers).not.toHaveBeenCalled();
  } finally {
    timers.mockRestore();
  }

  const cancelled = collect(submit(client, "before-accept"));
  await client.cancel("created");
  expect(await cancelled).toEqual([{ type: "complete", stopReason: "cancelled" }]);
  expect((await collect(submit(client, "normal"))).at(-1)).toEqual({
    type: "complete",
    stopReason: "end_turn",
    usage: { outputTokens: 7 },
  });
});

test("cancelling an unbounded v2 prompt with a missing acknowledgement terminates the stuck process", async () => {
  const client = unboundedFixture({ cancelTimeoutMs: 30 });
  const pid = client.pid!;

  try {
    await client.initialize();
    const turn = submit(client, "missing-ack");
    expect((await turn.next()).value).toMatchObject({
      type: "update",
      update: { content: { type: "text", text: "Done" } },
    });
    const waiting = turn.next();
    await client.cancel("created");
    await expect(waiting).rejects.toThrow("cancellation");
  } finally {
    await client.dispose();
  }

  await waitForProcessStopped(pid);
});

test("a post-acceptance error reports the agent's redacted cause", async () => {
  await using client = fixture();
  await client.initialize();
  await expect(collect(submit(client, "error"))).rejects.toThrow("Login failed: Bearer [redacted]");
});

test("a v2 peer cannot invoke v1 client filesystem callbacks", async () => {
  let reads = 0;

  await using client = fixture({
    callbacks: {
      readTextFile: async () => {
        reads++;

        return { content: "unexpected" };
      },
    },
  });

  await client.initialize();
  expect(await collect(submit(client, "v1-callback"))).toEqual([{ type: "complete", stopReason: "end_turn" }]);
  expect(reads).toBe(0);
});

test("v2 concurrent session/prompt steers mid-turn, survives held idle transitions and maps -32800", async () => {
  await using client = fixture();
  await client.initialize();
  expect(client.steerMode).toBe("v2");
  expect(client.canSteer).toBe(true);
  await client.newSession(import.meta.dir);

  // Mid-turn steer accepted with a messageId.
  const turn = submit(client, "hang-after-ack");
  expect((await turn.next()).value).toMatchObject({
    type: "update",
    update: { content: { type: "text", text: "Accepted" } },
  });
  const rest = collect(turn);
  expect(await client.steer("created", [{ type: "text", text: "steer-mid" }], "v2-s1")).toEqual({
    outcome: "accepted",
    messageId: "steer-msg-1",
  });
  expect(await rest).toEqual([
    { type: "steered", steerId: "v2-s1", messageId: "steer-msg-1" },
    {
      type: "update",
      update: { sessionUpdate: "agent_message_chunk", messageId: "s1", content: { type: "text", text: "Steered v2" } },
    },
    { type: "complete", stopReason: "end_turn" },
  ]);

  // Held steer accepted after an intermediate idle waits for the steered work to settle.
  const heldTurn = submit(client, "hang-after-ack");
  await heldTurn.next();
  const heldRest = collect(heldTurn);
  expect(await client.steer("created", [{ type: "text", text: "steer-after-idle" }], "v2-s2")).toEqual({
    outcome: "accepted",
    messageId: "held-msg",
  });
  expect(await heldRest).toEqual([
    { type: "steered", steerId: "v2-s2", messageId: "held-msg" },
    {
      type: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "s2",
        content: { type: "text", text: "After idle steer" },
      },
    },
    { type: "complete", stopReason: "end_turn" },
  ]);

  // Steer cancelled before insertion (-32800) maps to not_running and lets the turn finish.
  const cancelTurn = submit(client, "hang-after-ack");
  await cancelTurn.next();
  const cancelRest = collect(cancelTurn);
  expect(await client.steer("created", [{ type: "text", text: "steer-cancel" }], "v2-s3")).toMatchObject({
    outcome: "not_running",
  });
  expect(await cancelRest).toEqual([{ type: "complete", stopReason: "end_turn" }]);
});
