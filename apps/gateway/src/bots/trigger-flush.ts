import {
  RETAINED_TRIGGER_ORIGIN,
  botBusy,
  botTime,
  expiredTriggerBatch,
  jsonRows,
  rowLock,
  databaseNow,
} from "./storage.ts";
import { currentTriggerDescription } from "@canopy/domain/bot-triggers";
import { DEFAULT_BUS_LIMITS, type JsonValue } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { lockedOwnerModule } from "../store/module-access.ts";
import type { BotCore } from "./store-queue.ts";
import { projections, stillCurrent, triggerInput } from "./trigger-current.ts";
import type { EventProjection } from "./trigger-matcher.ts";
import { readBotProjectIds } from "./project-scope.ts";

export interface TriggerRow {
  id: string;
  bot_id: string;
  title: string;
  schedule_text: string;
  filter: JsonValue;
  instructions: string;
  revision: number;
  hops: number;
  live: boolean;
}

interface BatchRow {
  id: string;
  trigger_id: string;
  revision: number;
  matched: number;
  events: readonly EventProjection[];
  hops: number;
}

const close = (sql: SqlClient.SqlClient, id: string, status: "delivered" | "dropped", reason: string, now: Date) =>
  sql`UPDATE bot_trigger_batches SET status = ${status}, reason = ${reason}, closed_at = ${botTime(sql, now)}, check_after = NULL
    WHERE id = ${id}`;

/** The batch with its trigger, locked in the order answers and edits use: module, bot, trigger, batch. */
function lockBatch(sql: SqlClient.SqlClient, owner: string, batchId: string) {
  return Effect.gen(function* () {
    if (!(yield* lockedOwnerModule(sql, owner, "bots"))) return undefined;

    const [ref] = yield* sql<{ bot_id: string; trigger_id: string }>`SELECT r.bot_id, x.trigger_id
      FROM bot_trigger_batches x JOIN bot_routines r ON r.id = x.trigger_id WHERE x.id = ${batchId}`;

    if (!ref) return undefined;

    const bot = yield* sql`SELECT id FROM bots WHERE id = ${ref.bot_id} AND owner_user_id = ${owner}
      AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL ${rowLock(sql)}`;

    const [trigger] = yield* sql<TriggerRow>`SELECT id, bot_id, title, schedule_text, filter, instructions, revision,
        hops, (enabled AND NOT auto_paused AND deleted_at IS NULL) AS live
      FROM bot_routines WHERE id = ${ref.trigger_id} ${rowLock(sql)}`.pipe(jsonRows(sql, "filter"));

    const [batch] = yield* sql<BatchRow & { events: unknown }>`SELECT id, trigger_id, revision, matched, events, hops
      FROM bot_trigger_batches WHERE id = ${batchId} AND status = 'open' ${rowLock(sql)}`.pipe(jsonRows(sql, "events"));

    if (!bot.length || !trigger || !batch) return undefined;

    return { trigger, batch: { ...batch, events: projections(batch.events) } };
  });
}

