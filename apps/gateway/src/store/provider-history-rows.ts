import { isSqlite, uuidSet, textSet, threadEventPayloads } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { forkChain } from "./range-seed.ts";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { ItemSchema, ThreadEventSchema, type Item } from "@canopy/contracts";
import { attachmentPath, reduceItem } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { THREAD_BLOB_BYTES } from "./preview-policy.ts";
import type { HistorySummary } from "./provider-history-summary.ts";
import {
  historyBlobRefs,
  historyInput,
  historyItem,
  historyOutcome,
  historyRole,
  type HistoryText,
} from "./provider-history-items.ts";
import { cleanHistoryText } from "./provider-history-redaction.ts";
import type { TurnRow } from "./rows.ts";

export interface Segment {
  id: string;
  level: number;
  cutoff: string;
  visible: string;
  settled_at: string | null;
}

export interface HistoryKey {
  seq: string;
  turn_id: string;
  id: string;
  kind: "input" | "item" | "end" | "steer" | "goal";
}

export type HistoryEntry = HistoryText & {
  turn_id: string;
  item_id: string;
};

export interface HistoryFilter {
  turn_id?: string;
  item_id?: string;
}

export const historySegments = (sql: SqlClient.SqlClient, thread: string, through: string) =>
  sql<Segment>`WITH segments AS (
    SELECT t.id,c.level,coalesce(c.upto_seq,${isSqlite(sql) ? sql`min` : sql`least`}(CAST(${through} AS BIGINT),t.last_seq)) AS cutoff,
      coalesce(c.upto_seq,t.last_seq) AS visible,
      (SELECT recorded_at FROM thread_events WHERE thread_id=t.id AND seq=coalesce(c.upto_seq,CAST(${through} AS BIGINT))) AS recorded,
      (SELECT min(s.created_at) FROM thread_provider_switches s WHERE c.level=0 AND s.thread_id=t.id AND s.state='completed'
          AND s.through_seq=CAST(${through} AS BIGINT)) AS switched
    FROM threads root CROSS JOIN (${forkChain(sql, thread)}) c
    JOIN threads t ON t.id=c.thread_id AND t.owner_user_id=root.owner_user_id AND t.memory_audience=root.memory_audience
    WHERE root.id=${thread} AND root.deleted_at IS NULL AND root.moved_to IS NULL AND t.purged_at IS NULL)
    SELECT id,level,CAST(cutoff AS TEXT) AS cutoff,CAST(visible AS TEXT) AS visible,
      CAST(CASE WHEN switched IS NULL OR recorded>=switched THEN recorded ELSE switched END AS TEXT) AS settled_at
    FROM segments ORDER BY level DESC`;

