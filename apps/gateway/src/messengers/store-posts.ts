import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { ownerBotInput } from "./owner-input.ts";
import { sharedBotTurn, resetPrivateMessageFloor } from "./shared-origin.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import { applyPostEdit, readPostTasks, renderPost, type PostContent, type PostEdit } from "./post-content.ts";
import type { MessengerProvider } from "./provider.ts";

type Author = { botId: string; turnId: string } | { threadId: string };

export type PostScope = Author & {
  owner: string;
  accountId: string;
  provider: MessengerProvider;
  connectorId?: string;
};

export function savePost(
  sql: SqlClient.SqlClient,
  target: {
    owner: string;
    accountId: string;
    channelId: string;
    messageId: string;
    callId: string;
    connector: boolean;
  },
  content: PostContent,
) {
  return sql`INSERT INTO messenger_posts(owner_user_id,account_id,channel_id,message_id,bot_call_id,connector_execution_id,body,tasks)
    VALUES(${target.owner},${target.accountId},${target.channelId},${target.messageId},
      ${target.connector ? null : target.callId},${target.connector ? target.callId : null},${content.body},${JSON.stringify(content.tasks)})
    ON CONFLICT DO NOTHING`;
}

function postAuthor(sql: SqlClient.SqlClient, scope: PostScope) {
  const connector = scope.connectorId
    ? sql`a.connector_account_id=${scope.connectorId} AND EXISTS (
        SELECT 1 FROM connector_executions e WHERE e.id=p.connector_execution_id AND e.account_id=a.connector_account_id
          AND e.owner_user_id=p.owner_user_id AND e.status='completed'
          AND ${"threadId" in scope ? sql`e.thread_id=${scope.threadId}` : sql`e.bot_id=${scope.botId}`})`
    : sql`p.bot_call_id IS NOT NULL`;

  if ("threadId" in scope) return scope.connectorId ? connector : sql`false`;

  // Even two bots using the same installed app cannot edit each other's posts.
  // An external run never inherits the authority of a private chat or another conversation.
  return sql`${connector} AND EXISTS (
    SELECT 1 FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
      JOIN bots b ON b.id=t.bot_id AND b.owner_user_id=p.owner_user_id
      JOIN bot_turns head ON head.id=${scope.turnId} AND head.bot_id=t.bot_id
      LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='input'
    WHERE c.id=coalesce(p.bot_call_id,p.connector_execution_id) AND t.bot_id=${scope.botId}
      AND c.status='completed' AND NOT coalesce(c.tool->>'sourceSlackReply',0)
      AND t.conversation_id IS head.conversation_id AND t.slack_context_epoch IS head.slack_context_epoch
      AND (t.id=head.id OR (t.routine_id IS NOT NULL AND (t.routine_id=head.routine_id OR EXISTS (
        SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id WHERE t.id=head.id AND ${ownerBotInput(sql)})))
        OR ((t.conversation_id IS NOT NULL OR (head.exchange_id IS NULL AND head.reply_to_bot_id IS NULL
          AND head.remote_recipient_ref IS NULL AND head.routine_id IS NULL AND ${resetPrivateMessageFloor(sql, scope.botId)}))
          AND ${sharedBotTurn(sql)})))`;
}

interface SavedPost {
  account: string;
  body: string;
  tasks: string;
  version: number;
  pending_edit: string | null;
  source_id: string;
}

function editablePost(sql: SqlClient.SqlClient, scope: PostScope, edit: PostEdit) {
  return sql`FROM messenger_posts p JOIN messenger_accounts a ON a.id=p.account_id AND a.owner_user_id=p.owner_user_id
      WHERE p.owner_user_id=${scope.owner} AND p.account_id=${scope.accountId}
        AND p.channel_id=${edit.channel} AND p.message_id=${edit.message_id}
        AND a.enabled AND a.deleted_at IS NULL AND a.provider=${scope.provider} AND ${linkedMessengerActive(sql)}
        AND ${postAuthor(sql, scope)}`;
}

