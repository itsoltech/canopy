import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { tempDirs } from "@canopy/testing";
import { z } from "zod";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentTool, AgentToolResultSchema, ThreadSpecSchema, type AgentToolCall } from "@canopy/contracts";
import { REMOTE_DEVICE_RESULT_CONTEXT_BYTES } from "@canopy/domain/remote-device-tools";
import { createLocalAutomationMcp } from "./index.ts";
import { automationMcp } from "../providers/local-automation.ts";
import { MAX_BYTES } from "./protocol.ts";

const temporary = tempDirs();
const session = "01a1e5eb-13fe-72e7-b7b9-63e115fab278";
const reply = z.object({ error: z.object({ code: z.number(), message: z.string() }) });
const toolReply = z.object({ content: z.array(z.object({ type: z.literal("text"), text: z.string() })) });
const forwarded = z.object({ arguments: z.record(z.string(), z.json()), deviceSession: z.string() });

function fixture() {
  const path = join(temporary("canopy-device-mcp-policy-"), "events.jsonl");
  const authorized: string[] = [];

  const bridge = createLocalAutomationMcp({
    servers: [
      {
        name: "agent_device",
        command: process.execPath,
        args: [join(import.meta.dir, "fixtures/server.ts"), path],
        env: { AGENT_DEVICE_SESSION: session },
        scope: { tool: AgentTool.DEVICE, session },
      },
    ],
    env: { CANOPY_MCP_DEVICE_POLICY: "1" },
    authorize: async (_server, _tool, args) => {
      authorized.push(args);
    },
  });

  // SAFETY: the bridge creates one endpoint for the single fixture descriptor.
  return { bridge, path, authorized, endpoint: bridge.servers[0]! };
}

test("device MCP rejects foreign sessions before authorization or starting automation, including batch steps", async () => {
  const f = fixture();

  const calls = [
    { name: "boot", arguments: { platform: "android", session: "composer-gap" } },
    { name: "open", arguments: { app: "tech.itsol.canopy_remote", session: "composer-gap" } },
    { name: "snapshot", arguments: { session: 4 } },
    { name: "close", arguments: { session: null } },
    { name: "test", arguments: { paths: ["suite.ad"] } },
    { name: "batch", arguments: { steps: [{ command: "test", input: { paths: ["suite.ad"] } }] } },
    {
      name: "batch",
      arguments: { steps: [{ command: "open", input: { session: "composer-gap" } }] },
    },
    {
      name: "batch",
      arguments: { steps: [{ command: "snapshot", input: { session: false } }] },
    },
  ];

  try {
    for (const params of calls) {
      const response = await fetch(f.endpoint.url, {
        method: "POST",
        headers: f.endpoint.headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
      });

      expect(reply.parse(await response.json()).error.code).toBe(-32602);
    }

    expect(f.authorized).toEqual([]);
    expect(existsSync(f.path)).toBe(false);
  } finally {
    await f.bridge.close();
  }
});

