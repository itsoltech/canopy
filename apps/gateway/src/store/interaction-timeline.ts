import { databaseNow } from "./storage-sql.ts";
import { DISPATCHED } from "./turn-select.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampNow, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { InteractionKind, ItemSchema, ItemStatus, ThreadEventSchema } from "@canopy/contracts";
import { Effect, Match } from "effect";
import type { SqlClient } from "effect/sql";
import type { InteractionRow } from "./store.ts";

/** Written in the interaction's transaction, under the same thread lock as worker events. */
export function writeInteractionTimeline(sql: SqlClient.SqlClient, row: InteractionRow, nextSeq?: bigint) {
  return Effect.gen(function* () {
    const itemId = `interaction-${row.id}`;
    const pending = row.status === "pending";
    const response = row.response;
    const answeredByBot = Boolean(row.answered_by_bot_id || response?.answeredByBotId);

    // A settled request no longer needs to wake the parent. Keep dispatched work in its history.
    if (!pending && row.routed_to === "parent")
      yield* sql`UPDATE turns AS u SET status = 'cancelled', completed_at = ${databaseNow(sql)},
        withdrawn = CASE WHEN NOT ${sql.literal(DISPATCHED)} THEN 'consumed' END
        WHERE u.interaction_request_id = ${row.id} AND u.status = 'queued'`;

    const item = create(ItemSchema, {
      itemId,
      status: pending ? ItemStatus.IN_PROGRESS : ItemStatus.COMPLETED,
      content: {
        case: "interactionPrompt",
        value: {
          requestId: row.id,
          kind: Match.value(row.kind).pipe(
            Match.when("question", () => InteractionKind.QUESTION),
            Match.when("permission", () => InteractionKind.PERMISSION),
            Match.orElse(() => InteractionKind.ELICITATION),
          ),
          toolName: row.tool_name,
          requestJson: JSON.stringify(row.request),
          responseJson: response?.answerJson || (response ? JSON.stringify(response) : ""),
          answeredByBot,
          answeredByUserId: answeredByBot ? "" : (row.answered_by ?? ""),
          answeredByThreadId: row.answered_by_thread_id ?? "",
          outcome: pending ? "" : row.status,
          routedTo: row.routed_to,
          asynchronous: row.question_wait === false,
          expiresAt: row.expires_at ? timestampFromDate(new Date(row.expires_at)) : undefined,
        },
      },
    });

    const [thread] = yield* sql<{
      last_seq: string;
    }>`UPDATE threads SET last_seq = ${nextSeq ?? sql`last_seq + 1`} WHERE id = ${row.thread_id} RETURNING CAST(last_seq AS TEXT) AS last_seq`;

    const seq = BigInt(thread!.last_seq);

    const event = create(ThreadEventSchema, {
      eventId: Bun.randomUUIDv7(),
      threadId: row.thread_id,
      turnId: row.turn_id ?? "",
      occurredAt: timestampNow(),
      body: { case: pending ? "itemStarted" : "itemCompleted", value: { item } },
    });

    yield* sql`
      INSERT INTO thread_events(thread_id, seq, event_id, origin, turn_id, kind, item_id, payload, occurred_at)
      VALUES (${row.thread_id}, ${seq}, ${event.eventId}, 'gateway', ${row.turn_id},
              ${pending ? "item_started" : "item_completed"}, ${itemId}, ${JSON.stringify(toJson(ThreadEventSchema, event))}, ${databaseNow(sql)})`;
    yield* sql`
      INSERT INTO thread_items(thread_id, item_id, turn_id, type, status, content, first_seq, last_seq)
      VALUES (${row.thread_id}, ${itemId}, ${row.turn_id}, 'interaction_prompt', ${pending ? "in_progress" : "completed"},
              ${JSON.stringify(toJson(ItemSchema, item))}, ${seq}, ${seq})
      ON CONFLICT(thread_id, item_id) DO UPDATE SET status = EXCLUDED.status, content = EXCLUDED.content, last_seq = EXCLUDED.last_seq`;

    return { threadId: row.thread_id, seq, event };
  });
}
