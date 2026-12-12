import { expect, test } from "bun:test";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolResultSchema, type AgentToolCall, ThreadSpecSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { automationMcp } from "../providers/local-automation.ts";

const temporary = tempDirs();
const window_id = "w-1312608";
const request = { name: "desktop_request_elevated_input", arguments: { window_id } };
const press = { name: "desktop_elevated_press", arguments: { window_id, combo: "ctrl+o" } };
const end = { name: "desktop_end_elevated_input", arguments: { window_id } };

async function fixture() {
  const calls: AgentToolCall[] = [];
  const input: string[] = [];
  const stop = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  const consent = Promise.withResolvers<void>();
  const state = { turn: "turn", linked: true, reply: "desktop-elevation-approved-v1", denied: false, uac: true };
  const path = join(temporary("canopy-input-"), "events.jsonl");
  const spec = create(ThreadSpecSchema, { threadId: "thread", localMcpTools: [AgentTool.DESKTOP] });

  const bridge = automationMcp(
    {
      localMcpServers: () => [
        {
          name: "agent_desktop",
          command: process.execPath,
          args: [join(import.meta.dir, "fixtures/server.ts"), path],
          scope: { tool: AgentTool.DESKTOP, session: spec.threadId },
          openInput: (hwnd) => ({
            async identify() {
              if (hwnd !== "1312608") throw new Error("Unrecognized window");

              return { app: "Editor.exe", pid: 40, created: "132487765432123456" };
            },
            closed: stop.promise,
            close: () => stop.resolve(),
            async exchange(command) {
              input.push(command);

              return state.uac ? "ok" : "cancelled";
            },
          }),
        },
      ],
      callTool: async (call, _signal, admitted) => {
        calls.push(call);
        pending.resolve();
        await consent.promise;
        admitted?.(
          () => {},
          () => state.linked,
        );

        return create(AgentToolResultSchema, { callId: call.callId, content: state.reply, isError: state.denied });
      },
    },
    spec,
    () => state.turn,
  );

  const endpoint = bridge?.servers[0];

  if (!bridge || !endpoint) throw new Error("Missing Desktop bridge");
  const client = new Client({ name: "Canopy input fixture", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
  );

  return {
    client,
    calls,
    state,
    pending: pending.promise,
    consent,
    stop,
    input,
    async close() {
      consent.resolve();
      await client.close();
      await bridge.close();
    },
  };
}

test("Desktop MCP binds native input to the inspected identity, live turn and approval ID", async () => {
  const f = await fixture();

  try {
    expect((await f.client.listTools()).tools.map((item) => item.name)).toContain(request.name);
    expect((await f.client.callTool(press)).isError).toBe(true);
    expect((await f.client.callTool({ ...request, arguments: { window_id, app: "Fake.exe" } })).isError).toBe(true);
    expect(f.calls).toHaveLength(0);
    const start = f.client.callTool(request);
    await f.pending;
    expect(f.input).toEqual([]);
    f.consent.resolve();
    expect((await start).isError).toBe(false);
    const processIdentity = { app: "Editor.exe", pid: 40, created: "132487765432123456" };
    const identity = { window_id, ...processIdentity };
    const grant = f.calls[0];

    if (!grant) throw new Error("Missing approval request");
    expect(grant.toolName).toBe("authorize_local_automation");
    expect(JSON.parse(grant.argumentsJson)).toEqual({
      tool: AgentTool.DESKTOP,
      name: request.name,
      arguments: JSON.stringify(identity),
    });
    expect((await f.client.callTool({ ...press, arguments: { window_id: "w-23", combo: "enter" } })).isError).toBe(
      true,
    );
    expect((await f.client.callTool({ ...press, arguments: { window_id, combo: "enter\npress enter" } })).isError).toBe(
      true,
    );
    expect((await f.client.callTool(press)).isError).toBe(false);
    expect(
      (await f.client.callTool({ name: "desktop_elevated_click", arguments: { window_id, x: 100, y: 120 } })).isError,
    ).toBe(false);
    expect((await f.client.callTool(end)).isError).toBe(false);
    await f.stop.promise;
    expect((await f.client.callTool(press)).isError).toBe(true);
    expect(f.calls.slice(1).map((call) => JSON.parse(call.argumentsJson))).toEqual([
      {
        tool: AgentTool.DESKTOP,
        name: press.name,
        elevationId: grant.callId,
        arguments: JSON.stringify({ window_id, combo: "ctrl+o", ...processIdentity }),
      },
      {
        tool: AgentTool.DESKTOP,
        name: "desktop_elevated_click",
        elevationId: grant.callId,
        arguments: JSON.stringify({ window_id, x: 100, y: 120, button: "click", ...processIdentity }),
      },
      { tool: AgentTool.DESKTOP, name: end.name, elevationId: grant.callId, arguments: JSON.stringify(identity) },
    ]);
    expect(f.input).toEqual(["start", "press ctrl+o", "click 100 120"]);
  } finally {
    await f.close();
  }
});

test.each(["old gateway", "denied", "turn ended", "UAC declined"])(
  "Desktop MCP refuses input after %s",
  async (reason) => {
    const f = await fixture();

    try {
      const start = f.client.callTool(request);
      await f.pending;

      if (reason === "old gateway") f.state.reply = "allowed";

      if (reason === "denied") f.state.denied = true;

      if (reason === "turn ended") f.state.turn = "later";

      if (reason === "UAC declined") f.state.uac = false;
      f.consent.resolve();
      expect((await start).isError).toBe(true);
      await f.stop.promise;
      expect((await f.client.callTool(press)).isError).toBe(true);
      expect(f.input).toEqual(reason === "UAC declined" ? ["start"] : []);
    } finally {
      await f.close();
    }
  },
);

test.each(["disconnect", "local stop", "new turn", "grant revoked"])(
  "Desktop MCP retires input on %s",
  async (reason) => {
    const f = await fixture();

    try {
      f.consent.resolve();
      expect((await f.client.callTool(request)).isError).toBe(false);

      if (reason === "disconnect") f.state.linked = false;

      if (reason === "local stop") f.stop.resolve();

      if (reason === "new turn") f.state.turn = "later";

      if (reason === "grant revoked") f.state.denied = true;
      else await f.stop.promise;
      expect((await f.client.callTool(press)).isError).toBe(true);
      await f.stop.promise;
      expect(f.input).toEqual(["start"]);
    } finally {
      await f.close();
    }
  },
);
