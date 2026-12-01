import { databaseNow } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { storedBotImage } from "../bots/attachments.ts";
import { BotStore } from "../bots/store.ts";
import type { ToolContext } from "../bots/tools/shared.ts";
import { lockChannelAccount } from "../messengers/conversation-access.ts";
import { requireMessagingTurn } from "../messengers/messaging-turn.ts";
import { ownerNoticeLabel } from "../messengers/store-activity.ts";
import { Invalid } from "../store/errors.ts";
import { conversationFiles, forwardingIds } from "./bot-files.ts";
import { copyBotFile } from "./bot-share-file.ts";
import { coreState } from "./core-context.ts";

function messageSource(sql: SqlClient.SqlClient, ctx: ToolContext, files: boolean) {
  return Effect.gen(function* () {
    const { turn } = ctx;
    const owner = ctx.options.userId;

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

/** The Canopy message, its independent file references and the tool result commit together. */
export function messageBotOwner(ctx: ToolContext) {
  return ctx.action(async () => {
    const ids = forwardingIds(ctx.args);
    const text = ctx.optional("text").trim();

    if (!text && !ids.length) throw new Invalid("Provide text or choose a file from list_attachments.");
    const { turn, call } = ctx;
    const actions = ctx.core[coreState].actions;
    const label = await actions.run(SqlClient.SqlClient.use((sql) => messageSource(sql, ctx, ids.length > 0)));
    const files = ids.length ? await conversationFiles(ctx.core, turn, ids) : [];
    await actions.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const copies = yield* Effect.forEach(files, (file) => copyBotFile(sql, file, turn));
        yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text,attachments,messenger_label)
          VALUES (${Bun.randomUUIDv7()},${turn.bot_id},${turn.id},${`user:${call.id}`},${turn.bot_id},'user','message',
            ${text},${JSON.stringify(copies.map(storedBotImage))},${label})`;
        yield* BotStore.use((s) => s.changed(turn.bot_id));
      }),
    );

    return { delivered: true };
  });
}
