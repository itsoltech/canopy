import { databaseNow } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { lockChannelAccount } from "../messengers/conversation-access.ts";
import { requireMessagingTurn } from "../messengers/messaging-turn.ts";
import { ownerNoticeLabel } from "../messengers/store-activity.ts";
import type { AttachmentRow } from "../store/attachments.ts";
import { Invalid } from "../store/errors.ts";
import { storedBotImage } from "./attachments.ts";
import { BotStore } from "./store.ts";
import { copyBotFile } from "./store-files.ts";
import type { BotTurn } from "./types.ts";

/** The messenger label of a running turn's owner notice; null for a background routine. */
export function ownerMessageSource(owner: string, turn: BotTurn, files: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [source] = yield* sql<{
      routine_id: string | null;
      conversation_id: string | null;
      files_enabled: boolean;
    }>`SELECT
      t.routine_id,t.conversation_id,COALESCE(CAST(b.configuration->'files' AS TEXT),'') NOT IN ('false','"false"') AS files_enabled
      FROM bot_turns t JOIN bots b ON b.id=t.bot_id WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id}
        AND b.owner_user_id=${owner} AND t.status='running' AND t.lease_token=${turn.lease_token}
        AND t.lease_until>${databaseNow(sql)}`;

    if (source?.conversation_id) {
      yield* lockChannelAccount(sql, source.conversation_id);
      yield* requireMessagingTurn(sql, owner, turn);

      if (files && !source.files_enabled) return yield* Effect.fail(new Invalid("Files are disabled for this bot."));

      return yield* ownerNoticeLabel(sql, turn.id);
    }

    if (!source?.routine_id) return yield* Effect.fail(new Invalid("Reply normally to the owner in Canopy."));

    if (files) return yield* Effect.fail(new Invalid("Background notifications can send text only."));

    return null;
  });
}

/** A message to the owner's chat with its own copies of the chosen files. */
export function insertOwnerMessage(
  turn: BotTurn,
  callId: string,
  text: string,
  files: readonly AttachmentRow[],
  label: string | null,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const copies = yield* Effect.forEach(files, (file) => copyBotFile(sql, file, turn));
    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text,attachments,messenger_label)
          VALUES (${Bun.randomUUIDv7()},${turn.bot_id},${turn.id},${`user:${callId}`},${turn.bot_id},'user','message',
            ${text},${JSON.stringify(copies.map(storedBotImage))},${label})`;
    yield* BotStore.use((s) => s.changed(turn.bot_id));
  });
}

/** An upload or copy without an owner binds to the sending turn. */
export const bindBotAttachment = (owner: string, turn: BotTurn, id: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql`UPDATE attachments SET bot_id=${turn.bot_id}, bot_turn_id=${turn.id}
          WHERE id=${id} AND owner_user_id=${owner} AND bot_id IS NULL AND thread_id IS NULL`,
  );

interface SentAttachment {
  attachment_id: string;
  name: string;
  size_bytes: number;
  mime_type: string;
  conversation_id?: string | null | undefined;
}

function auditSentAttachment(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: BotTurn,
  callId: string,
  details: SentAttachment,
) {
  return sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
        VALUES (${callId},${owner},'bot.send_attachment','bot',${turn.bot_id},${JSON.stringify(details)})
        ON CONFLICT(id) DO NOTHING`;
}

function sentDetails(row: AttachmentRow): SentAttachment {
  return { attachment_id: row.id, name: row.name, size_bytes: Number(row.size_bytes), mime_type: row.mime_type };
}

/** A file queued for an external reply is audited with its conversation. */
export const auditQueuedAttachment = (owner: string, turn: BotTurn, callId: string, row: AttachmentRow) =>
  SqlClient.SqlClient.use((sql) =>
    auditSentAttachment(sql, owner, turn, callId, { ...sentDetails(row), conversation_id: turn.conversation_id }),
  );

/** A file sent to the owner's chat, with its caption and audit entry. */
export function insertAttachmentMessage(
  owner: string,
  turn: BotTurn,
  callId: string,
  caption: string,
  row: AttachmentRow,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text,attachments)
        VALUES (${Bun.randomUUIDv7()},${turn.bot_id},${turn.id},${`attachment:${callId}`},${turn.bot_id},'user','message',${caption},${JSON.stringify([storedBotImage(row)])})
        ON CONFLICT(turn_id,message_key) DO NOTHING`;
    yield* auditSentAttachment(sql, owner, turn, callId, sentDetails(row));
    yield* BotStore.use((s) => s.changed(turn.bot_id));
  });
}
