import type { JsonObject } from "@canopy/domain";
import { Option, Schema } from "effect";
import { withMcp, listMcpTools } from "../bots/mcp.ts";
import type { McpConnection } from "../bots/types.ts";
import { batchRemote, supportsBatch } from "./batch-tools.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials, ExecutionSource } from "./records.ts";
import { testedConnectorTools } from "./test-catalog.ts";

export interface BatchRequest {
  source: Pick<ExecutionSource, "userId" | "accountId"> & { botId: string };
  revision: string;
  phase: keyof typeof batchRemote;
  args: JsonObject;
  signal: AbortSignal;
  admit(): Promise<void>;
}

const content = Schema.decodeUnknownOption(Schema.JsonObject);

/** Same remote session for discovery and dispatch. No approval or database lock spans discovery. */
export async function callBatchAdapter(
  connection: { server: McpConnection; row: AccountRow; value: Credentials },
  request: BatchRequest,
) {
  const { server, row, value } = connection;

  if (
    row.id !== request.source.accountId ||
    row.connector_type !== "custom" ||
    String(row.revision) !== request.revision
  )
    return;
  const limit = new AbortController();
  const signal = AbortSignal.any([request.signal, limit.signal, AbortSignal.timeout(30_000)]);

  return withMcp(
    server,
    signal,
    async (client) => {
      const catalog = await listMcpTools(client, server, signal);

      if (!supportsBatch(testedConnectorTools(row, value, catalog))) return;
      await request.admit();
      signal.throwIfAborted();

      const response = await client.callTool(
        { name: batchRemote[request.phase], arguments: { ...request.args } },
        undefined,
        { signal, timeout: 25_000 },
      );

      if (response.isError || !response.structuredContent) return;
      const json = JSON.stringify(response.structuredContent);

      if (json.length > 20_000 || redactConnector(json, value) !== json) return;

      return Option.getOrUndefined(content(response.structuredContent));
    },
    "tools/call",
    () => limit.abort(),
  );
}
