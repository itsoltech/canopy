import { isSqlite } from "./storage-sql.ts";
import { turnVisible } from "./thread-history-sql.ts";
import type { SqlClient } from "effect/sql";
import type { HistoryFilter, HistoryKey, Segment } from "./provider-history-rows.ts";

export const pageKeys = 12;

export type KeyQuery = {
  limit: number;
  seek?: { seq: string; rank: number; id: string };
  summary?: boolean;
  messagesOnly?: boolean;
};

export function historyKeys(
  sql: SqlClient.SqlClient,
  seg: Segment,
  after: string,
  filter: HistoryFilter,
  incremental: boolean,
  page: KeyQuery,
) {
  const cutoff = seg.cutoff;
  const keyCollation = isSqlite(sql) ? sql`BINARY` : sql`"C"`;

  const selected = page.summary
    ? sql`SELECT * FROM (SELECT * FROM eligible WHERE category IN ('input','user_message') ORDER BY pos,rank,id LIMIT 1) first_input
       UNION SELECT * FROM (SELECT * FROM eligible WHERE category IN ('input','steer','user_message') ORDER BY pos DESC,rank DESC,id DESC LIMIT 8) recent
       UNION SELECT kind,id,turn_id,pos,category,rank FROM (SELECT eligible.*,
         row_number() OVER (PARTITION BY category ORDER BY pos DESC,rank DESC,id DESC) AS category_row
         FROM eligible WHERE category IN ('goal','plan','context_compaction')) latest WHERE category_row=1
       UNION SELECT * FROM (SELECT * FROM eligible WHERE category IN ('end','command_execution','tool_call','file_change','background_task')
         ORDER BY pos DESC,rank DESC,id DESC LIMIT 8) recent
       UNION SELECT * FROM (SELECT * FROM eligible ORDER BY pos DESC,rank DESC,id DESC LIMIT 12) tail`
    : sql`SELECT * FROM eligible ORDER BY pos,rank,id LIMIT ${page.limit}`;

  return sql<HistoryKey>`WITH visible_turns AS NOT MATERIALIZED (
    SELECT u.id,u.trigger,u.first_seq,coalesce(u.last_seq,CASE WHEN u.status IN ('failed','interrupted')
      AND u.completed_at<=${isSqlite(sql) ? sql`${seg.settled_at}` : sql`${seg.settled_at}::timestamptz`} THEN coalesce((SELECT e.seq FROM thread_events e
        WHERE e.thread_id=u.thread_id AND e.seq<=CAST(${cutoff} AS BIGINT) AND e.recorded_at<=u.completed_at ORDER BY e.seq DESC LIMIT 1),0) END) AS last_seq,
      coalesce(u.input->>'text','')<>'' AS has_input
    FROM turns u WHERE u.thread_id=${seg.id} AND u.status<>'queued' AND u.withdrawn IS NULL
      AND ${turnVisible(sql, sql`u.id`, sql`CAST(${cutoff} AS BIGINT)`)} AND ${turnVisible(sql, sql`u.id`, sql`CAST(${seg.visible} AS BIGINT)`)}
      AND ${filter.turn_id ? sql`u.id=${filter.turn_id}` : sql`true`}
    ), keys AS (
      SELECT 'input' AS kind,CAST(u.id AS TEXT) AS id,u.id AS turn_id,coalesce(u.first_seq,u.last_seq) AS pos,'input' AS category FROM visible_turns u
      UNION ALL SELECT 'end',CAST(u.id AS TEXT),u.id,u.last_seq,'end' FROM visible_turns u
      UNION ALL SELECT 'steer',CAST(s.id AS TEXT),u.id,s.delivered_seq,'steer' FROM visible_turns u
        JOIN turn_steers s ON s.turn_id=u.id WHERE s.status='delivered'
      UNION ALL SELECT 'goal',CAST(e.event_id AS TEXT),e.turn_id,e.seq,'goal' FROM thread_events e LEFT JOIN visible_turns u ON e.turn_id=u.id
        WHERE e.thread_id=${seg.id} AND e.kind='goal_state' AND (u.id IS NOT NULL OR (e.turn_id IS NULL AND ${!filter.turn_id}))
      UNION ALL SELECT 'item',i.item_id,i.turn_id,
         ${
           incremental
             ? sql`CASE WHEN i.first_seq<=CAST(${after} AS BIGINT) THEN CASE WHEN i.last_seq<=CAST(${cutoff} AS BIGINT) THEN i.last_seq
          ELSE (SELECT max(e.seq) FROM thread_events e WHERE e.thread_id=i.thread_id AND e.item_id=i.item_id AND e.seq>CAST(${after} AS BIGINT) AND e.seq<=CAST(${cutoff} AS BIGINT)) END ELSE i.first_seq END`
             : sql`i.first_seq`
         },
        CASE WHEN i.type='todo_list' OR (i.type='agent_bus_call' AND i.content->'agentBusCall'->>'toolName'='update_tasks')
          OR (i.type='tool_call' AND i.content->'toolCall'->>'name' IN ('TodoWrite','update_plan','todo_write')) THEN 'plan'
          ELSE i.type END
      FROM thread_items i LEFT JOIN visible_turns u ON u.id=i.turn_id WHERE i.thread_id=${seg.id}
        AND i.first_seq<=CAST(${cutoff} AS BIGINT) AND i.last_seq>CAST(${after} AS BIGINT)
        ${page.seek && !incremental ? sql`AND i.first_seq>=CAST(${page.seek.seq} AS BIGINT)` : sql``}
        AND (u.id IS NOT NULL OR (i.turn_id IS NULL AND ${!filter.turn_id}))
        AND i.type NOT IN ('reasoning','provider_item','model_change')
        AND (i.type<>'user_message' OR
          (coalesce(i.content->'userMessage'->>'clientId','')<>coalesce(CAST(u.id AS TEXT),'-')
           AND NOT coalesce(u.has_input AND u.trigger NOT IN ('import','provider'),false)
           AND NOT EXISTS(SELECT 1 FROM turns x WHERE x.id=u.id AND x.input->>'text'=i.content->'userMessage'->>'text')
           AND NOT EXISTS(SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND (s.id || '')=i.content->'userMessage'->>'clientId')))
    ), ordered AS (
      SELECT kind,id COLLATE ${keyCollation} AS id,coalesce(CAST(turn_id AS TEXT),'') AS turn_id,pos,category,
        CASE kind WHEN 'input' THEN 0 WHEN 'end' THEN 2 ELSE 1 END AS rank FROM keys
      WHERE ${page.messagesOnly ? sql`category IN ('input','steer','user_message','agent_message')` : sql`true`}
        AND (pos>CAST(${after} AS BIGINT) OR (pos=0 AND ${!incremental})) AND pos<=CAST(${cutoff} AS BIGINT)
        AND (CAST(${filter.item_id ?? null} AS TEXT) IS NULL OR id COLLATE ${keyCollation}=${filter.item_id ?? null})
    ), eligible AS (
      SELECT * FROM ordered ${page.seek ? sql`WHERE (pos,rank,id)>=(CAST(${page.seek.seq} AS BIGINT),${page.seek.rank},${page.seek.id} COLLATE ${keyCollation})` : sql``}
    ), selected AS (${selected})
    SELECT kind,id,turn_id,CAST(pos AS TEXT) AS seq FROM selected ORDER BY pos,rank,id`;
}
