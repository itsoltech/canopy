import { Effect, Schema } from "effect";
import { Invalid } from "../../store/store.ts";
import { botConfiguration, BotStore } from "../store.ts";
import { coreState } from "../../core/core-context.ts";
import { define, object, str, type ToolContext, type ToolResult } from "./shared.ts";

export const BOT_FILE_TOOLS = [
  "list_files",
  "read_file",
  "write_file",
  "delete_file",
  "download_file",
  "send_attachment",
];

export async function botFileCommand(ctx: ToolContext, operation: string) {
  const result = await botFileResponse(ctx, operation);

  return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(result.resultJson);
}

export async function botFileResponse(ctx: ToolContext, operation: string, offset = 0n) {
  return sendBotFile(ctx, operation, await botFileConnection(ctx, operation), offset);
}

function botFileWorker(ctx: ToolContext) {
  return ctx.core[coreState].actions.run(
    BotStore.use((store) =>
      Effect.gen(function* () {
        const owner = ctx.options.userId;
        const bot = yield* store.owned(owner, ctx.turn.bot_id);

        if (botConfiguration(bot).files === false || ctx.turn.handoff_configuration)
          return yield* Effect.fail(new Invalid("Files are disabled for this bot. Enable Files in bot settings."));

        const job = yield* store.harnessTurn(ctx.turn.id);

        if (!job || !(yield* store.harnessAuthorized(owner, job.worker_id, ctx.turn.bot_id, ctx.turn.id)))
          return yield* Effect.fail(new Invalid("This bot turn is no longer active."));

        return job.worker_id;
      }),
    ),
  );
}

async function botFileConnection(ctx: ToolContext, operation: string) {
  const workerId = await botFileWorker(ctx);
  const connection = ctx.core.link.connections.get(workerId);

  if (!connection?.isOpen || !connection.hello.capabilities.includes("bot_workspace_v1"))
    throw new Invalid("Update the bot's worker to use files, then retry.");

  if (
    ["download", "export", "release"].includes(operation) &&
    !connection.hello.capabilities.includes("bot_outgoing_files_v1")
  )
    throw new Invalid("Update the bot's worker to download and send files, then retry.");

  return connection;
}

async function sendBotFile(
  ctx: ToolContext,
  operation: string,
  connection: Awaited<ReturnType<typeof botFileConnection>>,
  offset = 0n,
) {
  const result = await connection.sendCommand({
    case: "botFile",
    value: {
      botId: ctx.turn.bot_id,
      turnId: ctx.turn.id,
      operation,
      path: ctx.optional("path"),
      text: ctx.optional("text"),
      url: ctx.optional("url"),
      filename: ctx.optional("filename"),
      exportId: ctx.call.id,
      offset,
    },
  });

  if (!result.ok || !result.botFile) throw new Invalid(result.errorMessage || "The file operation failed. Try again.");

  return result.botFile;
}

const execute =
  (operation: string) =>
  (ctx: ToolContext): Promise<ToolResult> =>
    ctx.core[coreState].actions.workerAction(
      ctx.options.userId,
      ctx.turn,
      ctx.call,
      () => botFileConnection(ctx, operation),
      async (connection, commit) => {
        const response = await sendBotFile(ctx, operation, connection);

        return commit(async () => {
          if ((await botFileWorker(ctx)) !== connection.workerId) throw new Invalid("This bot turn changed workers.");

          return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(response.resultJson);
        });
      },
    );

export const workspaceTools = [
  define(
    "delete_file",
    "Remove a file from this conversation workspace to free space. Delivered attachments stay in the conversation.",
    object({ path: str }, ["path"]),
    "Deleting a conversation file",
    execute("delete"),
  ),
  define(
    "list_files",
    "List files in this conversation's isolated workspace. No host filesystem access.",
    object({}),
    "Checking conversation files",
    execute("list"),
    "read",
  ),
  define(
    "read_file",
    "Read a UTF-8 file in this conversation workspace, up to 100,000 bytes. Use the filename from list_files, without folders.",
    object({ path: str }, ["path"]),
    "Reading a conversation file",
    execute("read"),
    "read",
  ),
  define(
    "write_file",
    "Create or replace a UTF-8 note in this conversation workspace. Use a filename such as note.md or note.txt, without folders. Up to 100,000 characters; files are not sent until send_attachment.",
    object({ path: str, text: str }, ["path", "text"]),
    "Writing a conversation file",
    execute("write"),
  ),
];
