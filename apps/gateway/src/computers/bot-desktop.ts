import type { computerLink } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { linkedThreadOrigin } from "../bots/desktop-origin.ts";
import { requireDesktopDecision } from "../bots/desktop-approval.ts";
import { desktopConsentContext } from "../store/desktop-consent.ts";
import { Invalid } from "../store/errors.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { CHECK_BOT_DESKTOP, fail, text, uuid, type Arguments } from "./agents-context.ts";
import type { LinkedAgents } from "./agents.ts";
import { LINKED_BOT_DESKTOP } from "./capabilities.ts";

const unavailable = "Cannot verify Desktop approval for this bot and computer.";

export function requireDesktopLink(host: LinkedAgents, node: string) {
  const links = host.gateway.computers;

  if (
    !links?.hello().capabilities.includes(LINKED_BOT_DESKTOP) ||
    !links.capabilities(node).includes(LINKED_BOT_DESKTOP)
  )
    return fail("Bot Desktop access requires a direct link between two updated computers.");
}

/** At the bot home, confirm only the in-flight call to the authenticated peer, never a reusable grant. */
export async function confirmDesktopCall(
  host: LinkedAgents,
  node: string,
  call: computerLink.LinkedAgentCall,
  args: Arguments,
) {
  requireDesktopLink(host, node);
  const worker = text(args, "worker_id");
  const workspace = text(args, "workspace_id");

  if (call.actorKind !== "bot" || !uuid(worker) || !uuid(workspace)) return false;

  return host.scope.run(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const [source] = yield* sql<{ turn_id: string }>`SELECT c.turn_id FROM computer_agent_calls r
            JOIN computer_peers p ON p.owner_user_id=r.owner_user_id AND p.node_id=r.peer_node_id
            JOIN bot_tool_calls c ON c.id=r.call_id
            JOIN bot_turns u ON u.id=c.turn_id AND u.bot_id=r.actor_id
            WHERE r.owner_user_id=${host.owner} AND r.peer_node_id=${node} AND p.via_node_id IS NULL
              AND r.direction='outgoing' AND r.operation='spawn' AND r.parent_link AND NOT r.detached
              AND r.call_id=${call.callId} AND r.actor_id=${call.actorId} AND r.actor_kind='bot'
              AND r.target_kind='thread' AND r.target_id IS NULL AND r.result IS NULL
              AND c.linked_remote AND c.status='running' AND u.status='running'
              AND lower(c.arguments->>'workspace_id')=${qualifyId(workspace, node)} AND ${botThreadConnection(sql, host.owner)}`;

          if (!source) return false;
          yield* requireDesktopDecision(
            sql,
            host.owner,
            call.actorId,
            source.turn_id,
            call.callId,
            qualifyId(worker, node),
          );

          return true;
        }),
      ),
    ),
  );
}

/** At the thread home. Never hold a database lock across the callback to the bot home. */
export async function confirmDesktopSpawn(
  host: LinkedAgents,
  node: string,
  call: computerLink.LinkedAgentCall,
  args: Arguments,
  workspace: string,
  worker: string,
) {
  if (args["desktop_worker_id"] === undefined) return undefined;

  if (call.actorKind !== "bot" || args["desktop_worker_id"] !== worker) return fail(unavailable);
  requireDesktopLink(host, node);

  const confirmed = await host.call(
    node,
    CHECK_BOT_DESKTOP,
    { kind: "bot", id: call.actorId, hops: call.hops, name: "" },
    call.callId,
    { worker_id: worker, workspace_id: workspace },
  );

  if (confirmed !== true) return fail(unavailable);
  const { revision } = await host.scope.run(desktopConsentContext(host.owner, worker, false));

  return { workerId: worker, revision };
}

/** Only the local receipt written during admission can bind an approval to a turn. */
function approvedSpawn(sql: SqlClient.SqlClient, owner: string, workerId: string) {
  return sql`c.actor_kind='bot' AND c.operation='spawn' AND c.parent_link AND c.target_steer_id IS NULL
    AND p.via_node_id IS NULL AND t.remote_parent_kind='bot' AND NOT t.remote_parent_detached
    AND t.remote_parent_ref=CAST(c.actor_id AS TEXT)||'~'||substr(p.node_id,1,16)
    AND u.input->'sender'->>'botId'=t.remote_parent_ref AND u.ordinal=1
    AND c.result->'desktop'->>'workerId'=${workerId}
    AND c.result->'desktop'->>'revision'=(SELECT coalesce(w.capabilities->>'desktopGrantRevision','initial')
      FROM workers w WHERE w.id=t.worker_id AND w.owner_user_id=t.owner_user_id)
    AND ${botThreadConnection(sql, owner)}
    AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.status IN ('pending','accepted','delivered')
      AND NOT s.background_note)`;
}

export function requireLinkedBotDesktop(owner: string, workerId: string, threadId: string, turnId: string) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const [accepted] = yield* sql`SELECT 1 FROM threads t JOIN turns u ON u.thread_id=t.id
        WHERE t.owner_user_id=${owner} AND t.id=${threadId} AND t.worker_id=${workerId}
          AND u.id=${turnId} AND u.status='running'
          AND (u.trigger<>'linked_agent' OR EXISTS (
            SELECT 1 FROM computer_agent_calls c
            JOIN computer_peers p ON p.node_id=c.peer_node_id AND p.owner_user_id=c.owner_user_id
            WHERE c.owner_user_id=t.owner_user_id AND c.call_id=u.linked_call_id AND NOT c.detached
              AND c.target_kind='thread' AND (
                (${linkedThreadOrigin(sql)}) OR
                (c.direction='incoming' AND c.target_id=t.id AND c.target_turn_id=u.id
                  AND ${approvedSpawn(sql, owner, workerId)})
              )
          ))`;

      if (!accepted) return yield* Effect.fail(new Invalid(unavailable));
    }),
  );
}
