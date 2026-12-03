import { toJsonString } from "@bufbuild/protobuf";
import { ThreadEventSchema, type ThreadEvent, type Usage } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { storageEvent } from "./event-text.ts";
import type { UsageLedger } from "./hooks.ts";

/** The usage an event reports, if any. */
export function eventUsage(event: ThreadEvent): Usage | undefined {
  const body = event.body;

  return body.case === "usageUpdated" || body.case === "turnFinished" ? body.value.usage : undefined;
}

/** A delayed usage correction can count toward its turn without replacing the current session's context meter on replay. */
export function visibleUsageEvent(event: ThreadEvent, suppressed: boolean): ThreadEvent {
  const body = event.body;

  return suppressed && body.case === "usageUpdated" && body.value.contextUsage
    ? { ...event, body: { case: "usageUpdated", value: { ...body.value, contextUsage: undefined } } }
    : event;
}

/** Keep the provider evidence and cursor. Replaying a previous binding must not finish a newer turn
 * in the gateway or replace the live usage meter in a client that reads the event journal. */
export function historicalEvent(event: ThreadEvent): ThreadEvent {
  return { ...event, rawJson: event.rawJson || toJsonString(ThreadEventSchema, event), body: { case: undefined } };
}

export interface IngestOutcome {
  threadId: string;
  kind: "dropped" | "quarantined";
  reason: "deleted_thread" | "archived_thread" | "data_error" | "retry_exhausted";
  count: number;
}

export interface IngestFallback {
  code: string;
  reason: "data_error" | "archived_thread" | "retry_exhausted";
}

/** The lifecycle lock fences this cursor with archive/delete. No deleted content is retained. */
export const acknowledgeEvents = (
  sql: SqlClient.SqlClient,
  workerId: string,
  journalId: string,
  threadId: string,
  events: readonly ThreadEvent[],
) =>
  Effect.gen(function* () {
    const ack = events.reduce((max, e) => (e.journalSeq > max ? e.journalSeq : max), 0n);
    yield* sql`
      INSERT INTO worker_journal_cursors (worker_id, journal_id, thread_id, acked_seq)
      VALUES (${workerId}, ${journalId}, ${threadId}, ${ack})
      ON CONFLICT (worker_id, journal_id, thread_id) DO UPDATE SET acked_seq = excluded.acked_seq WHERE worker_journal_cursors.acked_seq < excluded.acked_seq
    `;

    return ack;
  });

export function acknowledgeDeleted(
  sql: SqlClient.SqlClient,
  usage: UsageLedger,
  workerId: string,
  journalId: string,
  threadId: string,
  events: readonly ThreadEvent[],
  origin: "worker" | "gateway",
) {
  return Effect.gen(function* () {
    if (origin === "worker") {
      for (const event of events) yield* usage.account(sql, threadId, storageEvent(event));
    }

    const previous = yield* sql<{
      acked_seq: string;
    }>`SELECT CAST(acked_seq AS TEXT) AS acked_seq FROM worker_journal_cursors
      WHERE worker_id=${workerId} AND journal_id=${journalId} AND thread_id=${threadId}`;

    const count = events.filter((event) => event.journalSeq > BigInt(previous[0]?.acked_seq ?? 0)).length;
    const ack = yield* acknowledgeEvents(sql, workerId, journalId, threadId, events);
    const outcomes: IngestOutcome[] = count ? [{ threadId, kind: "dropped", reason: "deleted_thread", count }] : [];

    return { ack, stored: [], outcomes };
  });
}

/** An archive retains history, but cannot create a new provider turn through replay. */
export const archivedEventAllowed = (sql: SqlClient.SqlClient, event: ThreadEvent) =>
  Effect.gen(function* () {
    if (!event.turnId) return event.body.case !== "turnStarted";

    const turns = yield* sql`SELECT 1 FROM turns WHERE id=${event.turnId} AND thread_id=${event.threadId}`;

    return turns.length > 0;
  });