// Load only the typed item state. Once a fork or switch cuts through an item,
// replay its canonical events through that point using the ingest reducer.
function readItems(sql: SqlClient.SqlClient, seg: Segment, ids: string[], summary?: HistorySummary) {
  return Effect.gen(function* () {
    if (!ids.length) return [];

    let allowed = ids;

    if (summary) {
      // Measure bounded candidates and probe at most 513 deltas before choosing a projection.
      const sizes = yield* sql<{ item_id: string; bytes: number }>`SELECT i.item_id,
        CASE WHEN i.last_seq<=CAST(${seg.cutoff} AS BIGINT) THEN octet_length(CAST(i.content AS TEXT))
        ELSE (SELECT CASE WHEN count(*)>512 THEN 2147483647 ELSE coalesce(sum(octet_length(CAST(${isSqlite(sql) ? sql`json_remove(payload,'$.rawJson')` : sql`payload-'rawJson'`} AS TEXT))),0) END
          FROM (SELECT e.payload FROM ${threadEventPayloads(sql)} e WHERE e.thread_id=i.thread_id
            AND e.item_id=i.item_id AND e.seq<=CAST(${seg.cutoff} AS BIGINT) LIMIT 513) deltas)
        END AS bytes FROM thread_items i WHERE i.thread_id=${seg.id} AND i.item_id IN (${textSet(sql, ids)}) ORDER BY i.first_seq`;

      allowed = sizes.flatMap((r) => (summary.admitPayload(Number(r.bytes)) ? [r.item_id] : []));
    }

    const field = sql`CASE type WHEN 'command_execution' THEN 'commandExecution' ELSE 'backgroundTask' END`;

    const rows = yield* sql<{ item_id: string; content: JsonValue | null }>`
      SELECT item_id, CASE WHEN last_seq>CAST(${seg.cutoff} AS BIGINT) THEN NULL
        WHEN item_id IN (${textSet(sql, allowed)}) THEN content
        ELSE ${
          isSqlite(sql)
            ? sql`json_object('itemId',item_id,'status',content->'status',${field},
          json_patch(json_object('output','[Full output available via read_provider_history]'),
            json_object('command',content->(${field})->'command','exitCode',content->(${field})->'exitCode')))`
            : sql`jsonb_build_object('itemId' ,item_id,'status',content->'status',${field},
          jsonb_strip_nulls(jsonb_build_object('command',content->(${field})->'command','exitCode',content->(${field})->'exitCode',
            'output','[Full output available via read_provider_history]')))`
        } END AS content
      FROM thread_items WHERE thread_id=${seg.id} AND item_id IN (${textSet(sql, ids)})
        AND (item_id IN (${textSet(sql, allowed)}) OR (type IN ('command_execution','background_task') AND last_seq<=CAST(${seg.cutoff} AS BIGINT)
          AND length(content->(${field})->>'command')<=2048))`.pipe(Effect.map(jsonRows(sql, "content")));

    const items = rows.flatMap((r) =>
      r.content ? [fromJson(ItemSchema, r.content, { ignoreUnknownFields: true })] : [],
    );

    const historical = rows.flatMap((r) => (r.content ? [] : [r.item_id]));

    if (!historical.length) return items;
    const rebuilt = new Map<string, Item>();

    let after = "0";

    while (true) {
      const events = yield* sql<{ seq: string; item_id: string; payload: JsonValue }>`
        SELECT CAST(e.seq AS TEXT) AS seq,e.item_id,${isSqlite(sql) ? sql`json_remove(e.payload,'$.rawJson')` : sql`e.payload-'rawJson'`} AS payload
        FROM ${threadEventPayloads(sql)} e WHERE e.thread_id=${seg.id}
        AND e.seq>CAST(${after} AS BIGINT) AND e.seq<=CAST(${seg.cutoff} AS BIGINT) AND e.item_id IN (${textSet(sql, historical)}) ORDER BY e.seq LIMIT 48`.pipe(
        Effect.map(jsonRows(sql, "payload")),
      );

      for (const e of events) {
        const next = reduceItem(
          rebuilt.get(e.item_id),
          fromJson(ThreadEventSchema, e.payload, { ignoreUnknownFields: true }).body,
        );

        if (next) rebuilt.set(e.item_id, next);
      }

      if (events.length < 48) break;
      after = events.at(-1)!.seq;
    }

    return items.concat([...rebuilt.values()]);
  });
}

export function readHistoryBlobs(sql: SqlClient.SqlClient, thread: string, items: Item[], summary?: HistorySummary) {
  let hashes = [
    ...new Set(
      items
        .flatMap(historyBlobRefs)
        .flatMap((b) => (["text/plain", "text/x-diff", "application/json"].includes(b.mimeType) ? [b.sha256] : [])),
    ),
  ];

  return Effect.gen(function* () {
    const blobs = new Map<string, string>();

    if (!hashes.length) return blobs;

    if (summary) {
      const sizes = yield* sql<{ sha256: string; size_bytes: number }>`SELECT b.sha256,b.size_bytes FROM blobs b
        JOIN thread_blobs r USING(sha256) WHERE r.thread_id=${thread} AND r.verified AND b.sha256 IN (${textSet(sql, hashes)})
        AND b.mime_type IN ('text/plain','text/x-diff','application/json') AND b.size_bytes<=${THREAD_BLOB_BYTES} ORDER BY b.sha256`;

      hashes = sizes.flatMap((row) => {
        if (summary.admitPayload(Number(row.size_bytes))) return [row.sha256];
        blobs.set(row.sha256, "[Full output available via read_provider_history]");

        return [];
      });

      if (!hashes.length) return blobs;
    }

    const chunks = yield* sql<{
      sha256: string;
      data: Uint8Array;
    }>`SELECT b.sha256,${isSqlite(sql) ? sql`b.data` : sql`substring(b.data FROM p FOR 1048576)`} AS data
      FROM thread_blobs r JOIN blobs b USING(sha256)
      ${isSqlite(sql) ? sql`` : sql`CROSS JOIN LATERAL generate_series(1,octet_length(b.data),1048576) p`}
      WHERE r.thread_id=${thread} AND r.verified AND r.sha256 IN (${textSet(sql, hashes)})
      AND b.mime_type IN ('text/plain','text/x-diff','application/json') AND b.size_bytes<=${THREAD_BLOB_BYTES}
      ORDER BY b.sha256${isSqlite(sql) ? sql`` : sql`,p`}`;

    const grouped = Map.groupBy(chunks, (c) => c.sha256);

    for (const [sha, parts] of grouped) blobs.set(sha, Buffer.concat(parts.map((p) => p.data)).toString("utf8"));

    return blobs;
  });
}

