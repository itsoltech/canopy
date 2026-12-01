import { turnRows } from "../bots/storage.ts";
import { databaseNow } from "../store/storage-sql.ts";
import type { AttachmentLimits } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { sharedBotFiles } from "../core/bot-share-file.ts";
import { MAX_REPLY_BYTES } from "../messengers/provider.ts";
import { slackAdapter } from "../messengers/slack.ts";
import { AttachmentStore } from "../store/attachments.ts";
import { Invalid } from "../store/errors.ts";
import type { ExecutionSource } from "./records.ts";

/** Resolve immutable message files at dispatch, under the private bot turn that requested the post. */
export function slackPostFileRows(
  source: Pick<ExecutionSource, "botId" | "userId" | "turnId" | "botLease">,
  ids: readonly string[],
  limits: AttachmentLimits,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [turn] = yield* sql<BotTurn>`SELECT t.* FROM bot_turns t JOIN bots b ON b.id=t.bot_id
      WHERE t.id=${source.turnId ?? null} AND t.bot_id=${source.botId ?? null}
        AND b.owner_user_id=${source.userId} AND COALESCE(CAST(b.configuration->'files' AS TEXT),'') NOT IN ('false','"false"')
        AND t.conversation_id IS NULL AND t.exchange_id IS NULL AND t.reply_to_bot_id IS NULL
        AND t.remote_recipient_ref IS NULL AND t.status='running' AND t.lease_token=${source.botLease ?? null}
        AND t.lease_until>${databaseNow(sql)}`.pipe(turnRows(sql));

    if (!turn)
      return yield* Effect.fail(new Invalid("Sending Slack files requires an active bot turn with Files enabled."));

    const rows = yield* sharedBotFiles(sql, source.userId, turn, ids);

    if (
      rows.length > limits.maxFiles ||
      rows.some((row) => Number(row.size_bytes) > Math.min(limits.maxFileBytes, slackAdapter.maxFileBytes)) ||
      rows.reduce((sum, row) => sum + Number(row.size_bytes), 0) > Math.min(limits.maxMessageBytes, MAX_REPLY_BYTES)
    )
      return yield* Effect.fail(new Invalid("These files exceed the attachment limits. Send fewer or smaller files."));

    return rows;
  });
}

export function slackPostFiles(source: ExecutionSource, ids: readonly string[], limits: AttachmentLimits) {
  return Effect.gen(function* () {
    const rows = yield* slackPostFileRows(source, ids, limits);
    const store = yield* AttachmentStore;

    return yield* Effect.forEach(rows, (row) =>
      store.blob(row.sha256).pipe(Effect.map(({ data }) => ({ name: row.name, mimeType: row.mime_type, data }))),
    );
  });
}
