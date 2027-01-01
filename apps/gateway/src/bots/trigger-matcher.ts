import { SSH_SHELL } from "../store/ssh-permission.ts";
import {
  botTime,
  jsonRows,
  isSqlite,
  rowLock,
  databaseNow,
  secondsFromNow,
  triggerEventReady,
  uuidSet,
} from "./storage.ts";
import { matchesTrigger, type EventFacts, type TriggerFilter } from "@canopy/domain/bot-triggers";
import type { JsonValue } from "@canopy/domain";
import { Effect, Predicate, Schema } from "effect";
import { lockedOwnerModule } from "../store/module-access.ts";
import type { SqlClient } from "effect/sql";
import { uuid } from "./store-views.ts";
import { storedBotProjectIds } from "./project-scope.ts";
import { triggerProjectVisible } from "./trigger-scopes.ts";
import { privateWatchSource } from "./private-thread-report.ts";
import { browserQuestion } from "./browser-handoff-receipt.ts";

export const BATCH_KEEP = 50;

interface EventRow {
  id: string;
  event: string;
  occurrence: string;
  facts: EventFacts;
  context: Record<string, string | null>;
  candidates: { id: string; revision: number; afterBatch?: string }[];
  hops: number;
  created_at: Date;
}

interface CandidateRow {
  id: string;
  bot_id: string;
  revision: number;
  filter: TriggerFilter;
  /** When the revision last changed, in epoch seconds. */
  since: number;
}

type LiveTrigger = CandidateRow & {
  event: string;
  frozen: boolean;
  configuration: JsonValue;
  subscription_thread: string | null;
};

/** What a batch keeps of a matched event: catalogue fields, resources with names, and source ids. */
export interface EventProjection {
  event: string;
  at: string;
  fields: Readonly<EventFacts["fields"]>;
  resources: readonly { readonly kind: string; readonly id: string; readonly name: string }[];
  context: Readonly<Record<string, string>>;
}

const Projections = Schema.Array(Schema.Unknown);
const isList = Schema.is(Projections);

/** Names of an event's resources, read through the owner's tables at match time. */
function names(sql: SqlClient.SqlClient, owner: string, facts: EventFacts) {
  const ids = facts.scope;

  return sql<{ kind: string; id: string; name: string }>`
    SELECT 'project' AS kind, CAST(id AS TEXT) AS id, name FROM projects WHERE CAST(id AS TEXT) = ${ids.project ?? ""} AND owner_user_id = ${owner}
    UNION ALL SELECT 'worker', CAST(id AS TEXT) AS id, name FROM workers WHERE CAST(id AS TEXT) = ${ids.worker ?? ""} AND (owner_user_id=${owner} OR owner_user_id IS NULL)
    UNION ALL SELECT 'thread', CAST(id AS TEXT) AS id, coalesce(nullif(title, ''), 'Untitled thread') FROM threads
      WHERE CAST(id AS TEXT) = ${ids.thread ?? ""} AND owner_user_id = ${owner}
    UNION ALL SELECT 'schedule', CAST(s.id AS TEXT) AS id, coalesce(nullif(s.name, ''), 'Schedule') FROM schedules s JOIN projects p ON p.id=s.project_id
      WHERE p.owner_user_id=${owner} AND CAST(s.id AS TEXT) = ${ids.schedule ?? ""}
    UNION ALL SELECT 'pull_request', CAST(id AS TEXT) AS id, repository_name || ' #' || number FROM github_pull_requests
      WHERE CAST(id AS TEXT) = ${ids.pull_request ?? ""} AND owner_user_id = ${owner}
    UNION ALL SELECT 'repository', ${ids.repository ?? ""}, ${ids.repository ?? ""} WHERE ${ids.repository ?? ""} <> ''
    UNION ALL SELECT 'profile', harness || '/' || id, label FROM provider_instances
      WHERE harness || '/' || id = ${ids.profile ?? ""} AND (created_by = ${owner} OR created_by IS NULL)`;
}

/** Every resource of the event with its name; a resource gone since keeps its id, and is checked again later. */
function resources(sql: SqlClient.SqlClient, owner: string, facts: EventFacts) {
  return names(sql, owner, facts).pipe(
    Effect.map((rows) =>
      Object.entries(facts.scope).flatMap(([kind, id]) =>
        Predicate.isString(id) && id
          ? [{ kind, id, name: rows.find((r) => r.kind === kind && r.id === id)?.name ?? id }]
          : [],
      ),
    ),
  );
}

