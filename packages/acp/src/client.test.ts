import { expect, spyOn, test } from "bun:test";
import { waitForProcessStopped } from "@canopy/testing";
import { AcpClient, type PromptEvent } from "./index.ts";

const args = [import.meta.dir + "/fixtures/agent.ts"];

const collect = async (events: AsyncIterable<PromptEvent>) => {
  const result: PromptEvent[] = [];

  for await (const event of events) result.push(event);

  return result;
};

test("NDJSON framing, Unicode, consecutive turns, persisted session and process disposal", async () => {
  const client = new AcpClient({ executable: process.execPath, args });
  const pid = client.pid!;

  try {
    expect((await client.initialize()).agentInfo?.name).toBe("fake-żółć");
    const session = await client.newSession(import.meta.dir);

    for (let i = 0; i < 2; i++)
      expect(await collect(client.prompt(session.sessionId, [{ type: "text", text: "hello" }]))).toEqual([
        { type: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Zażółć" } } },
        { type: "complete", stopReason: "end_turn" },
      ]);
    expect((await client.loadSession(session.sessionId, import.meta.dir)).sessionId).toBe(session.sessionId);
  } finally {
    await client.dispose();
  }

  await waitForProcessStopped(pid);
});

test("bidirectional permissions complete the blocked prompt", async () => {
  const client = new AcpClient({
    executable: process.execPath,
    args,
    callbacks: {
      requestPermission: async (request) => ({
        outcome: { outcome: "selected", optionId: request.options.find((o) => o.kind === "reject_once")!.optionId },
      }),
    },
  });

  try {
    await client.initialize();
    const events = await collect(client.prompt("fake-session", [{ type: "text", text: "permission" }]));
    expect(events[0]).toMatchObject({ type: "update", update: { content: { text: "no" } } });
  } finally {
    await client.dispose();
  }
});

test("restoring an existing session uses only an advertised method and retains its identity", async () => {
  for (const capability of ["resume-only", "no-restore", "wrong-id"]) {
    const client = new AcpClient({ executable: process.execPath, args: [...args, capability] });

    try {
      await client.initialize();
      const restore = client.restoreSession("saved", import.meta.dir);

      if (capability === "resume-only") expect((await restore).sessionId).toBe("saved");
      else await expect(restore).rejects.toThrow(capability === "wrong-id" ? "different session ID" : "cannot reopen");
    } finally {
      await client.dispose();
    }
  }
});

test("cancel resolves a running turn and leaves the session usable", async () => {
  const client = new AcpClient({ executable: process.execPath, args });

  try {
    await client.initialize();
    const stream = client.prompt("fake-session", [{ type: "text", text: "hang" }]);
    const pending = stream.next();
    await client.cancel("fake-session");
    expect((await pending).value).toEqual({ type: "complete", stopReason: "cancelled" });
    await stream.next();
    expect((await collect(client.prompt("fake-session", [{ type: "text", text: "hello" }]))).at(-1)).toMatchObject({
      stopReason: "end_turn",
    });
  } finally {
    await client.dispose();
  }
});

test("crashes reject pending prompts; stderr is redacted", async () => {
  const client = new AcpClient({ executable: process.execPath, args, secrets: ["sensitive-test-token"] });

  try {
    await client.initialize();
    await expect(collect(client.prompt("fake-session", [{ type: "text", text: "crash" }]))).rejects.toThrow();
    expect(client.stderr).not.toContain("sensitive-test-token");
  } finally {
    await client.dispose();
  }
});

test("timeout terminates a stuck process and rejects every outstanding request", async () => {
  const client = new AcpClient({ executable: process.execPath, args, promptTimeoutMs: 30 });

  try {
    await client.initialize();
    await expect(collect(client.prompt("fake-session", [{ type: "text", text: "hang" }]))).rejects.toThrow("timed out");
  } finally {
    await client.dispose();
  }
});

test("omitting promptTimeoutMs does not arm a turn deadline while control requests still time out", async () => {
  await using client = new AcpClient({ executable: process.execPath, args });
  await client.initialize();

  const timers = spyOn(globalThis, "setTimeout");

  try {
    expect(await collect(client.prompt("fake-session", [{ type: "text", text: "hello" }]))).toEqual([
      { type: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Zażółć" } } },
      { type: "complete", stopReason: "end_turn" },
    ]);
    expect(timers).not.toHaveBeenCalled();
  } finally {
    timers.mockRestore();
  }

  await expect(client.request("_fixture/hang", {}, 30)).rejects.toThrow("ACP _fixture/hang timed out");
});

test("an agent ignoring cancellation is terminated; waiting permission callbacks are aborted", async () => {
  let permissionSignal: AbortSignal | undefined;

  const client = new AcpClient({
    executable: process.execPath,
    args,
    cancelTimeoutMs: 30,
    callbacks: {
      requestPermission: async (_request, signal) => {
        permissionSignal = signal;

        return new Promise(() => {});
      },
    },
  });

  try {
    await client.initialize();
    const stream = client.prompt("fake-session", [{ type: "text", text: "permission" }]);
    const pending = stream.next();

    while (!permissionSignal) await Bun.sleep(1);
    await client.cancel("fake-session");
    expect(permissionSignal.aborted).toBe(true);
    expect((await pending).value).toMatchObject({ stopReason: "cancelled" });
    await stream.next();
    const ignored = collect(client.prompt("fake-session", [{ type: "text", text: "ignore-cancel" }]));
    await client.cancel("fake-session");
    await expect(ignored).rejects.toThrow("cancellation");
  } finally {
    await client.dispose();
  }

  await waitForProcessStopped(client.pid!);
});

test.each(["v1-downgrade", "v1-invalid-params", "v1-version-error", "v1-echo"])(
  "opting in to Preview still runs the v1 lifecycle with a %s peer",
  async (peer) => {
    await using client = new AcpClient({ executable: process.execPath, args: [...args, peer], preferV2: true });
    expect((await client.initialize()).protocolVersion).toBe(1);
    expect(client.capabilities?.agentInfo?.name).toBe("fake-żółć");

    const session = await client.newSession(import.meta.dir);
    expect((await client.restoreSession(session.sessionId, import.meta.dir)).sessionId).toBe(session.sessionId);
    expect(await collect(client.prompt(session.sessionId, [{ type: "text", text: "hello" }]))).toEqual([
      { type: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Zażółć" } } },
      { type: "complete", stopReason: "end_turn" },
    ]);
  },
);

test.each([
  ["auth-error", "Login required"],
  ["incompatible", "Unsupported version"],
])("the %s handshake failure is propagated without retrying a different version", async (peer, error) => {
  await using client = new AcpClient({ executable: process.execPath, args: [...args, peer!], preferV2: true });
  await expect(client.initialize()).rejects.toThrow(error);
});

test("v1 concurrent prompt handover preserves split usage, supports rapid steers, permission refusal and cancel", async () => {
  let resolvePermission: (() => void) | undefined;
  let onPermission: (() => void) | undefined;

  await using client = new AcpClient({
    executable: process.execPath,
    args,
    concurrentPromptSteer: true,
    callbacks: {
      requestPermission: async (request) => {
        onPermission?.();
        await new Promise<void>((resolve) => (resolvePermission = resolve));

        return { outcome: { outcome: "selected", optionId: request.options[0]!.optionId } };
      },
    },
  });

  await client.initialize();
  expect(client.steerMode).toBe("concurrent_prompt");
  expect(client.canSteer).toBe(true);

  const session = await client.newSession(import.meta.dir);
  const turn = collect(client.prompt(session.sessionId, [{ type: "text", text: "hang" }]));
  await client.request("_fixture/sync", {});

  // Two rapid steers: first stays open, second finishes the turn.
  expect(await client.steer(session.sessionId, [{ type: "text", text: "steer-keep" }], "s1")).toEqual({
    outcome: "accepted",
  });
  expect(await client.steer(session.sessionId, [{ type: "text", text: "steer-finish" }], "s2")).toEqual({
    outcome: "accepted",
  });
  expect(await turn).toEqual([
    { type: "handoff", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } },
    { type: "steered", steerId: "s1" },
    { type: "handoff", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } },
    { type: "steered", steerId: "s2" },
    { type: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "steered" } } },
    { type: "complete", stopReason: "end_turn", usage: { inputTokens: 20, outputTokens: 5 } },
  ]);

  // Steer after turn already completed returns not_running without touching the session.
  expect(await client.steer(session.sessionId, [{ type: "text", text: "late" }], "s-late")).toMatchObject({
    outcome: "not_running",
  });

  // Permission-pending RPC rejection leaves the running prompt alive with no steered event.
  const permissionReady = new Promise<void>((resolve) => (onPermission = resolve));
  const permTurn = collect(client.prompt(session.sessionId, [{ type: "text", text: "permission" }]));
  await permissionReady;
  expect(await client.steer(session.sessionId, [{ type: "text", text: "blocked" }], "s-perm")).toMatchObject({
    outcome: "rejected",
    reason: expect.stringContaining("permission"),
  });
  resolvePermission?.();
  const permEvents = await permTurn;
  expect(permEvents.some((e) => e.type === "steered")).toBe(false);
  expect(permEvents.at(-1)).toEqual({ type: "complete", stopReason: "end_turn" });

  // Cancel after steer cancels the successor cleanly.
  const cancelTurn = collect(client.prompt(session.sessionId, [{ type: "text", text: "hang" }]));
  await client.request("_fixture/sync", {});
  expect(await client.steer(session.sessionId, [{ type: "text", text: "steer-keep" }], "s3")).toEqual({
    outcome: "accepted",
  });
  await client.cancel(session.sessionId);
  expect((await cancelTurn).at(-1)).toEqual({ type: "complete", stopReason: "cancelled" });
});