function attachmentPaths(sql: SqlClient.SqlClient, segment: string, turns: string[]) {
  return Effect.gen(function* () {
    const paths = new Map<string, string>();

    if (!turns.length) return paths;

    const rows = yield* sql<{
      id: string;
      name: string;
      root: string;
      os: string;
    }>`SELECT a.id,a.name,w.capabilities->>'attachmentsRoot' AS root,w.os FROM attachments a
      JOIN threads t ON t.id=a.thread_id AND t.owner_user_id=a.owner_user_id
      JOIN workers w ON w.id=t.worker_id WHERE a.thread_id=${segment} AND a.turn_id IN (${uuidSet(sql, turns)})`;

    for (const f of rows) if (f.root) paths.set(f.id, attachmentPath(f.root, f.os, segment, f.id, f.name));

    return paths;
  });
}

function admittedInputs(sql: SqlClient.SqlClient, segment: string, keys: HistoryKey[], summary?: HistorySummary) {
  return Effect.gen(function* () {
    if (!summary || !keys.some((k) => k.kind === "input" || k.kind === "steer")) return undefined;
    const inputIds = keys.flatMap((k) => (k.kind === "input" ? [k.id] : []));
    const steerIds = keys.flatMap((k) => (k.kind === "steer" ? [k.id] : []));

    const sizes = yield* sql<{
      id: string;
      bytes: number;
    }>`SELECT id,octet_length(CAST(input AS TEXT)) AS bytes FROM turns
      WHERE thread_id=${segment} AND id IN (${uuidSet(sql, inputIds)}) UNION ALL
      SELECT id,octet_length(CAST(input AS TEXT)) FROM turn_steers WHERE thread_id=${segment} AND id IN (${uuidSet(sql, steerIds)})`;

    return sizes.flatMap((r) => (summary.admitPayload(r.bytes) ? [r.id] : []));
  });
}

function inputProjection(
  sql: SqlClient.SqlClient,
  input: Statement.Fragment,
  id: Statement.Fragment,
  admitted?: string[],
  summary?: HistorySummary,
) {
  if (!admitted) return input;

  return sql`CASE WHEN ${id} IN (${uuidSet(sql, admitted)}) THEN ${input}
    WHEN ${isSqlite(sql) ? sql`json_type(${input},'$.shellCommand') IS NOT NULL` : sql`${input} ? 'shellCommand'`} THEN ${isSqlite(sql) ? sql`'{}'` : sql`'{}'::jsonb`}
    ELSE ${isSqlite(sql) ? sql`json_object` : sql`jsonb_build_object`}('message',substr(coalesce(${input}->>'message',${input}->>'text',''),1,2048)
      || ${summary?.purpose === "fork" ? "…" : "… [Complete message available via read_provider_history]"},
      'humanAuthored',${isSqlite(sql) ? sql`json(coalesce(${input}->'humanAuthored','true'))` : sql`coalesce(${input}->'humanAuthored','true'::jsonb)`}) END`;
}

type InputRow = {
  author: string | null;
  id: string;
  input: TurnRow["input"];
  trigger: string;
  source_kind: string | null;
  human_answer: boolean;
  delivered: boolean;
  status: string;
  reason: string;
};