export function preparePostEdit(sql: SqlClient.SqlClient, scope: PostScope, edit: PostEdit) {
  return Effect.gen(function* () {
    const [post] = yield* sql<SavedPost>`SELECT a.name AS account,p.body,p.tasks,p.version,p.pending_edit,
        coalesce(p.bot_call_id,p.connector_execution_id) AS source_id ${editablePost(sql, scope, edit)}`;

    if (!post) return yield* Effect.fail(new Invalid("Choose a confirmed text post from this conversation."));

    if (post.pending_edit)
      return yield* Effect.fail(
        new Invalid("An edit is pending or unconfirmed. Check the conversation before continuing."),
      );

    if (post.version !== edit.expected_version)
      return yield* Effect.fail(new Invalid(`The message changed. Review version ${post.version} before editing.`));

    const previous = { body: post.body, tasks: readPostTasks(post.tasks) };

    const next = yield* Effect.try({
      try: () => applyPostEdit(scope.provider, previous, edit),
      catch: (error) => (error instanceof Invalid ? error : new Invalid("Check the proposed edit.")),
    });

    return {
      ...scope,
      edit,
      sourceId: post.source_id,
      account: post.account,
      next,
      message: { channelId: edit.channel, messageId: edit.message_id, text: renderPost(next) },
    };
  });
}

export type PreparedPostEdit = Effect.Success<ReturnType<typeof preparePostEdit>>;

/** Recheck the source conversation after the reservation, immediately before dispatch. */
export function requireReservedEdit(sql: SqlClient.SqlClient, post: PreparedPostEdit, callId: string) {
  return sql`SELECT 1 ${editablePost(sql, post, post.edit)}
    AND coalesce(p.bot_call_id,p.connector_execution_id)=${post.sourceId}
    AND p.version=${post.edit.expected_version} AND p.pending_edit=${callId}`.pipe(
    Effect.flatMap((rows) =>
      rows.length ? Effect.void : Effect.fail(new Invalid("This message is no longer available for editing.")),
    ),
  );
}

function targetPost(sql: SqlClient.SqlClient, post: PreparedPostEdit) {
  return sql`owner_user_id=${post.owner} AND account_id=${post.accountId}
    AND channel_id=${post.message.channelId} AND message_id=${post.message.messageId}
    AND coalesce(bot_call_id,connector_execution_id)=${post.sourceId} AND version=${post.edit.expected_version}`;
}

/** Commit this compare-and-swap before the network write. A lost response must not allow stale patches. */
export function reserveEdit(sql: SqlClient.SqlClient, post: PreparedPostEdit, callId: string) {
  return sql`UPDATE messenger_posts SET pending_edit=${callId}
    WHERE ${targetPost(sql, post)} AND pending_edit IS NULL RETURNING version`.pipe(
    Effect.flatMap((rows) =>
      rows.length
        ? Effect.void
        : Effect.fail(new Invalid("The message changed. Check the conversation before editing.")),
    ),
  );
}

export function finishEdit(sql: SqlClient.SqlClient, post: PreparedPostEdit, callId: string, confirmed: boolean) {
  const changes = confirmed
    ? sql`body=${post.next.body},tasks=${JSON.stringify(post.next.tasks)},version=version+1,`
    : sql``;

  return sql`UPDATE messenger_posts SET ${changes}pending_edit=NULL
    WHERE ${targetPost(sql, post)} AND pending_edit=${callId} RETURNING version`;
}

export function commitEdit(sql: SqlClient.SqlClient, post: PreparedPostEdit, callId: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const confirmed = yield* finishEdit(sql, post, callId, true);

      if (!confirmed.length) return false;

      if (!post.connectorId && "botId" in post)
        yield* sql`UPDATE bot_messages SET text=${post.message.text}
          WHERE bot_id=${post.botId} AND sender_id='activity' AND message_key=${"activity:post:" + post.sourceId}
            AND turn_id=(SELECT turn_id FROM bot_tool_calls WHERE id=${post.sourceId})`;

      return true;
    }),
  );
}
