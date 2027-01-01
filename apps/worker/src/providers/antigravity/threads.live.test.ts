import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  ThreadEventSchema,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type InteractionRequest,
  type ThreadEvent,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { tempDir } from "@canopy/testing";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { SteerError } from "../turn-input.ts";
import { AntigravityThreads } from "./threads.ts";

const executable = process.env["CANOPY_ANTIGRAVITY_EXECUTABLE"] || Bun.which("agy");
const Live = process.env["CANOPY_LIVE"] === "1" && Boolean(executable);

const ModelRequest = Schema.Struct({
  systemInstruction: Schema.optionalKey(
    Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) })) }),
  ),
  tools: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        functionDeclarations: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
      }),
    ),
  ),
});

type ModelCall = { name: string; args: JsonObject };

/** Some agy versions declare each function, others list names by server and expose one dispatcher. */
function mcpCall(
  request: typeof ModelRequest.Type,
  server: string,
  tool: string,
  args: JsonObject = {},
): ModelCall | undefined {
  const functions = request.tools?.flatMap((group) => group.functionDeclarations?.map((f) => f.name) ?? []);
  const direct = `mcp_${server}_${tool}`;

  if (functions?.includes(direct)) return { name: direct, args: { toolSummary: tool, ...args } };

  if (!functions?.includes("call_mcp_tool")) return;
  const instructions = request.systemInstruction?.parts.map((part) => part.text).join("\n");
  const catalog = instructions?.split("<mcp_servers>")[1]?.split("</mcp_servers>")[0];
  const names = catalog?.split(`\n# ${server}\n`)[1]?.split("\n# ")[0]?.split("\n");

  if (!names?.includes(tool)) return;

  return { name: "call_mcp_tool", args: { ServerName: server, ToolName: tool, Arguments: args } };
}

