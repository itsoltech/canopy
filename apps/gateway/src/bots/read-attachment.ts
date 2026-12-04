import { create, fromJsonString, toJson } from "@bufbuild/protobuf";
import { InputAttachmentSchema } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { Invalid } from "../store/errors.ts";
import { runDatabase } from "../database-runner.ts";
import { readableBotAttachment } from "./store-files.ts";
import type { ToolContext } from "./tools/shared.ts";
import type { ToolResult } from "./types.ts";

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const readResult = Schema.decodeUnknownOption(Schema.Struct({ canopy_attachment: Schema.JsonObject }));

export async function readBotAttachment({ options, string, turn }: ToolContext): Promise<ToolResult> {
  const id = string("attachment_id", 36);

  if (!isUuid(id)) throw new Invalid("Use an attachment ID from a message or list_attachments.");

  const row = await runDatabase(options.runtime, readableBotAttachment(options.userId, turn, id.toLowerCase()));

  const attachment = create(InputAttachmentSchema, {
    attachmentId: row.id,
    name: row.name,
    mimeType: row.mime_type,
    kind: row.kind,
    sizeBytes: BigInt(row.size_bytes),
    sha256: row.sha256,
  });

  return { canopy_attachment: toJson(InputAttachmentSchema, attachment) };
}

/** Project only the platform tool's gateway-generated result as a worker attachment reference. */
export function readBotAttachmentResult(result: ToolResult) {
  const payload = Option.getOrUndefined(readResult(result));

  return payload && fromJsonString(InputAttachmentSchema, JSON.stringify(payload.canopy_attachment));
}
