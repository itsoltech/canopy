import { rowLock, uuidSet } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { botMemoryAccess, type BotMemoryAccess } from "./memory.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import type { BotTurn } from "./types.ts";
import { attachmentFields, type AttachmentRow } from "../store/attachments.ts";
import { Invalid } from "../store/errors.ts";
import { BotStore, botConfiguration } from "./store.ts";
import { availableBotFile } from "./file-access.ts";

export { availableBotFile } from "./file-access.ts";

type LiveFileTurn = Pick<BotTurn, "id" | "bot_id" | "lease_token">;

/** Shared turns see earlier published files across verified sources. Other callers retain their scoped history. */
export function botFileTurns(sql: SqlClient.SqlClient, shared: boolean, scopedHistory: Statement.Fragment) {
  const history = shared
    ? sql`${sharedBotTurn(sql)} AND ${resetConversationScope(sql, sql`current_turn.conversation_id`)}`
    : scopedHistory;

  return sql`(t.id=current_turn.id OR ((t.created_at,t.id)<(current_turn.created_at,current_turn.id) AND ${history}))`;
}

export function sharedBotFiles(sql: SqlClient.SqlClient, owner: string, turn: BotTurn, ids: readonly string[]) {
  return Effect.gen(function* () {
    const access = yield* botMemoryAccess(sql, owner, turn);

    const shared = access.messagingTurn || access.ownerAccess;

    const scopedHistory = sql`${Boolean(access.conversationId)}
      AND t.conversation_id=current_turn.conversation_id
      AND t.slack_context_epoch IS NOT DISTINCT FROM current_turn.slack_context_epoch
      AND t.routine_id IS NOT DISTINCT FROM current_turn.routine_id
      AND t.exchange_id IS NULL AND t.reply_to_bot_id IS NULL AND t.remote_recipient_ref IS NULL`;

    const rows =
      yield* sql<AttachmentRow>`SELECT ${attachmentFields(sql)} FROM attachments a JOIN bot_turns t ON t.id=a.bot_turn_id
      JOIN bot_turns current_turn ON current_turn.id=${turn.id} AND current_turn.bot_id=t.bot_id
      WHERE a.id IN (${uuidSet(sql, ids)}) AND a.owner_user_id=${owner}
        AND a.bot_id=${turn.bot_id} AND a.bot_id=t.bot_id AND a.thread_id IS NULL
        AND ${botFileTurns(sql, shared, scopedHistory)} AND ${availableBotFile(sql, shared)}
      ${rowLock(sql, sql`FOR SHARE OF a`)}`;

    const files = new Map(rows.map((row) => [row.id, row]));
    const ordered: AttachmentRow[] = [];

    for (const id of ids) {
      const file = files.get(id.toLowerCase());

      if (!file) return yield* Effect.fail(new Invalid("This file is unavailable in the current conversation."));
      ordered.push(file);
    }

    return ordered;
  });
}

/** A new attachment references the same immutable blobs. Explicit bot messages bind it directly to their turn. */
export function copyBotFile(sql: SqlClient.SqlClient, file: AttachmentRow, turn?: Pick<BotTurn, "id" | "bot_id">) {
  return sql<AttachmentRow>`INSERT INTO attachments
    (id,owner_user_id,sha256,thumb_sha256,name,mime_type,kind,size_bytes,width,height,duration_ms,bot_id,bot_turn_id)
    SELECT ${Bun.randomUUIDv7()},owner_user_id,sha256,thumb_sha256,name,mime_type,kind,size_bytes,width,height,duration_ms,
      ${turn?.bot_id ?? null},${turn?.id ?? null}
    FROM attachments WHERE id=${file.id} AND bot_id=${file.bot_id} AND owner_user_id=${file.owner_user_id}
    RETURNING id,owner_user_id,sha256,thumb_sha256,name,mime_type,kind,CAST(size_bytes AS TEXT) AS size_bytes,
      width,height,duration_ms,thread_id,turn_id,bot_id,bot_turn_id`.pipe(
    Effect.flatMap(([copy]) =>
      copy ? Effect.succeed(copy) : Effect.fail(new Invalid("This file is unavailable in the current conversation.")),
    ),
  );
}