test("device MCP catalog and calls bind the agent workflow to the Preview session and preserve device selection", async () => {
  const f = fixture();
  const client = new Client({ name: "Canopy device policy fixture", version: "1" });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(f.endpoint.url), { requestInit: { headers: f.endpoint.headers } }),
    );
    const catalog = await client.listTools();
    expect(catalog.tools.some((tool) => tool.name === "test")).toBe(false);
    expect(catalog.tools.find((tool) => tool.name === "replay")?.description).toContain("Use replay for each script");

    for (const tool of catalog.tools) {
      expect(tool.inputSchema.properties?.["session"]).toMatchObject({ enum: [session] });
      expect(tool.description).toContain("Preview share this thread's fixed session");
    }

    const calls = [
      { name: "devices", arguments: {} },
      { name: "boot", arguments: { platform: "android", device: "canopy_test", headless: true } },
      { name: "apps", arguments: { session: "", platform: "android" } },
      { name: "open", arguments: { session, app: "tech.itsol.canopy_remote", serial: "emulator-5554" } },
      { name: "snapshot", arguments: {} },
      { name: "screenshot", arguments: { path: "/tmp/frame.png" } },
      { name: "close", arguments: { shutdown: true } },
      { name: "replay", arguments: { path: "suite.ad", keepSession: true } },
    ];

    for (const [index, call] of calls.entries()) {
      const result = toolReply.parse(await client.callTool(call));
      // SAFETY: the fixture always returns one text content block containing the forwarded call.
      const actual = forwarded.parse(JSON.parse(result.content[0]!.text));
      expect(actual.arguments).toEqual({ ...call.arguments, session });
      expect(actual.deviceSession).toBe(session);
      // SAFETY: authorization completes before this tool response is produced.
      expect(JSON.parse(f.authorized[index]!)).toEqual(actual.arguments);
    }

    const steps = [
      { command: "open", input: { app: "Settings", platform: "ios", udid: "simulator-id" } },
      { command: "snapshot", input: { session: "", interactive: true } },
      { command: "close", input: { session }, runtime: { timeoutMs: 1000 } },
    ];

    const result = toolReply.parse(await client.callTool({ name: "batch", arguments: { steps, onError: "stop" } }));
    // SAFETY: the fixture always returns one text content block containing the forwarded call.
    const actual = forwarded.parse(JSON.parse(result.content[0]!.text));
    expect(actual.arguments).toEqual({
      session,
      onError: "stop",
      steps: steps.map((step) => ({ ...step, input: { ...step.input, session } })),
    });
    // SAFETY: authorization completes before this tool response is produced.
    expect(JSON.parse(f.authorized[calls.length]!)).toEqual(actual.arguments);
  } finally {
    await client.close();
    await f.bridge.close();
  }
});

