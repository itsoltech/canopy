import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, ConnectorToolSchema, InputAttachmentSchema, ItemStatus } from "@canopy/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema, type CallToolResult, type ImageContent } from "@modelcontextprotocol/sdk/types.js";
import type { ThreadEventInit } from "../journal/index.ts";
import { platformMcp, type PlatformMcpOptions } from "./mcp-bus.ts";
import { acpMcpServers } from "./acp/mcp-servers.ts";

const connector = create(ConnectorToolSchema, {
  accountId: "fixture-account",
  accountName: "Fixture",
  connectorType: "custom",
  name: "fixture_preview",
  remoteName: "preview",
  inputSchemaJson: '{"type":"object"}',
});

const caption = { type: "text", text: "Synthetic preview" };

const image: ImageContent = {
  type: "image",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

const structuredContent = { references: [{ id: "synthetic-reference" }] };
const resultJson = JSON.stringify({ content: [caption, image], structuredContent });

test("a stdio-only ACP agent can call a thread tool and cancel another call through its private MCP server", async () => {
  const started = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();

  const bridge = platformMcp({
    threadId: "stdio-thread",
    turnId: () => "active-turn",
    depth: 0,
    agentBus: ["list_threads", "wait_threads"],
    async callTool(call, signal) {
      if (call.toolName === "wait_threads" && signal) {
        signal.addEventListener("abort", () => cancelled.resolve(), { once: true });
        started.resolve();
        await cancelled.promise;
      }

      return create(AgentToolResultSchema, { content: call.threadId });
    },
  });

  const client = new Client({ name: "Stdio ACP agent", version: "1" });

  try {
    const [server] = acpMcpServers({ protocolVersion: 1 }, [bridge.server], { kind: "acp", name: "Agent" });

    if (!server || !("command" in server)) throw new Error("Missing stdio MCP server for ACP v1");
    await client.connect(
      new StdioClientTransport({
        command: server.command,
        args: server.args,
        env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])),
      }),
    );
    expect((await client.listTools({})).tools.map((t) => t.name)).toContain("wait_threads");
    const abort = new AbortController();
    const waiting = client.callTool({ name: "wait_threads" }, undefined, { signal: abort.signal }).catch(() => {});
    await started.promise;
    const result = await client.callTool({ name: "list_threads" });
    expect(result.content).toEqual([{ type: "text", text: "stdio-thread" }]);
    abort.abort();
    await Promise.all([waiting, cancelled.promise]);
  } finally {
    await client.close().finally(bridge.close);
  }
}, 15_000);

async function withPlatformMcp(
  options: Pick<PlatformMcpOptions, "callTool" | "record" | "attachmentContent" | "readMedia" | "mediaAudio">,
  run: (client: Client) => Promise<void>,
) {
  const bridge = platformMcp({
    threadId: "thread",
    turnId: () => "turn",
    depth: 0,
    agentBus: false,
    enableMemory: true,
    connectorTools: [connector],
    ...options,
  });

  const client = new Client({ name: "Canopy fixture", version: "1" });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(bridge.server.url), {
        requestInit: { headers: Object.fromEntries(bridge.server.headers.map(({ name, value }) => [name, value])) },
      }),
    );
    await run(client);
  } finally {
    await client.close().finally(bridge.close);
  }
}

test("HTTP MCP delivers connector images alongside summary and attachments while recording only the summary", async () => {
  const events: ThreadEventInit[] = [];
  const content = JSON.stringify({ content: [caption], structuredContent });
  const attachment = create(InputAttachmentSchema, { attachmentId: "notes", name: "notes.txt", kind: "file" });

  await withPlatformMcp(
    {
      callTool: async () => create(AgentToolResultSchema, { content, resultJson, attachments: [attachment] }),
      attachmentContent: async (attachments) => ({
        content: attachments.map(({ name }) => ({ type: "text", text: `Attachment ${name}` })),
        isError: false,
      }),
      record: async (event) => {
        events.push(event);
      },
    },
    async (client) => {
      const result = CallToolResultSchema.parse(await client.callTool({ name: connector.name }));
      const [summary, ...blocks] = result.content;

      expect(result.isError).toBe(false);
      expect(result.structuredContent).toBeUndefined();
      expect(summary).toEqual({ type: "text", text: content });
      expect(blocks).toHaveLength(2);
      expect(blocks).toContainEqual(image);
      expect(blocks).toContainEqual({ type: "text", text: "Attachment notes.txt" });
      expect(events.at(-1)?.body).toMatchObject({
        case: "itemCompleted",
        value: {
          item: {
            status: ItemStatus.COMPLETED,
            content: { case: "toolCall", value: { connectorAccountId: connector.accountId, output: content } },
          },
        },
      });
      expect(JSON.stringify(events)).not.toContain(image.data);
    },
  );
});

test("HTTP MCP keeps legacy connector text and ignores structured images for platform tools", async () => {
  const content = "Plain tool output";

  await withPlatformMcp(
    {
      callTool: async (call) =>
        create(AgentToolResultSchema, { content, ...(call.toolName === "memory_search" && { resultJson }) }),
    },
    async (client) => {
      const expected = { content: [{ type: "text", text: content }], isError: false } satisfies CallToolResult;

      expect(await client.callTool({ name: connector.name })).toEqual(expected);
      expect(await client.callTool({ name: "memory_search", arguments: { queries: ["fixture"] } })).toEqual(expected);
    },
  );
});

test("HTTP MCP returns synchronized audio only to capable agents and records only preview frames and text", async () => {
  const events: ThreadEventInit[] = [];
  const audio = { type: "audio", mimeType: "audio/wav", data: "UklGRg==" };

  for (const mediaAudio of [false, true]) {
    await withPlatformMcp(
      {
        mediaAudio,
        callTool: async () => {
          throw new Error("Local tools must stay on the worker");
        },
        readMedia: async () => [
          { type: "text", text: "Frame at 0 s" },
          { type: "image", base64: image.data, mimeType: image.mimeType },
          { type: "audio", base64: audio.data, mimeType: audio.mimeType },
        ],
        record: async (event) => {
          events.push(event);
        },
      },
      async (client) => {
        const tools = (await client.listTools()).tools.map((tool) => tool.name);

        expect(tools.includes("listen_audio")).toBe(mediaAudio);
        const result = await client.callTool({ name: "view_video", arguments: { path: "clip.mp4" } });

        expect(result.content).toEqual([{ type: "text", text: "Frame at 0 s" }, image, ...(mediaAudio ? [audio] : [])]);
        expect(events.at(-1)?.rawJson).toContain(image.data);
        expect(JSON.stringify(events)).not.toContain(audio.data);
        expect(events.at(-1)?.body).toMatchObject({
          case: "itemCompleted",
          value: { item: { content: { case: "toolCall", value: { name: "view_video", output: "Frame at 0 s" } } } },
        });
      },
    );
  }
});
