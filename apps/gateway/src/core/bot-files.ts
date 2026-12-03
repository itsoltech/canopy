import { Effect, Option, Schema } from "effect";
import { splitId } from "@canopy/domain/computers";
import { formatSize, type JsonObject } from "@canopy/domain";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import { conversationFileRows, copyBotFiles, insertBotEvent } from "../bots/store-files.ts";
import { Invalid } from "../store/store.ts";
import type { AttachmentRow } from "../store/attachments.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";

export function forwardingIds(args: JsonObject): readonly string[] {
  return Option.getOrThrowWith(
    Schema.decodeUnknownOption(Schema.Array(Schema.String.check(Schema.isUUID())))(args["attachment_ids"] ?? []),
    () => new Invalid("Invalid attachment ids. Use list_attachments to choose files from this conversation."),
  );
}

/** Listing and forwarding share admission checks for sent files and source-scoped connector downloads. */
export async function conversationFiles(core: GatewayCore, turn: BotTurn, ids?: readonly string[]) {
  const owner = core[coreState].options.userId;

  return core[coreState].actions.run(
    Effect.gen(function* () {
      const rows = yield* conversationFileRows(owner, turn);

      if (ids === undefined) return rows;
      const byId = new Map(rows.map((r) => [r.id, r]));

      if (new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id)))
        return yield* Effect.fail(
          new Invalid("A file is unavailable in this conversation. Use list_attachments to choose files."),
        );
      const selected = ids.map((id) => byId.get(id)!);
      const limits = yield* Effect.promise(() => core.attachmentLimits);

      if (
        ids.length > limits.maxFiles ||
        selected.some((r) => Number(r.size_bytes) > limits.maxFileBytes) ||
        selected.reduce((total, r) => total + Number(r.size_bytes), 0) > limits.maxMessageBytes
      )
        return yield* Effect.fail(
          new Invalid("These files exceed the attachment limits. Send fewer or smaller files."),
        );

      return selected;
    }),
  );
}

export function localForwardTarget(args: JsonObject, ids: readonly string[]) {
  if (
    ids.length &&
    [args["thread_id"], args["project_id"], args["workspace_id"]].some(
      (id) => Schema.is(Schema.String)(id) && splitId(id).node,
    )
  )
    throw new Invalid("Files cannot be forwarded to another computer. Choose a thread on this bot's computer.");
}

/** Called inside botAction: new references share the original immutable blobs and roll back with the action. */
export async function copyConversationFiles(core: GatewayCore, turn: BotTurn, call: StoredCall) {
  const ids = forwardingIds(call.arguments);
  localForwardTarget(call.arguments, ids);

  if (!ids.length) return [];
  const files = await conversationFiles(core, turn, ids);

  const copies = await core[coreState].actions.run(copyBotFiles(files));

  return copies.map((file) => file.id);
}

export async function forwardedNotice(core: GatewayCore, turn: BotTurn, call: StoredCall, title: string) {
  const ids = forwardingIds(call.arguments);

  if (!ids.length) return;
  const files = await conversationFiles(core, turn, ids);
  const text = `Sent ${files.map((f) => f.name).join(", ")} to “${title || "Thread"}”`;

  await core[coreState].actions.run(insertBotEvent(turn, `files:${call.id}`, text));
}

export async function forwardingApproval(core: GatewayCore, turn: BotTurn, ids: readonly string[], prompt: string) {
  if (!ids.length) return undefined;
  const files = await conversationFiles(core, turn, ids);

  return fileApprovalPrompt(prompt, files);
}

export function fileApprovalPrompt(prompt: string, files: readonly AttachmentRow[]) {
  return {
    prompt: `${prompt}\nFiles:\n${files.map((f) => `- ${f.name} (${f.mime_type}, ${formatSize(Number(f.size_bytes))})`).join("\n")}`,
  };
}
