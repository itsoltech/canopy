import { vaultSessionTurn } from "./vault-continuation.ts";
import { browserReportTurn } from "./browser-report.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { clearResetHistory, requireSettledHistory } from "./history-reset-cleanup.ts";
import { modelInput, storedMentions } from "./mentions.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { databaseNow, isSqlite, messageRows, secondsFromNow } from "./storage.ts";
import type { MessageRow } from "./store-views.ts";

interface Receipt {
  id: string;
  bot_id: string;
  cutoff_seq: string;
  completed: number;
  live: number;
  summary: string;
}

function readReceipt(sql: SqlClient.SqlClient, owner: string, id: string) {
  return sql<Receipt>`SELECT x.id,x.bot_id,CAST(x.cutoff_seq AS TEXT) AS cutoff_seq,
    x.lease_until IS NULL AS completed,x.lease_until>${databaseNow(sql)} AS live,
    coalesce((SELECT text FROM bot_messages m WHERE m.turn_id=x.id AND m.bot_id=b.id AND m.message_key='summary'),'') AS summary
    FROM bot_history_resets x JOIN bots b ON b.id=x.bot_id WHERE x.id=${id}
      AND b.owner_user_id=${owner} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND ${ownerModule(sql, owner, "bots")}`.pipe(
    Effect.flatMap(([row]) =>
      row && (row.completed || row.live) ? Effect.succeed(row) : Effect.fail(new Invalid("Conversation reset expired")),
    ),
  );
}

function captureTurns(sql: SqlClient.SqlClient, bot: string, reset: string) {
  // A null messenger ID alone includes routines, bot exchanges and notifications.
  // Shared-turn provenance identifies direct private messages and their verified callbacks.
  return sql`INSERT INTO bot_history_reset_turns(reset_id,turn_id)
    SELECT ${reset},t.id FROM bot_turns t WHERE t.bot_id=${bot} AND t.conversation_id IS NULL
      AND t.slack_context_epoch IS NULL AND t.status IN ('completed','failed','interrupted')
      AND (t.input<>'' OR coalesce(t.checkpoint->'messages',t.checkpoint)<>'[]' OR EXISTS (
        SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.message_key<>'reset-origin'))
      AND (t.reaction_input OR t.handoff_configuration IS NOT NULL OR ${sharedBotTurn(sql)}
        OR ${vaultSessionTurn(sql)} OR ${browserReportTurn(sql)}
        OR t.id=(SELECT history_generation FROM bots WHERE id=t.bot_id)
        OR EXISTS(SELECT 1 FROM bot_messages m WHERE m.turn_id=t.steer_target_id AND m.bot_id=t.bot_id
          AND m.sender_id='user' AND m.message_key='steer:'||t.id))`;
}

/** A harness retry transfers the authenticated input bubble to its new turn. Follow only
 * failed attempts with the same private origin, identical original input and a stored harness. */
function captureRetryAttempts(sql: SqlClient.SqlClient, bot: string, reset: string) {
  return sql`WITH RECURSIVE attempts(id) AS (
    SELECT turn_id FROM bot_history_reset_turns WHERE reset_id=${reset}
    UNION SELECT old.id FROM attempts a JOIN bot_turns newer ON newer.id=a.id
      JOIN bot_turns old ON old.id=substr(newer.client_request_id,7)
      JOIN bot_harness_turns h ON h.turn_id=old.id AND h.bot_id=old.bot_id
      WHERE newer.client_request_id='retry:'||old.id AND newer.bot_id=old.bot_id AND old.bot_id=${bot}
        AND old.status='failed' AND old.input=newer.input AND old.hops=newer.hops
        AND old.conversation_id IS NULL AND old.slack_context_epoch IS NULL AND old.routine_id IS NULL
        AND old.exchange_id IS NULL AND old.reply_to_bot_id IS NULL AND old.remote_recipient_ref IS NULL
        AND old.handoff_configuration IS NULL AND NOT old.reaction_input
        AND NOT EXISTS(SELECT 1 FROM bot_messages m WHERE m.turn_id=old.id AND m.message_key='input')
    ) INSERT OR IGNORE INTO bot_history_reset_turns(reset_id,turn_id) SELECT ${reset},id FROM attempts`;
}

