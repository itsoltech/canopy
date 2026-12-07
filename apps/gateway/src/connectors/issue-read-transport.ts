import { listOf, objectOf, str } from "@canopy/domain/json";
import { Option, Schema } from "effect";
import { CompatibilityCallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { listMcpTools, withMcp } from "../bots/mcp.ts";
import type { McpConnection, ToolSpec } from "../bots/types.ts";
import type { IssueToolCall } from "./issue-providers/common.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";

export type IssueConnection = { row: AccountRow; server: McpConnection; value: Credentials };

export type IssueReadAudit = (tool: string, outcome: string) => Promise<void>;

export type IssueArgument = "string" | "number" | "boolean" | "array";

export class IssueToolUnavailable extends Error {}

export class IssueFilterUnsupported extends Error {}

export interface IssueReader {
  call: IssueToolCall;
  supports: (name: string, property: string, type: IssueArgument) => boolean;
}

const toolArgument = Schema.decodeUnknownOption(Schema.Literals(["string", "number", "integer", "boolean", "array"]));

const argumentValues = {
  string: Schema.is(Schema.String),
  number: Schema.is(Schema.Number),
  integer: Schema.is(Schema.Int),
  boolean: Schema.is(Schema.Boolean),
  array: Schema.is(Schema.Array(Schema.Json)),
};

function argumentType(tool: ToolSpec | undefined, property: string) {
  const shape = objectOf(objectOf(tool?.parameters["properties"])[property]);

  return Option.getOrUndefined(toolArgument(shape["type"]));
}

function acceptsArguments(tool: ToolSpec, args: Parameters<IssueToolCall>[1]) {
  const required = listOf(tool.parameters["required"]).map(str);

  return (
    required.every((key) => key && Object.hasOwn(args, key)) &&
    Object.entries(args).every(([key, value]) => {
      const type = argumentType(tool, key);

      return type && argumentValues[type](value);
    })
  );
}

/** Owner reads verify every dispatched argument against the live tool catalog. Search keeps its existing inputs. */
export async function withIssueReader<A>(
  connection: IssueConnection,
  signal: AbortSignal,
  check: () => Promise<void>,
  audit: IssueReadAudit,
  use: (reader: IssueReader) => Promise<A>,
  strict = true,
): Promise<A> {
  const sizeLimit = new AbortController();
  const active = AbortSignal.any([signal, sizeLimit.signal]);

  await check();

  const result = await withMcp(
    connection.server,
    active,
    async (client, classify) => {
      const tools = await listMcpTools(client, connection.server, active);

      const allowed = new Map(
        tools
          .filter((t) => t.readOnly && t.remoteName && t.parameters["type"] === "object")
          .map((t) => [t.remoteName, t]),
      );

      const supports: IssueReader["supports"] = (name, property, type) => {
        const accepted = argumentType(allowed.get(name), property);

        return accepted === type || (type === "number" && accepted === "integer");
      };

      const call: IssueToolCall = async (name, args) => {
        const tool = allowed.get(name);

        if (!tool || (strict && !acceptsArguments(tool, args))) throw new IssueToolUnavailable();

        await check();
        active.throwIfAborted();

        const result = await client
          .callTool({ name, arguments: args }, undefined, { signal: active })
          .catch(async (error) => {
            await audit(name, "error");
            throw classify(error);
          });

        await audit(name, result.isError ? "error" : "completed");
        const json = JSON.stringify(result);

        if (Buffer.byteLength(json) > 1_000_000) throw new IssueToolUnavailable();
        const safe = redactConnector(json, connection.value);

        return safe === json ? result : CompatibilityCallToolResultSchema.parse(JSON.parse(safe));
      };

      return use({ call, supports }).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    },
    "tools/call",
    () => sizeLimit.abort(),
  );

  if ("error" in result) throw result.error;

  return result.value;
}
