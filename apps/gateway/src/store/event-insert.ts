import { create, toJson } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ThreadEventSchema, type ThreadEvent } from "@canopy/contracts";
import { eventItemId, eventKind } from "@canopy/domain";
import type { SqlClient } from "effect/sql";
import { compactEventRaw } from "./transcript-raw.ts";
import { isSqlite } from "./storage-sql.ts";

export const insertEvent = (
  sql: SqlClient.SqlClient,
  threadId: string,
  seq: bigint,
  event: ThreadEvent,
  origin: "worker" | "gateway",
) => {
  const payload = toJson(ThreadEventSchema, create(ThreadEventSchema, { ...event, rawJson: "" }));

  const occurredAt = event.occurredAt ? timestampDate(event.occurredAt) : new Date();
  const compact = origin === "worker" ? compactEventRaw(eventKind(event), payload, event.rawJson) : undefined;
  const payloadJson = JSON.stringify(payload);
  const raw = event.rawJson || null;

  if (isSqlite(sql)) {
    const input = compact
      ? sql`WITH original(raw,payload) AS (VALUES (${raw},${payloadJson})), applied AS MATERIALIZED (
          SELECT raw,payload,canopy_apply_raw_refs(raw,payload,${compact.refs}) AS result FROM original)
          SELECT payload,coalesce(result->>'raw',raw) AS raw,result->>'refs' AS refs FROM applied`
      : sql`SELECT ${payloadJson} AS payload,${raw} AS raw,NULL AS refs`;

    return sql`INSERT INTO thread_events (thread_id,seq,event_id,origin,turn_id,kind,item_id,payload,raw,raw_payload_refs,occurred_at)
      SELECT ${threadId},${seq},${event.eventId},${origin},${event.turnId || null},${eventKind(event)},
        ${eventItemId(event.body) ?? null},input.payload,input.raw,input.refs,${occurredAt} FROM (${input}) input`;
  }

  return sql`
    INSERT INTO thread_events (thread_id, seq, event_id, origin, turn_id, kind, item_id, payload, raw, raw_payload_refs, occurred_at)
    SELECT ${threadId}::uuid, ${seq}, ${event.eventId}::uuid, ${origin}, ${event.turnId || null}::uuid, ${eventKind(event)},
            ${eventItemId(event.body) ?? null}, input.payload,
            compact.raw, compact.refs,
            ${occurredAt}
    FROM (VALUES (${payloadJson}::jsonb)) input(payload)
    CROSS JOIN LATERAL thread_event_apply_raw_refs(${raw}::jsonb,input.payload,
      ${compact?.refs ?? null}::jsonb) compact
  `;
};