function beginReset(sql: SqlClient.SqlClient, owner: string, bot: string, request: string, conversation?: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql) || conversation || !request.trim() || request.length > 200)
        return yield* Effect.fail(new Invalid("Choose a private bot conversation and a valid request ID"));

      const [active] = yield* sql<{ id: string }>`SELECT id FROM bots WHERE id=${bot} AND owner_user_id=${owner}
      AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL AND ${ownerModule(sql, owner, "bots")}`;

      if (!active) return yield* Effect.fail(new NotFound("Active bot not found"));

      yield* sql`DELETE FROM bot_history_resets WHERE bot_id=${bot} AND lease_until<=${databaseNow(sql)}`;

      const [existing] = yield* sql<{ id: string }>`SELECT id FROM bot_history_resets
      WHERE bot_id=${bot} AND request_id=${request} AND lease_until IS NULL`;

      if (existing) {
        const row = yield* readReceipt(sql, owner, existing.id);

        return { resetId: existing.id, completed: true, summary: row.summary };
      }

      const busy = yield* sql`SELECT 1 FROM bot_history_resets WHERE bot_id=${bot} AND lease_until IS NOT NULL
      UNION ALL SELECT 1 FROM bot_turns WHERE bot_id=${bot} AND status IN ('queued','running','waiting') LIMIT 1`;

      if (busy.length) return yield* Effect.fail(new Invalid("Wait for the bot to finish its current work"));

      const id = Bun.randomUUIDv7();

      // Reserve the summary's place before new messages arrive. No visible placeholder or unconfirmed summary.
      const [slot] = yield* sql<{ seq: string }>`UPDATE sqlite_sequence SET seq=seq+1 WHERE name='bot_messages'
      RETURNING CAST(seq AS TEXT) AS seq`;

      if (!slot) return yield* Effect.fail(new Invalid("There are no private messages to summarize"));

      yield* sql`INSERT INTO bot_history_resets(id,bot_id,request_id,cutoff_seq,lease_until)
      VALUES(${id},${active.id},${request},CAST(${slot.seq} AS INTEGER),${secondsFromNow(sql, 120)})`;
      yield* captureTurns(sql, active.id, id);
      yield* captureRetryAttempts(sql, active.id, id);

      const messages = yield* sql`SELECT 1 FROM bot_history_reset_turns x JOIN bot_messages m ON m.turn_id=x.turn_id
      WHERE x.reset_id=${id} AND m.bot_id=${bot} AND ${summaryMessage(sql)} LIMIT 1`;

      if (!messages.length) return yield* Effect.fail(new Invalid("There are no private messages to summarize"));
      yield* requireSettledHistory(sql, owner, active.id, id);

      return { resetId: id, completed: false, summary: "" };
    }),
  );
}

function summaryMessage(sql: SqlClient.SqlClient) {
  return sql`m.message_key<>'reset-origin' AND m.sender_id NOT IN ('self','activity')
    AND m.exchange_id IS NULL AND m.messenger_label IS NULL`;
}

function readPage(sql: SqlClient.SqlClient, owner: string, id: string, after: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* readReceipt(sql, owner, id);

      if (row.completed || (after && !/^\d{1,19}$/.test(after)))
        return yield* Effect.fail(new Invalid("Invalid summary page"));

      const rows = yield* sql<
        MessageRow & { cursor: string }
      >`SELECT m.sender_id, m.text,m.mentions,m.quotes,m.attachments,m.reactions,m.created_at,
      CAST(m.seq AS TEXT) AS cursor FROM bot_messages m
      WHERE m.bot_id=${row.bot_id} AND m.seq>CAST(${after || "0"} AS INTEGER) AND m.seq<CAST(${row.cutoff_seq} AS INTEGER)
        AND m.turn_id IN (SELECT turn_id FROM bot_history_reset_turns WHERE reset_id=${id})
        AND ${summaryMessage(sql)} ORDER BY m.seq LIMIT 33`.pipe(messageRows(sql));

      const page = rows.slice(0, 32);

      return {
        entries: page.map((m) =>
          JSON.stringify({
            createdAt: new Date(m.created_at).toISOString(),
            sender: m.sender_id === row.bot_id ? "bot" : m.sender_id,
            text: modelInput(m.text, storedMentions(m.mentions), m.quotes),
            ...(m.attachments.length && { files: m.attachments.map((a) => a.name) }),
            ...(m.reactions.length && { reactions: m.reactions }),
          }),
        ),
        next: rows.length > 32 ? page.at(-1)!.cursor : "",
      };
    }),
  );
}

export function botHistoryResetStore(sql: SqlClient.SqlClient) {
  return {
    begin: (owner: string, bot: string, request: string, conversation?: string) =>
      beginReset(sql, owner, bot, request, conversation),
    page: (owner: string, id: string, after: string) => readPage(sql, owner, id, after),
    renew: (owner: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const receipt = yield* readReceipt(sql, owner, id);

          if (receipt.completed) return yield* Effect.fail(new Invalid("Conversation reset already finished"));
          yield* sql`UPDATE bot_history_resets SET lease_until=${secondsFromNow(sql, 120)} WHERE id=${id}`;
        }),
      ),
    abort: (owner: string, id: string) =>
      sql`DELETE FROM bot_history_resets WHERE id=${id} AND lease_until IS NOT NULL
      AND bot_id IN (SELECT id FROM bots WHERE owner_user_id=${owner})`.pipe(Effect.asVoid),
    commit: (owner: string, id: string, summary: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const x = yield* readReceipt(sql, owner, id);

          if (x.completed) return x.summary;
          const text = summary.trim();

          if (!text || text.length > 32000)
            return yield* Effect.fail(new Invalid("The conversation summary is empty or too long"));
          yield* requireSettledHistory(sql, owner, x.bot_id, id);
          // Stop invalidation of this snapshot by our own writes. A rollback restores the lease and membership.
          yield* sql`UPDATE bot_history_resets SET lease_until=NULL WHERE id=${id}`;
          yield* clearResetHistory(sql, owner, x.bot_id, id);
          const now = databaseNow(sql);
          yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,finished_at)
        VALUES(${id},${x.bot_id},${"summary:" + id},'','completed',${now})`;
          yield* sql`INSERT INTO bot_messages(seq,id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
        VALUES(CAST(${x.cutoff_seq} AS INTEGER),${Bun.randomUUIDv7()},${x.bot_id},${id},'summary',${x.bot_id},'user',${text})`;
          yield* sql`UPDATE bots SET history_generation=${id}, revision=revision+1,updated_at=${now} WHERE id=${x.bot_id}`;
          yield* sql`INSERT INTO canopy_bot_view_change VALUES(${owner},${x.bot_id},'reset',${x.bot_id})`;
          yield* sql`DELETE FROM bot_history_reset_turns WHERE reset_id=${id}`;

          return text;
        }),
      ),
  };
}