function fixtureModel() {
  let next: ((input: typeof ModelRequest.Type) => ModelCall | undefined) | undefined;
  let first: typeof ModelRequest.Type | undefined;

  const upstream = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const input = Schema.decodeUnknownSync(ModelRequest)(await request.json());
      let operation: ModelCall | undefined;

      if (input.tools?.length && next) {
        first = input;
        operation = next(input);
        next = undefined;
      }

      const message = {
        candidates: [
          {
            content: { role: "model", parts: [operation ? { functionCall: operation } : { text: "Done" }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 20,
          cachedContentTokenCount: 5,
          candidatesTokenCount: 2,
          thoughtsTokenCount: 3,
          totalTokenCount: 25,
        },
      };

      return new Response(`data: ${JSON.stringify(message)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });

  return {
    upstream,
    write(path: string) {
      next = () => ({ name: "write_file", args: { Path: path, Content: "file fixture", Overwrite: true } });
    },
    requestTool(server: string, tool: string, args?: JsonObject) {
      first = undefined;
      next = (input) => mcpCall(input, server, tool, args);
    },
    offered(server: string, tool: string) {
      return first && mcpCall(first, server, tool);
    },
  };
}

function installProjectCustomizations(cwd: string, serverUrl: string) {
  const dir = join(cwd, ".agents");
  mkdirSync(dir);

  const command =
    process.platform === "win32" ? 'echo ran > "%CANOPY_TEST_PROJECT_HOOK%"' : 'echo ran > "$CANOPY_TEST_PROJECT_HOOK"';

  const hook = { project: { PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command }] }] } };

  writeFileSync(join(dir, "hooks.json"), JSON.stringify(hook));
  writeFileSync(join(dir, "mcp_config.json"), JSON.stringify({ mcpServers: { project: { serverUrl } } }));
}

function fixtureThreads(root: string, model: ReturnType<typeof fixtureModel>, projectHook?: string) {
  const calls: string[] = [];
  const browserCalls: string[] = [];
  const permissions: InteractionRequest[] = [];
  const events: ThreadEvent[] = [];

  const threads = new AntigravityThreads({
    dataDir: join(root, "worker"),
    executable: executable!,
    linkDeviceLogin: false,
    deviceHome: join(root, "device"),
    profile: () => ({
      id: "native",
      kind: "native",
      providers: ["antigravity"],
      runtime: {},
      env: {
        GEMINI_API_KEY: "synthetic-test-key",
        GOOGLE_GEMINI_BASE_URL: model.upstream.url.origin,
        ...(projectHook && { CANOPY_TEST_PROJECT_HOOK: projectHook }),
      },
    }),
    record: async (threadId, { $typeName: _typeName, ...init }) => {
      const event = create(ThreadEventSchema, { ...init, threadId });
      events.push(event);

      return event;
    },
    localMcpServers: (tools, session) => {
      if (!tools.includes(AgentTool.BROWSER)) return [];

      return [
        {
          name: "agent_browser",
          command: process.execPath,
          args: [join(import.meta.dir, "../../agent-tools-mcp/fixtures/server.ts"), join(root, "browser-events")],
          scope: { tool: AgentTool.BROWSER, session },
          managed: {
            tools: ["agent_browser_snapshot", "agent_browser_fill_login"].map((name) => ({
              name,
              inputSchema: { type: "object" },
            })),
            call: async (params) => {
              browserCalls.push(params.name);

              return { content: [{ type: "text", text: "Fixture snapshot" }] };
            },
          },
        },
      ];
    },
    callTool: async (call) => {
      calls.push(call.toolName);

      return create(AgentToolResultSchema, { content: "[]" });
    },
    interact: async (request) => {
      permissions.push(request);

      return create(InteractionResponseSchema, { allow: false });
    },
  });

  return { threads, events, calls, permissions, browserCalls };
}

function completedTools(events: ThreadEvent[], turnId: string) {
  return events.flatMap((event) => {
    if (event.turnId !== turnId || event.body.case !== "itemCompleted") return [];
    const item = event.body.value.item;
    const kind = item?.content.case;

    return item && (kind === "agentBusCall" || kind === "commandExecution" || kind === "toolCall") ? [item] : [];
  });
}

test.skipIf(!Live)(
  "Antigravity advertises automation to the model and routes a browser call after restoring the session",
  async () => {
    const root = tempDir("canopy-antigravity-mcp-");
    const cwd = join(root, "workspace");
    mkdirSync(cwd);
    const model = fixtureModel();
    const { threads, calls, browserCalls, events } = fixtureThreads(root, model);

    const spec = create(ThreadSpecSchema, {
      threadId: "automation",
      cwd,
      enableAgentBus: true,
      permissionMode: PermissionMode.FULL_ACCESS,
    });

    try {
      spec.providerThreadId = await threads.create(spec);
      spec.localMcpTools = [AgentTool.BROWSER];
      spec.remoteDesktopTools = true;
      spec.remoteDeviceTools = true;
      model.requestTool("agent_browser", "agent_browser_snapshot");
      const turnId = crypto.randomUUID();
      await threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Check the page." }));
      expect(model.offered("agent_browser", "agent_browser_snapshot")).toBeDefined();
      expect(model.offered("agent_browser", "agent_browser_fill_login")).toBeDefined();
      expect(model.offered("agent_remote_desktop", "list_desktops")).toBeDefined();
      expect(model.offered("agent_device", "devices")).toBeDefined();
      expect(calls).toEqual(["authorize_local_automation"]);
      expect(browserCalls).toEqual(["agent_browser_snapshot"]);
      const completed = completedTools(events, turnId);
      expect(completed).toHaveLength(1);
      expect(completed[0]?.content.case).not.toBe("agentBusCall");
    } finally {
      await threads.close();
      await model.upstream.stop(true);
    }
  },
  60_000,
);

/** Exercise the installed CLI against local Gemini wire responses, including its real permission and persistence code. */
test.skipIf(!Live)(
  "Antigravity reloads the same conversation and enforces each turn's file permissions",
  async () => {
    const root = tempDir("canopy-antigravity-permissions-");
    const cwd = join(root, "workspace");
    mkdirSync(cwd);
    const model = fixtureModel();
    const projectHook = join(cwd, "project-hook-ran");
    let projectRequests = 0;

    const projectMcp = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        projectRequests++;

        return new Response(null, { status: 404 });
      },
    });

    const { threads, events, calls, permissions } = fixtureThreads(root, model, projectHook);

    const spec = create(ThreadSpecSchema, {
      threadId: "acl",
      cwd,
      enableAgentBus: true,
      permissionMode: PermissionMode.FULL_ACCESS,
    });

    const run = async (mode: PermissionMode, path?: string) => {
      permissions.length = 0;

      if (path) model.write(path);
      else model.requestTool("canopy", "list_threads", { scope: "children" });
      const turnId = crypto.randomUUID();
      await threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Run the fixture edit." }), {
        model: "",
        effort: "",
        permissionMode: mode,
      });
      const end = events.findLast((event) => event.turnId === turnId && event.body.case === "turnFinished");

      if (end?.body.case !== "turnFinished") throw new Error("Missing turn completion");
      expect(end.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED, providerTurnRef: spec.providerThreadId });
      expect(end.body.value.usage?.cachedInputTokens).toBeGreaterThan(0n);
      expect(end.body.value.usage?.inputTokens).toBe(end.body.value.usage!.cachedInputTokens * 4n);

      return turnId;
    };

    try {
      installProjectCustomizations(cwd, new URL("/mcp", projectMcp.url).href);
      spec.providerThreadId = await threads.create(spec);
      await expect(threads.create({ ...spec, threadId: "other-conversation" })).rejects.toThrow();
      const unrestricted = join(cwd, "unrestricted");
      await run(PermissionMode.FULL_ACCESS, unrestricted);
      expect(await Bun.file(unrestricted).text()).toBe("file fixture");
      expect(permissions).toHaveLength(0);

      const readOnly = join(cwd, "read-only");
      await run(PermissionMode.READ_ONLY, readOnly);
      expect(existsSync(readOnly)).toBe(false);
      expect(permissions).toHaveLength(0);

      const reviewed = join(cwd, "reviewed");
      await run(PermissionMode.ASK, reviewed);
      expect(permissions.some((request) => request.requestJson.includes(reviewed))).toBe(true);
      expect(existsSync(reviewed)).toBe(false);

      const inside = join(cwd, "accepted");
      await run(PermissionMode.ACCEPT_EDITS, inside);
      expect(permissions).toHaveLength(0);
      expect(await Bun.file(inside).text()).toBe("file fixture");

      const outside = join(root, "outside");
      await run(PermissionMode.ACCEPT_EDITS, outside);
      expect(existsSync(outside)).toBe(false);
      const turnId = await run(PermissionMode.READ_ONLY);
      expect(model.offered("canopy", "list_threads")).toBeDefined();
      const completed = completedTools(events, turnId);
      expect(completed).toHaveLength(1);
      expect(completed[0]?.content.case).toBe("agentBusCall");
      // The bridge reuses the ACP call ID only when the tool name and arguments match the dispatch.
      expect(completed[0]?.itemId).toStartWith(`${turnId}:`);
    } finally {
      await threads.close();
      await model.upstream.stop(true);
      await projectMcp.stop(true);
    }

    expect(existsSync(projectHook)).toBe(false);
    expect(projectRequests).toBe(0);
    expect(calls).toEqual(["list_threads"]);
    expect(permissions).toHaveLength(0);
  },
  60_000,
);

test.skipIf(!Live)(
  "Antigravity steers a running turn mid-tool, sums split usage, and rejects steers during pending permission",
  async () => {
    const root = tempDir("canopy-antigravity-steer-");
    const cwd = join(root, "workspace");
    mkdirSync(cwd);
    const seenPrompts: string[] = [];
    let nextCall: { name: string; args: JsonObject } | undefined;

    const upstream = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const body = (await request.json()) as {
          tools?: unknown[];
          contents?: { role?: string; parts?: { text?: string }[] }[];
        };

        const isMain = Array.isArray(body.tools) && body.tools.length > 0;

        if (!isMain) {
          return new Response(
            `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Title" }] }, finishReason: "STOP" }] })}\n\n`,
            { headers: { "content-type": "text/event-stream" } },
          );
        }

        const texts = (body.contents ?? []).flatMap((c) => (c.parts ?? []).flatMap((p) => (p.text ? [p.text] : [])));
        seenPrompts.push(texts.join("\n"));
        const operation = nextCall;
        nextCall = undefined;

        const message = {
          candidates: [
            {
              content: { role: "model", parts: [operation ? { functionCall: operation } : { text: "Steered done" }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 20,
            cachedContentTokenCount: 5,
            candidatesTokenCount: 2,
            thoughtsTokenCount: 3,
            totalTokenCount: 25,
          },
        };

        return new Response(`data: ${JSON.stringify(message)}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    const events: ThreadEvent[] = [];
    let onToolStarted: (() => void) | undefined;
    let onPermission: (() => void) | undefined;
    let releasePermission: (() => void) | undefined;

    const threads = new AntigravityThreads({
      dataDir: join(root, "worker"),
      executable: executable!,
      linkDeviceLogin: false,
      deviceHome: join(root, "device"),
      profile: () => ({
        id: "native",
        kind: "native",
        providers: ["antigravity"],
        runtime: {},
        env: { GEMINI_API_KEY: "synthetic-test-key", GOOGLE_GEMINI_BASE_URL: upstream.url.origin },
      }),
      record: async (threadId, { $typeName: _typeName, ...init }) => {
        const event = create(ThreadEventSchema, { ...init, threadId });
        events.push(event);

        if (init.body?.case === "itemStarted" && init.body.value.item?.content?.case === "commandExecution")
          onToolStarted?.();

        return event;
      },
      callTool: async () => create(AgentToolResultSchema, { content: "[]" }),
      interact: async () => {
        onPermission?.();
        await new Promise<void>((resolve) => (releasePermission = resolve));

        return create(InteractionResponseSchema, { allow: false });
      },
    });

    const spec = create(ThreadSpecSchema, {
      threadId: "steer-live",
      cwd,
      permissionMode: PermissionMode.FULL_ACCESS,
    });

    try {
      expect((await threads.listModels("native")).supportsSteer).toBe(true);
      spec.providerThreadId = await threads.create(spec);

      // 1. Mid-tool steer delivers into the active turn and sums usage across handover + completion.
      const toolStarted = new Promise<void>((resolve) => (onToolStarted = resolve));

      nextCall = {
        name: "run_command",
        args: { CommandLine: "sleep 1 && echo steer-ok", WaitMsBeforeAsync: 5000, toolSummary: "wait" },
      };

      const turnId = crypto.randomUUID();
      const steerId = crypto.randomUUID();

      const turn = threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Initial task" }), {
        model: "",
        effort: "",
        permissionMode: PermissionMode.FULL_ACCESS,
      });

      await toolStarted;
      await threads.steer(spec.threadId, turnId, steerId, create(UserInputSchema, { text: "Mid-turn adjustment" }));
      await turn;

      expect(seenPrompts.at(-1)).toContain("Mid-turn adjustment");
      expect(
        events.some(
          (e) =>
            e.turnId === turnId &&
            e.body.case === "itemCompleted" &&
            e.body.value.item?.content.case === "userMessage" &&
            e.body.value.item.content.value.clientId === steerId,
        ),
      ).toBe(true);

      const finished = events.findLast((e) => e.turnId === turnId && e.body.case === "turnFinished");
      expect(finished?.body.case).toBe("turnFinished");

      if (finished?.body.case === "turnFinished") {
        expect(finished.body.value.outcome).toBe(TurnOutcome.COMPLETED);
        // Two Gemini model calls (20 prompt tokens each, 5 cached each), split cleanly across handover + completion.
        expect(finished.body.value.usage?.cachedInputTokens).toBe(10n);
        expect(finished.body.value.usage?.inputTokens).toBe(40n);
      }

      // 2. Steer during a pending permission card rejects cleanly and leaves the original turn alive.
      const permReady = new Promise<void>((resolve) => (onPermission = resolve));
      nextCall = { name: "write_file", args: { Path: join(cwd, "blocked"), Content: "no", Overwrite: true } };
      const permTurnId = crypto.randomUUID();
      const blockedSteerId = crypto.randomUUID();

      const permTurn = threads.startTurn(spec, permTurnId, create(UserInputSchema, { text: "Edit file" }), {
        model: "",
        effort: "",
        permissionMode: PermissionMode.ASK,
      });

      await permReady;
      await expect(
        threads.steer(spec.threadId, permTurnId, blockedSteerId, create(UserInputSchema, { text: "Blocked steer" })),
      ).rejects.toBeInstanceOf(SteerError);
      releasePermission?.();
      await permTurn;

      expect(
        events.some(
          (e) =>
            e.turnId === permTurnId &&
            e.body.case === "itemCompleted" &&
            e.body.value.item?.content.case === "userMessage" &&
            e.body.value.item.content.value.clientId === blockedSteerId,
        ),
      ).toBe(false);
    } finally {
      await threads.close();
      await upstream.stop(true);
    }
  },
  60_000,
);
