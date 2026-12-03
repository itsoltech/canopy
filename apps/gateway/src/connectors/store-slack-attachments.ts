import { rowLock } from "../store/storage-sql.ts";
import { attachmentPath } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { PreparedAttachment } from "../attachments/prepare.ts";
import { BotStore, botConfiguration } from "../bots/store.ts";
import type { BotTurn } from "../bots/types.ts";
import { inboundSlackTurnFiles } from "../messengers/store-inbound-files.ts";
import { AttachmentStore, attachmentFields, type AttachmentRow } from "../store/attachments.ts";
import { ConnectorFailure } from "./records.ts";

export interface ThreadSlackTarget {
  threadId: string;
  turnId: string;
  workerId: string;
  userId: string;
}

export function lockSlackBotConversation(sql: SqlClient.SqlClient, turn: BotTurn) {
  return turn.conversation_id
    ? sql`SELECT a.id FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id
        JOIN messenger_accounts a ON a.id=r.account_id WHERE c.id=${turn.conversation_id} ${rowLock(sql, sql`FOR SHARE OF r,a`)}`.pipe(
        Effect.asVoid,
      )
    : Effect.void;
}

/** Imports immutable blobs through the usual attachment store, fencing the durable conversation before binding. */
export function bindBotSlackFile<E, R>(
  userId: string,
  turn: BotTurn,
  fileId: string,
  prepared: PreparedAttachment,
  authorize?: Effect.Effect<void, E, R>,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* BotStore.use((s) => s.fenced(turn));
        const bot = yield* BotStore.use((s) => s.owned(userId, turn.bot_id));

        if (botConfiguration(bot).files === false)
          return yield* Effect.fail(new ConnectorFailure("Files are disabled for this bot."));

        if (authorize) yield* authorize;
        else {
          yield* lockSlackBotConversation(sql, turn);

          if (!(yield* inboundSlackTurnFiles(sql, userId, turn, fileId)).length)
            return yield* Effect.fail(
              new ConnectorFailure("The Slack file is no longer available in this conversation."),
            );
        }

        const existing = (yield* sql<AttachmentRow>`SELECT ${attachmentFields(sql)} FROM attachments a
          WHERE owner_user_id=${userId} AND bot_id=${turn.bot_id}
          AND bot_turn_id=${turn.id} AND slack_file_id=${fileId}`)[0];

        if (existing) return existing;
        const row = yield* AttachmentStore.use((s) => s.create({ ...prepared, ownerUserId: userId }));

        yield* sql`UPDATE attachments SET bot_id=${turn.bot_id},bot_turn_id=${turn.id},slack_file_id=${fileId}
          WHERE id=${row.id}`;

        return { ...row, bot_id: turn.bot_id, bot_turn_id: turn.id };
      }),
    );
  });
}

/** Binds a Slack download to the caller's running thread turn and returns its worker path. */
export function bindThreadSlackFile<E, R>(
  { threadId, turnId, workerId, userId }: ThreadSlackTarget,
  prepared: PreparedAttachment,
  authorize: Effect.Effect<void, E, R>,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const running = yield* sql`SELECT th.id FROM threads th JOIN turns tr ON tr.thread_id=th.id
          WHERE th.id=${threadId} AND tr.id=${turnId} AND th.worker_id=${workerId}
          AND th.owner_user_id=${userId} AND th.deleted_at IS NULL AND th.archived_at IS NULL
          AND th.rewind_pending_id IS NULL AND tr.rewind_id IS NULL AND tr.status='running' ${rowLock(sql, sql`FOR UPDATE OF th,tr`)}`;

        if (!running.length)
          return yield* Effect.fail(new ConnectorFailure("This Slack download requires an active thread."));
        yield* authorize;

        const { root, os } = yield* AttachmentStore.use((s) => s.workerRoot(workerId));

        if (!root) return yield* Effect.fail(new ConnectorFailure("Update this worker to download Slack files."));
        const row = yield* AttachmentStore.use((s) => s.create({ ...prepared, ownerUserId: userId }));

        yield* sql`UPDATE attachments SET thread_id=${threadId},turn_id=${turnId} WHERE id=${row.id}`;

        return { row, path: attachmentPath(root, os, threadId, row.id, row.name) };
      }),
    );
  });
}

/** The inbound Slack files of a bot turn, or one of them. */
export const slackTurnFiles = (userId: string, turn: BotTurn, fileId?: string) =>
  SqlClient.SqlClient.use((sql) => inboundSlackTurnFiles(sql, userId, turn, fileId));

/** Slack files this turn already imported, by Slack file id. */
export function importedSlackFiles(userId: string, turn: BotTurn) {
  return SqlClient.SqlClient.use((sql) =>
    sql<AttachmentRow & { slack_file_id: string }>`SELECT ${attachmentFields(sql)},a.slack_file_id FROM attachments a
            WHERE bot_turn_id=${turn.id} AND bot_id=${turn.bot_id}
              AND owner_user_id=${userId} AND slack_file_id IS NOT NULL`.pipe(
      Effect.map((rows) => new Map<string, AttachmentRow>(rows.map((row) => [row.slack_file_id, row]))),
    ),
  );
}