/**
 * The trigger's own work and turns it already hears about never wake it: a turn it watches (its report covers it,
 * delivered or not), and unless the filter opts in, an input or steer from this bot or a thread it started.
 */
function ownWork(sql: SqlClient.SqlClient, trigger: LiveTrigger, context: EventRow["context"]) {
  const thread = context["thread_id"] ?? null;
  const turn = context["turn_id"] ?? null;
  const call = context["bot_call_id"] ?? null;
  const botId = trigger.bot_id;

  if (!thread) return Effect.succeed(false);

  return sql<{ own: boolean }>`SELECT
    EXISTS (SELECT 1 FROM bot_thread_watches w WHERE w.bot_id = ${botId} AND w.target_thread_id = ${thread}
      AND w.target_turn_id = ${turn})
    OR (${trigger.filter.exclude_own} AND (
      EXISTS (SELECT 1 FROM bot_started_threads s WHERE s.thread_id = ${thread} AND s.bot_id = ${botId})
      OR EXISTS (SELECT 1 FROM bot_tool_calls c JOIN bot_turns t ON t.id = c.turn_id
        WHERE c.id = ${call} AND t.bot_id = ${botId})
      OR EXISTS (SELECT 1 FROM turn_steers s JOIN bot_tool_calls c ON c.id = s.bot_call_id JOIN bot_turns t ON t.id = c.turn_id
        WHERE s.thread_id = ${thread} AND s.turn_id = ${turn} AND t.bot_id = ${botId}
          AND s.status IN ('pending','accepted','delivered')))) AS own`.pipe(
    Effect.map((rows) => Boolean(rows[0]?.own)),
  );
}

/** A pending watch delays a subscription, but only a queued report can replace it. */
function subscriptionWatchState(sql: SqlClient.SqlClient, trigger: LiveTrigger, context: EventRow["context"]) {
  return sql<{ delivered: boolean; reported: boolean }>`SELECT w.delivered, EXISTS(SELECT 1 FROM bot_turns report
      WHERE report.bot_id=w.bot_id AND report.client_request_id='thread:' || w.call_id AND report.conversation_id IS NULL) AS reported
    FROM bot_thread_watches w JOIN bot_tool_calls c ON c.id=w.call_id
    JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
    LEFT JOIN turn_steers s ON s.id=w.target_steer_id AND s.thread_id=w.target_thread_id
    WHERE w.bot_id=${trigger.bot_id} AND w.target_thread_id=${trigger.subscription_thread} AND ${privateWatchSource(sql)}
      AND coalesce(w.target_turn_id,CASE WHEN s.status='delivered' THEN s.turn_id
        WHEN s.status='queued' THEN s.queued_turn_id END)=${context["turn_id"] ?? null}`.pipe(
    Effect.map((rows) => {
      if (rows.some((row) => row.reported)) return "reported" as const;

      if (rows.some((row) => !row.delivered)) return "pending" as const;

      return "unwatched" as const;
    }),
  );
}

