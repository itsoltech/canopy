import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { sharedBotFiles } from "../../core/bot-share-file.ts";
import { messengerAdapter } from "../../messengers/adapters.ts";
import { MAX_REPLY_BYTES, MAX_REPLY_FILES, type MessengerProvider } from "../../messengers/provider.ts";
import { AttachmentStore, type AttachmentRow } from "../../store/attachments.ts";
import { Invalid } from "../../store/errors.ts";
import { botAttachmentLimits } from "../attachments.ts";
import type { ToolContext } from "./shared.ts";

/** Recheck the bot's Files setting, the owner's limits and each original file before sharing anything. */
export function postFileRows(
  sql: SqlClient.SqlClient,
  c: ToolContext,
  provider: MessengerProvider,
  ids: readonly string[],
) {
  return Effect.gen(function* () {
    if (!ids.length) return [];

    const owner = c.options.userId;

    const enabled = yield* sql`SELECT id FROM bots WHERE id=${c.turn.bot_id} AND owner_user_id=${owner}
      AND COALESCE(CAST(configuration->'files' AS TEXT),'') NOT IN ('false','"false"')`;

    if (!enabled.length)
      return yield* Effect.fail(new Invalid("Enable Files for this bot before sending attachments."));

    const limits = yield* botAttachmentLimits(sql, owner, c.options.attachmentLimits);
    const providerLimit = messengerAdapter(provider).maxFileBytes;

    const maxTotal = Math.min(
      limits.maxMessageBytes,
      MAX_REPLY_BYTES,
      provider === "discord" ? providerLimit : Infinity,
    );

    const files = yield* sharedBotFiles(sql, owner, c.turn, ids);

    if (
      files.length > Math.min(limits.maxFiles, MAX_REPLY_FILES) ||
      files.some((file) => Number(file.size_bytes) > Math.min(limits.maxFileBytes, providerLimit)) ||
      files.reduce((total, file) => total + Number(file.size_bytes), 0) > maxTotal
    )
      return yield* Effect.fail(new Invalid("These files exceed the attachment limits. Send fewer or smaller files."));

    return files;
  });
}

/** Read the immutable bytes before the final (short) admission transaction. */
export function readPostFiles(rows: readonly AttachmentRow[]) {
  return Effect.gen(function* () {
    const store = yield* AttachmentStore;

    return yield* Effect.forEach(rows, (row) =>
      Effect.gen(function* () {
        const expected = Number(row.size_bytes);
        const { data, totalSize } = yield* store.blob(row.sha256, expected + 1);

        if (data.length !== expected || totalSize !== BigInt(expected))
          return yield* Effect.fail(new Invalid("The stored file is incomplete. Share the file again."));

        return { name: row.name, mimeType: row.mime_type, data };
      }),
    );
  });
}
