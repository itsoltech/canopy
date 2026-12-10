import { createHash } from "node:crypto";
import { parseObject, str, type JsonObject } from "@canopy/domain/json";
import type { T3Database } from "./t3-database.ts";
import type { ForkSegment } from "./t3-forks.ts";
import { bounded, columns, MAX_ROWS, type T3Row } from "./t3-rows.ts";

const ITEMS = "orchestration_v2_projection_turn_items";
const RUNS = "orchestration_v2_projection_runs";
const MESSAGES = "orchestration_v2_projection_messages";
const ATTEMPTS = "orchestration_v2_projection_run_attempts";

function runFields(source: T3Database, alias: string) {
  if (!source.tables.has(RUNS))
    return { join: "", fields: "NULL AS runStatus,NULL AS runStarted,NULL AS runEnded,NULL AS model" };

  return {
    join: `LEFT JOIN ${RUNS} r ON r.thread_id=${alias}.thread_id AND r.run_id=${alias}.run_id`,
    fields: `r.status AS runStatus,coalesce(json_extract(r.payload_json,'$.startedAt'),json_extract(r.payload_json,'$.requestedAt')) AS runStarted,
      r.completed_at AS runEnded,json_extract(r.payload_json,'$.modelSelection.model') AS model`,
  };
}

/** When a compact item explicitly references a separate persisted body, hydrate it only from the same
 * source thread and run. A fork cannot reach a child or sibling's checkpoint or subagent by ID. */
function hydrateDetail(source: T3Database, row: T3Row) {
  if (!row.body || (row.type !== "subagent" && row.type !== "checkpoint")) return row;
  const checkpoint = row.type === "checkpoint";
  const body = parseObject(row.body);
  const fields = (checkpoint ? ["files"] : ["prompt", "result"]).filter((key) => body[key + "Omitted"] === true);

  if (!fields.length) return row;
  const table = checkpoint ? "orchestration_v2_projection_checkpoints" : "orchestration_v2_projection_subagents";
  const id = str(body[checkpoint ? "checkpointId" : "subagentId"]);

  if (!id || !source.tables.has(table)) return row;
  const pk = checkpoint ? "checkpoint_id" : "subagent_id";

  const detail = source.db
    .query<{ body: string | null }, [string, string | null, string]>(
      `SELECT ${bounded("payload_json")} AS body FROM ${table} WHERE thread_id=? AND run_id IS ? AND ${pk}=? LIMIT 1`,
    )
    .get(row.sourceThreadId, row.runId, id);

  if (!detail?.body) return row;
  const record = parseObject(detail.body);
  const restored: Record<string, JsonObject[string]> = {};

  for (const key of fields) if (record[key] !== undefined) restored[key] = record[key];

  return { ...row, body: JSON.stringify({ ...body, ...restored }) };
}

