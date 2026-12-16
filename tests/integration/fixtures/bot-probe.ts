/** Safe configuration evidence and MCP client shared by the fake official CLIs. */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { Option, Schema } from "effect";

const Mcp = Schema.Struct({
  url: Schema.String,
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  http_headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  default_tools_approval_mode: Schema.optionalKey(Schema.String),
});

const McpConfig = Schema.Struct({ mcpServers: Schema.Record(Schema.String, Mcp) });
const CodexConfig = Schema.Struct({ mcp_servers: Schema.Record(Schema.String, Mcp) });

const ToolList = Schema.Struct({
  result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
});

const ContextProbe = Schema.Struct({
  prompt: Schema.String,
  instructions: Schema.String,
  names: Schema.Array(Schema.String),
});

const MessengerMessage = Schema.fromJsonString(
  Schema.Struct({ author: Schema.String, timestamp: Schema.String, text: Schema.String }),
);

/** The fake model reads the same structured external message envelope as real harnesses. */
function messengerInput(text: string): string {
  // The current input may include a source header and attachment references before its message batch.
  const decode = Schema.decodeUnknownOption(MessengerMessage);

  for (const paragraph of text.split("\n\n")) {
    const body = paragraph.startsWith("Message:\n") ? paragraph.slice("Message:\n".length) : paragraph;
    const lines = body.split("\n").map((line) => Option.getOrUndefined(decode(line)));

    if (lines.every((line) => line !== undefined)) return lines.map((line) => line.text).join("\n");
  }

  return text;
}

/** Controlled fixture prompts only; no environment, configuration, headers or credentials. */
export function botContexts(trace: string): (typeof ContextProbe.Type)[] {
  return existsSync(trace)
    ? readFileSync(trace, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => Schema.decodeSync(Schema.fromJsonString(ContextProbe))(line))
    : [];
}

export function arg(name: string): string | undefined {
  const args = process.argv;
  const index = args.indexOf(name);

  return (
    args.find((v) => v.startsWith(`${name}=`))?.slice(name.length + 1) ?? (index >= 0 ? args[index + 1] : undefined)
  );
}

export function botEvidence(provider: string, isolated: boolean, names: string[] = []): void {
  const trace = process.env["BOT_TRACE"];

  if (trace) appendFileSync(trace, JSON.stringify({ provider, isolated, names }) + "\n");
}

export function claudeBotConfig() {
  const value = arg("--mcp-config");

  if (!process.env["BOT_TRACE"] || !value) return undefined;
  const config = Schema.decodeSync(Schema.fromJsonString(McpConfig))(value);
  botEvidence(
    "claude",
    (arg("--tools") ?? "").split(",").every((tool) => ["", "WebSearch", "WebFetch"].includes(tool)) &&
      process.argv.includes("--strict-mcp-config"),
  );

  if (config.mcpServers["canopy"] && !arg("--allowedTools")?.includes("mcp__canopy__"))
    throw new Error("Canopy MCP needs a harness allowlist; the gateway enforces approvals");

  return config.mcpServers["canopy"];
}

export function codexBotConfig(config: Schema.Json) {
  if (!process.env["BOT_TRACE"]) return undefined;
  const parsed = Schema.decodeUnknownSync(CodexConfig)(config);
  botEvidence(
    "codex",
    process.argv.includes("features.shell_tool=false") && process.argv.includes('web_search="disabled"'),
  );

  return parsed.mcp_servers["canopy"];
}

