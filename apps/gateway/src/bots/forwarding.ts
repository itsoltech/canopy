import { Option, Schema } from "effect";
import { splitId } from "@canopy/domain/computers";
import { formatSize, type JsonObject } from "@canopy/domain";
import { Invalid } from "../store/store.ts";
import type { AttachmentRow } from "../store/attachments.ts";
import type { BotPlatformHost } from "./ports.ts";
import type { BotTurn } from "./types.ts";

export function forwardingIds(args: JsonObject): readonly string[] {
  return Option.getOrThrowWith(
    Schema.decodeUnknownOption(Schema.Array(Schema.String.check(Schema.isUUID())))(args["attachment_ids"] ?? []),
    () => new Invalid("Invalid attachment ids. Use list_attachments to choose files from this conversation."),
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

export async function forwardingApproval(
  host: Pick<BotPlatformHost, "conversationFiles">,
  turn: BotTurn,
  ids: readonly string[],
  prompt: string,
) {
  if (!ids.length) return undefined;
  const files = await host.conversationFiles(turn, ids);

  return fileApprovalPrompt(prompt, files);
}

export function fileApprovalPrompt(prompt: string, files: readonly AttachmentRow[]) {
  return {
    prompt: `${prompt}\nFiles:\n${files.map((f) => `- ${f.name} (${f.mime_type}, ${formatSize(Number(f.size_bytes))})`).join("\n")}`,
  };
}
