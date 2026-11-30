import { Schema } from "effect";
import type { T3Database } from "./t3-database.ts";
import { t3Threads, type T3Message, type T3Thread } from "./t3-projection.ts";

const runIds = Schema.decodeUnknownSync(Schema.Array(Schema.String));
const MAX_ANCESTORS = 16;
const MAX_RUNS = 20_000;

interface Segment {
  threadId: string;
  runs: string;
  runless: boolean;
}

interface RunRow {
  id: string;
}

/** T3's visible fork prefix is the parent's inherited prefix followed by its own items through the selected run.
 * Side chats show only their own messages. An unresolved edge drops the inherited prefix as a whole. */
export function t3ForkHistory(source: T3Database, thread: T3Thread): Segment[] | undefined {
  const segments: Segment[] = [];
  const seen = new Set([thread.id]);
  let child = thread;

  try {
    while (child.forkType && !child.sideChat) {
      if (
        child.forkType !== "run" ||
        !child.forkRun ||
        !child.forkParent ||
        child.parent !== child.forkParent ||
        !child.accessibleProject ||
        seen.has(child.forkParent) ||
        seen.size > MAX_ANCESTORS
      )
        return undefined;

      const parent = Array.from(t3Threads(source, "v2", child.forkParent))[0];

      if (
        !parent ||
        parent.deleted ||
        parent.project !== thread.project ||
        !parent.accessibleProject ||
        !nativeOrUnrecordedTransfer(source, child)
      )
        return undefined;

      const segment = forkSegment(source, child, parent);

      if (!segment) return undefined;
      segments.unshift(segment);

      seen.add(parent.id);
      child = parent;
    }

    return segments;
  } catch {
    return undefined;
  }
}

function nativeOrUnrecordedTransfer(source: T3Database, child: T3Thread) {
  if (!source.tables.has("orchestration_v2_projection_context_transfers")) return false;

  const rows = source.db
    .query<{ parent: string; strategy: string; status: string; run: string | null }, [string]>(
      `SELECT source_thread_id AS parent,status,json_extract(payload_json,'$.resolution.strategy') AS strategy,
      json_extract(payload_json,'$.sourcePoint.runId') AS run FROM orchestration_v2_projection_context_transfers
      WHERE target_thread_id=? AND type='fork' LIMIT 2`,
    )
    .all(child.id);

  const transfer = rows[0];

  return (
    !transfer ||
    (rows.length === 1 &&
      transfer.parent === child.forkParent &&
      transfer.strategy === "native_fork" &&
      (transfer.status === "consumed" || transfer.status === "resolved_native") &&
      (!transfer.run || transfer.run === child.forkRun))
  );
}

function forkSegment(source: T3Database, child: T3Thread, parent: T3Thread): Segment | undefined {
  const { db, tables } = source;

  if (!tables.has("orchestration_v2_projection_runs") || !tables.has("orchestration_v2_projection_turn_items")) return;

  const cutoff = db
    .query<{ ordinal: number }, [string, string]>(
      "SELECT ordinal FROM orchestration_v2_projection_runs WHERE thread_id=? AND run_id=?",
    )
    .get(parent.id, child.forkRun);

  if (!cutoff) return;
  const ids = child.forkRuns === null ? null : runIds(JSON.parse(child.forkRuns));

  if (ids && ids.length > MAX_RUNS) return;

  // Historical forks without explicit membership use T3's rollback-before-creation rule, still bounded by run ordinal.
  const runs = db
    .query<RunRow, [string, number, string | null, string | null, string, number]>(
      `SELECT r.run_id AS id
      FROM orchestration_v2_projection_runs r WHERE r.thread_id=? AND r.ordinal<=?
        AND CASE WHEN ? IS NOT NULL THEN r.run_id IN (SELECT value FROM json_each(?))
          ELSE r.status <> 'rolled_back' OR julianday(r.completed_at)>=julianday(?) END
      ORDER BY r.ordinal LIMIT ?`,
    )
    .all(parent.id, cutoff.ordinal, child.forkRuns, child.forkRuns, child.created, MAX_RUNS + 1);

  if (runs.length > MAX_RUNS) return;

  return { threadId: parent.id, runs: JSON.stringify(runs.map((r) => r.id)), runless: !!parent.legacyHistory };
}

export function inheritedMessages(source: T3Database, segment: Segment) {
  // Turn items carry the order and the visibility of the message, including retained but undelivered queued input.
  // A runless item belongs to a migrated V1 transcript only. All ordinary items belong to a run in the same parent.
  const sql = `SELECT json_array(i.thread_id,i.turn_item_id,'inherited') AS id, CASE i.type WHEN 'user_message' THEN 'user' ELSE 'assistant' END AS role,
      CASE WHEN length(CAST(i.payload_json AS BLOB)) <= 16777216 THEN json_extract(i.payload_json,'$.text') END AS text,
      coalesce(json_extract(i.payload_json,'$.startedAt'),i.updated_at) AS created,
      i.updated_at AS updated,json_extract(i.payload_json,'$.streaming') IS 1 AS streaming
    FROM orchestration_v2_projection_turn_items i LEFT JOIN orchestration_v2_projection_runs r
      ON r.thread_id=i.thread_id AND r.run_id=i.run_id
    WHERE i.thread_id=? AND i.type IN ('user_message','assistant_message')
      AND ((i.run_id IS NULL AND ?=1) OR r.run_id IN (SELECT value FROM json_each(?)))
      AND NOT (i.type='user_message' AND json_extract(i.payload_json,'$.inputIntent') IS 'queued_turn'
        AND (r.status IS 'queued' OR (r.status IN ('cancelled','rolled_back') AND json_extract(r.payload_json,'$.startedAt') IS NULL)))
    ORDER BY i.ordinal,i.turn_item_id`;

  return source.db
    .query<T3Message, [string, number, string]>(sql)
    .iterate(segment.threadId, Number(segment.runless), segment.runs);
}
