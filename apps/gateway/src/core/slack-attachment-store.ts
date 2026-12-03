import { runDatabase } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { InputAttachmentSchema } from "@canopy/contracts";
import type { Effect } from "effect";
import type { PreparedAttachment } from "../attachments/prepare.ts";
import type { BotTurn } from "../bots/types.ts";
import { ConnectorFailure, type ExecutionSource } from "../connectors/records.ts";
import { bindBotSlackFile, bindThreadSlackFile } from "../connectors/store-slack-attachments.ts";
import type { AttachmentRow } from "../store/attachments.ts";
import type { CoreRuntime, CoreServices } from "./core-context.ts";

export function slackInputAttachment(row: AttachmentRow, path = "") {
  return create(InputAttachmentSchema, {
    attachmentId: row.id,
    name: row.name,
    mimeType: row.mime_type,
    sha256: row.sha256,
    kind: row.kind,
    sizeBytes: BigInt(row.size_bytes),
    path,
  });
}

/** Imports immutable blobs through the usual attachment store, fencing the durable conversation before binding. */
export function bindBotSlackAttachment<E>(
  runtime: CoreRuntime,
  userId: string,
  turn: BotTurn,
  fileId: string,
  prepared: PreparedAttachment,
  authorize?: Effect.Effect<void, E, CoreServices>,
): Promise<AttachmentRow> {
  return runDatabase(runtime, bindBotSlackFile(userId, turn, fileId, prepared, authorize));
}

export async function bindThreadSlackAttachment<E>(
  runtime: CoreRuntime,
  source: ExecutionSource,
  prepared: PreparedAttachment,
  authorize: Effect.Effect<void, E, CoreServices>,
) {
  const { threadId, turnId, workerId, userId } = source;

  if (!threadId || !turnId || !workerId) throw new ConnectorFailure("This Slack download requires an active thread.");

  const { row, path } = await runDatabase(
    runtime,
    bindThreadSlackFile({ threadId, turnId, workerId, userId }, prepared, authorize),
  );

  return slackInputAttachment(row, path);
}