/** Returns the open batch to wait for when this occurrence needs a separate delivery. */
function addToBatch(sql: SqlClient.SqlClient, trigger: CandidateRow, owner: string, event: EventRow, now: Date) {
  return Effect.gen(function* () {
    // Use the time of the source fact, even when the matcher runs after the bot finished.
    const [turn] = yield* sql<{
      id: string;
    }>`SELECT t.id FROM bot_turns t JOIN bot_trigger_events e ON e.id = ${event.id}
      WHERE t.bot_id = ${trigger.bot_id} AND t.created_at <= e.created_at
        AND (t.finished_at > e.created_at OR t.status IN ('queued','running','waiting'))
      ORDER BY t.created_at, t.id LIMIT 1`;

    const [open] = yield* sql<{
      id: string;
      revision: number;
      events: unknown;
      buffered_during: string | null;
    }>`SELECT id, revision,
      events, events->0->>'bufferedDuring' AS buffered_during FROM bot_trigger_batches
      WHERE trigger_id = ${trigger.id} AND status = 'open' ${rowLock(sql)}`.pipe(jsonRows(sql, "events"));

    const append = open?.revision === trigger.revision;
    const events = open && isList(open.events) ? open.events : [];

    if (append && (!turn || turn.id !== open.buffered_during || events.length >= BATCH_KEEP)) return open.id;

    if (yield* reported(sql, trigger, event.context, now)) return;

    const stored = {
      event: event.event,
      at: new Date(event.created_at).toISOString(),
      fields: event.facts.fields,
      resources: yield* resources(sql, owner, event.facts),
      context: Object.fromEntries(
        Object.entries(event.context).filter((entry): entry is [string, string] => Predicate.isString(entry[1])),
      ),
      ...(turn && { bufferedDuring: turn.id }),
    } satisfies EventProjection & { bufferedDuring?: string };

    const hops = event.hops;

    if (append) {
      yield* sql`UPDATE bot_trigger_batches SET matched = matched + 1, events = ${JSON.stringify([...events, stored])},
        hops = CASE WHEN hops>${hops} THEN hops ELSE ${hops} END WHERE id = ${open.id}`;

      return;
    }

    if (open)
      yield* sql`UPDATE bot_trigger_batches SET status = 'dropped', reason = 'Trigger changed', closed_at = ${databaseNow(sql)}
        WHERE id = ${open.id}`;
    yield* sql`INSERT INTO bot_trigger_batches(id, trigger_id, revision, opened_at, matched, events, hops)
      VALUES (${uuid()}, ${trigger.id}, ${trigger.revision}, ${botTime(sql, now)}, 1, ${JSON.stringify([stored])}, ${hops})`;

    return undefined;
  });
}

/**
 * A fact a source reports once per trigger revision (`context.once`, e.g. a usage window and its reset): the first
 * match writes its receipt, kept apart from batch history; later ones are skipped, as is a window already reset.
 */
function reported(sql: SqlClient.SqlClient, trigger: CandidateRow, context: EventRow["context"], now: Date) {
  const once = context["once"];

  if (!once) return Effect.succeed(false);

  const until = Date.parse(context["resets_at"] ?? "");

  if (until <= now.getTime()) return Effect.succeed(true);

  return sql`INSERT INTO bot_trigger_receipts(trigger_id, revision, key, expires_at)
    VALUES (${trigger.id}, ${trigger.revision}, ${once}, ${botTime(sql, Number.isNaN(until) ? null : new Date(until))})
    ON CONFLICT DO NOTHING RETURNING key`.pipe(Effect.map((rows) => rows.length === 0));
}

/** The candidates of these events that can still match, locked in one order so matchers never deadlock. */
function liveTriggers(sql: SqlClient.SqlClient, owner: string, events: readonly EventRow[]) {
  const ids = [...new Set(events.flatMap((event) => event.candidates.map((c) => c.id)))];

  return sql<LiveTrigger>`SELECT r.id, r.bot_id, r.revision, r.filter, r.event, b.configuration,
      lower(creator.arguments->>'thread_id') AS subscription_thread,
      ${isSqlite(sql) ? sql`unixepoch(substr(r.revised_at,1,19)||'Z')+CAST(substr(r.revised_at,21,6) AS INTEGER)/1000000.0` : sql`extract(epoch FROM r.revised_at)::float8`} AS since, b.moved_to IS NOT NULL AS frozen FROM bot_routines r
    JOIN bots b ON b.id = r.bot_id
    LEFT JOIN bot_tool_calls creator ON creator.id=r.id AND creator.tool->>'source'='platform'
      AND creator.tool->>'name'='subscribe_thread'
    WHERE r.id IN (${uuidSet(sql, ids)}) AND r.kind = 'trigger'
      AND r.enabled AND NOT r.auto_paused AND r.deleted_at IS NULL AND b.owner_user_id = ${owner}
      AND b.deleted_at IS NULL AND b.archived_at IS NULL
      -- A bot frozen by an undecided move keeps its events: a rollback matches them, a commit discards them.
      AND (b.moved_to IS NULL OR EXISTS (SELECT 1 FROM computer_moves m WHERE m.owner_user_id = b.owner_user_id
        AND m.kind = 'bot' AND m.item_id = b.id AND m.state IN ('preparing', 'prepared', 'aborting')))
    ORDER BY r.id ${rowLock(sql, sql`FOR UPDATE OF r`)}`.pipe(jsonRows(sql, "configuration", "filter"));
}