/** Recheck the bot and its subscription under lock before queuing the next delivery. */
function flushBatch(
  sql: SqlClient.SqlClient,
  core: Pick<BotCore, "enqueue" | "changed">,
  owner: string,
  batchId: string,
  now: Date,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const locked = yield* lockBatch(sql, owner, batchId);

      if (!locked) return undefined;
      const { trigger, batch } = locked;

      if (!trigger.live || trigger.revision !== batch.revision)
        return yield* close(sql, batch.id, "dropped", "Trigger changed", now);

      const [state] = yield* sql<{ busy: boolean }>`SELECT ${botBusy(sql, sql`${trigger.bot_id}`)} AS busy`;

      if (state?.busy) return;

      const scope = yield* readBotProjectIds(sql, owner, trigger.bot_id);
      const events = yield* stillCurrent(sql, owner, batch.events, now, scope);

      if (!events.length) return yield* close(sql, batch.id, "dropped", "Nothing left to report", now);
      const hops = Math.max(trigger.hops, batch.hops + 1);

      if (hops > DEFAULT_BUS_LIMITS.maxHops) return yield* close(sql, batch.id, "dropped", "Hop limit reached", now);

      const description = currentTriggerDescription(trigger.schedule_text, trigger.filter);

      const turn = yield* core.enqueue(
        owner,
        trigger.bot_id,
        triggerInput(
          { id: trigger.id, title: trigger.title, description },
          batch.matched,
          events,
          scope !== undefined && events.some((event) => event.event !== "provider.limit"),
        ),
        `trigger:${trigger.id}:${batch.id}`,
        { hops, sender: "system", event: true, routineId: trigger.id, routineTitle: trigger.title },
      );

      yield* close(sql, batch.id, "delivered", "", now);
      yield* sql`UPDATE bot_trigger_batches SET turn_id = ${turn}, snapshot = ${JSON.stringify({
        title: trigger.title,
        // Older gateways read this name when resuming a queued turn after rollback.
        schedule_text: description,
        description,
        instructions: trigger.instructions,
      })} WHERE id = ${batch.id}`;
      yield* sql`UPDATE bot_routines SET last_run_at = ${databaseNow(sql)}, run_count = run_count + 1, last_outcome = 'Running',
        updated_at = ${databaseNow(sql)} WHERE id = ${trigger.id}`;
      yield* core.changed(trigger.bot_id);

      return turn;
    }),
  );
}

/** Dispatches pending batches when their bots are free, and prunes old ones; `now` drives the clock. */
export function flushTriggerBatches(
  sql: SqlClient.SqlClient,
  core: Pick<BotCore, "enqueue" | "changed">,
  owner: string,
  now: Date,
) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_trigger_batches AS x SET status = 'dropped', reason = 'Expired', closed_at = ${botTime(sql, now)}, check_after = NULL
      FROM bot_routines r JOIN bots b ON b.id = r.bot_id WHERE r.id = x.trigger_id AND b.owner_user_id = ${owner}
        AND x.status = 'open' AND x.opened_at < ${botTime(sql, new Date(now.getTime() - 86_400_000))}`;

    const expired = sql`${expiredTriggerBatch(sql, now)} AND EXISTS (
      SELECT 1 FROM bot_routines r JOIN bots b ON b.id=r.bot_id WHERE r.id=x.trigger_id AND b.owner_user_id=${owner})`;

    // Clear the event payload after the retention period. A downstream automation, watch
    // or parked card may still need the exact delivered batch to prove its origin.
    const retain = sql`x.status='delivered' AND EXISTS (SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=x.turn_id
      AND ((c.tool->>'source'='platform' AND c.tool->>'name' IN ('create_routine','create_trigger','schedule_wakeup','start_thread','fork_thread','send_message','send_bot_message'))
        OR EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=c.id AND a.parked)))`;

    yield* sql`UPDATE bot_trigger_batches AS x SET reason=${RETAINED_TRIGGER_ORIGIN},events='[]',snapshot=NULL
      WHERE ${expired} AND ${retain}`;
    // A run can finish between these statements. Recheck dependents at deletion.
    yield* sql`DELETE FROM bot_trigger_batches AS x WHERE ${expired} AND NOT (${retain})`;
    yield* sql`DELETE FROM bot_trigger_receipts AS x WHERE EXISTS (SELECT 1 FROM bot_routines r JOIN bots b ON b.id=r.bot_id WHERE r.id=x.trigger_id AND b.owner_user_id=${owner}
      AND (x.revision <> r.revision OR x.expires_at < ${botTime(sql, now)}))`;

    const due = yield* sql<{ id: string }>`SELECT x.id FROM bot_trigger_batches x
        JOIN bot_routines r ON r.id = x.trigger_id JOIN bots b ON b.id = r.bot_id
      WHERE b.owner_user_id = ${owner} AND x.status = 'open' AND b.deleted_at IS NULL AND b.archived_at IS NULL
        AND b.moved_to IS NULL AND NOT ${botBusy(sql, sql`b.id`)}
      ORDER BY x.opened_at, x.id LIMIT 50`;

    for (const row of due) yield* flushBatch(sql, core, owner, row.id, now);

    return due.length;
  });
}
