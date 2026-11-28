import type { SqlClient } from "effect/sql";
import type { HistoryFilter, HistoryKey, Segment } from "./provider-history-rows.ts";

export const pageKeys = 12;

export type KeyQuery = { limit: number; seek?: { seq: string; rank: number; id: string }; summary?: boolean };

export function historyKeys(
  sql: SqlClient.SqlClient,
  seg: Segment,
  after: string,
  filter: HistoryFilter,
  incremental: boolean,
  page: KeyQuery,
) {
  const cutoff = seg.cutoff;

  const selected = page.summary
    ? sql`(SELECT * FROM eligible WHERE category IN ('input','user_message') ORDER BY pos,rank,id LIMIT 1)
       UNION (SELECT * FROM eligible WHERE category IN ('input','steer','user_message') ORDER BY pos DESC,rank DESC,id DESC LIMIT 8)
       UNION (SELECT DISTINCT ON (category) * FROM eligible WHERE category IN ('goal','plan','context_compaction')
         ORDER BY category,pos DESC,rank DESC,id DESC)
       UNION (SELECT * FROM eligible WHERE category IN ('end','command_execution','tool_call','file_change','background_task')
         ORDER BY pos DESC,rank DESC,id DESC LIMIT 8)
       UNION (SELECT * FROM eligible ORDER BY pos DESC,rank DESC,id DESC LIMIT 12)`
    : sql`SELECT * FROM eligible ORDER BY pos,rank,id LIMIT ${page.limit}`;

  return sql<HistoryKey>`WITH visible_turns AS NOT MATERIALIZED (
    SELECT u.id,u.trigger,u.first_seq,coalesce(u.last_seq,CASE WHEN u.status IN ('failed','interrupted')
      AND u.completed_at<=${seg.settled_at}::timestamptz THEN coalesce((SELECT e.seq FROM thread_events e
        WHERE e.thread_id=u.thread_id AND e.seq<=${cutoff}::bigint AND e.recorded_at<=u.completed_at ORDER BY e.seq DESC LIMIT 1),0) END) AS last_seq,
      coalesce(u.input->>'text','')<>'' AS has_input
    FROM turns u WHERE u.thread_id=${seg.id}::uuid AND u.status<>'queued' AND u.withdrawn IS NULL
      AND thread_turn_visible_at(u.id,${cutoff}::bigint) AND thread_turn_visible_at(u.id,${seg.visible}::bigint)
      AND (${filter.turn_id ?? null}::uuid IS NULL OR u.id=${filter.turn_id ?? null}::uuid)
    ), keys AS (
      SELECT 'input' AS kind,u.id::text AS id,u.id AS turn_id,coalesce(u.first_seq,u.last_seq) AS pos,'input' AS category FROM visible_turns u
      UNION ALL SELECT 'end',u.id::text,u.id,u.last_seq,'end' FROM visible_turns u
      UNION ALL SELECT 'steer',s.id::text,u.id,s.delivered_seq,'steer' FROM visible_turns u
        JOIN turn_steers s ON s.turn_id=u.id WHERE s.status='delivered'
      UNION ALL SELECT 'goal',e.event_id::text,e.turn_id,e.seq,'goal' FROM thread_events e LEFT JOIN visible_turns u ON e.turn_id=u.id
        WHERE e.thread_id=${seg.id}::uuid AND e.kind='goal_state' AND (u.id IS NOT NULL OR (e.turn_id IS NULL AND ${filter.turn_id ?? null}::uuid IS NULL))
      UNION ALL SELECT 'item',i.item_id,i.turn_id,
         ${
           incremental
             ? sql`CASE WHEN i.first_seq<=${after}::bigint THEN CASE WHEN i.last_seq<=${cutoff}::bigint THEN i.last_seq
          ELSE (SELECT max(e.seq) FROM thread_events e WHERE e.thread_id=i.thread_id AND e.item_id=i.item_id AND e.seq>${after}::bigint AND e.seq<=${cutoff}::bigint) END ELSE i.first_seq END`
             : sql`i.first_seq`
         },
        CASE WHEN i.type='todo_list' OR (i.type='agent_bus_call' AND i.content #>> '{agentBusCall,toolName}'='update_tasks')
          OR (i.type='tool_call' AND i.content #>> '{toolCall,name}' IN ('TodoWrite','update_plan','todo_write')) THEN 'plan'
          ELSE i.type END
      FROM thread_items i LEFT JOIN visible_turns u ON u.id=i.turn_id WHERE i.thread_id=${seg.id}::uuid
        AND i.first_seq<=${cutoff}::bigint AND i.last_seq>${after}::bigint
        ${page.seek && !incremental ? sql`AND i.first_seq>=${page.seek.seq}::bigint` : sql``}
        AND (u.id IS NOT NULL OR (i.turn_id IS NULL AND ${filter.turn_id ?? null}::uuid IS NULL))
        AND i.type NOT IN ('reasoning','provider_item','model_change')
        AND (i.type<>'user_message' OR
          (coalesce(i.content->'userMessage'->>'clientId','')<>coalesce(u.id::text,'-')
           AND NOT coalesce(u.has_input AND u.trigger NOT IN ('import','provider'),false)
           AND NOT EXISTS(SELECT 1 FROM turns x WHERE x.id=u.id AND x.input->>'text'=i.content->'userMessage'->>'text')
           AND NOT EXISTS(SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.id::text=i.content->'userMessage'->>'clientId')))
    ), ordered AS (
      SELECT kind,id COLLATE "C" AS id,coalesce(turn_id::text,'') AS turn_id,pos,category,
        CASE kind WHEN 'input' THEN 0 WHEN 'end' THEN 2 ELSE 1 END AS rank FROM keys
      WHERE (pos>${after}::bigint OR (pos=0 AND ${!incremental})) AND pos<=${cutoff}::bigint
        AND (${filter.item_id ?? null}::text IS NULL OR id=${filter.item_id ?? null})
    ), eligible AS (
      SELECT * FROM ordered ${page.seek ? sql`WHERE (pos,rank,id)>=(${page.seek.seq}::bigint,${page.seek.rank},${page.seek.id} COLLATE "C")` : sql``}
    ), selected AS (${selected})
    SELECT kind,id,turn_id,pos::text AS seq FROM selected ORDER BY pos,rank,id`;
}
