import { listOf, objectOf, str } from "@canopy/domain/json";
import { Option, Schema } from "effect";
import { CompatibilityCallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { listMcpTools, withMcp } from "../bots/mcp.ts";
import type { McpConnection, ToolSpec } from "../bots/types.ts";
import type { IssueToolCall } from "./issue-providers/common.ts";
import {
  moduleReadSessions,
  ModuleReadTooLarge,
  ModuleReadToolMissing,
  type ModuleReadAdmit,
  type ModuleReadRun,
  type ModuleReadSessions,
  type ModuleToolResult,
} from "./module-read-session.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";

export type IssueConnection = { row: AccountRow; server: McpConnection; value: Credentials };

export type IssueReadAudit = (tool: string, outcome: string) => Promise<void>;

export type IssueArgument = "string" | "number" | "boolean" | "array";

export class IssueToolUnavailable extends Error {}

/** A selected filter that this source cannot apply. `filters` names the request filters, e.g. `author`. */
export class IssueFilterUnsupported extends Error {
  constructor(readonly filters: readonly string[] = []) {
    super("Issue filter is unsupported");
  }
}

export interface IssueReader {
  call: IssueToolCall;
  supports: (name: string, property: string, type: IssueArgument) => boolean;
  /** Whether the live read-only catalogue offers this tool. */
  has: (name: string) => boolean;
}

export interface IssueReadOptions {
  /** The live session pool; defaults to the gateway-wide pool. */
  readonly sessions?: ModuleReadSessions;
  /** Reads with the same run share one session and catalogue. Defaults to the abort signal of the read. */
  readonly run?: ModuleReadRun;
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

/**
 * Whether the descriptor accepts these arguments: every required one is present and each argument has its declared
 * type. `strict` also rejects arguments the descriptor does not declare.
 */
export function acceptsArguments(tool: ToolSpec, args: Parameters<IssueToolCall>[1], strict = true) {
  const required = listOf(tool.parameters["required"]).map(str);

  return (
    required.every((key) => key && Object.hasOwn(args, key)) &&
    Object.entries(args).every(([key, value]) => {
      const type = argumentType(tool, key);

      return type ? argumentValues[type](value) : !strict;
    })
  );
}

/**
 * Audits every provider call that passed admission and was dispatched, whatever its outcome. A call stopped before
 * the dispatch (a missing tool, a failed permission check) reaches the provider never and is not audited.
 */
export async function auditedCall(
  name: string,
  audit: IssueReadAudit,
  admit: ModuleReadAdmit,
  invoke: (admit: ModuleReadAdmit) => Promise<ModuleToolResult>,
): Promise<ModuleToolResult> {
  let dispatched = false;

  const result = await invoke(async (tool) => {
    await admit(tool);
    dispatched = true;
  }).catch(async (error) => {
    if (dispatched) await audit(name, "error");
    throw error;
  });

  await audit(name, result.isError ? "error" : "completed");

  return result;
}

function readableTools(tools: Iterable<ToolSpec>) {
  return new Map(
    [...tools].flatMap((tool) =>
      tool.readOnly && tool.remoteName && tool.parameters["type"] === "object" ? [[tool.remoteName, tool]] : [],
    ),
  );
}

interface ReaderContext {
  connection: IssueConnection;
  allowed: ReadonlyMap<string, ToolSpec>;
  strict: boolean;
  signal: AbortSignal;
  check: () => Promise<void>;
  audit: IssueReadAudit;
  invoke: (name: string, args: Parameters<IssueToolCall>[1], admit: ModuleReadAdmit) => Promise<ModuleToolResult>;
  tooLarge: () => Error;
}

/** Tool lookup, argument checks and the permission check run before every provider call; the audit around it. */
function issueReader({ connection, allowed, strict, signal, check, audit, invoke, tooLarge }: ReaderContext) {
  const supports: IssueReader["supports"] = (name, property, type) => {
    const accepted = argumentType(allowed.get(name), property);

    return accepted === type || (type === "number" && accepted === "integer");
  };

  const call: IssueToolCall = async (name, args) => {
    const tool = allowed.get(name);

    if (!tool || (strict && !acceptsArguments(tool, args))) throw new IssueToolUnavailable();

    // The live descriptor, grant and revision decide once the call holds its permit.
    const admit: ModuleReadAdmit = async (current) => {
      if (strict && !acceptsArguments(current, args)) throw new IssueToolUnavailable();
      await check();
      signal.throwIfAborted();
    };

    const result = await auditedCall(name, audit, admit, (admitted) => invoke(name, args, admitted)).catch((error) => {
      throw error instanceof ModuleReadToolMissing ? new IssueToolUnavailable() : error;
    });

    const json = JSON.stringify(result);

    if (Buffer.byteLength(json) > 1_000_000) throw tooLarge();
    const safe = redactConnector(json, connection.value);

    return safe === json ? result : CompatibilityCallToolResultSchema.parse(JSON.parse(safe));
  };

  return { call, supports, has: (name: string) => allowed.has(name) } satisfies IssueReader;
}

/** One connection per read for issue search and mentions, which keep their existing inputs. */
async function withOneShotReader<A>(
  connection: IssueConnection,
  signal: AbortSignal,
  check: () => Promise<void>,
  audit: IssueReadAudit,
  use: (reader: IssueReader) => Promise<A>,
): Promise<A> {
  const sizeLimit = new AbortController();
  const active = AbortSignal.any([signal, sizeLimit.signal]);

  const result = await withMcp(
    connection.server,
    active,
    async (client, classify) => {
      const allowed = readableTools(await listMcpTools(client, connection.server, active));

      const invoke: ReaderContext["invoke"] = async (name, args, admit) => {
        const tool = allowed.get(name);

        if (!tool) throw new IssueToolUnavailable();
        await admit(tool);

        return client.callTool({ name, arguments: args }, undefined, { signal: active }).catch((error) => {
          throw classify(error);
        });
      };

      const reader = issueReader({
        connection,
        allowed,
        strict: false,
        signal: active,
        check,
        audit,
        invoke,
        tooLarge: () => new IssueToolUnavailable(),
      });

      return use(reader).then(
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

/**
 * Owner list reads verify every dispatched argument against the live catalogue of a session shared by
 * the reads of one collection run. Search keeps its existing inputs and connection per read (`strict=false`).
 */
export async function withIssueReader<A>(
  connection: IssueConnection,
  signal: AbortSignal,
  check: () => Promise<void>,
  audit: IssueReadAudit,
  use: (reader: IssueReader) => Promise<A>,
  strict = true,
  options: IssueReadOptions = {},
): Promise<A> {
  await check();

  if (!strict) return withOneShotReader(connection, signal, check, audit, use);

  const { row, server } = connection;
  const identity = { owner: row.owner_user_id, accountId: row.id, revision: String(row.revision), scope: "issues" };

  return (options.sessions ?? moduleReadSessions).use(
    identity,
    server,
    options.run ?? signal,
    signal,
    async (lease) => {
      const allowed = readableTools((await lease.tools(signal)).values());

      return use(
        issueReader({
          connection,
          allowed,
          strict,
          signal,
          check,
          audit,
          invoke: (name, args, admit) => lease.call(name, args, signal, admit),
          tooLarge: () => new ModuleReadTooLarge(),
        }),
      );
    },
  );
}
