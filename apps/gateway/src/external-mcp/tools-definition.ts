import {
  create,
  fromJson,
  toJson,
  type DescMessage,
  type DescMethodServerStreaming,
  type DescMethodUnary,
  type JsonObject,
  type Message,
  type MessageShape,
} from "@bufbuild/protobuf";
import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import { ToolSchema, type CallToolRequest, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import type { WebhookAccess } from "./webhooks/service.ts";
import { isJsonObject, type JsonObject as ToolResult } from "@canopy/domain";

type ToolMethod = DescMethodUnary | DescMethodServerStreaming;

type ToolArguments = NonNullable<CallToolRequest["params"]["arguments"]>;

type JsonInput = Schema.Top & { readonly Type: JsonObject };

export interface CanopyTool {
  definition: Tool;
  method: ToolMethod | undefined;
  run(input: ToolArguments, transport: Transport, signal: AbortSignal, webhooks: WebhookAccess): Promise<ToolResult>;
}

export class ToolInputError extends Error {}

const parseOptions = { onExcessProperty: "error" } as const;
const rpcTimeoutMs = 60_000;

export const optional = Schema.optionalKey;

export const nonBlank = (max: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(max));

export const positiveInt = (max: number) => Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: max }));

export const identifier = nonBlank(1_024);

export const name = nonBlank(256);

export const clientRequestId = nonBlank(128).annotate({
  description: "Use a fresh ID for a new action. Reuse it if retrying the same action.",
});

export const prompt = Schema.String.check(Schema.isPattern(/^(?!\s*!)\s*\S/), Schema.isMaxLength(32_000)).annotate({
  description:
    "Plain text for the agent. A leading exclamation mark invokes direct shell mode and is unavailable here.",
});

export const provider = Schema.Literals([
  "PROVIDER_CLAUDE",
  "PROVIDER_CODEX",
  "PROVIDER_GROK",
  "PROVIDER_ANTIGRAVITY",
  "PROVIDER_ACP",
]);

export const permissionMode = Schema.Literals([
  "PERMISSION_MODE_READ_ONLY",
  "PERMISSION_MODE_ASK",
  "PERMISSION_MODE_ACCEPT_EDITS",
  "PERMISSION_MODE_FULL_AUTO",
  "PERMISSION_MODE_FULL_ACCESS",
]);

export const byThread = Schema.Struct({ threadId: identifier });

export const pageFields = {
  offset: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 }))).annotate({
    description: "Use nextOffset from the previous page with the same filters.",
  }),
  limit: optional(positiveInt(100)).annotate({ description: "Maximum results per page. Defaults to 50." }),
};

interface Page {
  offset?: number;
  limit?: number;
}

export function listPage<T>(field: string, rows: readonly T[], page: Page, view: (row: T) => JsonObject): JsonObject {
  const offset = page.offset ?? 0;
  const end = offset + (page.limit ?? 50);

  return {
    [field]: rows.slice(offset, end).map(view),
    ...(rows.length > end && { nextOffset: end }),
  };
}

export const emptyRequest = () => ({});

export function messagePreview(text: string, upstreamPreview = false) {
  const maxLength = 1_024;

  return { text: text.slice(0, maxLength), textTruncated: upstreamPreview || text.length > maxLength };
}

function request<I extends DescMessage>(schema: I, input: JsonObject): MessageShape<I> {
  try {
    return fromJson(schema, input);
  } catch {
    throw new ToolInputError("Check timestamps and other argument formats against the tool input schema.");
  }
}

export function tool<S extends Schema.Top>(
  name: string,
  description: string,
  method: ToolMethod | undefined,
  input: S & { readonly DecodingServices: never },
  execute: (args: S["Type"], transport: Transport, signal: AbortSignal, webhooks: WebhookAccess) => Promise<ToolResult>,
  annotations: NonNullable<Tool["annotations"]>,
): CanopyTool {
  const { schema, definitions } = Schema.toJsonSchemaDocument(input, parseOptions);

  const inputSchema = ToolSchema.shape.inputSchema.parse({
    ...schema,
    $defs: definitions,
    additionalProperties: false,
  });

  const parse = Schema.decodeUnknownOption(input, parseOptions);

  return {
    definition: { name, description, inputSchema, annotations },
    method,
    async run(value, transport, signal, webhooks) {
      const decoded = parse(value);

      if (Option.isNone(decoded))
        throw new ToolInputError("Check required arguments, values and field names against the tool input schema.");

      signal.throwIfAborted();

      return execute(decoded.value, transport, signal, webhooks);
    },
  };
}

export function unaryTool<S extends JsonInput, I extends DescMessage, O extends DescMessage>(
  name: string,
  description: string,
  method: DescMethodUnary<I, O>,
  input: S & { readonly DecodingServices: never },
  view: (message: MessageShape<O>, args: S["Type"]) => JsonObject,
  annotations: NonNullable<Tool["annotations"]>,
  prepare: (args: S["Type"]) => JsonObject = (args) => args,
): CanopyTool {
  return tool(
    name,
    description,
    method,
    input,
    async (args, transport, signal) => {
      const result = await transport.unary(
        method,
        signal,
        rpcTimeoutMs,
        undefined,
        request(method.input, prepare(args)),
      );

      return view(result.message, args);
    },
    annotations,
  );
}

export function snapshotTool<S extends JsonInput, I extends DescMessage, O extends DescMessage>(
  name: string,
  description: string,
  method: DescMethodServerStreaming<I, O>,
  input: S & { readonly DecodingServices: never },
  prepare: (args: S["Type"]) => JsonObject,
  view: (message: MessageShape<O>, args: S["Type"]) => JsonObject | undefined,
): CanopyTool {
  return tool(
    name,
    description,
    method,
    input,
    async (args, transport, signal) => {
      const close = new AbortController();
      const parameters = request(method.input, prepare(args));

      async function* inputMessage() {
        yield parameters;
      }

      try {
        const response = await transport.stream(
          method,
          AbortSignal.any([signal, close.signal]),
          rpcTimeoutMs,
          undefined,
          inputMessage(),
        );

        let snapshot: JsonObject | undefined;

        // The MCP bridge finishes the watch after its first snapshot. Read to the
        // end so the Connect router drains and closes the server-side iterator.
        for await (const message of response.message) snapshot ??= view(message, args);

        if (snapshot) return snapshot;

        throw new ConnectError("Snapshot unavailable", Code.Unavailable);
      } finally {
        close.abort();
      }
    },
    { readOnlyHint: true },
  );
}

/** Select fields before JSON serialization to keep newly added contract fields private by default. */
export function protoFields<D extends DescMessage, K extends Exclude<keyof MessageShape<D>, keyof Message>>(
  schema: D,
  message: MessageShape<D>,
  fields: readonly K[],
): JsonObject {
  const projection = create(schema);

  for (const field of fields) projection[field] = message[field];

  const json = toJson(schema, projection);

  if (!isJsonObject(json)) throw new Error("Expected an object from a Canopy message projection");

  return json;
}

export const success = () => ({ ok: true });

export const read = { readOnlyHint: true } as const;
export const write = { destructiveHint: false } as const;
export const idempotentWrite = { destructiveHint: false, idempotentHint: true } as const;