function* itemRows(source: T3Database, threadId: string, segment?: ForkSegment) {
  const hasRuns = source.tables.has(RUNS);
  const fields = columns(source, ITEMS);

  const itemField = (column: string, key: string) =>
    fields.has(column) ? `i.${column}` : `json_extract(i.payload_json,'$.${key}')`;

  const run = runFields(source, "i");

  const membership = segment
    ? "AND ((i.run_id IS NULL AND $runless=1) OR r.run_id IN (SELECT value FROM json_each($members)))"
    : hasRuns
      ? "AND r.status IS NOT 'rolled_back'"
      : "";

  const held = hasRuns
    ? `AND NOT(i.type='user_message' AND json_extract(i.payload_json,'$.inputIntent') IS 'queued_turn'
    AND (r.status IS 'queued' OR (r.status IN ('cancelled','rolled_back') AND json_extract(r.payload_json,'$.startedAt') IS NULL)))`
    : "";

  const superseded =
    source.tables.has(ATTEMPTS) && fields.has("node_id") && fields.has("status")
      ? `AND NOT(i.type='run_interrupt_result' AND EXISTS (SELECT 1 FROM ${ATTEMPTS} a
      WHERE a.thread_id=i.thread_id AND a.run_id=i.run_id AND a.root_node_id=i.node_id AND a.status='superseded')
      AND NOT EXISTS (SELECT 1 FROM ${ITEMS} q WHERE q.thread_id=i.thread_id AND q.run_id=i.run_id
        AND q.type='run_interrupt_request' AND q.status<>'cancelled'))`
      : "";

  // Group interleaved work (such as a background command finishing during the next run) under its
  // originating turn. Sort only references, then read one bounded body at a time by primary key.
  const order = `SELECT i.turn_item_id AS id FROM ${ITEMS} i ${run.join}
    WHERE i.thread_id=$thread ${membership} ${held} ${superseded}
    ORDER BY coalesce((SELECT first.ordinal FROM ${ITEMS} first WHERE first.thread_id=i.thread_id AND first.run_id=i.run_id
      ORDER BY first.ordinal,first.turn_item_id LIMIT 1),i.ordinal),i.run_id,i.ordinal,i.turn_item_id LIMIT ${MAX_ROWS + 1}`;

  const refs = source.db.query<{ id: string }, Record<string, string | number>>(order).iterate({
    $thread: threadId,
    ...(segment && { $runless: Number(segment.runless), $members: segment.runs }),
  });

  const body = bounded("i.payload_json");
  const message = bounded("m.payload_json");

  const sql = `SELECT i.turn_item_id AS id,i.thread_id AS sourceThreadId,i.run_id AS runId,i.type,
    json_extract(i.payload_json,'$.messageId') AS messageId,
    CASE WHEN i.type IN ('user_message','assistant_message') THEN
      coalesce(CASE WHEN json_extract(i.payload_json,'$.textOmitted') IS NOT 1 THEN json_extract(${body},'$.text') END,json_extract(${message},'$.text'),CASE WHEN json_extract(i.payload_json,'$.textOmitted') IS 1 THEN '[Message text unavailable in the T3 projection]' ELSE '' END)
      ELSE '' END AS text,
    CASE WHEN i.type IN ('user_message','assistant_message') THEN coalesce(json_extract(${message},'$.attachments'),json_extract(${body},'$.attachments')) END AS attachmentsJson,
    ${body} AS body,coalesce(json_extract(i.payload_json,'$.startedAt'),m.created_at,i.updated_at) AS created,i.updated_at AS updated,
    ${itemField("status", "status")} AS status,${itemField("parent_item_id", "parentItemId")} AS parent,
    ${itemField("provider_turn_id", "providerTurnId")} AS providerTurn,${run.fields}
    FROM ${ITEMS} i ${run.join}
    LEFT JOIN ${MESSAGES} m ON i.type IN ('user_message','assistant_message') AND m.thread_id=i.thread_id
      AND m.message_id=json_extract(i.payload_json,'$.messageId') AND m.run_id IS i.run_id AND (m.role || '_message')=i.type
    WHERE i.thread_id=? AND i.turn_item_id=? LIMIT 1`;

  const details = source.db.query<T3Row, [string, string]>(sql);

  for (const ref of refs) {
    const row = details.get(threadId, ref.id);

    if (row) yield hydrateDetail(source, row);
  }
}

function messageRows(source: T3Database, threadId: string, linked: Set<string>) {
  const run = runFields(source, "m");
  const hasRuns = source.tables.has(RUNS);
  const messageRun = hasRuns || columns(source, MESSAGES).has("run_id") ? "m.run_id" : "NULL";

  const hideQueued =
    hasRuns && source.tables.has(ITEMS)
      ? `AND NOT(m.role='user' AND (r.status IS 'queued' OR
    (r.status IS 'cancelled' AND json_extract(r.payload_json,'$.startedAt') IS NULL)) AND EXISTS
    (SELECT 1 FROM ${ITEMS} i WHERE i.thread_id=m.thread_id AND i.run_id=m.run_id AND i.type='user_message'
      AND json_extract(i.payload_json,'$.messageId')=m.message_id AND json_extract(i.payload_json,'$.inputIntent')='queued_turn'))`
      : "";

  const body = bounded("m.payload_json");

  const sql = `SELECT m.message_id AS id,m.thread_id AS sourceThreadId,${messageRun} AS runId,m.role || '_message' AS type,
    m.message_id AS messageId,json_extract(${body},'$.text') AS text,
    json_extract(${body},'$.attachments') AS attachmentsJson,${body} AS body,m.created_at AS created,m.updated_at AS updated,
    CASE WHEN m.streaming THEN 'running' ELSE 'completed' END AS status,NULL AS parent,NULL AS providerTurn,${run.fields}
    FROM ${MESSAGES} m ${run.join} WHERE m.thread_id=? AND m.role IN ('user','assistant') AND m.message_id NOT IN (SELECT value FROM json_each(?))
    ${hasRuns ? "AND r.status IS NOT 'rolled_back'" : ""} ${hideQueued} ORDER BY m.created_at,m.message_id`;

  return source.db.query<T3Row, [string, string]>(sql).iterate(threadId, JSON.stringify([...linked]));
}