/** A file of the current conversation copied for a direct send, within the attachment size limit. */
export function copyConversationFile(owner: string, turn: BotTurn, id: string, maxBytes: number) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [file] = yield* sharedBotFiles(sql, owner, turn, [id]);

    if (!file) return yield* Effect.fail(new Invalid("This file is unavailable in the current conversation."));

    if (Number(file.size_bytes) > maxBytes)
      return yield* Effect.fail(new Invalid("This file exceeds the attachment size limit. Choose a smaller file."));

    return yield* copyBotFile(sql, file);
  });
}

/** Files the bot's current conversation may list or forward: sent files and source-scoped connector downloads. */
export function conversationFileRows(owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* BotStore.use((store) => store.owned(owner, turn.bot_id));

    const access = yield* botMemoryAccess(sql, owner, turn);

    return yield* visibleFileRows(sql, owner, turn, access, sql`true`);
  });
}

function visibleFileRows(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: LiveFileTurn,
  access: BotMemoryAccess,
  filter: Statement.Fragment,
) {
  const shared = access.messagingTurn || access.ownerAccess;
  const history = Boolean(access.conversationId) || (access.scopes.length > 0 && !access.trigger);
  const scopedHistory = sql`${history} AND t.conversation_id IS NOT DISTINCT FROM current_turn.conversation_id`;

  return sql<AttachmentRow>`SELECT ${attachmentFields(sql)} FROM attachments a JOIN bots b ON b.id=a.bot_id
      JOIN bot_turns t ON t.id=a.bot_turn_id AND t.bot_id=b.id
      JOIN bot_turns current_turn ON current_turn.id=${turn.id} AND current_turn.bot_id=t.bot_id
    WHERE a.owner_user_id=${owner} AND b.owner_user_id=${owner}
      AND b.id=${turn.bot_id} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND a.thread_id IS NULL AND ${botFileTurns(sql, shared, scopedHistory)}
      AND ${availableBotFile(sql, shared)} AND ${filter} ORDER BY a.id`;
}

/** Reopening rechecks the live turn and source before returning either metadata or bytes. */
export function readableBotAttachment(owner: string, turn: LiveFileTurn, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const access = yield* botMemoryAccess(sql, owner, turn);
    const bot = yield* BotStore.use((store) => store.owned(owner, turn.bot_id));
    const unavailable = new Invalid("This attachment is unavailable in the current conversation.");

    if ((!access.messagingTurn && !access.ownerAccess) || botConfiguration(bot).files === false)
      return yield* Effect.fail(unavailable);

    const [file] = yield* visibleFileRows(
      sql,
      owner,
      turn,
      access,
      sql`a.id=${id} AND (${access.ownerAccess} OR (
        t.conversation_id IS NOT DISTINCT FROM current_turn.conversation_id
        AND t.slack_context_epoch IS NOT DISTINCT FROM current_turn.slack_context_epoch))`,
    );

    return file ?? (yield* Effect.fail(unavailable));
  });
}

export const copyBotFiles = (files: readonly AttachmentRow[]) =>
  SqlClient.SqlClient.use((sql) => Effect.forEach(files, (file) => copyBotFile(sql, file)));

/** An event line in the bot's chat, written once per turn and key. */
export function insertBotEvent(turn: Pick<BotTurn, "id" | "bot_id">, key: string, text: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text)
      VALUES (${Bun.randomUUIDv7()}, ${turn.bot_id}, ${turn.id}, ${key}, ${turn.bot_id}, 'user', 'event', ${text})
      ON CONFLICT(turn_id, message_key) DO NOTHING`;
    yield* BotStore.use((s) => s.changed(turn.bot_id));
  });
}
