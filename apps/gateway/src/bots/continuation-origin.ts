import { isSqlite } from "./storage.ts";
import type { SqlClient, Statement } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-turn.ts";

const privateTurn = (sql: SqlClient.SqlClient, turn: Statement.Fragment) =>
  sql`${turn}.conversation_id IS NULL AND ${turn}.slack_context_epoch IS NULL AND ${turn}.exchange_id IS NULL
    AND ${turn}.remote_recipient_ref IS NULL AND ${turn}.reply_to_bot_id IS NULL AND NOT ${turn}.reaction_input
    AND ${turn}.handoff_configuration IS NULL`;

/** Trace private completions to the call that established the watch, then to the owner request or automation. */
export function botContinuationOrigin(sql: SqlClient.SqlClient) {
  if (isSqlite(sql))
    return sql`LEFT JOIN json_each((WITH RECURSIVE chain(id,request,hops,parked_depth) AS (
      SELECT t.id,t.client_request_id,t.hops,0
      WHERE (r.id IS NOT NULL OR substr(t.client_request_id,1,7)='thread:') AND ${privateTurn(sql, sql`t`)}
      UNION ALL
      SELECT s.id,s.client_request_id,s.hops,c.parked_depth+1
      FROM chain c JOIN bot_approvals a ON a.id=substr(c.request,8) AND c.request='parked:' || a.id
        AND a.parked AND a.bot_id=t.bot_id AND c.parked_depth<16
      JOIN bot_turns s ON s.id=a.turn_id AND s.bot_id=t.bot_id AND s.hops=c.hops
        AND s.routine_id IS t.routine_id AND ${privateTurn(sql, sql`s`)}
      UNION ALL
      SELECT s.id,s.client_request_id,s.hops,c.parked_depth
      FROM chain c JOIN bot_thread_watches w ON w.call_id=substr(c.request,8) AND c.request='thread:' || w.call_id
        AND w.delivered AND w.bot_id=t.bot_id AND w.hops=c.hops AND w.hops>=2
      JOIN bot_tool_calls call ON call.id=w.call_id AND call.tool->>'source'='platform'
      JOIN bot_turns s ON s.id=call.turn_id AND s.bot_id=t.bot_id AND s.hops=c.hops-2
        AND s.routine_id IS t.routine_id AND ${privateTurn(sql, sql`s`)}
    ), roots AS (
      SELECT c.*, (r.kind='routine' AND c.request LIKE ('routine:' || r.id || ':%') AND c.hops=r.hops)
        OR (r.kind='trigger' AND EXISTS (SELECT 1 FROM bot_trigger_batches x WHERE x.trigger_id=r.id
          AND x.turn_id=c.id AND x.status='delivered' AND c.request='trigger:' || r.id || ':' || x.id)) AS automation
      FROM chain c
    )
    SELECT json_array(json_object('owner_followup',coalesce(max(c.hops<t.hops AND EXISTS (
      SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id WHERE t.id=c.id AND ${ownerBotInput(sql, true)}
    )),0),'automation',coalesce(max(c.automation),0),'automation_without_watch',coalesce(max(c.automation AND c.hops=t.hops),0)))
    FROM roots c)) provenance ON true`;

  return sql`LEFT JOIN LATERAL (
    WITH RECURSIVE chain(id, request, hops, parked_depth) AS (
      SELECT t.id, t.client_request_id, t.hops, 0
      WHERE (r.id IS NOT NULL OR starts_with(t.client_request_id, 'thread:')) AND ${privateTurn(sql, sql`t`)}
      UNION ALL
      SELECT s.id, s.client_request_id, s.hops, c.parked_depth + origin.parked
      FROM chain c CROSS JOIN LATERAL (
        SELECT a.turn_id, c.hops AS hops, 1 AS parked
        FROM bot_approvals a
        WHERE a.id=CASE WHEN starts_with(c.request,'parked:') AND pg_input_is_valid(substr(c.request,8),'uuid')
          THEN substr(c.request,8)::uuid END
          AND c.request='parked:' || CAST(a.id AS TEXT) AND a.parked AND a.bot_id=t.bot_id AND c.parked_depth<16
        UNION ALL
        SELECT call.turn_id, c.hops-2, 0
        FROM bot_thread_watches w JOIN bot_tool_calls call ON call.id=w.call_id
        WHERE w.call_id=CASE WHEN starts_with(c.request,'thread:') AND pg_input_is_valid(substr(c.request,8),'uuid')
          THEN substr(c.request,8)::uuid END
          AND c.request='thread:' || CAST(w.call_id AS TEXT) AND w.delivered AND w.bot_id=t.bot_id
          AND w.hops=c.hops AND w.hops>=2 AND call.tool->>'source'='platform'
      ) origin
      JOIN bot_turns s ON s.id=origin.turn_id AND s.bot_id=t.bot_id AND s.hops=origin.hops
        AND s.routine_id IS NOT DISTINCT FROM t.routine_id AND ${privateTurn(sql, sql`s`)}
    )
    SELECT
      coalesce(bool_or(c.hops<t.hops AND EXISTS (
        SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
        WHERE t.id=c.id AND ${ownerBotInput(sql)}
      )),false) AS owner_followup,
      coalesce(bool_or(root.automation),false) AS automation,
      coalesce(bool_or(root.automation AND c.hops=t.hops),false) AS automation_without_watch
    FROM chain c CROSS JOIN LATERAL (
      SELECT (r.kind = 'routine' AND c.request LIKE ('routine:' || CAST(r.id AS TEXT) || ':%') AND c.hops = r.hops)
        OR (r.kind = 'trigger' AND EXISTS (SELECT 1 FROM bot_trigger_batches x
          WHERE x.trigger_id=r.id AND x.turn_id=c.id AND x.status='delivered'
            AND c.request='trigger:' || CAST(r.id AS TEXT) || ':' || CAST(x.id AS TEXT))) AS automation
    ) root
  ) provenance ON true`;
}
