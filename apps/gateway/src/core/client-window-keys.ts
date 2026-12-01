import { Effect } from "effect";
import { forkChain } from "../computers/range-seed.ts";
import { turnVisible } from "../store/thread-history-sql.ts";
import { isSqlite, textSet } from "../store/storage-sql.ts";
import type { SqlClient, Statement } from "effect/sql";
import { ui } from "@canopy/contracts";

type Key = { kind: string; entity_id: string; turn_id: string };

/** Compare the integer column, including on the largest int64. A missing anchor starts
 * at the newest row, and tied positions continue by entity ID. */
function page(sql: SqlClient.SqlClient, candidates: Statement.Fragment, before: string, limit: number) {
  return sql<Key>`WITH candidates AS MATERIALIZED (${candidates}),
    anchor AS (SELECT position,entity_id FROM candidates WHERE entity_id=${before || null} LIMIT 1)
    SELECT c.kind,c.entity_id,c.turn_id FROM candidates c
    LEFT JOIN anchor a ON true WHERE a.position IS NULL OR (c.position,c.entity_id)<(a.position,a.entity_id)
    ORDER BY c.position DESC,c.entity_id DESC LIMIT ${limit + 1}`;
}

/** ID-only keyset selection; no historical content crosses the database boundary. */
export function clientWindowKeys(sql: SqlClient.SqlClient, thread: string, request: ui.WatchThreadRequest) {
  return Effect.gen(function* () {
    const size = Math.max(1, Math.min(request.pageSize || 24, 100));
    const itemLimit = Math.min(128, size * 6);

    const chain = forkChain(sql, thread);
    // Keep the fork chain outermost on SQLite so each step seeks by thread ID.
    const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

    const turns = yield* page(
      sql,
      sql`
      SELECT 'turn' AS kind,(u.id || '') AS entity_id,(u.ordinal-CAST(c.level AS BIGINT)*1000000000) AS position,CAST(u.id AS TEXT) AS turn_id
        FROM (${chain}) c ${join} turns u ON u.thread_id=c.thread_id
        WHERE u.status<>'queued' AND (c.upto_seq IS NULL OR u.last_seq<=c.upto_seq)
          AND ${turnVisible(sql, sql`u.id`, sql`c.upto_seq`)}
      UNION ALL SELECT kind,entity_id,position,turn_id FROM thread_replication_seed_entities WHERE thread_id=${thread} AND kind='legacy_turn'`,
      request.beforeTurnId,
      size,
    );

    const items = yield* page(
      sql,
      sql`
      SELECT 'item' AS kind,i.item_id AS entity_id,(i.first_seq-CAST(c.level AS BIGINT)*1000000000) AS position,coalesce(CAST(i.turn_id AS TEXT),'') AS turn_id
        FROM (${chain}) c ${join} thread_items i ON i.thread_id=c.thread_id
        WHERE (c.upto_seq IS NULL OR i.first_seq<=c.upto_seq) AND ${turnVisible(sql, sql`i.turn_id`, sql`c.upto_seq`)}
      UNION ALL SELECT kind,entity_id,position,turn_id FROM thread_replication_seed_entities WHERE thread_id=${thread} AND kind='legacy_item'`,
      request.beforeItemId,
      itemLimit,
    );

    const metadata = yield* sql<{
      kind: string;
      entity_id: string;
    }>`SELECT 'interaction' AS kind,CAST(id AS TEXT) AS entity_id
      FROM interaction_requests WHERE thread_id=${thread} AND status='pending' ORDER BY created_at DESC LIMIT 32`;

    const extras = yield* sql<{ kind: string; entity_id: string }>`
      SELECT 'notice' AS kind,CAST(n.seq AS TEXT) AS entity_id FROM (SELECT seq FROM thread_events WHERE thread_id=${thread} AND kind='notice' ORDER BY seq DESC LIMIT 32) n
      UNION ALL SELECT 'steer',CAST(s.id AS TEXT) FROM (SELECT id FROM turn_steers WHERE thread_id=${thread} ORDER BY created_at DESC LIMIT 32) s
      UNION ALL SELECT 'goal',CAST(${thread} AS TEXT) WHERE EXISTS(SELECT 1 FROM goals WHERE thread_id=${thread})
      UNION ALL SELECT 'turn',CAST(u.id AS TEXT) FROM (SELECT id FROM turns WHERE thread_id=${thread} AND status='queued' ORDER BY ordinal LIMIT 32) u
      UNION ALL SELECT 'delivery',CAST(a.id AS TEXT) FROM (SELECT id FROM agent_bus_calls WHERE source_thread_id=${thread} ORDER BY created_at DESC LIMIT 32) a`;

    const selectedTurns = turns.slice(0, size);
    const selectedItems = items.slice(0, itemLimit);
    const itemIds = selectedItems.filter((item) => item.kind === "item").map((item) => item.entity_id);

    // The projected IDs are opaque text. Concatenation drops SQLite's UUID NOCASE
    // collation for both a turn's page key and a steer's comparison with JSON clientId.
    const steers = yield* sql<{ kind: string; entity_id: string }>`
      SELECT 'steer' AS kind,CAST(s.id AS TEXT) AS entity_id
      FROM (${chain}) c ${join} thread_items i ON i.thread_id=c.thread_id
      JOIN turn_steers s ON s.thread_id=i.thread_id AND (s.id || '')=i.content->'userMessage'->>'clientId'
      WHERE i.item_id IN (${textSet(sql, itemIds)})
        AND (c.upto_seq IS NULL OR i.first_seq<=c.upto_seq) AND ${turnVisible(sql, sql`i.turn_id`, sql`c.upto_seq`)}`;

    const supporting = selectedItems.flatMap((item) =>
      item.turn_id ? [{ kind: item.kind === "legacy_item" ? "legacy_turn" : "turn", entity_id: item.turn_id }] : [],
    );

    const keys = new Map(
      [
        ...selectedTurns,
        ...selectedItems,
        ...supporting,
        ...steers,
        ...metadata,
        ...extras,
        { kind: "thread", entity_id: thread },
      ].map((key) => [`${key.kind}:${key.entity_id}`, { ...key, seq: "0" }]),
    );

    return {
      keys: [...keys.values()],
      turnIds: selectedTurns.map((turn) => turn.entity_id),
      turnsMore: turns.length > size,
      itemsMore: items.length > itemLimit,
      beforeTurn: selectedTurns.at(-1)?.entity_id ?? request.beforeTurnId,
      beforeItem: selectedItems.at(-1)?.entity_id ?? request.beforeItemId,
    };
  });
}