export function historyBatch(sql: SqlClient.SqlClient, seg: Segment, keys: HistoryKey[], summary?: HistorySummary) {
  return Effect.gen(function* () {
    const entries = new Map<string, HistoryText>();

    const put = (key: string, entry: HistoryText | undefined) => {
      if (entry) entries.set(key, entry);
    };

    const turnIds = keys.flatMap((k) => (["input", "end"].includes(k.kind) ? [k.turn_id] : []));

    const admitted = yield* admittedInputs(sql, seg.id, keys, summary);

    const paths = yield* attachmentPaths(
      sql,
      seg.id,
      keys.flatMap((k) => (["input", "steer"].includes(k.kind) ? [k.turn_id] : [])),
    );

    if (turnIds.length) {
      const turns = yield* sql<InputRow>`SELECT u.id,CASE WHEN u.id IN (${uuidSet(
        sql,
        keys.flatMap((k) => (k.kind === "input" ? [k.turn_id] : [])),
      )}) THEN ${inputProjection(sql, sql`u.input`, sql`u.id`, admitted, summary)} ELSE ${isSqlite(sql) ? sql`'{}'` : sql`'{}'::jsonb`} END AS input,u.trigger,coalesce(s.source_kind,u.input->>'sourceKind') AS source_kind,
        s.source_thread_id IS NULL AND s.answer_bot_id IS NULL AS human_answer,u.status,(u.first_seq IS NOT NULL OR u.started_at IS NOT NULL) AS delivered,
        coalesce(CAST(s.source_thread_id AS TEXT),CAST(s.answer_bot_id AS TEXT),CAST(u.author_user_id AS TEXT)) AS author,
        coalesce(u.error,u.interrupt_reason,'') AS reason FROM turns u JOIN turn_sources s ON s.turn_id=u.id
        WHERE u.thread_id=${seg.id} AND u.id IN (${uuidSet(sql, turnIds)})`.pipe(Effect.map(jsonRows(sql, "input")));

      for (const u of turns) {
        if (summary?.purpose === "fork" && (u.input.shellCommand !== undefined || u.input.shellResult)) continue;

        const input = historyInput(
          u.input,
          u.input.humanAuthored === false && u.trigger === "user"
            ? "platform"
            : historyRole(u.trigger, u.source_kind, u.human_answer),
          u.source_kind || "message",
          u.author,
          paths,
        );

        if (input && !u.delivered) input.status = "submitted";
        put("input:" + u.id, input);
        put("end:" + u.id, historyOutcome(u.status, u.reason));
      }
    }

    const steerIds = keys.flatMap((k) => (k.kind === "steer" ? [k.id] : []));

    if (steerIds.length) {
      const steers = yield* sql<{
        id: string;
        input: TurnRow["input"];
        role: string;
        author: string | null;
      }>`SELECT s.id,${inputProjection(sql, sql`s.input`, sql`s.id`, admitted, summary)} AS input,
        coalesce(s.author_user_id,q.answered_by,q.answered_by_thread_id,c.source_thread_id) AS author,
        CASE WHEN s.author_user_id IS NOT NULL OR q.answered_by IS NOT NULL THEN 'user'
          WHEN s.background_note OR s.notification_call_id IS NOT NULL THEN 'platform' ELSE 'agent' END AS role
        FROM turn_steers s LEFT JOIN interaction_requests q ON q.question_call_id=s.agent_call_id LEFT JOIN agent_bus_calls c ON c.id=s.agent_call_id
        WHERE s.thread_id=${seg.id} AND s.id IN (${uuidSet(sql, steerIds)})`.pipe(Effect.map(jsonRows(sql, "input")));

      for (const s of steers) {
        if (summary?.purpose === "fork" && (s.input.shellCommand !== undefined || s.input.shellResult)) continue;
        put("steer:" + s.id, historyInput(s.input, s.role, "steer", s.author, paths));
      }
    }

    const goalIds = keys.flatMap((k) => (k.kind === "goal" ? [k.id] : []));

    if (goalIds.length) {
      const events = yield* sql<{
        id: string;
        payload: JsonValue;
      }>`SELECT event_id AS id,${isSqlite(sql) ? sql`json_remove(payload,'$.rawJson')` : sql`payload-'rawJson'`} AS payload FROM thread_events
        WHERE thread_id=${seg.id} AND kind='goal_state' AND event_id IN (${uuidSet(sql, goalIds)})`.pipe(
        Effect.map(jsonRows(sql, "payload")),
      );

      for (const e of events) {
        const { body } = fromJson(ThreadEventSchema, e.payload, { ignoreUnknownFields: true });

        if (body.case !== "goalState") continue;
        const v = body.value;
        put("goal:" + e.id, {
          role: "platform",
          kind: "goal",
          status: v.nativeStatus,
          text: cleanHistoryText(
            [v.objective, v.condition, `Tokens used: ${v.tokensUsed}; budget: ${v.tokenBudget}`]
              .filter(Boolean)
              .join("\n"),
          ),
        });
      }
    }

    const items = yield* readItems(
      sql,
      seg,
      keys.flatMap((k) => (k.kind === "item" ? [k.id] : [])),
      summary,
    );

    const byId = new Map(items.map((item) => [item.itemId, item]));

    // Detail pages may stop in the middle of a row. Authorize and fetch its blobs only when visited.
    return (key: HistoryKey) => {
      const item = key.kind === "item" ? byId.get(key.id) : undefined;

      if (!item) return Effect.succeed(entries.get(key.kind + ":" + key.id));

      return readHistoryBlobs(sql, seg.id, [item], summary).pipe(Effect.map((blobs) => historyItem(item, blobs)));
    };
  });
}
