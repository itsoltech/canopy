import { watchReturnsAllowed } from "../bots/watch-return-access.ts";
import type { AgentToolCall, computerLink } from "@canopy/contracts";
import { nodeRef, qualifyId, splitId } from "@canopy/domain/computers";
import { BotStore } from "../bots/store.ts";
import { originOf } from "../bots/routines.ts";
import type { BotTurn } from "../bots/types.ts";
import { DISPATCHED } from "../store/turn-select.ts";
import { botThreadNoticeTitle } from "../bots/thread-notice.ts";
import type { ThreadRow } from "../store/index.ts";
import { agentsState, requireLinkedChainCapacity, fail, text, uuid, type Arguments } from "./agents-context.ts";
import { requireAgentModules } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { BOT_PROJECT_UNAVAILABLE } from "../bots/project-scope.ts";
import { linkedThreadInBotScope, threadProjectArgs } from "./bot-delivery-origin.ts";
import { SqlClient } from "effect/sql";
import { hasSendOnlyBotInput } from "../bots/report-origin.ts";

type Origin = Pick<BotTurn, "bot_id" | "conversation_id" | "slack_context_epoch" | "routine_id" | "routine_title">;

const missing = "No active delegation from the bot that started this thread.";
const ambiguous = "This turn has more than one bot conversation. Finish the turn to report back.";

export async function messageLinkedDelegatingBot(
  host: LinkedAgents,
  request: AgentToolCall,
  caller: ThreadRow,
  message: string,
) {
  if (
    !caller.remote_parent_ref ||
    caller.remote_parent_detached ||
    caller.owner_user_id !== host.owner ||
    !uuid(request.turnId) ||
    !uuid(request.callId)
  )
    return fail(missing);
  await requireAgentModules(host, "thread", "bot");

  const sendOnly = await host.scope.run(
    SqlClient.SqlClient.use(
      (sql) => sql`SELECT 1 WHERE ${hasSendOnlyBotInput(sql, sql`${caller.id}`, sql`${request.turnId}`)}`,
    ),
  );

  if (sendOnly.length) return fail("This turn includes a message with no return route.");
  const parent = splitId(caller.remote_parent_ref);

  const watches = await host.query<{
    call_id: string | null;
    peer_node_id: string | null;
    actor_id: string | null;
    spawn_id: string;
    parent_node: string;
    hops: number;
    local_watch: boolean;
    blocked: boolean;
  }>(
    `SELECT c.call_id,c.peer_node_id,c.actor_id,p.call_id AS spawn_id,p.peer_node_id AS parent_node,
      CASE WHEN c.hops>u.hops THEN c.hops ELSE u.hops END AS hops,
      (c.detached OR c.report_status='dropped') IS TRUE AS blocked,
      EXISTS(SELECT 1 FROM bot_thread_watches w LEFT JOIN turn_steers ls ON ls.id=w.target_steer_id
        WHERE w.target_thread_id=th.id AND
          (CASE WHEN w.target_steer_id IS NULL THEN w.target_turn_id
            WHEN ls.status='delivered' THEN ls.turn_id WHEN ls.status='queued' THEN ls.queued_turn_id END)=u.id) AS local_watch
      FROM threads th JOIN turns u ON u.thread_id=th.id
      JOIN computer_agent_calls p ON p.target_id=th.id AND p.owner_user_id=th.owner_user_id
        AND p.direction='incoming' AND p.actor_kind='bot' AND p.target_kind='thread'
        AND p.operation='spawn' AND p.parent_link AND NOT p.detached
        AND th.remote_parent_ref=CAST(p.actor_id AS text)||'~'||substr(p.peer_node_id,1,16)
      LEFT JOIN computer_agent_calls c ON c.target_id=th.id AND c.owner_user_id=th.owner_user_id
        AND c.direction='incoming' AND c.actor_kind='bot' AND c.target_kind='thread' AND c.notify
        AND (CASE WHEN c.target_steer_id IS NULL THEN c.target_turn_id ELSE
          (SELECT CASE WHEN s.status='delivered' THEN s.turn_id WHEN s.status='queued' THEN s.queued_turn_id END
           FROM turn_steers s WHERE s.id=c.target_steer_id AND s.thread_id=th.id) END)=u.id
      WHERE th.id=$1 AND th.owner_user_id=$2 AND th.remote_parent_ref=$3
        AND th.remote_parent_kind='bot' AND NOT th.remote_parent_detached
        AND th.archived_at IS NULL AND th.deleted_at IS NULL
        AND th.rewind_pending_id IS NULL AND u.id=$4 AND u.rewind_id IS NULL
        AND (u.status='running' OR (u.status='queued' AND ${DISPATCHED}))`,
    [caller.id, host.owner, caller.remote_parent_ref, request.turnId],
  );

  const first = watches[0];

  if (!first || watches.some((w) => w.blocked)) return fail(missing);

  if (
    watches.some(
      (w) => w.local_watch || (w.peer_node_id && (nodeRef(w.peer_node_id) !== parent.node || w.actor_id !== parent.id)),
    )
  )
    return fail(ambiguous);

  const hops = watches.reduce((max, watch) => Math.max(max, watch.hops), 0) + 1;
  requireLinkedChainCapacity(hops, false);

  return host.call(
    first.parent_node,
    "message_delegating_bot",
    { kind: "thread", id: caller.id, hops, name: botThreadNoticeTitle(caller.title) },
    request.callId,
    {
      ...(first.call_id ? { watches: watches.map((w) => w.call_id) } : { spawn_id: first.spawn_id }),
      ...(await threadProjectArgs(host, first.parent_node, caller.project_id)),
      text: message,
    },
  );
}