test("a routed Device MCP on a worker without a CLI exposes the shared policy and sends only admitted inputs", async () => {
  const calls: AgentToolCall[] = [];

  const result: CallToolResult = {
    content: [{ type: "text", text: "Installed on simulator" }],
    structuredContent: { installed: true },
  };

  const results = new Map([
    ["install", JSON.stringify(result)],
    ["snapshot", '{"content":[{"type":"text","missing":"text"}]}'],
    ["screenshot", " ".repeat(MAX_BYTES + REMOTE_DEVICE_RESULT_CONTEXT_BYTES + 1)],
  ]);

  const spec = create(ThreadSpecSchema, {
    threadId: session,
    remoteDeviceTools: true,
    agentToolDefaults: { device: { platform: "ios", allowBoot: false, acquireTimeoutSeconds: 4 } },
  });

  const bridge = automationMcp(
    {
      async callTool(call) {
        calls.push(call);
        const { name } = z.object({ name: z.string() }).parse(JSON.parse(call.argumentsJson));
        const resultJson = results.get(name);

        return resultJson
          ? create(AgentToolResultSchema, { callId: call.callId, resultJson })
          : create(AgentToolResultSchema, { callId: call.callId, isError: true, content: "Device grant revoked" });
      },
    },
    spec,
    () => "current-turn",
  );

  const client = new Client({ name: "Canopy device facade fixture", version: "1" });

  try {
    const endpoint = bridge?.servers[0];

    if (!endpoint) throw new Error("Missing Device MCP");
    expect(endpoint.name).toBe("agent_device");
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
    );
    const catalog = new Map((await client.listTools()).tools.map((tool) => [tool.name, tool]));
    expect(catalog.has("record")).toBe(true);
    expect(catalog.has("metro")).toBe(false);
    const devices = catalog.get("devices")?.description;
    expect(devices).toMatch(/\bworker\b.*\blocal\b/);
    expect(devices).toMatch(/\blocalhost\b.*\breachable\b.*\blistening\b.*\bloopback\b.*\btunnel\b/);
    const acquire = catalog.get("acquire_device");
    expect(acquire?.description).toMatch(/device\.worker.*device\.local.*executionContext\.workerId/);
    expect(acquire?.inputSchema.properties).toMatchObject({
      platform: { default: "ios" },
      boot: { default: false },
      timeoutMs: { default: 4000 },
    });

    for (const name of ["install", "reinstall", "open"])
      expect(catalog.get(name)?.description).toContain("another worker");

    const invalid = [
      { name: "open", arguments: { app: "file:///host/local" } },
      { name: "open", arguments: { url: "https://host.invalid/" } },
      { name: "open", arguments: { app: "Settings", saveScript: true } },
      { name: "open", arguments: { app: "Settings", launchArgs: ["--config", "host-file"] } },
      { name: "screenshot", arguments: { path: "/tmp/image.png" } },
      { name: "record", arguments: { action: "stop", path: "user-file.mp4" } },
      { name: "install", arguments: { appPath: "file:///home/build.apk" } },
      { name: "install", arguments: { appPath: "../build.apk" } },
      { name: "push", arguments: { app: "com.example", payload: "@fixture.json" } },
      { name: "snapshot", arguments: { platform: "macos" } },
      { name: "acquire_device", arguments: { workerId: "private-worker" } },
      { name: "devices", arguments: { session: "foreign" } },
      { name: "doctor", arguments: { remote: true } },
      {
        name: "batch",
        arguments: { steps: [{ command: "open", input: { app: "Settings" }, runtime: { metroHost: "localhost" } }] },
      },
      { name: "batch", arguments: { steps: [{ command: "snapshot", input: { serial: "different-device" } }] } },
      { name: "batch", arguments: { steps: [{ command: "screenshot", input: {} }] } },
      { name: "batch", arguments: { steps: [{ command: "click", input: { x: 0, y: 0, session: "foreign" } }] } },
      {
        name: "batch",
        arguments: {
          steps: [{ command: "swipe", input: { from: { x: 1, y: 1, path: "/host" }, to: { x: 1, y: 2 } } }],
        },
      },
    ];

    for (const call of invalid) expect((await client.callTool(call)).isError).toBe(true);
    expect(calls).toHaveLength(0);
    const args = { app: "com.example.app", appPath: "build/My App.app" };
    const start = Date.now();
    expect(await client.callTool({ name: "install", arguments: args })).toEqual(result);
    const routed = calls[0];

    if (!routed?.expiresAt) throw new Error("Missing install call or deadline");
    expect(routed).toMatchObject({
      toolName: "route_agent_device",
      threadId: session,
      turnId: "current-turn",
      itemId: routed.callId,
    });
    expect(JSON.parse(routed.argumentsJson)).toEqual({ name: "install", arguments: args });
    expect(timestampDate(routed.expiresAt).getTime() - start).toBeGreaterThan(480_000);

    const batch = {
      steps: [
        { command: "click", input: { ref: "@e2" } },
        { command: "snapshot", input: {} },
      ],
    };

    expect(await client.callTool({ name: "batch", arguments: batch })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "Device grant revoked" }],
    });
    expect(calls.map((call) => call.toolName)).toEqual(["route_agent_device", "route_agent_device"]);
    expect(await client.callTool({ name: "snapshot" })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("invalid device response") }],
    });
    expect(await client.callTool({ name: "screenshot" })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("response too large") }],
    });

    const context = JSON.stringify({
      executionContext: {
        worker: "Simulator host",
        workerId: Bun.randomUUIDv7(),
        local: false,
        networkHint: "Use a reachable address or a tunnel.",
      },
    });

    results.set(
      "snapshot",
      JSON.stringify({
        content: [
          { type: "text", text: "@e1".padEnd(MAX_BYTES - 128, "x") },
          { type: "text", text: context },
        ],
      }),
    );
    const snapshot = toolReply.parse(await client.callTool({ name: "snapshot" }));
    expect(snapshot.content[0]?.text).toHaveLength(MAX_BYTES - 128);
    expect(snapshot.content[1]?.text).toBe(context);
  } finally {
    await client.close();
    await bridge?.close();
  }
});