/** Upstream orders the item-backed timeline by ordinal, with unlinked conversation messages last by creation time. */
function* visibleRows(source: T3Database, threadId: string, segment?: ForkSegment) {
  const linked = new Set<string>();
  const unlinked = new Map<string, number>();

  const fingerprint = (row: T3Row) =>
    createHash("sha256")
      .update(row.type)
      .update(row.text ?? "")
      .digest("hex");

  if (source.tables.has(ITEMS)) {
    for (const row of itemRows(source, threadId, segment)) {
      if (!segment && (row.type === "user_message" || row.type === "assistant_message")) {
        if (row.messageId) linked.add(row.messageId);
        else {
          const key = fingerprint(row);
          unlinked.set(key, (unlinked.get(key) ?? 0) + 1);
        }
      }

      yield row;
    }
  }

  if (segment) return;
  let count = 0;

  for (const row of messageRows(source, threadId, linked)) {
    if (++count > MAX_ROWS) throw new Error("too many T3 messages");

    // Without a linking ID, match each item to at most one copy in the message projection.
    if (unlinked.size) {
      const key = fingerprint(row);
      const copies = unlinked.get(key) ?? 0;

      if (copies) {
        if (copies === 1) unlinked.delete(key);
        else unlinked.set(key, copies - 1);
        continue;
      }
    }

    yield row;
  }
}

/** The final root provider turn carries actual model/usage and the native reference. Attempts and nodes scope
 * both joins: a child agent or a previous attempt must never supply its model or counters to the root. */
function runDetails(source: T3Database, threadId: string, runId: string) {
  const hasProvider = source.tables.has(ATTEMPTS) && source.tables.has("orchestration_v2_projection_provider_turns");

  const sql = `SELECT json_extract(${bounded("r.payload_json")},'$.output') AS output,${
    hasProvider
      ? `(
    SELECT json_object('model',json_extract(p.payload_json,'$.model'),'nativeId',json_extract(p.payload_json,'$.nativeTurnRef.nativeId'),
      'turnTokenUsage',json_extract(p.payload_json,'$.turnTokenUsage'),'tokenUsage',json_extract(p.payload_json,'$.tokenUsage'))
    FROM ${ATTEMPTS} a JOIN orchestration_v2_projection_provider_turns p
      ON p.thread_id=a.thread_id AND p.run_attempt_id=a.attempt_id AND p.node_id=a.root_node_id
    WHERE a.thread_id=r.thread_id AND a.run_id=r.run_id AND a.attempt_id=json_extract(r.payload_json,'$.activeAttemptId')
      AND a.status <> 'superseded' AND length(CAST(p.payload_json AS BLOB))<=16777216
    ORDER BY p.ordinal DESC,p.provider_turn_id DESC LIMIT 1)`
      : "NULL"
  } AS provider
    FROM ${RUNS} r WHERE r.thread_id=? AND r.run_id=?`;

  return source.db
    .query<{ output: string | null; provider: string | null }, [string, string]>(sql)
    .get(threadId, runId);
}

export function* v2Rows(source: T3Database, threadId: string, segment?: ForkSegment): Generator<T3Row> {
  function* details(row: T3Row) {
    if (!row.runId || !source.tables.has(RUNS)) return;
    const meta = runDetails(source, threadId, row.runId);

    if (!meta) return;

    for (const [type, body] of [
      ["run_output", meta.output],
      ["provider_turn", meta.provider],
    ] as const) {
      if (!body) continue;
      yield {
        ...row,
        id: JSON.stringify([type, row.runId]),
        type,
        body,
        text: "",
        parent: null,
        messageId: null,
        attachmentsJson: null,
        created: row.runEnded ?? row.updated,
        updated: row.runEnded ?? row.updated,
      };
    }
  }

  let previous: T3Row | undefined;

  for (const row of visibleRows(source, threadId, segment)) {
    if (previous && previous.runId !== row.runId) yield* details(previous);
    yield row;
    previous = row;
  }

  if (previous) yield* details(previous);
}