test("v1 _session/steering extension negotiates from _meta and maps injected, promptRequired and failed", async () => {
  await using client = new AcpClient({ executable: process.execPath, args: [...args, "steering-ext"] });
  const info = await client.initialize();
  expect(info.agentCapabilities?.steering).toBe(true);
  expect(client.steerMode).toBe("extension");
  expect(client.canSteer).toBe(true);

  const session = await client.newSession(import.meta.dir);
  const turn = collect(client.prompt(session.sessionId, [{ type: "text", text: "hang" }]));
  await client.request("_fixture/sync", {});

  expect(await client.steer(session.sessionId, [{ type: "text", text: "ext-idle" }], "s-idle")).toMatchObject({
    outcome: "not_running",
  });
  expect(await client.steer(session.sessionId, [{ type: "text", text: "ext-fail" }], "s-fail")).toMatchObject({
    outcome: "rejected",
    reason: "busy",
  });
  expect(await client.steer(session.sessionId, [{ type: "text", text: "adjusted" }], "s-ok")).toEqual({
    outcome: "accepted",
  });
  expect(await turn).toEqual([
    { type: "steered", steerId: "s-ok" },
    { type: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "adjusted" } } },
    { type: "complete", stopReason: "end_turn" },
  ]);

  // Turn completion arriving before the steering acceptance reply still honors acceptance without closing early.
  const raceTurn = collect(client.prompt(session.sessionId, [{ type: "text", text: "hang" }]));
  await client.request("_fixture/sync", {});
  expect(await client.steer(session.sessionId, [{ type: "text", text: "ext-complete-first" }], "s-race")).toEqual({
    outcome: "accepted",
  });
  expect(await raceTurn).toEqual([
    {
      type: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ext-complete-first" } },
    },
    { type: "steered", steerId: "s-race" },
    { type: "complete", stopReason: "end_turn" },
  ]);
});