/** The bot home verifies the spawn grant and resolves the conversation for turn-specific callbacks. */
export async function receiveDelegatingBotMessage(
  host: LinkedAgents,
  node: string,
  call: computerLink.LinkedAgentCall,
  args: Arguments,
) {
  const spawn = args["spawn_id"];
  const watches = spawn === undefined ? args["watches"] : [spawn];

  if (
    call.actorKind !== "thread" ||
    !Array.isArray(watches) ||
    !watches.length ||
    !watches.every((id): id is string => typeof id === "string" && uuid(id))
  )
    return fail(missing);
  const message = text(args, "text");

  await Promise.all(watches.map((watch) => host[agentsState].pendingBotSpawns.get(`${node}:${watch}`)));

  return host.scope.transaction(async () => {
    await requireAgentModules(host, "thread", "bot", true);

    const active = await host.query(
      (d) => `SELECT node_id FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2 ${d.lock}`,
      [host.owner, node],
    );

    if (!active.length) return fail("That computer is no longer linked");

    const sources = await host.query<Origin & { watch_hops: number; matching: number; source_turns: number }>(
      (
        d,
      ) => `SELECT t.bot_id,t.conversation_id,CAST(t.slack_context_epoch AS TEXT) AS slack_context_epoch,t.routine_id,max(t.routine_title) AS routine_title,
        max(w.hops) AS watch_hops,CAST(count(*) AS integer) AS matching,
        CAST(count(DISTINCT t.id) AS integer) AS source_turns FROM computer_agent_calls w
       JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.actor_id
       JOIN bots b ON b.id=t.bot_id AND b.owner_user_id=w.owner_user_id
       WHERE w.owner_user_id=$1 AND w.peer_node_id=$2 AND w.direction='outgoing'
         AND w.actor_kind='bot' AND w.target_kind='thread' AND w.call_id IN (${d.set(3)})
         AND NOT w.detached AND w.target_id=$4
         AND (CASE WHEN $5 THEN w.operation='spawn' AND w.parent_link
           ELSE w.notify AND w.report_status<>'dropped' END)
         AND EXISTS(SELECT 1 FROM computer_agent_calls p WHERE p.owner_user_id=w.owner_user_id
           AND p.peer_node_id=w.peer_node_id AND p.actor_id=w.actor_id AND p.actor_kind='bot' AND p.parent_link
           AND p.direction='outgoing' AND NOT p.detached AND p.target_id=w.target_id)
       GROUP BY t.bot_id,t.conversation_id,t.slack_context_epoch,t.routine_id LIMIT 2`,
      [host.owner, node, watches, call.actorId, spawn !== undefined],
    );

    const source = sources[0];

    if (sources.length > 1) return fail(ambiguous);

    if (!source || source.matching !== watches.length) return fail(missing);

    if (!(await linkedThreadInBotScope(host, node, source.bot_id, args))) return fail(BOT_PROJECT_UNAVAILABLE);

    if (!(await host.scope.run(SqlClient.SqlClient.use((sql) => watchReturnsAllowed(sql, watches)))))
      return fail("This delegation no longer has a return route.");
    const hops = spawn === undefined ? Math.max(call.hops, source.watch_hops + 1) : call.hops;
    requireLinkedChainCapacity(hops, false);

    const sender = qualifyId(call.actorId, node);
    const title = botThreadNoticeTitle(text(args, "sender_name", true));

    const requestId = `thread-message:${sender}:${call.callId}`;

    const turn = await host.scope.run(
      BotStore.use((s) =>
        s.submitInput(
          host.owner,
          source.bot_id,
          `Message from the running thread "${title}" (thread_id: ${sender}):\n${message}`,
          requestId,
          { ...originOf(spawn === undefined ? source : undefined), sender, hops, event: true, displayText: message },
        ),
      ),
    );

    // Keep the exact delegation for authorization at the bot home. A later message on a
    // thread with no watch for its current turn has only a routing fallback to the creator.
    if (turn.created && spawn === undefined && source.source_turns === 1)
      await host.query(
        `INSERT INTO computer_agent_calls(owner_user_id,peer_node_id,call_id,direction,actor_id,actor_kind,
            target_id,target_kind,target_turn_id,operation,result,hops,notify)
          VALUES ($1,$2,$3,'incoming',$4,'thread',$5,'bot',$6,'message_delegating_bot',$7,$8,false)
          ON CONFLICT(owner_user_id,peer_node_id,call_id,direction) DO NOTHING`,
        [
          host.owner,
          node,
          call.callId,
          call.actorId,
          source.bot_id,
          turn.id,
          JSON.stringify({ delegation: watches[0] }),
          hops,
        ],
      );

    return { bot_id: source.bot_id, turn_id: turn.id, delivery: "queue" };
  });
}