export async function botTool(text: string, server: typeof Mcp.Type | undefined, instructions = ""): Promise<string> {
  const prompt = text;
  text = messengerInput(text.split("\n\nCurrent input:\n").at(-1) ?? text);
  const trace = process.env["BOT_TRACE"];

  if (server && trace && text.includes("PROBE_CONTEXT")) {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { ...server.headers, ...server.http_headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    const catalog = Schema.decodeUnknownSync(ToolList)(await response.json());
    appendFileSync(
      `${trace}.context`,
      JSON.stringify({ prompt, instructions, names: catalog.result.tools.map((t) => t.name) }) + "\n",
    );
  }

  // Answer only from the actual system/profile instructions supplied to the controlled CLI.
  if (text.includes("PROBE_INSTRUCTIONS")) return instructions.match(/FIXTURE_REPLY:(\w+)/)?.[1] ?? "FIXTURE_OK";

  // Grok includes thread instructions before the current input, unlike the SDK transports.
  const shell = text.match(/(?:^|\n\n)(\[canopy\] Owner shell command result[\s\S]*)$/)?.[1];

  if (shell) return shell;

  // Inspect the grant instead of executing the quoted original request again.
  if (text.includes("PROBE_LOGIN") && text.includes("Original owner task (historical input):"))
    return botTool("TOOL:list_vault_grants", server);

  if (text.includes("PROBE_REVIEW")) await botTool("TOOL:review_pending_requests", server);

  if (text.includes("PROBE_REVIEW_AFTER_HISTORY"))
    await botTool('TOOL:read_conversation_history\nARGS:{"limit":2}', server);

  const name = text.match(/TOOL:([a-z_0-9]+)/i)?.[1];

  if (!server || !name) return "FIXTURE_OK";
  const encoded = text.match(/ARGS:(.+)/)?.[1];

  const args = encoded
    ? Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(encoded)
    : name === "create_project"
      ? { name: "Harness project" }
      : {};

  const headers = { ...server.headers, ...server.http_headers, "content-type": "application/json" };

  const response = await fetch(server.url, {
    method: "POST",
    headers,
    ...(text.includes("TIMEOUT_TOOL") && { signal: AbortSignal.timeout(1500) }),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  }).catch(async (error: Error) => {
    if (!text.includes("TIMEOUT_TOOL")) throw error;
    // The official MCP client sends this notification when a call reaches its deadline.
    await fetch(server.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 1, reason: "Tool timed out" },
      }),
    });

    return undefined;
  });

  if (!response) return "TOOL_TIMEOUT";

  const result = await response.json();

  if (text.includes("REPORT_REFUSAL")) {
    const envelope = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.Boolean,
          content: Schema.Array(Schema.Struct({ text: Schema.String })),
        }),
      }),
    )(result);

    if (!envelope.result.isError) return "The tool reported success.";

    const remote = Schema.decodeSync(
      Schema.fromJsonString(
        Schema.Struct({
          content: Schema.Array(Schema.Struct({ text: Schema.String })),
        }),
      ),
    )(envelope.result.content[0]!.text);

    return remote.content.map((block) => block.text).join("\n");
  }

  return `TOOL_RESULT:${JSON.stringify(result)}`;
}

/** Provider-native failure fixtures contain deliberately unsafe prose to verify the transport boundary. */
export function botFailure(text: string) {
  const name = text
    .split("\n\nCurrent input:\n")
    .at(-1)
    ?.match(/FAIL:([a-z_]+)/)?.[1];

  const failures = {
    auth: { message: "Not signed in; login expired", codex: { httpConnectionFailed: { httpStatusCode: 401 } } },
    model: { message: "Model not found", codex: "modelNotFound" },
    usage: { message: "Usage limit reached", codex: "usageLimitExceeded" },
    proxy: { message: "Endpoint unavailable: invalid configuration", codex: "badRequest" },
    unavailable: { message: "503 No available API keys (all rate limited or no group assignment)", codex: "other" },
    network: { message: "Connection timed out", codex: "httpConnectionFailed" },
    stream: { message: "Response stream disconnected", codex: "responseStreamDisconnected" },
    exit: { message: "CLI process exited (7)", codex: "processExit" },
  };

  const found = Object.entries(failures).find(([key]) => key === name)?.[1];

  return found
    ? {
        ...found,
        message: `${found.message}; https://private.invalid/api?token=fixture-secret; Bearer fixture-credential; echoed-private-prompt`,
      }
    : undefined;
}
