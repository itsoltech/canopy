import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadEventSchema,
  ThreadSpecSchema,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { ConfiguredAcpThreads } from "./configured.ts";

function withPeer(file: string, args: string[] = []) {
  const cwd = tempDir("canopy-acp-thread-");
  const peer = fileURLToPath(new URL(`fixtures/${file}`, import.meta.resolve("@canopy/acp")));
  const events: ThreadEvent[] = [];

  const threads = new ConfiguredAcpThreads({
    dataDir: cwd,
    executable: process.execPath,
    linkDeviceLogin: true,
    profile: () => ({
      kind: "native",
      id: "test",
      providers: ["acp"],
      runtime: { launchArgs: [peer, ...args] },
      env: {},
    }),
    record: async (threadId, { $typeName: _typeName, ...init }) => {
      const event = create(ThreadEventSchema, { ...init, threadId });
      events.push(event);

      return event;
    },
    interact: async () => create(InteractionResponseSchema),
    callTool: async () => create(AgentToolResultSchema),
  });

  const spec = create(ThreadSpecSchema, { provider: Provider.ACP, threadId: crypto.randomUUID(), cwd });

  return { threads, spec, events };
}

test("the worker projects a cleared v2 message and structured diff from a live stdio peer", async () => {
  const { threads, spec, events } = withPeer("v2-agent.ts");

  try {
    await threads.startTurn(spec, "turn", create(UserInputSchema, { text: "review" }));

    const items = events.flatMap(({ body }) =>
      body.case === "itemCompleted" && body.value.item ? [body.value.item] : [],
    );

    expect(items.flatMap(({ content }) => (content.case === "agentMessage" ? [content.value.text] : []))).toEqual([
      "Final answer",
    ]);
    expect(items.flatMap(({ content }) => (content.case === "fileChange" ? content.value.changes : []))).toMatchObject([
      { path: "/work/report", kind: "update", diff: "" },
    ]);
  } finally {
    await threads.close();
  }
});

test("a catalogless agent can use its own defaults and rejects explicit unsupported turn settings", async () => {
  const { threads, spec, events } = withPeer("agent.ts", ["v1-downgrade"]);

  try {
    expect((await threads.listModels("test")).models).toEqual([]);
    const input = create(UserInputSchema, { text: "review" });
    await threads.startTurn(spec, "default", input);
    expect(
      events.some(
        ({ body }) =>
          body.case === "itemCompleted" &&
          body.value.item?.content.case === "agentMessage" &&
          body.value.item.content.value.text === "Zażółć",
      ),
    ).toBe(true);
    await expect(threads.startTurn(spec, "wrong-model", input, { model: "unlisted", effort: "" })).rejects.toThrow(
      "selected model",
    );
    await expect(threads.startTurn(spec, "wrong-effort", input, { model: "", effort: "high" })).rejects.toThrow(
      "selected reasoning effort",
    );
    await expect(
      threads.startTurn({ ...spec, permissionMode: PermissionMode.READ_ONLY }, "wrong-mode", input),
    ).rejects.toThrow("Ask first and Full access");
    expect(events.filter(({ body }) => body.case === "turnStarted").map((e) => e.turnId)).toEqual(["default"]);
  } finally {
    await threads.close();
  }
});