/** Returns candidates still waiting for a move decision or for their preceding batch to close. */
function matchEvent(sql: SqlClient.SqlClient, owner: string, event: EventRow, live: readonly LiveTrigger[], now: Date) {
  return Effect.gen(function* () {
    const waiting: EventRow["candidates"] = [];

    // Even a project-wide subscription must not route owner-only requests to a bot.
    if (
      event.event === "thread.needs_input" &&
      (yield* sql`SELECT 1 FROM interaction_requests q WHERE q.id=${event.occurrence} AND (
        (${browserQuestion(sql)}) OR (q.kind='permission' AND q.tool_name=${SSH_SHELL})
      )`).length
    )
      return waiting;

    for (const trigger of live) {
      const recorded = event.candidates.find((c) => c.id === trigger.id);

      if (trigger.event !== event.event || recorded?.revision !== trigger.revision) continue;

      if (trigger.frozen) {
        waiting.push({ id: recorded.id, revision: recorded.revision });
        continue;
      }

      const scope = storedBotProjectIds(trigger.configuration);

      if (
        (trigger.subscription_thread !== null && event.context["thread_id"] !== trigger.subscription_thread) ||
        !triggerProjectVisible(scope, event.event, event.facts.scope.project ?? null) ||
        !matchesTrigger(trigger.filter, event.facts, event.event, trigger.since)
      )
        continue;

      if (trigger.subscription_thread) {
        const watch = yield* subscriptionWatchState(sql, trigger, event.context);

        if (watch === "reported") continue;

        if (watch === "pending") {
          waiting.push({ id: recorded.id, revision: recorded.revision });
          continue;
        }
      } else if (yield* ownWork(sql, trigger, event.context)) continue;

      const afterBatch = yield* addToBatch(sql, trigger, owner, event, now);

      if (afterBatch) waiting.push({ ...recorded, afterBatch });
    }

    return waiting;
  });
}

/**
 * Matches the owner's recorded events, a portion per call. Only the triggers and revisions recorded with an event
 * are considered, so a trigger created or changed afterwards never receives it. Each event is removed once handled.
 * The module lock fences a transition: with Bots off, recorded events are discarded, and an event recorded before
 * the owner's latest transition (in a transaction that committed after it) never matches.
 */
export function matchTriggerEvents(sql: SqlClient.SqlClient, owner: string, now: Date) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const enabled = yield* lockedOwnerModule(sql, owner, "bots");

      const [{ generation } = { generation: "0" }] = yield* sql<{ generation: string }>`SELECT CAST(coalesce(
        (SELECT g.generation FROM bot_trigger_generations g WHERE g.owner_user_id = ${owner}), 0) AS TEXT) AS generation`;

      yield* sql`DELETE FROM bot_trigger_events WHERE owner_user_id = ${owner} AND generation < ${generation}`;

      // Only the current generation: an older writer may commit after the delete above.
      const events = yield* sql<EventRow>`SELECT * FROM bot_trigger_events e WHERE owner_user_id = ${owner}
          AND generation = ${generation} AND ${triggerEventReady(sql)}
        ORDER BY created_at, ${isSqlite(sql) ? sql`e.rowid` : sql`id`} LIMIT 100 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`.pipe(
        jsonRows(sql, "context", "facts", "candidates"),
      );

      if (!enabled) {
        yield* sql`DELETE FROM bot_trigger_events WHERE id IN (${uuidSet(
          sql,
          events.map((e) => e.id),
        )})`;

        return 0;
      }

      const live = yield* liveTriggers(sql, owner, events);

      for (const event of events) {
        const waiting = yield* matchEvent(sql, owner, event, live, now);

        if (waiting.length)
          yield* sql`UPDATE bot_trigger_events SET candidates = ${JSON.stringify(waiting)},
            held_until = ${waiting.some((c) => !c.afterBatch) ? secondsFromNow(sql, 30) : sql`NULL`} WHERE id = ${event.id}`;
        else yield* sql`DELETE FROM bot_trigger_events WHERE id = ${event.id}`;
      }

      return events.length;
    }),
  );
}
